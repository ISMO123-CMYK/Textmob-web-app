const { Router } = require('express');
const { createHmac, timingSafeEqual } = require('node:crypto');

const UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const normalizePhone = phone => {
    let digits = typeof phone === 'string' ? phone.replace(/[^0-9]/g, '') : '';
    if (digits.length === 11 && digits.startsWith('0')) digits = '234' + digits.slice(1);
    else if (digits.length === 10) digits = '234' + digits;
    return digits;
};
const SYSTEM_CONTACTS = new Set(['11111111-1111-1111-1111-111111111111', '22222222-2222-2222-2222-222222222222']);
const equal = (a, b) => typeof a === 'string' && typeof b === 'string' &&
    Buffer.byteLength(a) === Buffer.byteLength(b) && timingSafeEqual(Buffer.from(a), Buffer.from(b));

function signSession(aud, sub, duration) {
    const secret = process.env.LOUDA_CALL_SECRET || '';
    if (secret.length < 32) return undefined;
    const claims = Buffer.from(JSON.stringify({ aud, sub, exp: Date.now() + duration })).toString('base64url');
    return `${claims}.${createHmac('sha256', secret).update(claims).digest('base64url')}`;
}

function readLoginSession(header) {
    try {
        const match = /^Bearer ([\w-]+)\.([\w-]+)$/.exec(header || '');
        if (!match || header.length > 2048) return null;
        const expected = createHmac('sha256', process.env.LOUDA_CALL_SECRET).update(match[1]).digest('base64url');
        if (!equal(expected, match[2])) return null;
        const claims = JSON.parse(Buffer.from(match[1], 'base64url').toString());
        return claims.aud === 'textmob-call-login' && typeof claims.sub === 'string' && claims.exp > Date.now() ? claims.sub : null;
    } catch { return null; }
}

module.exports = function callRoutes({ textmob, louda, saveCallLog }) {
    const router = Router();
    async function findUser(id, columns) {
        const { data, error } = await louda.from('users').select(columns).eq('id', id).maybeSingle();
        if (error) throw error;
        return data;
    }
    function configured(req, res, next) {
        if ((process.env.LOUDA_CALL_SECRET || '').length < 32) return res.sendStatus(503);
        next();
    }
    function internal(req, res, next) {
        if (!equal(req.get('authorization'), `Bearer ${process.env.LOUDA_CALL_SECRET}`)) return res.sendStatus(401);
        next();
    }
    router.use(configured);

    router.post('/session', async (req, res, next) => {
        try {
            const username = req.authUser || readLoginSession(req.get('authorization'));
            if (!username) return res.sendStatus(401);
            const { userId } = req.body || {};
            if (typeof userId !== 'string' || !UUID.test(userId) || SYSTEM_CONTACTS.has(userId)) return res.sendStatus(400);
            const user = await findUser(userId, 'id,username,phone');
            if (!user || user.username !== username) return res.sendStatus(403);
            const { data: profile, error } = await textmob.from('users').select('disabled,phone').eq('username', username).maybeSingle();
            if (error) throw error;
            const phone = normalizePhone(user.phone);
            if (!profile || String(profile.disabled) === 'true' || !phone || phone !== normalizePhone(profile.phone)) {
                return res.sendStatus(403);
            }
            res.set('Cache-Control', 'no-store').json({ token: signSession('louda-calls', userId, 8 * 3600000) });
        } catch (error) { next(error); }
    });

    router.use('/internal', internal);
    router.post('/internal/authorize', async (req, res, next) => {
        try {
            const { from, to } = req.body || {};
            if (![from, to].every(id => typeof id === 'string' && UUID.test(id)) || from === to ||
                SYSTEM_CONTACTS.has(from) || SYSTEM_CONTACTS.has(to)) return res.sendStatus(403);
            const [caller, recipient] = await Promise.all([
                findUser(from, 'username,full_name,preferences,contacts'),
                findUser(to, 'username,full_name,preferences'),
            ]);
            if (!caller || !recipient || caller.preferences?.blocked_users?.includes(to) ||
                recipient.preferences?.blocked_users?.includes(from)) return res.sendStatus(403);
            if (!caller.contacts?.some(contact => contact.id === to)) {
                const { data, error } = await louda.from('chats').select('participant_ids')
                    .contains('participant_ids', [from, to]).limit(1).maybeSingle();
                if (error) throw error;
                if (data?.participant_ids?.length !== 2) return res.sendStatus(403);
            }
            res.json({ fromName: caller.full_name || caller.username, toName: recipient.full_name || recipient.username });
        } catch (error) { next(error); }
    });

    router.post('/internal/log', async (req, res, next) => {
        try {
            const { id, from, to, media, outcome, seconds } = req.body || {};
            if (![id, from, to].every(value => typeof value === 'string' && UUID.test(value)) || from === to ||
                !['voice', 'video'].includes(media) || !['completed', 'missed', 'declined', 'cancelled', 'failed'].includes(outcome) ||
                !Number.isInteger(seconds) || seconds < 0 || seconds > 86400 || SYSTEM_CONTACTS.has(from) || SYSTEM_CONTACTS.has(to)) return res.sendStatus(400);
            const metadata = encodeURIComponent(JSON.stringify({ id, media, outcome, seconds }));
            const chatId = await saveCallLog(from, to, id, `[louda:v1:call:${metadata}]`);
            res.json({ chatId });
        } catch (error) { next(error); }
    });
    return router;
};

module.exports.createLoginSession = username => signSession('textmob-call-login', username, 30 * 86400000);

module.exports.readLoginSession = readLoginSession;
