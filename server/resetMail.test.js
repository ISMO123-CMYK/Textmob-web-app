const test = require('node:test');
const assert = require('node:assert/strict');
const { sendResetMail } = require('./resetMail');
const env = { SMTP_USER: 'sender@example.test', SMTP_PASS: 'fixture', RESEND_API_KEY: 'unused' };
const message = { to: 'recipient@example.test', subject: 'Reset', html: 'fixture' };

test('password change confirmation uses only the login alert SMTP transporter', async () => {
  const sent = [];
  const transporter = { sendMail: async mail => {
    sent.push(mail);
    return { accepted: [mail.to] };
  } };
  assert.equal(await sendResetMail({ env, transporter }, message), true);
  assert.deepEqual(sent, [{ ...message, from: { name: 'Textmob', address: env.SMTP_USER } }]);
});

test('a rejected address, offline SMTP or absent configuration is not success', async () => {
  const transporter = { sendMail: async () => ({ accepted: [] }) };
  assert.equal(await sendResetMail({ env, transporter }, message), false);
  transporter.sendMail = async () => { throw new Error('offline'); };
  assert.equal(await sendResetMail({ env, transporter }, message), false);
  assert.equal(await sendResetMail({ env: {} }, message), false);
});
