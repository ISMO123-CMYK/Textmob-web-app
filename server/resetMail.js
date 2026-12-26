// Use the same transporter as login alerts, but await acceptance before
// saving a reset code. Never log the address, message, or credentials.
async function sendResetMail({ transporter, env = process.env }, message) {
  if (!env.SMTP_USER || (!env.SMTP_PASS && !env.GMAIL_REFRESH_TOKEN) || !message.to || /[,;<>\s]/.test(message.to)) return false;
  try {
    const result = await transporter.sendMail({
      ...message, from: { name: 'Textmob', address: env.SMTP_USER },
    });
    return result.accepted?.includes(message.to) === true;
  } catch (error) {
    console.warn('[reset-mail] delivery request failed', error?.code || 'unknown');
    return false;
  }
}

module.exports = { sendResetMail };
