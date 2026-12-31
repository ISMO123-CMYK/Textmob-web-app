# Textmob age checks

The web and native Account Center components request a single-use ticket using the signed-in session. They capture and submit photos in place. Older clients are redirected to the Firebase camera page at https://textmob.web.app/verify-age, which calls the Render API. The user confirms their birth date and consent before the camera opens. This requires HTTPS and the existing Organisation account type.

## Render configuration

Set these secrets on the server only. Never put them in client builds or commit them.

- Keep LOUDA_CALL_SECRET configured for the existing signed login sessions.
- TEXTDB_B2_KEY_ID and TEXTDB_B2_APP_KEY must allow uploads, downloads, listing and deletion of versions under age-checks/v1/. FACES_B2_BUCKET defaults to TEXTDB_B2_BUCKET. Use a private bucket.
- Configure a Groq API key through the existing GROQ_API_KEY settings. GROQ_FACE_MODEL defaults to qwen/qwen3.8-27b and must support three images and JSON mode.

Use the default TextDB mode. The first insert creates age_checks. Each attempt with a model verdict has a unique id, user_id, photo_key, status, created_at and expires_at. Each submission stores three uncropped JPEGs directly in the private bucket. Birth dates are checked in memory. Neither the password nor birth date is sent to Groq.

## Review and operations

Sign in to /asilfcismail and open Faces. Search by name or account ID and filter passed or failed checks. Expand a submission to see its three photos. Hide photos clears the display. Delete all three photos removes the stored file versions after confirmation. The payment check uses the original submission time and remains valid for 24 hours, independent of photo deletion.

The new consent form sends review=until-deleted. Its photos are stored under age-checks/v1/review/ and the record has a null expires_at until a reviewer deletes them. Existing records and requests from older forms retain the original 24-hour expiry. Hourly cleanup removes expired records and orphan files. Do not apply an existing short bucket lifecycle policy to the review subdirectory. Monitor cleanup failures. Database snapshots may retain metadata. Groq handles submitted data under the configured provider terms.
