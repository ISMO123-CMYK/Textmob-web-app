const { io } = require('socket.io-client');

module.exports = function createCallLogWriter({ louda, origin }) {
    const pending = new Map();

    async function persist(from, to, id, text) {
        const response = await fetch(new URL(`/api/chats/${from}/${to}`, origin), { signal: AbortSignal.timeout(4000) });
        if (!response.ok) throw new Error('Louda conversation unavailable');
        const { id: chatId } = await response.json();
        const { data: chat, error } = await louda.from('chats').select('participant_ids,messages').eq('id', chatId).single();
        if (error) throw error;
        if (chat.participant_ids?.length !== 2 || !chat.participant_ids.includes(from) || !chat.participant_ids.includes(to)) {
            throw new Error('Conversation participants do not match');
        }
        if (chat.messages?.some(message => message.id === id || message.text === text)) return chatId;
        await new Promise((resolve, reject) => {
            const socket = io(origin, { query: { userId: from }, reconnection: false, timeout: 3000 });
            const done = error => {
                clearTimeout(timer);
                socket.disconnect();
                if (error) reject(error);
                else resolve();
            };
            const timer = setTimeout(() => done(new Error('Louda did not confirm the call log')), 4500);
            socket.once('connect_error', done);
            socket.on('new-message', event => {
                if (event?.chatId === chatId && event.message?.from === from && event.message?.text === text) done();
            });
            socket.once('connect', () => socket.emit('send-message', { chatId, toUserId: to, message: { id, text } }));
        });
        return chatId;
    }

    return (from, to, id, text) => {
        if (!pending.has(id)) pending.set(id, persist(from, to, id, text).finally(() => pending.delete(id)));
        return pending.get(id);
    };
};
