# Louda calling on Textmob

Deploy Textmob's main API and the web frontend. Voice and video signaling runs on the API's `/calls` Socket.IO namespace. Android and iOS use the same API origin and require a build containing WebRTC.

Open **Calls** after signing in normally. The API generates its own in-memory signing key at startup, so a server restart can require another normal sign-in. Run one API instance because active call state is process-local.

WebRTC uses direct media when possible. For restrictive networks, optionally configure `TURN_URLS` and `TURN_SHARED_SECRET` on the Textmob API using a compatible TURN provider. Include TCP and UDP relay URLs. `STUN_URL` is optional.

Run the signaling tests from this directory with `npm ci && npm test`. Test voice, video, minimized calls, and notification actions across two accounts after deployment.
