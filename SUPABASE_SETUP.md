# Hood Citizens — Supabase Setup

Follow these steps once to bring the GTD WL backend online. No secrets are
stored in the repo — you supply the URL and publishable key as environment
variables at the end.

---

## A. Create a Supabase project

1. Go to <https://supabase.com/dashboard> → **New project**.
2. Pick a name, a strong database password, and a region close to your users.
3. Wait for provisioning to finish.

## B. Get the Project URL and Publishable (anon) key

1. Dashboard → **Project Settings → API**.
2. Copy **Project URL** → this is `NEXT_PUBLIC_SUPABASE_URL`.
3. Copy the **publishable / anon** public key → this is
   `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`.
   - Newer projects label it "Publishable key" (`sb_publishable_...`).
   - Older projects label it "anon public" (a JWT). Either works; the app also
     accepts `NEXT_PUBLIC_SUPABASE_ANON_KEY` as a fallback name.

> ⚠️ Never copy the **service_role** / **secret** key. It must never appear in
> the frontend, in `.env` files that get committed, or in the browser bundle.

## C. Run the migration

1. Dashboard → **SQL Editor → New query**.
2. Paste the full contents of
   `supabase/migrations/20260714_hood_citizens_gtd_system.sql`.
3. Click **Run**. It creates all tables, RLS policies, and RPC functions.

## D. Create the admin auth user

1. Dashboard → **Authentication → Users → Add user → Create new user**.
2. Email: `admin@example.com`
3. Password: choose a strong password (you set this yourself — it is never
   stored in the code).
4. Enable **Auto Confirm User**.
5. Create the user.

## E. Promote the user to admin

1. Dashboard → **SQL Editor → New query**.
2. Paste the full contents of `supabase/admin-bootstrap.sql`.
3. Click **Run**. It finds the user by email and inserts them into
   `public.admin_users`. If the user does not exist yet, it raises a clear
   error instead of failing silently.

## F. Authentication URL configuration

Dashboard → **Authentication → URL Configuration**:

- **Site URL:** `https://hoodcitizens.xyz`
- **Redirect URLs** (add each):
  - `https://hoodcitizens.xyz/admin`
  - `https://hoodcitizens.xyz/admin/login`
  - `http://localhost:3000/admin`
  - `http://localhost:3000/admin/login`

> This is a **Next.js** project — the dev server runs on **port 3000**
> (`npm run dev`), not 5173. Adjust if you changed the port.

## G. Vercel environment variables

Vercel → **Project → Settings → Environment Variables**. Add to
**Production, Preview, and Development**:

| Name                                   | Value                        |
| -------------------------------------- | ---------------------------- |
| `NEXT_PUBLIC_SUPABASE_URL`             | your Project URL             |
| `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` | your publishable / anon key  |

Locally, copy `.env.example` to `.env.local` and fill in the same two values.
`.env.local` is git-ignored.

## H. Redeploy

New environment variables do not apply to old deployments. Trigger a fresh
production deploy:

```bash
npx vercel --prod
```

(or push to the branch Vercel builds from).

## I. First login test

1. Visit <https://hoodcitizens.xyz/admin/login>.
2. Sign in with `admin@example.com` and the password from step D.
3. You should land on `/admin`. Any non-admin account is signed out with an
   "not authorized" message.

## J. Go live

In the admin panel → **Site Controls**:

- Turn **Applications Open** on when you want the public GTD WL form to accept
  submissions.
- Turn **Wallet Checker Live** on when results are announced, so wallets can
  look up their status.

Both start **off** so nothing is exposed before you are ready.
