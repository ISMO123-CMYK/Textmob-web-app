const {randomInt} = require('node:crypto');

const validEmail = value => typeof value === 'string' && value.length <= 254 &&
  /^[^@,;<>\s]+@[^@,;<>\s]+\.[^@,;<>\s]+$/.test(value);
const masked = email => email.slice(0,1) + '•••@' + email.split('@')[1];

function message(purpose, code) {
  const recovery = purpose === 'recovery';
  if ((!recovery && purpose !== 'verification') || !(recovery ? /^\d{4}$/ : /^\d{6}$/).test(code))
    throw Error('Invalid code format');
  const title = recovery ? 'Reset your password' : 'Verify your email';
  const intro = recovery ? 'Enter this code in Textmob to choose a new password.' :
    'Enter this code in Account Center to confirm your email address.';
  const footer = 'This code expires in 15 minutes. Never share it with anyone.';
  const ignore = 'If you didn’t request this code, you can ignore this email.';
  return {
    subject: title + ' · Textmob',
    textContent: [title,intro,code,footer,ignore].join('\n\n'),
    htmlContent: `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head>
<body style="margin:0;background:#f3f6fc;font-family:Arial,Helvetica,sans-serif;color:#101828">
<table role="presentation" width="100%" cellspacing="0" cellpadding="0"><tr><td align="center" style="padding:32px 14px">
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:480px;background:#fff;border:1px solid #e4e9f2;border-radius:20px">
<tr><td style="padding:30px 28px 24px">
<div style="color:#2b3ee8;font-size:23px;font-weight:800;letter-spacing:-1px">Textmob</div>
<h1 style="margin:30px 0 10px;font-size:25px;letter-spacing:-.6px">${title}</h1>
<p style="margin:0;color:#475467;font-size:15px;line-height:23px">${intro}</p>
<div dir="ltr" style="margin:24px 0 18px;padding:20px 0 20px 7px;text-align:center;border-radius:14px;background:#eff2ff;color:#2439dc;letter-spacing:7px;font-size:32px;font-weight:bold">${code}</div>
<p style="font-size:14px;color:#344054;line-height:21px;margin:0">${footer}</p>
<p style="margin:26px 0 0;padding-top:18px;border-top:1px solid #eaecf0;color:#667085;font-size:13px;line-height:20px">${ignore}</p>
</td></tr></table></td></tr></table></body></html>`
  };
}

// Only these two code flows use Brevo. Never log recipient, code or provider body.
async function sendCode(to,purpose,code,{env=process.env,request=fetch}={}) {
  if (!validEmail(to) || !validEmail(env.BREVO_SENDER_EMAIL) || !env.BREVO_API_KEY) return false;
  try {
    const result = await request('https://api.brevo.com/v3/smtp/email',{
      method:'POST',redirect:'error',signal:AbortSignal.timeout(12000),
      headers:{'Content-Type':'application/json',accept:'application/json','api-key':env.BREVO_API_KEY},
      body:JSON.stringify({sender:{name:'Textmob',email:env.BREVO_SENDER_EMAIL},to:[{email:to}],...message(purpose,code)})
    });
    return result.status === 201 && !!(await result.json()).messageId;
  } catch { return false; }
}

function createMailer(deliver=sendCode, now=Date.now) {
  const limits = new Map();
  return async function issue(to,purpose) {
    const key = to.toLowerCase();
    const time = now();
    for (const [id,record] of limits) if (record.until <= time) limits.delete(id);
    const entry = limits.get(key) || {count:0,next:0,until:time+3600000};
    if (time < entry.next || entry.count >= 6 || (!limits.has(key) && limits.size>=5000))
      return {status:429,error:'Please wait before requesting another code.'};
    entry.count++;
    entry.next=time+60000;
    limits.set(key,entry);
    const code = String(purpose==='recovery' ? randomInt(1000,10000) : randomInt(100000,1000000));
    if (!await deliver(to,purpose,code)) return {status:503,error:'Could not send your code. Please try again later.'};
    return {code,expiresAt:now()+900000};
  };
}
module.exports={validEmail,masked,message,sendCode,createMailer};
