CREATE TABLE leads (
  id TEXT PRIMARY KEY NOT NULL,
  customer_name TEXT NOT NULL,
  phone TEXT NOT NULL,
  location TEXT,
  service TEXT NOT NULL,
  email TEXT,
  brand TEXT,
  issue TEXT,
  placement TEXT NOT NULL CHECK (placement IN ('inline', 'popup')),
  submitted_at INTEGER NOT NULL,
  landing_page TEXT NOT NULL,
  referring_page TEXT,
  utm_source TEXT,
  utm_medium TEXT,
  utm_campaign TEXT,
  utm_term TEXT,
  utm_content TEXT,
  gclid TEXT,
  gbraid TEXT,
  wbraid TEXT,
  status TEXT NOT NULL DEFAULT 'new',
  email_status TEXT NOT NULL DEFAULT 'pending' CHECK (email_status IN ('pending', 'sent', 'failed')),
  notification_attempts INTEGER NOT NULL DEFAULT 0,
  next_attempt_at INTEGER NOT NULL,
  provider_message_id TEXT
);

CREATE INDEX leads_email_due ON leads (email_status, next_attempt_at);
CREATE INDEX leads_age ON leads (submitted_at);

CREATE TABLE lead_rate_limits (
  bucket TEXT PRIMARY KEY NOT NULL,
  expires_at INTEGER NOT NULL,
  hits INTEGER NOT NULL
);

CREATE INDEX lead_rate_limits_expiry ON lead_rate_limits (expires_at);
