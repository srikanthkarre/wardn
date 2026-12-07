# Wardn setup

## 1. Create a free Supabase project

1. Sign up at https://supabase.com (the Free plan is enough to start) and create a project. Pick the region closest to your hostels (for India: Mumbai, `ap-south-1`).
2. In **Project Settings > API**, copy the **Project URL** and the **Publishable key**.
3. In **Authentication > Sign In / Providers > Email**, turn **Confirm email** off while developing (the free built-in mailer only sends a few emails per hour). Turn it back on, with your own SMTP, before launch.

## 2. Create the database

Either paste each file in `supabase/migrations/` (in name order) into **SQL Editor > New query** and run it, or use the CLI:

```bash
npx supabase login
npx supabase link --project-ref <your-project-ref>
npx supabase db push --remote
```

## 3. Point the app at it

```bash
cp .env.example .env.local   # then fill in the two values
npm install
npx expo start               # press i (iOS), a (Android) or w (web)
```

Sign up, create your first hostel, and you land on the dashboard.

## 4. Google Drive sync (optional)

Owners can link a Google account in **Settings > Google Drive**. Wardn then keeps, in that Drive:

```
Wardn/
  <hostel>/
    Residents/<name – room/bed – id>/   ID-proof photos (kept only in Drive)
    Sheets/<hostel> – Residents & stats  tabs: Residents, Monthly stats
```

Wardn asks only for the `drive.file` permission, so it can see the files it creates and nothing else.

### Google Cloud (once)

1. At https://console.cloud.google.com create a project, then under **APIs & Services > Library** enable the **Google Drive API** and the **Google Sheets API**.
2. **OAuth consent screen**: External; app name, support email; add the scopes `openid`, `email` and `.../auth/drive.file`. Then **Publish app** (In production). In Testing mode Google signs the account out after 7 days. `drive.file` is a non-sensitive scope, so no Google review is needed.
3. **Credentials > Create credentials > OAuth client ID**: type **Web application**, authorized redirect URI
   `https://<your-project-ref>.supabase.co/functions/v1/google-auth/callback`.

### Supabase

```bash
npx supabase db push --remote         # adds the Drive tables, triggers and the sync job helpers
npx supabase secrets set \
  GOOGLE_CLIENT_ID=<client id> \
  GOOGLE_CLIENT_SECRET=<client secret> \
  STATE_SECRET=$(openssl rand -hex 32)
# Only if the web app is served from somewhere other than localhost:
# npx supabase secrets set ALLOWED_WEB_ORIGINS=https://app.example.com
npx supabase functions deploy google-auth --no-verify-jwt
npx supabase functions deploy drive-sync --no-verify-jwt
npx supabase functions deploy drive-files --no-verify-jwt
```

The functions check the caller themselves (`--no-verify-jwt` is needed because Google's redirect carries no Supabase token). The first successful connect schedules a `pg_cron` job (`wardn-drive-sync`) that syncs changed hostels within about a minute, and every hostel at least once a day.

To check the functions' types: `cd supabase/functions && npx deno check --config deno.json */index.ts`.

## How tenancy works

- `organizations` (the customer) own `hostels`. A user's access is a row in `memberships` (hostel + role).
- Every business table has `hostel_id`, and Row Level Security only returns rows for hostels you are a member of. Roles: owner, manager, accountant, mess_staff, resident, guardian.
- `create_hostel()` is the only way to create a hostel; it makes the caller the owner.
- `allocations` stops double-booking a bed for overlapping dates, and `bed_availability(hostel, date)` lists free and occupied beds for any day.
