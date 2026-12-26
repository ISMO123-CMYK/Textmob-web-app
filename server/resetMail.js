// Never log the recipient, code, HTML, or a provider's raw response.
async function sendResetMail({ resend, transporter, env = process.env }, message) {
  if (!message.to || /[,;<>\s]/.test(message.to)) return false;
  if (resend) {
    try {
      const result = await resend.emails.send({
        ...message, from: env.RESEND_FROM || 'onboarding@resend.dev',
      });
      if (!result?.error && result?.data?.id) return true;
      console.warn('[reset-mail] Resend rejected message', result?.error?.name || 'missing_id');
    } catch {
      console.warn('[reset-mail] Resend request failed');
    }
  }
  if (!env.SMTP_USER || !env.SMTP_PASS) return false;
  try {
    const result = await transporter.sendMail({ ...message, from: { name: 'Textmob', address: env.SMTP_USER } });
    return result.accepted?.includes(message.to) === true;
  } catch {
    console.warn('[reset-mail] SMTP request failed');
    return false;
  }
}

module.exports = { sendResetMail };
