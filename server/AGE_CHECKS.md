# Textmob account verification

Account Center has three steps. Verify the login email, submit face photos for manual review, then pay after approval. Existing badges and sign-in sessions stay active. The Edit Profile screen can also verify an email independently.

## Code delivery

Set BREVO_API_KEY and BREVO_SENDER_EMAIL on the Render API service. The sender must be active in Brevo. Never put these variables in Firebase, Expo, source control or browser code. The server uses Brevo for six-digit email verification codes and four-digit password recovery codes. Other messages, including password-change confirmations, stay on SMTP.

Codes expire in 15 minutes and are held in memory on one API process. Request a fresh code after a restart. TextDB stores the confirmed account and address in email_verifications. Switching login addresses requires confirmation of the current address before verification can continue.

## Face review

The web and native Account Center components request a single-use ticket using the signed-in session. They capture and submit photos in place. Older clients are redirected to the Firebase camera page at https://textmob.web.app/verify-age, which calls the Render API. The user enters a birth date, then starts a scan that automatically submits three uncropped JPEGs. There is no photo preview. This requires HTTPS and the existing Organisation account type.

## Render configuration

Set these secrets on the server only. Never put them in client builds or commit them.

- Keep LOUDA_CALL_SECRET configured for the existing signed login sessions.
- TEXTDB_B2_KEY_ID and TEXTDB_B2_APP_KEY must allow uploads, downloads, listing and deletion of versions under age-checks/v1/. FACES_B2_BUCKET defaults to TEXTDB_B2_BUCKET. Use a private bucket.

## Review and payment

Photos go directly to private storage. No AI service receives them. The API records a pending submission and withholds the payment link. Sign in to /asilfcismail, open Faces, filter by Pending, and expand the submission. Check that the three images show the same person with eyes open, closed and open again. Approve only if the age requirement is met. Otherwise decline. Each decision sends an account notification.

Only a manual approval opens the 24-hour payment window. Account Center reads /api/age/status for the signed-in account. Confirm payment separately before activating the badge. Deleting photos after review leaves the eligibility deadline intact.

Photos under age-checks/v1/review/ remain until a reviewer deletes them. Older uploads outside this directory expire after 24 hours. The cleanup task runs hourly. Database snapshots may retain metadata.

Run node --test server/ageCheck.test.js server/ageCamera.test.js with CHROMIUM_SHELL pointing to Chromium if necessary.
