# NITI SEVA — Cloudflare Pages edition

This version keeps the existing NITI SEVA website and all three forms, but replaces Firebase Functions/Firestore and Gmail SMTP with Cloudflare Pages Functions, Cloudflare D1, Cloudflare Turnstile, and the Resend email API.

## Form recipient

All three forms are configured to send to `nitiseva.abpsbudawada@gmail.com` by default. This is the recipient that was hard-coded in the original Firebase backend (`functions/lib/email.js`). The public school contact address in the page is `abpsbudawada.office@gmail.com`; those are different addresses. Change the `ADMIN_EMAIL` Pages secret/variable if the school authorises a different receiving mailbox.

## Important before publishing

The backend cannot send real email until you configure the Cloudflare and Resend credentials. Do not use real student/family submissions until the school approves the recipient mailbox and privacy/retention arrangements.

## Deploy without installing Node.js or npm on your computer

Use GitHub integration in Cloudflare Pages. The Pages project root must be this folder (the folder containing `public`, `functions`, `schema.sql`, and `wrangler.toml`).

1. Create a GitHub repository and upload the contents of this folder.
2. In Cloudflare Dashboard, open **Workers & Pages → Create → Pages → Connect to Git** and select the repository.
3. Set **Build command** to blank / none and **Build output directory** to `public`.
4. Create a D1 database named `niti-seva-db` in the Cloudflare dashboard. Open its SQL console and run all SQL from `schema.sql`.
5. In the Pages project, open **Settings → Functions → D1 database bindings** and add binding name `DB`, selecting `niti-seva-db`.
6. In **Settings → Variables and Secrets**, add these for Production (and Preview only if you will test Preview deployments):
   - `TURNSTILE_SECRET` — Cloudflare Turnstile secret key (secret)
   - `RESEND_API_KEY` — Resend API key (secret)
   - `MAIL_FROM` — sender identity verified in Resend, e.g. `NITI SEVA <forms@your-verified-domain>`
   - `ADMIN_EMAIL` — `nitiseva.abpsbudawada@gmail.com` (or the school-approved recipient)
7. In Cloudflare Turnstile, create a Managed widget and add your Pages hostname, e.g. `your-project.pages.dev`. Copy its **site key** into `public/config.js`. The site key is public; never put the Turnstile secret in this file.
8. Trigger a new deployment after setting the bindings and variables.

## Email provider requirement

Resend requires a sender domain/identity to be verified before production sending. You must control a domain and complete the verification steps in Resend. `MAIL_FROM` must use that verified sender. Do not put the API key in any public JavaScript file.

## Verify after deployment

1. Open the live Pages URL and wait for the Turnstile widgets to load.
2. Submit a test Activity Consent form, an Academic Support form, and a Speak Up / Concern form.
3. Confirm each email arrives at `ADMIN_EMAIL` (check Spam/Junk too) and contains all entered fields plus the reference number.
4. Repeat an identical submission within 10 minutes; it should not send a second email.
5. Try submitting without completing Turnstile; it should be rejected.
6. Check **Workers & Pages → your project → Functions / Logs** if a test fails.

## Security and operational notes

- Form contents are emailed; they are not stored in D1. D1 stores rate-limit counters and HMAC hashes for duplicate prevention only.
- Turnstile is verified server-side.
- The backend applies attempt/send limits and blocks identical submissions for 10 minutes.
- The Speak Up form is not an emergency reporting channel. School staff must actively monitor the mailbox.
- This project has not been tested against your live Cloudflare account, D1 database, Turnstile widget, or Resend domain. A successful deployment and real email test are still required.
