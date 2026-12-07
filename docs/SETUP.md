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
npx supabase db push
```

## 3. Point the app at it

```bash
cp .env.example .env.local   # then fill in the two values
npm install
npx expo start               # press i (iOS), a (Android) or w (web)
```

Sign up, create your first hostel, and you land on the dashboard.

## How tenancy works

- `organizations` (the customer) own `hostels`. A user's access is a row in `memberships` (hostel + role).
- Every business table has `hostel_id`, and Row Level Security only returns rows for hostels you are a member of. Roles: owner, manager, accountant, mess_staff, resident, guardian.
- `create_hostel()` is the only way to create a hostel; it makes the caller the owner.
- `allocations` stops double-booking a bed for overlapping dates, and `bed_availability(hostel, date)` lists free and occupied beds for any day.
