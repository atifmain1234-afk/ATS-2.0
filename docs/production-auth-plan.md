# Production email verification and SMTP plan

Status: plan only. Nothing here has been switched on. The public demo at `/` does not depend on any of it.

## 1. What "email verified" means in this project

Supabase stores two timestamps on `auth.users`. Their meaning depends on the project's **Confirm email** setting:

| State | `email_confirmed_at` | `confirmation_sent_at` | Proof of mailbox control? |
|---|---|---|---|
| Confirm email **on**, link not yet clicked | null | set | No |
| Confirm email **on**, link clicked | set | set | **Yes** |
| Confirm email **off** (auto-confirm) | set at sign-up | **null** (no email is ever sent) | **No** |

`email_confirmed_at` alone therefore does not prove ownership. `accept_invite` for an email-restricted invitation requires **both** timestamps and a case-insensitive match with the account's current email. Evidence:

- Implementation: `supabase/migrations/20261207201139_invite_hardening.sql` (`accept_invite`, `invite_preview.email_verified`).
- Hosted observation (read-only): the one existing account, created while Confirm email was off, has `email_confirmed_at` set, `confirmation_sent_at` null and an identity with `email_verified: false`. It is correctly treated as unverified.
- Tests: `tests/db/rls.test.ts` (auto-confirmed and unconfirmed impostors are refused on a restricted invite; a verified owner of the address is accepted) and the 68-check hosted script.
- Upstream behaviour (GoTrue source, `internal/api/user.go`): for a signed-in, non-anonymous user, changing the email always waits for a link sent to the new address, even when auto-confirm is on, so a changed address is also proven by a link click.

Residual assumptions, stated plainly: this relies on Supabase writing `confirmation_sent_at` only when it actually sends a sign-up confirmation email, and on dashboard or admin-API edits being trusted (anyone with the service-role key can edit `auth.users` and could forge either field). Confirmation-email delivery itself is only as strong as the recipient's mailbox.

## 2. Accounts created while Confirm email was off

They keep `confirmation_sent_at = null` permanently, so switching Confirm email back on does **not** upgrade them: turning it on only affects new sign-ups, and re-sending a confirmation to an already-confirmed user is a no-op in GoTrue. They can still join organizations through unrestricted invitations and keep any membership already granted, but can never satisfy an email-restricted invitation.

Pre-hijacking risk: someone could have registered a victim's address while confirmation was off. When it is turned on the real owner of that address would be told the address is taken. Before real onboarding, list such accounts (read-only):

```sql
select id, email, created_at
from auth.users
where email_confirmed_at is not null and confirmation_sent_at is null;
```

For each one: delete the account if it is a test account (memberships cascade; do this from the dashboard so it is logged), or keep it only if you recognise the person, who can then be invited with an unrestricted link. Do not mass-delete without checking organization ownership first, because the last-owner guard will block deleting a sole owner, which is intended.

## 3. Switch-over checklist (do in this order)

1. Dashboard → Authentication → Sign In / Providers → Email: turn **Confirm email on**; set **Minimum password length 8**.
2. Configure **custom SMTP** (Authentication → Emails → SMTP settings): a transactional provider on a domain you own, with SPF, DKIM and DMARC published and a dedicated sender such as `no-reply@<your-domain>`. Supabase's built-in sender is for testing only and is heavily rate-limited. Keep the SMTP password in the dashboard only, never in the repo or chat.
3. Confirm-signup template link: `{{ .SiteURL }}/auth/confirm?token_hash={{ .TokenHash }}&type=email`.
4. URL configuration: Site URL `https://ats-2-0.vercel.app` (or the custom domain); redirect allow-list limited to that origin.
5. Run the section 2 query and clean up.
6. Verify with one real new sign-up: the account must show `confirmation_sent_at` set, `email_confirmed_at` null until the link is clicked, and an email-restricted invite must be refused before the click and accepted after.
7. Optional hardening: enable leaked-password protection (needs the Pro plan) and CAPTCHA on sign-up.

## 4. Passwords

Supabase Auth hashes passwords itself; the database only ever sees a hash, so Postgres **cannot** enforce a password rule. The rule that applies to every path (including direct calls to the Auth API that bypass our form) is the dashboard's *Minimum password length*. The app form separately requires 8 to 72 characters. Keep both at 8; the dashboard value could not be read from the sandbox and must be confirmed in the dashboard.

## 5. Demo independence

`/` and `/api/*` demo analysis never require a session: only `/orgs` and `/invite` are protected (`lib/auth/routes.ts`, tested), the proxy treats an unreachable Auth service as "signed out" for protected pages only, and with no Supabase environment variables the whole site runs as the demo. Judges never need an account.
