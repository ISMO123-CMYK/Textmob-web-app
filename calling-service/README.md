# Louda calling

Louda uses this service for one-to-one voice and video signaling. WebRTC sends media directly when possible and uses a TURN relay when the network requires one. The service forwards call setup and ICE messages, tracks the call outcome, and asks the Textmob API to save the log in the conversation.

## Deploy on Render

1. Deploy the updated Textmob API first. Set `LOUDA_CALL_SECRET` on Textmob to a new random secret of at least 32 characters. Textmob uses its existing Louda database configuration and `LOUDA_BACKEND_URL` to find accounts and send call logs through the existing chat protocol.
2. Create a Render Web Service from the Textmob repository. Use root directory `calling-service`, build command `npm ci`, start command `npm start` and health check path `/healthz`. Run one instance because the active calls are held in memory. An always-on instance avoids a cold start when placing a call.
3. Set `LOUDA_CALL_SECRET` to the same value on the calling service. Set `TEXTMOB_API_URL` to the Textmob API origin for call sessions, call logs and push alerts, and `CALL_ORIGINS` to the comma-separated HTTPS origins that host your web client, such as `https://textmob.web.app`.
4. For calls across restrictive networks, set `TURN_URLS` and `TURN_SHARED_SECRET` to the details from a coturn deployment that supports time-limited REST credentials. Include both UDP and TCP, and preferably a TLS endpoint on port 443. `STUN_URL` is optional. Render hosts the HTTPS signaling service. Deploy the TURN relay separately where UDP and TURN ports can be exposed.
5. Build the web client with `VITE_LOUDA_CALL_URL=https://YOUR-SERVICE.onrender.com`. Build Android and iOS with `EXPO_PUBLIC_LOUDA_CALL_URL` set to the same URL. Native builds must include `react-native-webrtc`. Open **Calls** while signed in to Textmob. Sessions created before the calling update may need one regular Textmob sign-in. Active app sessions ring immediately. Signed, expiring notifications let Android and iOS users with notifications enabled open, answer or decline an incoming call. The app opens in the foreground before accessing the microphone or camera.

Call logs are normal direct messages using a versioned bracketed header. The calling service generates the log ID and retries transient failures. Textmob notification previews strip status reply headers. Any notifications generated independently by the existing Louda backend use its existing preview formatting.

## Verify after deployment

Open the Calls screen on two separate accounts, confirm each password, and test voice and video calls in both directions. Test missed calls, decline, end, mute and camera controls. Test Wi-Fi to mobile data and a restricted network that forces TURN relay. Test Answer and Decline from a backgrounded app and from a cold start on physical devices. Check that call outcomes appear in both conversations and that status reply notification previews show only the reply text.

Run signaling tests locally with `npm test`.
