const HEADER = /^\[louda:v1:(status|call):([^\]\r\n]{1,4096})\](?:\r?\n|$)/;

type Call = { id: string; media: 'voice' | 'video'; outcome: 'completed' | 'missed' | 'declined' | 'cancelled' | 'failed'; seconds: number };
type Status = { id: string; preview: string };

export function encodeStatusReply(text: string, status: { id: string | number; type?: string; content?: string }) {
  const preview = status.type === 'text' && typeof status.content === 'string' ? status.content.slice(0, 100) : 'Media status';
  return `[louda:v1:status:${encodeURIComponent(JSON.stringify({ id: String(status.id), preview }))}]\n${text}`;
}

export function readMessageEnvelope(value: unknown) {
  const text = typeof value === 'string' ? value : '';
  const match = HEADER.exec(text);
  if (match) {
    try {
      const data = JSON.parse(decodeURIComponent(match[2]));
      if (typeof data?.id === 'string' && data.id.length > 0 && data.id.length <= 128) {
        const body = text.slice(match[0].length);
        if (match[1] === 'status' && typeof data.preview === 'string' && data.preview.length <= 100) {
          return { text: body, status: data as Status, call: null };
        }
        if (match[1] === 'call' && (data.media === 'voice' || data.media === 'video') &&
            ['completed', 'missed', 'declined', 'cancelled', 'failed'].includes(data.outcome) &&
            Number.isInteger(data.seconds) && data.seconds >= 0 && data.seconds <= 86400) {
          const kind = data.media === 'video' ? 'Video call' : 'Voice call';
          const label = data.outcome === 'completed' ? kind : `${kind} · ${data.outcome}`;
          const duration = data.seconds ? ` · ${Math.floor(data.seconds / 60)}:${String(data.seconds % 60).padStart(2, '0')}` : '';
          return { text: label + duration, status: null, call: data as Call };
        }
      }
    } catch { /* Malformed envelopes are ordinary messages. */ }
  }
  return { text, status: null, call: null };
}

export function statusQuote(status: Status) {
  return { id: status.id, quotedStatusId: status.id, fromName: 'Status reply', text: status.preview };
}

// Stored chat previews may include an outbound marker or a group sender.
export function chatPreview(value: unknown, keepSender = false) {
  if (typeof value !== 'string') return '';
  const text = keepSender ? value : value.replace(/^You: /, '');
  const start = text.indexOf('[louda:v1:');
  if (start < 0 || (start && !text.slice(0, start).endsWith(': '))) return text;
  const prefix = text.slice(0, start);
  const raw = text.slice(start);
  const { text: body, status, call } = readMessageEnvelope(raw);
  if (status) return prefix + (body.trim() || 'Status reply');
  if (call) return prefix + body;
  // Some saved previews truncate the encoded metadata before the closing bracket.
  if (/^\[louda:v1:status:%7B[^\]]*$/i.test(raw)) return prefix + 'Status reply';
  return text;
}

// The groups response includes the message array in send order. Use its tail
// so reopening the inbox needs no extra request per group.
export function groupPreview(group: any, viewer: string, incoming?: any) {
  const history = group.messages;
  const last = incoming ?? (Array.isArray(history) ? history[history.length - 1] : null);
  const sender = last?.from ?? group.last_message_sender_id;
  const member = sender && Array.isArray(group.members)
    ? group.members.find((m: any) => String(m.user_id) === String(sender)) : null;
  const own = sender != null && String(sender) === String(viewer);
  const name = own ? 'You' : member?.nickname || member?.real_name ||
    last?.senderName || group.membersMap?.[sender]?.name || group.last_message_sender_name;
  const saved = group.last_message_preview || group.lastMessage;
  const content = last?.text || (incoming ? 'Media' : saved);
  const preview = chatPreview(content) || (last ? 'Media' : 'No messages yet');
  return {
    lastMessage: name && (content || last) ? `${name}: ${preview}` : preview,
    lastMessageTime: last?.timestamp || last?.created_at || group.last_message_at || group.lastMessageTime,
    lastMessageStatus: own ? last?.status || 'sent' : 'received',
  };
}
