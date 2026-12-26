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
