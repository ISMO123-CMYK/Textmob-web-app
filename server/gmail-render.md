# Textmob mail on Render

[Render Free blocks SMTP ports](https://render.com/docs/free). Use Gmail over HTTPS for reset codes, login alerts and recaps. Google OAuth authorization is separate from Gmail access in chat.

1. In the sender's [Google Cloud project](https://console.cloud.google.com/apis/library/gmail.googleapis.com), enable the Gmail API. Configure Google Auth Platform branding and audience. During testing, add the sending Gmail account as a test user.
2. Create a Web application OAuth client under [Clients](https://console.cloud.google.com/auth/clients). Add `https://developers.google.com/oauthplayground` as an authorized redirect URI.
3. Open [Google OAuth Playground](https://developers.google.com/oauthplayground). In settings, enable **Use your own OAuth credentials**, enter the client ID and secret, and select offline access. Request only `https://www.googleapis.com/auth/gmail.send`. Authorize as the Textmob sender. Exchange the authorization code for tokens.
4. In Render, open the **asilfcismail** service and choose **Environment**. Set `SMTP_USER` to the authorized sender address. Set `GMAIL_CLIENT_ID`, `GMAIL_CLIENT_SECRET` and `GMAIL_REFRESH_TOKEN` using the client and the returned refresh token. Keep secrets in Render. Save and deploy. Remove the Playground redirect after setup.
5. Check service logs for Mailer ready. This confirms token acquisition only. Test a reset and confirm arrival. GMAIL_AUTH_400 usually means the grant or client credentials need checking. For GMAIL_SEND_403 check the API and scope. Never share a reset code in logs or chat.

Google external OAuth apps in Testing generally issue seven-day refresh tokens for this scope. Before production, configure the appropriate publishing status and complete Google verification if required, then authorize again.

When none of the three GMAIL_* settings are present, the server uses SMTP_USER and SMTP_PASS over port 465. This requires a host with SMTP access. No Resend settings are needed.
