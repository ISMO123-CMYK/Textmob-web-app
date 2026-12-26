const nodemailer = require('nodemailer');

function createMailTransport(env = process.env, request = globalThis.fetch) {
  const { SMTP_USER: user, SMTP_PASS: pass, GMAIL_CLIENT_ID: clientId,
    GMAIL_CLIENT_SECRET: clientSecret, GMAIL_REFRESH_TOKEN: refreshToken } = env;
  if (!refreshToken && !clientId && !clientSecret) {
    return nodemailer.createTransport({
      service: 'gmail', port: 465, secure: true, auth: { user, pass },
      connectionTimeout: 8000, greetingTimeout: 6000, socketTimeout: 12000,
    });
  }

  // Let Nodemailer generate MIME (including Unicode subjects and multipart recaps).
  const composer = nodemailer.createTransport({ streamTransport: true, buffer: true, newline: 'windows' });
  let token, expires = 0, refreshing;
  function failure(code) {
    return Object.assign(new Error(code), { code });
  }
  async function post(url, headers, body, stage) {
    try {
      const response = await request(url, {
        method: 'POST', headers, body, signal: AbortSignal.timeout(10000), redirect: 'error',
      });
      if (!response.ok) throw failure(stage + '_' + response.status);
      return await response.json();
    } catch (error) {
      if (error.code?.toString().startsWith(stage + '_')) throw error;
      throw failure(stage + '_UNAVAILABLE');
    }
  }
  async function refresh() {
    if (!user || !clientId || !clientSecret || !refreshToken) throw failure('GMAIL_CONFIG_INCOMPLETE');
    const data = await post('https://oauth2.googleapis.com/token',
      { 'Content-Type': 'application/x-www-form-urlencoded' },
      new URLSearchParams({ client_id: clientId, client_secret: clientSecret,
        refresh_token: refreshToken, grant_type: 'refresh_token' }), 'GMAIL_AUTH');
    if (!data.access_token) throw failure('GMAIL_AUTH_MISSING_TOKEN');
    token = data.access_token;
    expires = Date.now() + (Number(data.expires_in) - 60) * 1000;
    return token;
  }
  async function accessToken() {
    if (token && Date.now() < expires) return token;
    if (!refreshing) refreshing = refresh().finally(() => { refreshing = null; });
    return refreshing;
  }
  return {
    verify: async () => Boolean(await accessToken()),
    async sendMail(message) {
      const mail = await composer.sendMail(message);
      const bearer = await accessToken();
      const result = await post('https://gmail.googleapis.com/gmail/v1/users/me/messages/send',
        { Authorization: 'Bearer ' + bearer, 'Content-Type': 'application/json' },
        JSON.stringify({ raw: mail.message.toString('base64url') }), 'GMAIL_SEND')
        .catch(error => {
          if (error.code === 'GMAIL_SEND_401' && bearer === token) expires = 0;
          throw error;
        });
      if (!result.id) throw failure('GMAIL_SEND_UNCONFIRMED');
      return { accepted: mail.envelope.to, messageId: result.id };
    },
  };
}
module.exports = { createMailTransport };
