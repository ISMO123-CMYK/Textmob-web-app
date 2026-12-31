// Password-change confirmations stay on the existing activity SMTP transport.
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
