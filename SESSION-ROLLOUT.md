# Textmob sign-in and activity rollout

Deploy the API, web build and updated mobile client together. Keep LOUDA_CALL_SECRET unchanged. At startup, an active account with a valid signed login can exchange it once, preserving its expiry. An active account with a remembered password can sign in automatically. Devices with only a username or cleared credentials must sign in once. Older clients cannot use protected operations.

## Before deployment

1. Back up the current database and confirm TextDB can restore its data. Keep the B2 credentials and bucket configured on ephemeral hosts. A process restart with the same database preserves sessions. A replacement host needs the snapshots and outbox, including revocations. Unreplicated writes can be lost on abrupt disk loss.
2. Set three independent, high-entropy server secrets. Use a password manager or generate each with `openssl rand -hex 32`. Never add them to the mobile or Vite build.
   - `TEXTMOB_PASSWORD_KEY` protects new passwords, changes, resets and gradual conversion of legacy credentials on successful login. Store a backup securely. Losing or replacing this key makes protected passwords unreadable. Password writes require it.
   - `TEXTDB_ADMIN_PASSWORD` gates the dashboard and database console. The old shared PIN was exposed in source and should be retired. There is no default.
   - `TEXTDB_ADMIN_SECRET` signs 12-hour admin sessions. Keep it stable for restart persistence. Rotate this secret to revoke all admin sessions.
3. The default TextDB setup creates the new tables. For legacy Supabase storage only, run [the SQL migration](server/migrations/sessions.sql) in the primary database and use server-side service credentials. The existing TextDB admin console and its sign-in endpoint require TextDB mode.
4. Web deployments use HTTPS and a Secure, HttpOnly, partitioned cookie. The existing Firebase hosts are included. Add any other trusted origins to `WEB_ORIGINS` as comma-separated origins without trailing slashes. Browsers that disallow the cookie cannot sign in. Keep the API and web app on the same site where feasible.
5. Run the smoke checks below on staging before production. Confirm that moderator handles belong to the intended accounts. Review the privacy disclosure for app-open telemetry and the 90-day retention period.

## What to verify

- Sign in on web and native, restart the API, reload and check `/api/session`. Sessions expire after 30 days. Sign out and verify a subsequent private request returns 401. Password changes, resets and disabling an account revoke its sessions.
- Confirm a different account cannot read viewers, change a profile or withdraw another user's balance. Test own post deletion and moderation by IBG, ismailg and textmobofficial.
- Open `/asilfcismail` in a private window. Sign in and filter App activity by platform, time and username. Mobile browsers count as web. Platforms are client-reported. Signed-out opens are anonymous. Offline opens and launches before deployment cannot be recovered.
- Passwords remain visible to authorized administrators by request. Reversible encryption offers less protection than one-way password hashing. Existing unconverted records and older backups may still contain plaintext. Restrict database, backup and admin access accordingly.
- Test the Android/iOS build on a device with camera, push notifications and WebRTC. Browser simulation cannot validate native permissions or background behavior.

## Automated checks

Run `CHROMIUM_SHELL=/path/to/chromium node --test server/*.test.js` after installing dependencies. In `client` run `npm run build`. In `mobile` run `node --test tests/native-flows.cjs`, `bunx tsc --noEmit`, `bunx expo-doctor` and `bunx expo export --platform web`. Serve the SPA on localhost port 3000, then run `node tests/mobile-web.cjs` and `QUICK_SEARCH=1 node tests/mobile-web.cjs` with Playwright Chromium and WebKit available.
