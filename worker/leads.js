const recipient = 'urlocalappliancerepair@gmail.com';
const services = {
  'refrigerator-repair': 'Refrigerator Repair',
  'washer-repair': 'Washer Repair',
  'dryer-repair': 'Dryer Repair',
  'dishwasher-repair': 'Dishwasher Repair',
  'oven-repair': 'Oven Repair',
  'stove-repair': 'Stove Repair',
  'appliance-installation': 'Appliance Installation'
};
const campaignFields = ['utm_source', 'utm_medium', 'utm_campaign', 'utm_term', 'utm_content'];
const clickFields = ['gclid', 'gbraid', 'wbraid'];
const minute = 60_000;
const hour = 60 * minute;
const day = 24 * hour;
const submissionIdPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

class InvalidLead extends Error {}

function respond(status, body, headers = {}) {
  return Response.json(body, { status, headers: { 'Cache-Control': 'no-store', ...headers } });
}

async function readBody(request) {
  const reader = request.body?.getReader();
  if (!reader) throw new InvalidLead();
  const decoder = new TextDecoder();
  let size = 0;
  let body = '';
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > 8192) {
      await reader.cancel();
      throw new InvalidLead();
    }
    body += decoder.decode(value, { stream: true });
  }
  try {
    return JSON.parse(body + decoder.decode());
  } catch {
    throw new InvalidLead();
  }
}

function field(value, max, required = false, multiline = false) {
  if (value == null && !required) return null;
  if (typeof value !== 'string') throw new InvalidLead();
  const text = value.trim();
  const controlCharacters = multiline ? /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/ : /[\x00-\x1f\x7f]/;
  if (text.length > max || controlCharacters.test(text) || (required && !text)) throw new InvalidLead();
  return text || null;
}

function validatedLead(body, origin) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) throw new InvalidLead();
  const id = field(body.id, 36, true).toLowerCase();
  if (!submissionIdPattern.test(id) || field(body.honeypot, 50)) throw new InvalidLead();
  const placement = body.placement;
  if (!['inline', 'popup'].includes(placement) || typeof body.service !== 'string' || !Object.hasOwn(services, body.service)) {
    throw new InvalidLead();
  }
  const name = field(body.name, 100, true);
  const phone = field(body.phone, 30, true);
  const digits = phone.replace(/\D/g, '').length;
  if (!/^\+?[\d().\- ]+$/.test(phone) || digits < 7 || digits > 15) throw new InvalidLead();
  const location = field(body.location, 100, placement === 'inline');
  const email = field(body.email, 254);
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new InvalidLead();
  const path = field(body.landingPage, 240);
  const landingPage = origin + (path && /^\/(?!\/)[a-zA-Z0-9/_.%-]*$/.test(path) ? path : '/');
  const analytics = ['accepted', 'all'].includes(body.consent);
  const referrer = analytics && typeof body.attribution?.referrer_host === 'string' ? body.attribution.referrer_host : '';
  const referringPage = referrer.length <= 253 && /^[a-z0-9.-]+$/i.test(referrer) ? referrer : null;
  const attribution = [...campaignFields, ...clickFields].map(key => {
    if (!(clickFields.includes(key) ? body.consent === 'all' : analytics)) return null;
    const value = body.attribution?.[key];
    return typeof value === 'string' && /^[a-zA-Z0-9_.~+\- ]{1,160}$/.test(value) ? value : null;
  });
  return {
    id, name, phone, location, service: body.service, email, brand: field(body.brand, 80),
    issue: field(body.issue, 1500, false, true), placement, landingPage, referringPage, attribution
  };
}

async function rateAllowed(request, env, now) {
  const windowStart = Math.floor(now / (10 * minute));
  const encoder = new TextEncoder();
  const key = await crypto.subtle.importKey('raw', encoder.encode(env.LEAD_RATE_LIMIT_KEY), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const ip = request.headers.get('CF-Connecting-IP') || 'unknown';
  const hash = await crypto.subtle.sign('HMAC', key, encoder.encode(windowStart + ':' + ip));
  const bucket = [...new Uint8Array(hash)].map(byte => byte.toString(16).padStart(2, '0')).join('');
  return Boolean(await env.LEADS.prepare(
    `INSERT INTO lead_rate_limits (bucket, expires_at, hits) VALUES (?, ?, 1)
     ON CONFLICT(bucket) DO UPDATE SET hits = hits + 1 WHERE hits < 10 RETURNING hits`
  ).bind(bucket, (windowStart + 2) * 10 * minute).first());
}

async function acceptLead(request, env, ctx) {
  const { origin, pathname, hostname } = new URL(request.url);
  if (pathname !== '/api/leads') return respond(404, { error: 'not_found' });
  if (request.method !== 'POST') return respond(405, { error: 'method_not_allowed' }, { Allow: 'POST' });
  if (request.headers.get('Origin') !== origin) return respond(403, { error: 'invalid_origin' });
  if (request.headers.get('Content-Type')?.split(';')[0].trim().toLowerCase() !== 'application/json') {
    return respond(415, { error: 'unsupported_content_type' });
  }
  if (!env.LEADS || !env.LEAD_RATE_LIMIT_KEY) return respond(503, { error: 'unavailable' });
  const now = Date.now();
  try {
    const lead = validatedLead(await readBody(request), origin);
    const existing = await env.LEADS.prepare('SELECT id FROM leads WHERE id = ?').bind(lead.id).first();
    const conversionEligible = env.LEAD_ENVIRONMENT === 'production' && hostname === 'yourlocalappliancerepair.ca';
    if (existing) return respond(200, { id: existing.id, stored: true, conversionEligible: false });
    if (!await rateAllowed(request, env, now)) return respond(429, { error: 'rate_limit' }, { 'Retry-After': '600' });
    const inserted = await env.LEADS.prepare(
      `INSERT INTO leads (id, customer_name, phone, location, service, email, brand, issue, placement,
       submitted_at, landing_page, referring_page, utm_source, utm_medium, utm_campaign, utm_term, utm_content,
       gclid, gbraid, wbraid, next_attempt_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(id) DO NOTHING RETURNING id`
    ).bind(lead.id, lead.name, lead.phone, lead.location, lead.service, lead.email, lead.brand, lead.issue,
      lead.placement, now, lead.landingPage, lead.referringPage, ...lead.attribution, now).first();
    if (inserted) ctx.waitUntil(notify(env, lead.id).catch(() => console.error('Lead notification task failed')));
    return respond(inserted ? 201 : 200, { id: lead.id, stored: true, conversionEligible: Boolean(inserted && conversionEligible) });
  } catch (error) {
    if (error instanceof InvalidLead) return respond(400, { error: 'invalid_lead' });
    console.error('Lead storage operation failed');
    return respond(503, { error: 'unavailable' });
  }
}

async function notify(env, id) {
  if (!env.RESEND_API_KEY || !env.LEAD_FROM_EMAIL) return;
  const now = Date.now();
  const lead = await env.LEADS.prepare(
    `UPDATE leads SET notification_attempts = notification_attempts + 1, next_attempt_at = ?
     WHERE id = ? AND email_status = 'pending' AND next_attempt_at <= ?
       AND notification_attempts < 8 AND submitted_at > ? RETURNING *`
  ).bind(now + 2 * minute, id, now, now - 12 * hour).first();
  if (!lead) return;
  const fields = {
    Reference: lead.id, Name: lead.customer_name, Phone: lead.phone, 'City / postal code': lead.location,
    Service: services[lead.service], Email: lead.email, Brand: lead.brand, Issue: lead.issue,
    Submitted: new Date(lead.submitted_at).toISOString(), 'Landing page': lead.landing_page,
    'Referring host': lead.referring_page, 'Form placement': lead.placement
  };
  for (const key of [...campaignFields, ...clickFields]) fields[key] = lead[key];
  const text = Object.entries(fields).filter(([, value]) => value).map(([label, value]) => label + ': ' + value).join('\n');
  let messageId = null;
  try {
    const response = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        Authorization: 'Bearer ' + env.RESEND_API_KEY,
        'Content-Type': 'application/json',
        'Idempotency-Key': 'service-lead/' + lead.id
      },
      body: JSON.stringify({
        from: env.LEAD_FROM_EMAIL, to: [recipient],
        subject: env.LEAD_ENVIRONMENT === 'production' ? 'New appliance service request' : '[DEV] New appliance service request',
        text, ...(lead.email ? { reply_to: lead.email } : {})
      }),
      signal: AbortSignal.timeout(8000)
    });
    if (response.ok) {
      const data = await response.json();
      if (typeof data.id === 'string' && /^[0-9a-f-]{36}$/i.test(data.id)) messageId = data.id;
    }
  } catch {
    // Leave the stored lead intact, even when provider acceptance is ambiguous.
  }
  const status = messageId ? 'sent' : lead.notification_attempts >= 8 ? 'failed' : 'pending';
  const next = Date.now() + Math.min(2 ** lead.notification_attempts * minute, hour);
  await env.LEADS.prepare(
    'UPDATE leads SET email_status = ?, provider_message_id = ?, next_attempt_at = ? WHERE id = ? AND notification_attempts = ?'
  ).bind(status, messageId, next, id, lead.notification_attempts).run();
}

async function maintainLeads(env) {
  if (!env.LEADS) return;
  const now = Date.now();
  const configuredDays = Number(env.LEAD_RETENTION_DAYS);
  const days = Number.isInteger(configuredDays) && configuredDays >= 1 && configuredDays <= 365 ? configuredDays : 30;
  await env.LEADS.batch([
    env.LEADS.prepare('DELETE FROM lead_rate_limits WHERE expires_at <= ?').bind(now),
    env.LEADS.prepare('DELETE FROM leads WHERE submitted_at <= ?').bind(now - days * day),
    env.LEADS.prepare("UPDATE leads SET email_status = 'failed' WHERE email_status = 'pending' AND (submitted_at <= ? OR notification_attempts >= 8) AND next_attempt_at <= ?").bind(now - 12 * hour, now)
  ]);
  if (!env.RESEND_API_KEY || !env.LEAD_FROM_EMAIL) return;
  const { results } = await env.LEADS.prepare(
    "SELECT id FROM leads WHERE email_status = 'pending' AND next_attempt_at <= ? ORDER BY next_attempt_at LIMIT 10"
  ).bind(now).all();
  await Promise.all(results.map(({ id }) => notify(env, id).catch(() => console.error('Lead notification retry failed'))));
}

export default {
  fetch(request, env, ctx) {
    if (/^\/api\/leads(?:\/|$)/.test(new URL(request.url).pathname)) return acceptLead(request, env, ctx);
    return env.ASSETS ? env.ASSETS.fetch(request) : new Response(null, { status: 404 });
  },
  scheduled(_event, env, ctx) {
    ctx.waitUntil(maintainLeads(env).catch(() => console.error('Lead maintenance task failed')));
  }
};
