import assert from 'node:assert/strict';
import { test } from 'node:test';
import { encodeStatusReply, readMessageEnvelope, statusQuote } from '../mobile/src/louda/messageEnvelope.ts';

test('status replies preserve message text and keep quote metadata separate from the preview', () => {
  const body = 'Yes [I saw it]\n🎉';
  const reply = encodeStatusReply(body, { id: 17, type: 'text', content: 'Our [weekend] plan 👋' });
  const decoded = readMessageEnvelope(reply);
  assert.equal(decoded.text, body);
  assert.deepEqual(statusQuote(decoded.status), { id: '17', quotedStatusId: '17', fromName: 'Status reply', text: 'Our [weekend] plan 👋' });
});

test('call outcomes render as readable chat messages and malformed headers stay ordinary text', () => {
  const metadata = encodeURIComponent(JSON.stringify({ id: 'call-id', media: 'voice', outcome: 'completed', seconds: 71 }));
  const decoded = readMessageEnvelope(`[louda:v1:call:${metadata}]`);
  assert.equal(decoded.text, 'Voice call · 1:11');
  assert.equal(decoded.call.id, 'call-id');
  for (const text of ['[notes] example', '[louda:v1:status:%not-valid]\nhello', '[louda:v1:call:a]']) {
    assert.equal(readMessageEnvelope(text).text, text);
  }
});

test('stored status previews hide metadata and keep group senders', async () => {
  const { chatPreview } = await import('../mobile/src/louda/messageEnvelope.ts');
  const reply = encodeStatusReply('That looks fun 🔥', { id: 7, type: 'text', content: 'Outside' });
  assert.equal(chatPreview('You: ' + reply), 'That looks fun 🔥');
  assert.equal(chatPreview('Ada: ' + reply), 'Ada: That looks fun 🔥');
  assert.equal(chatPreview(reply.slice(0, 35)), 'Status reply');
  assert.equal(chatPreview('I told You: [notes]'), 'I told You: [notes]');
  assert.equal(chatPreview(null), '');
});

test('group previews show the latest sender, own messages, and media without exposing headers', async () => {
  const { chatPreview, groupPreview } = await import('../mobile/src/louda/messageEnvelope.ts');
  const group = { members: [{user_id:'r', nickname:'Remi'}], messages: [
    {from:'me', text:'Hello'}, {from:'r', text:encodeStatusReply('Nice!', {id:'17'}), timestamp:'2026-01-01'},
  ] };
  assert.equal(groupPreview(group, 'me').lastMessage, 'Remi: Nice!');
  assert.equal(groupPreview(group, 'me').lastMessageTime, '2026-01-01');
  const outgoing = groupPreview(group, 'me', {from:'me', text:'See you'});
  assert.equal(chatPreview(outgoing.lastMessage, true), 'You: See you');
  assert.equal(groupPreview(group, 'me', {from:'x',senderName:'Kai'}).lastMessage, 'Kai: Media');
  assert.equal(groupPreview({}, 'me').lastMessage, 'No messages yet');
});
