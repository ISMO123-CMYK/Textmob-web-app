const {validEmail,masked} = require('./codeMail');

async function emailStatus(db,id) {
  const {data:user,error} = await db.from('users').select('email').eq('id',id).single();
  if (error || !user) throw Error('Account unavailable');
  const email = String(user.email||'').trim().toLowerCase();
  if (!validEmail(email)) return {email:'',verified:false};
  const result = await db.from('email_verifications').select('email').eq('id',String(id)).maybeSingle();
  if (result.error) throw result.error;
  return {email,verified:result.data?.email===email};
}

function registerEmail(app,db,issue,now=Date.now) {
  const pending = new Map();
  const route = action => async(req,res)=>{
    res.set('Cache-Control','private, no-store');
    if (!req.accountId || !req.authUser) return res.status(401).json({error:'Sign in to verify your email.'});
    try {
      const id=String(req.accountId);
      const account=await emailStatus(db,req.accountId);
      for (const [key,entry] of pending) if(entry.expiresAt<=now()) pending.delete(key);
      const status={verified:account.verified,email:account.email?masked(account.email):''};
      if (action==='status' || account.verified) return res.json(status);
      if (!account.email) return res.status(400).json({error:'Save a login email in your profile first.'});
      if (action==='send') {
        const result=await issue(account.email,'verification');
        if (!result.code) return res.status(result.status).json({error:result.error});
        pending.set(id,{...result,email:account.email,attempts:0});
        return res.json({...status,sent:true});
      }
      const entry=pending.get(id);
      if (!entry || entry.email!==account.email || entry.code!==req.body?.code) {
        if (entry && ++entry.attempts>=5) pending.delete(id);
        return res.status(400).json({error:'Invalid or expired code. Check the latest email or request a new code.'});
      }
      pending.delete(id);
      const {error}=await db.from('email_verifications').upsert({
        id,email:account.email,verified_at:new Date(now()).toISOString()
      });
      if (error) throw error;
      res.json({...status,verified:true});
    } catch { res.status(503).json({error:'Email verification is temporarily unavailable.'}); }
  };
  app.get('/api/account/email',route('status'));
  app.post('/api/account/email/send',route('send'));
  app.post('/api/account/email/confirm',route('confirm'));
}
module.exports={registerEmail,emailStatus};
