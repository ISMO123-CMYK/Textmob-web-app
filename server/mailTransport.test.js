const test = require('node:test');
const assert = require('node:assert/strict');
const { createMailTransport } = require('./mailTransport');
const { sendResetMail } = require('./resetMail');
const env = { SMTP_USER: 'sender@example.test', GMAIL_CLIENT_ID: 'client',
  GMAIL_CLIENT_SECRET: 'fixture', GMAIL_REFRESH_TOKEN: 'refresh' };
const message = { to: 'recipient@example.test', subject: 'Reset — Textmob', html: '<p>fixture</p>' };

test('Gmail HTTPS accepts reset and notification MIME with one OAuth refresh', async () => {
  let refreshes = 0, sends = 0;
  const transporter = createMailTransport(env, async (url, options) => {
    assert.equal(options.method, 'POST');
    if (url === 'https://oauth2.googleapis.com/token') {
      refreshes++;
      assert.equal(options.body.get('grant_type'), 'refresh_token');
      return Response.json({access_token:'fixture-token', expires_in:3600});
    }
    assert.equal(url, 'https://gmail.googleapis.com/gmail/v1/users/me/messages/send');
    assert.equal(options.headers.Authorization, 'Bearer fixture-token');
    const mime = Buffer.from(JSON.parse(options.body).raw, 'base64url').toString();
    assert.match(mime, /To: recipient@example.test/);
    assert.match(mime, /<p>fixture<\/p>/);
    sends++;
    return Response.json({id:'accepted'});
  });
  assert.equal(await sendResetMail({transporter, env}, message), true);
  await transporter.sendMail({...message, from:env.SMTP_USER, text:'fixture'});
  assert.deepEqual([refreshes, sends], [1, 2]);
});

test('OAuth rejection, Gmail rejection and missing message IDs fail closed', async () => {
  for (const status of [400, 403, 200]) {
    const transporter = createMailTransport(env, async url =>
      url.includes('oauth2') && status !== 400 ? Response.json({access_token:'test'}) : Response.json({}, {status}));
    assert.equal(await sendResetMail({transporter,env}, message), false);
  }
});

test('SMTP legacy transport has bounded connection time', () => {
  assert.equal(createMailTransport({SMTP_USER:env.SMTP_USER,SMTP_PASS:'fixture'}).options.connectionTimeout,8000);
});
