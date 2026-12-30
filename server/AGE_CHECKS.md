# Textmob age checks

Both Account Center clients open https://asilfcismail.onrender.com/verify-age in the browser. A signed login authorizes a single-use ticket in the URL fragment. The user confirms their birth date and consent before the camera opens. This requires HTTPS and the existing Organisation account type.

## Render configuration

Set these secrets on the server only. Never put them in client builds or commit them.

- Keep LOUDA_CALL_SECRET configured for the existing signed login sessions.
- TEXTDB_B2_KEY_ID and TEXTDB_B2_APP_KEY must allow uploads, downloads, listing and deletion of versions under age-checks/v1/. FACES_B2_BUCKET defaults to TEXTDB_B2_BUCKET. Use a private bucket.
- Configure a Groq API key through the existing GROQ_API_KEY settings. GROQ_FACE_MODEL defaults to qwen/qwen3.8-27b and must support three images and JSON mode.

Use the default TextDB mode. The first insert creates age_checks. Each attempt with a model verdict has a unique id, user_id, photo_key, status, created_at and expires_at. Each submission stores three uncropped JPEGs directly in the private bucket. Birth dates are checked in memory. Neither the password nor birth date is sent to Groq.

## Review and operations

Sign in at /blackbaze-admin, then open /asilfcismail and choose Faces. Load submissions and expand a record. Hide photos clears the displayed images. Sign out in TextDB Admin when finished. Confirm payment separately before activating the badge. A successful check is valid for 24 hours. Reviews expire at the same time. The hourly cleanup removes expired records and B2 versions. Monitor cleanup failures and configure a bucket lifecycle fallback. Database snapshots may retain metadata. Groq handles submitted data under the configured provider terms.

A three-frame open–closed–open check and apparent age estimate can be fooled and can reject eligible users. They do not prove identity or date of birth. Before production rollout, assess provider retention, handling of minors, age accuracy, replay resistance and an appeal process. Sessions and rate limits are local to one server process.

Run the offline integration tests from the project root with node --test server/ageCheck.test.js server/ageCamera.test.js. The browser test uses the mobile package's Playwright dependency, a fake camera and headless Chromium. Set CHROMIUM_SHELL to a local headless shell executable if required.
