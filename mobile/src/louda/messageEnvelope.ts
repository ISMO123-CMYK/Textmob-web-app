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
