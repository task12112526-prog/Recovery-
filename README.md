# Wasooli Manager

A standalone, mobile-friendly Urdu loan recovery and fraud case app. It is separate from HRMS and Masjid Manager: use a **new Supabase project exclusively for Recovery**. The app supports a browser-only mode for local testing; scheduled messages require the configured Recovery backend.

## Local development

Requirements: Node.js 22+ and npm.

```powershell
npm.cmd install
Copy-Item .env.example .env.local
npm.cmd run dev
```

Open the Vite URL (usually `http://localhost:5173`). Without Supabase values, the app uses this browser's local storage and shows a notice that automatic messages are disabled. In local mode, the header button adds or removes five clearly labeled sample loans and five sample cases without replacing real records; the samples contain no real phone or NIC numbers. Local browser records, including NICs and addresses, are not encrypted; do not enter real identity or address details in local mode. The dev server listens on the local network for phone testing; use it only on a trusted network and never for production records.

## Set up the separate Recovery backend

1. Create a new Supabase project named for Recovery. Do not reuse the HRMS or Masjid Manager project.
2. In this folder, put that project's URL and **publishable/anon key** in `.env.local` as `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY`. These two values are browser-visible; never put the service-role key in the frontend or `.env.local`.
3. In the new project's SQL Editor, run these migrations in order: `supabase/migrations/20261207000000_recovery_app.sql`, `supabase/migrations/20261207010000_recovery_nic.sql`, `supabase/migrations/20261207020000_recovery_person_details.sql`, and `supabase/migrations/20261207030000_case_participants_and_taawan.sql`. Later migrations add optional identity/address and country fields, case participants and legal/Shariah notes, and separate Taawan records; backup restores preserve these fields. For an existing Recovery database, run only migrations that have not already been applied.
4. Enable email/password sign-in in **Authentication → Providers**. Configure the local and deployed app URLs in **Authentication → URL Configuration**. Create the manager account in the Supabase Auth dashboard, disable public sign-ups, and invite only trusted staff. The app is sign-in only; RLS restricts each account to its own loans, cases, payments, schedules, and history.
5. Install the Supabase CLI, log in, and link it only to the new Recovery project:

   ```powershell
   supabase login
   supabase link --project-ref YOUR_RECOVERY_PROJECT_REF
   supabase functions deploy dispatch-recovery-notifications
   ```

6. In the Recovery project's **Edge Function secrets**, configure:
   - `RECOVERY_DISPATCH_SECRET`: a randomly generated, long secret.
   - `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN`, `TWILIO_FROM_NUMBER`.
   - `TWILIO_WHATSAPP_FROM`, `TWILIO_WHATSAPP_LOAN_TEMPLATE_SID`, `TWILIO_WHATSAPP_CASE_TEMPLATE_SID`, `TWILIO_WHATSAPP_TAAWAN_TEMPLATE_SID`.
   - `RESEND_API_KEY`, `RESEND_FROM_EMAIL`.

   Supabase supplies `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` to Edge Functions. Do not copy the service-role key into this app or share provider secrets in chat or source control. Verify the Twilio sender and Resend domain before using real contacts.

7. In the Recovery project's SQL Editor, store the project URL and the *same* dispatch secret in Vault. Generate and paste the secret directly into the secure dashboard; run this once, replacing both placeholders:

   ```sql
   select vault.create_secret('https://YOUR_RECOVERY_PROJECT_REF.supabase.co', 'recovery_project_url');
   select vault.create_secret('YOUR_RECOVERY_DISPATCH_SECRET', 'recovery_dispatch_secret');
   ```

   Then schedule the dispatcher once per minute:

   ```sql
   select cron.schedule(
     'dispatch-recovery-notifications',
     '* * * * *',
     $$
     select net.http_post(
       url := (select decrypted_secret from vault.decrypted_secrets where name = 'recovery_project_url')
         || '/functions/v1/dispatch-recovery-notifications',
       headers := jsonb_build_object(
         'Content-Type', 'application/json',
         'x-dispatch-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'recovery_dispatch_secret')
       ),
       body := '{}'::jsonb
     );
     $$
   );
   ```

   The migration enables the Supabase `pg_cron` and `pg_net` extensions. Check **Integrations → Cron** and the Edge Function logs to confirm the schedule runs. Do not create the cron job more than once.

## Deploy the separate app

For a separate hosted mobile-friendly app, deploy this folder as its own project (for example, set the hosting provider's project root to `recovery`). Build with `npm run build`, publish `dist`, and configure `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY` as build environment variables. Add the deployed HTTPS URL to the Recovery project's Auth URL configuration. Use HTTPS and test the production build before entering real records; do not expose the Vite development server publicly.

## Notification schedules and history

- Loan reminders are scheduled for **10:00 Pakistan time**, one day before and on each due date, for channels selected with the borrower's explicit consent. After a payment, the next due date advances weekly, every two weeks, or monthly and future reminders are rescheduled. Fully paid loans have pending reminders cancelled.
- A fraud-case follow-up is scheduled for the date/time entered in the case form, in Pakistan time. It goes only to the complainant's consented channels; never to a related/accused person. Closing a case cancels its pending reminders.
- Taawan reminders are scheduled for 10:00 Pakistan time, one day before and on the expected collection date, only with the person's explicit consent and selected channels. Installment collections move to the next date after a payment; completed collections cancel pending reminders. A linked fraud case does not receive Taawan reminders.
- Case history records creation, status changes, follow-up changes, and notification attempts. Loan and Taawan histories show payments and reminder schedule/status.
- SMS, email, and WhatsApp providers receive contact details and the message text when a notification is dispatched. Case notices contain only a generic reminder and case reference, not the allegation or evidence details. Case records are allegations, not findings of guilt.
- Taawan records are separate from loans and support one-time or installment collection, payment history, and optional linkage to a fraud case. Case participants can be added with their CNIC; legal/Shariah guidance and the deciding Mufti's name are recorded as user-supplied notes, not generated advice.
- The report toolbar follows the selected tab. Excel reports contain the tab's records and payment/participant/history details; PDF reports open the browser print dialog, where “Save as PDF” creates a PDF. Excel import templates include `Loans`, `Cases`, and `Taawan` worksheets. The CSV template matches the currently selected tab.
- For historical imports, keep the template's English column headers unchanged and use one parent record per row. Excel imports accept values, not formulas. `paymentsJson` contains an array of `{ "amount": 100, "date": "YYYY-MM-DD", "note": "" }` entries. Cases use `relatedPeopleJson` and `historyJson` arrays; Taawan uses `caseNumber` to link to a case. Use the provided templates for the full column list and accepted values. Imports validate rows, add new records only, skip duplicate record IDs/case numbers, and report invalid rows; they never replace current records. Imported notification consent is disabled so importing old data cannot send messages. Re-enable notifications only after reviewing consent and contact details.
- Country and province/state fields use searchable global suggestions. When Pakistan is selected, province/territory, division, and district suggestions cascade in both loan and case forms; province names are available in Urdu and English. All location fields still accept free text for unlisted or newer boundaries. The Pakistan list uses `pakistan-address` 0.5.0 (MIT), data version 2026-11-02: 7 provinces/territories, 40 divisions, and 177 districts. Its maintainers combine government notifications and Pakistan Bureau of Statistics data with OCHA/WFP COD-AB and other cited sources; administrative boundaries can change. See the [dataset provenance](https://github.com/zhairAhmad/pakistan-address#data-coverage-v050).
- For WhatsApp, Twilio requires approved WhatsApp Business templates for scheduled messages outside the customer-service window. Configure a loan template with variables `{{1}}` name, `{{2}}` installment amount, `{{3}}` due date; a case template with `{{1}}` case reference; and a Taawan template with `{{1}}` name, `{{2}}` collection amount, `{{3}}` due date. Save each approved template SID in its matching Edge Function secret. Obtain explicit WhatsApp opt-in from each recipient.
- “Sent” in the history means the provider accepted the request; this version does not receive final carrier delivery/read receipts. Failed attempts are retried up to five times and recorded.

## Data, privacy, and limits

Cloud mode uses Supabase Auth and row-level security in the separate Recovery project. NIC/CNIC is optional, validated as 13 digits, and stored with personal details; these details are not included in reminder messages. Browser-only mode stores records in local storage on one device; it is not synchronized or encrypted, so do not enter real NIC or address details there. JSON backups include identity, address, and financial information—store them securely. Scheduled notifications cannot run until the Recovery Supabase project, Twilio/Resend senders, function secrets, and cron job are configured.

Do not store passwords, full card/bank credentials, identity documents, or unnecessary sensitive details. The app is for record-keeping and reminders, not legal advice, payment processing, or a determination that a reported person committed fraud.
