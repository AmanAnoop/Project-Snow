# Launch checklist: things only a person can do

Everything here needs a login to Google Cloud, Supabase, Vercel, Stripe or
Twilio, so it cannot be done from the code. Tick items off as they are done.
Kept current as work lands.

## 1. Sign-in (Google, email links)

**Status (2026-12-02):** Google sign-in is set up and working on the live
site. Done: Google Cloud project `touseos` (consent screen published, web
client created), Supabase Google provider enabled, Site URL set to
`https://touse-os.vercel.app`, redirect URLs added. Still to do from this
section: the email templates, "Confirm email", custom SMTP, and
`NEXT_PUBLIC_APP_URL` in Vercel. The values below are kept for reference.

Supabase project: `giwnjysprfizhspzfakz` (the one the live site points at).

### Google Cloud console (APIs & Services)

1. **OAuth consent screen**
   - User type: External. Publishing status: **In production** (while it says
     "Testing", only listed test users can sign in).
   - App name: TouseOS. Support email and developer contact: yours.
   - Authorized domains: `vercel.app` is not accepted here; add
     `supabase.co`. When the app moves to its own domain, add that domain.
   - Scopes: `openid`, `.../auth/userinfo.email`, `.../auth/userinfo.profile`.
     Nothing else, so no Google verification review is needed.
2. **Credentials, Create credentials, OAuth client ID**, type **Web application**
   - Authorized JavaScript origins:
     - `https://touse-os.vercel.app`
     - `http://localhost:3000`
   - Authorized redirect URIs (Google sends people back to Supabase, not to
     the app):
     - `https://giwnjysprfizhspzfakz.supabase.co/auth/v1/callback`
     - `http://127.0.0.1:54321/auth/v1/callback` (only for a local Supabase)
   - Copy the client ID and client secret.

### Supabase dashboard (Authentication)

- [ ] **Providers, Google**: enabled; paste the client ID and client secret.
      Leave "Skip nonce checks" off.
- [ ] **Providers, Apple**: leave disabled. The button is hidden unless
      `NEXT_PUBLIC_APPLE_SIGNIN_ENABLED=true` is set in Vercel.
- [ ] **Providers, Email**: "Confirm email" **on**.
- [ ] **URL Configuration, Site URL**: `https://touse-os.vercel.app`
- [ ] **URL Configuration, Redirect URLs** (add each line):
  - `https://touse-os.vercel.app/auth/callback`
  - `https://touse-os.vercel.app/auth/callback?next=*`
  - `https://touse-os.vercel.app/auth/confirm`
  - `https://touse-os.vercel.app/**`
  - `http://localhost:3000/**`
  - `https://touse-os-*-amananoops-projects.vercel.app/**` (preview links;
    optional, lets Google sign-in work on a PR preview)
- [ ] **Email Templates**: change the link in each template so the email
      works on any device (the default only works in the browser that
      started the sign-up):
  - Confirm signup:
    `{{ .SiteURL }}/auth/confirm?token_hash={{ .TokenHash }}&type=signup&next=/onboarding`
  - Reset password:
    `{{ .SiteURL }}/auth/confirm?token_hash={{ .TokenHash }}&type=recovery&next=/reset-password`
  - Change email address:
    `{{ .SiteURL }}/auth/confirm?token_hash={{ .TokenHash }}&type=email_change&next=/account`
  - Magic link (unused today, set anyway):
    `{{ .SiteURL }}/auth/confirm?token_hash={{ .TokenHash }}&type=magiclink`
- [ ] **SMTP Settings**: set a custom SMTP sender (Resend works). The
      built-in sender is limited to a few emails an hour and is not meant for
      real users.

### Vercel (Project, Settings, Environment Variables, Production)

- [ ] `NEXT_PUBLIC_APP_URL` = `https://touse-os.vercel.app` (not set today;
      invite emails and texts link to `localhost` without it). Redeploy after.
- [ ] Do **not** set `NEXT_PUBLIC_APPLE_SIGNIN_ENABLED`.

### Local development

- `.env.local`: `NEXT_PUBLIC_APP_URL=http://localhost:3000`
- Email and password sign-in work against the local Supabase as is.
- Google against a local Supabase needs a `supabase/config.toml` (the repo
  has none) with `[auth.external.google] enabled = true`, the client ID and
  secret, and `site_url = "http://localhost:3000"`. Simpler: point
  `.env.local` at a staging Supabase project that has Google switched on.

## 2. Database and secrets (from earlier work, still open)

- [ ] Apply migrations `064` to `073` to the production database, in order.
      (`063` is already applied: the live invite screen shows its link format.)
      - `070` scheduled messages cannot be sent twice
      - `071` GreekMatch locked in the database; organization creation fixed
      - `072` daily text limit per organization
      - `073` daily AI request limit per person
- [ ] Vercel: set `CRON_SECRET` (scheduled jobs return 401 without it).
- [ ] Vercel: set `PLATFORM_SECRETS_KEY`, then re-save the keys in the
      platform admin panel.
- [ ] Rotate the Supabase service-role and secret keys (do this after the
      step above).
- [ ] Stripe dashboard: add `checkout.session.async_payment_succeeded`,
      `checkout.session.async_payment_failed` and `charge.dispute.created`
      to the webhook endpoint.
- [ ] Vercel (optional): `SMS_DAILY_LIMIT_PER_ORG` to change the daily text
      allowance per organization (default 1000).
- [ ] Vercel (optional): `AI_DAILY_LIMIT_PER_USER` to change how many AI
      requests one person may make per day (default 50).
- [ ] Vercel (only if university admins are used): `UNIVERSITY_ADMIN_CAMPUSES`
      must list the campuses; an empty list now shows no organizations.
- [ ] GitHub repository visibility. While Vercel is on the free plan the
      repository has to stay public: when it was made private, Vercel
      refused to deploy commits from anyone but the Vercel account owner.
      To make it private, first either upgrade Vercel to Pro and add the
      other committers, or create a Deploy Hook (Vercel, Settings, Git) and
      store it as the GitHub secret `VERCEL_DEPLOY_HOOK`.
