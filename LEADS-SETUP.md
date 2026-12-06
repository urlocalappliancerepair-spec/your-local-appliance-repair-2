# Development lead setup

The site submits to `POST /api/leads`. The Worker confirms only after writing to D1. The email runs separately. Start with clearly marked fictitious leads and keep all settings below on development infrastructure.

## D1 and the development preview

1. In Cloudflare, open **Storage & databases → D1 → Create database**. Name it `ylap-leads-dev`. Open it and copy its database ID from **Overview**.
2. From the repository root, with Wrangler authenticated to the same Cloudflare account, create the tables:

   ```sh
   npx wrangler d1 execute ylap-leads-dev --remote --file migrations/0001_leads.sql
   ```

   Or open the database's **Console** and run the statements in [0001_leads.sql](migrations/0001_leads.sql) in order. Use one method on a new database. The dashboard console also provides account-controlled access to inspect leads and notification status.
3. Under **Workers & Pages → your Worker → Previews**, open the development preview. Add D1 database binding `LEADS` pointing to `ylap-leads-dev` in the preview configuration. If the dashboard offers only **Preview base configuration**, those settings apply to the Worker's previews. Use that setting only if all those previews are allowed to share this development database. Otherwise put the binding under the **top-level `previews` block** in `wrangler.jsonc` on `development` only:

   ```json
   "previews": {
     "d1_databases": [{
       "binding": "LEADS",
       "database_name": "ylap-leads-dev",
       "database_id": "YOUR_DEVELOPMENT_DATABASE_ID"
     }],
     "vars": {
       "LEAD_ENVIRONMENT": "development",
       "LEAD_FROM_EMAIL": "Your Local Appliance Repair <leads@YOUR_VERIFIED_DOMAIN>",
       "LEAD_RETENTION_DAYS": "30"
     }
   }
   ```

   The database ID and the sender address are configuration, not API credentials. Replace both placeholders before building. Add the same variables under **Variables and Secrets** if configuring via the preview dashboard instead. Leave production bindings alone. Keep the Workers Builds non-production command as `npx wrangler preview`.
4. In the development preview's **Variables and Secrets**, add encrypted secrets `LEAD_RATE_LIMIT_KEY` (generate a random value with `openssl rand -hex 32`) and `RESEND_API_KEY`. If that UI is unavailable, from the development checkout run the interactive commands below, using the exact Worker and Preview names shown in Cloudflare. These update only the named Preview and create a preview deployment:

   ```sh
   npx wrangler preview secret put LEAD_RATE_LIMIT_KEY --name development
   npx wrangler preview secret put RESEND_API_KEY --name development
   ```

   Paste secrets only into the secret prompt or dashboard, never into repository files. Retry the development Workers Build. Until D1 and the rate-limit key are configured, the form returns a retryable error and retains the entered details.

## Resend

1. In Resend, open **Domains → Add Domain**. Use an approved sending domain or dedicated subdomain. Copy the DNS records Resend provides.
2. After the domain owner approves the DNS change, add those exact records in the domain's DNS dashboard. Keep existing MX, SPF and other email records intact. Use Resend's **Verify DNS Records** button and wait for the domain to show **Verified**.
3. In **API Keys → Create API Key**, select **Sending access** and scope the key to the verified domain if available. Store it as `RESEND_API_KEY` in Cloudflare. Set `LEAD_FROM_EMAIL` to an address on that verified domain. The recipient is `urlocalappliancerepair@gmail.com`.
4. Submit a clearly marked test lead to the development site. Compare its reference and stored details in the D1 console, check the Resend email activity and confirm the actual inbox received the message. D1 status `sent` means Resend accepted the request. The activity log and inbox establish delivery.

## Scheduled retries and retention

The preview does the first send after storage. Configure a separate development-only Worker to run scheduled retries and retention, since a Workers Build Preview is not the cron deployment target. From the repository root, make the ignored file `wrangler.leads-maintenance.local.jsonc` with the following configuration:

```json
{
  "name": "ylap-leads-maintenance-dev",
  "main": "worker/leads.js",
  "compatibility_date": "2026-11-05",
  "workers_dev": false,
  "preview_urls": false,
  "d1_databases": [{
    "binding": "LEADS",
    "database_name": "ylap-leads-dev",
    "database_id": "YOUR_DEVELOPMENT_DATABASE_ID"
  }],
  "vars": {
    "LEAD_ENVIRONMENT": "development",
    "LEAD_FROM_EMAIL": "Your Local Appliance Repair <leads@YOUR_VERIFIED_DOMAIN>",
    "LEAD_RETENTION_DAYS": "30"
  },
  "triggers": { "crons": ["*/5 * * * *"] }
}
```

Use the same sender and database as the preview so retries reuse the original Resend idempotency key and payload. Confirm you are targeting the separate development Worker, then run:

```sh
npx wrangler deploy --config wrangler.leads-maintenance.local.jsonc
npx wrangler secret put RESEND_API_KEY --config wrangler.leads-maintenance.local.jsonc
```

In **Workers & Pages → ylap-leads-maintenance-dev → Settings → Triggers**, verify the five-minute schedule. Use the D1 console to check pending and failed notifications. The cron retires attempts after eight tries or 12 hours and deletes expired rate-limit buckets and lead rows. The default lead retention is 30 days and can be changed to 1–365 days with `LEAD_RETENTION_DAYS`. D1 backups and delivered emails have separate retention settings. Restrict Cloudflare and inbox access to staff who handle service requests.

## Release and rollback

- Verify both forms, reference IDs, D1 rows, deduplication, inbox delivery, and development conversion exclusion before promoting. Send test data only. Review the privacy notice for the new providers and retention before a production release.
- To roll back, change the public `leadSubmissionMode` in `config.js` to `formsubmit` and push a development preview build. Requests use exactly one provider. FormSubmit rollback submits no lead conversion. Keep the maintenance Worker running while it clears pending D1 notifications.
- A later production rollout needs its own D1 database, secrets, a maintenance Worker, and explicit approval. Production lead conversions additionally require `LEAD_ENVIRONMENT=production`, the canonical hostname, configured Google tags and consent.
