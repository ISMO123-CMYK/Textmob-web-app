const test = require('node:test');
const assert = require('node:assert/strict');
const { sendResetMail } = require('./resetMail');

const message = { to: 'recipient@example.test', subject: 'Reset', html: 'fixture' };
function fixture(result) {
  const smtp = [];
  const resend = { emails: { send: async () => result } };
  const env = { SMTP_USER: 'sender@example.test', SMTP_PASS: 'fixture' };
  const transporter = { sendMail: async mail => {
    smtp.push(mail);
    return { accepted: [mail.to] };
  } };
  return { resend, env, transporter, smtp };
}

test('provider acceptance sends only one message', async () => {
  const deps = fixture({ data: { id: 'mail-id' }, error: null });
  assert.equal(await sendResetMail(deps, message), true);
  assert.equal(deps.smtp.length, 0);
});

test('provider rejection uses SMTP for the same recipient and code', async () => {
  const deps = fixture({ data: null, error: { name: 'validation_error' } });
  assert.equal(await sendResetMail(deps, message), true);
  assert.equal(deps.smtp.length, 1);
  assert.equal(deps.smtp[0].to, message.to);
  assert.equal(deps.smtp[0].html, message.html);
});

test('no false success when both providers fail or credentials are missing', async () => {
  const deps = fixture({});
  deps.transporter.sendMail = async () => ({ accepted: [] });
  assert.equal(await sendResetMail(deps, message), false);
  deps.resend.emails.send = async () => { throw new Error('offline'); };
  deps.transporter.sendMail = async () => { throw new Error('offline'); };
  assert.equal(await sendResetMail(deps, message), false);
  assert.equal(await sendResetMail({ env: {} }, message), false);
});
