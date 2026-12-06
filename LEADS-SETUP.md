# Development lead setup

The site submits to `POST /api/leads`. The Worker confirms only after writing to D1. The email runs separately. Start with clearly marked fictitious leads and keep all settings below on development infrastructure.

## D1 and the development preview

1. In Cloudflare, open **Storage & databases → D1 → ylap-leads-dev → Overview**. Confirm its ID is `169b2913-6199-4c13-bd8f-91a3c46337a9`.
2. Open the database's **Console** and run `SELECT name FROM sqlite_schema WHERE type = 'table' AND name IN ('leads', 'lead_rate_limits');`. If neither table exists, apply [0001_leads.sql](migrations/0001_leads.sql) through that console, or run the following from the repository root on `development`, authenticated to the same Cloudflare account:

   ```sh
   npx wrangler d1 execute ylap-leads-dev --remote --file migrations/0001_leads.sql
   ```

   Use one method, then rerun the query and confirm both tables appear. If both already exist, skip the migration. If only one exists, inspect the schema before running any further SQL.
3. The `previews` block in `wrangler.jsonc` supplies the `LEADS` binding to `ylap-leads-dev` and sets `LEAD_ENVIRONMENT` to `development`. No duplicate dashboard binding is needed. In **Workers & Pages → your Worker → Settings → Builds**, confirm the non-production deploy command is `npx wrangler preview`. In **Previews**, use the `development` preview for the steps below.
4. In the development preview's **Variables and Secrets**, add encrypted secrets `LEAD_RATE_LIMIT_KEY` (generate a random value with `openssl rand -hex 32`) and `RESEND_API_KEY`. If that UI is unavailable, from the development checkout run the interactive commands below, using the exact Worker and Preview names shown in Cloudflare. These update only the named Preview and create a preview deployment:

   ```sh
   npx wrangler preview secret put LEAD_RATE_LIMIT_KEY --name development
   npx wrangler preview secret put RESEND_API_KEY --name development
   ```

   Paste secrets only into the secret prompt or dashboard, never into repository files. Retry the development Workers Build. Until D1 and the rate-limit key are configured, the form returns a retryable error and retains the entered details.

## Resend

1. In Resend, open **Domains → Add Domain**. Use an approved sending domain or dedicated subdomain. Copy the DNS records Resend provides.
2. After the domain owner approves the DNS change, add those exact records in the domain's DNS dashboard. Keep existing MX, SPF and other email records intact. Use Resend's **Verify DNS Records** button and wait for the domain to show **Verified**.
3. In **API Keys → Create API Key**, select **Sending access** and scope the key to the verified domain if available. Store it as `RESEND_API_KEY` in Cloudflare. Set `LEAD_FROM_EMAIL` in the development preview variables to an address on that verified domain. If setting it from the repository, add it to `previews.vars` in `wrangler.jsonc` on `development`. The recipient is `urlocalappliancerepair@gmail.com`.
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
    "database_id": "169b2913-6199-4c13-bd8f-91a3c46337a9"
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
