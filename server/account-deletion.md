# Textmob account deletion

Public link — https://textmob.web.app/delete

The Android and iOS Account Center link opens this public page. The client sends an exact username, current password and explicit confirmation to the production API over HTTPS. The server reauthenticates the request. It never relies on the browser's currentUser value or asks for an email code.

## Deployment

1. On the primary TextDB host, use the existing private Backblaze bucket with upload, read, list and file-version deletion rights. The legacy Supabase-only mode and local storage do not accept requests. Protect the bucket against public reads and prevent lifecycle rules from removing account-recovery/v1 objects before the worker processes them.
2. Generate a separate 32-byte key with `openssl rand -base64 32` in a secure administrator environment. Set it as the secret `ACCOUNT_BACKUP_KEY_BASE64` on the primary server. Keep a protected backup outside the bucket. Never commit the key or send it to a browser. Changing or losing the key while requests are pending prevents processing.
3. Deploy server.js and the server directory on the existing API host. Keep one primary writer running. Watch for [deletion] warnings. The form returns an unavailable message and support contact if storage or key configuration is missing.
4. From client, install dependencies, build with `npm run build` and deploy with `firebase deploy --only hosting --project chatme-17fbc` using the authorised Firebase account. The hosting site is textmob. Deploy the web page before releasing the mobile link.

## Operating the service

The users row holds the request ID, deadline and disabled status. The matching AES-256-GCM recovery object holds a profile snapshot and scoped TextDB rows. Media references are included, not duplicate binaries. In the recovery window, support must verify ownership before re-enabling the same account via the existing administrative status control. Re-enabling clears the request. Never manually change a disabled user's identity or reuse their username during this window.

The worker checks on startup and every 15 minutes. It authenticates each expired archive and checks the account ID, username, deadline, request ID and disabled state before deleting scoped data. Cancelled requests expire without deleting live rows. Investigate retry alerts and restore access to the original key or storage as needed. After an infrastructure restore, reconcile outstanding deletions before returning the restored database to service.

This is not global erasure across other services. Louda, nested copies in other users' data, external media without reliable ownership IDs, historical database snapshots and object versions need separate retention and removal processes. Handle requests for these through support. Cloudinary removal by known media ID is best effort. The current credential store still needs migration to password hashes. Review these limitations and the legal notices before publication.
