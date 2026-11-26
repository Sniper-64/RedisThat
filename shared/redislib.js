// Pure helpers shared by the server and the browser: tokenizer, RESP encoder,
// CRC16 hash slot (Redis Cluster spec) and redis-cli style reply formatting.

const OPEN_QUOTES = { '"': '"', "'": "'", '“': '”', '”': '”', '‘': '’', '’': '’' };

/**
 * Split a terminal line into commands (separated by `;` outside quotes) and tokens.
 * Mirrors redis-cli quoting: "double" supports \n \t \" \\ \xHH, 'single' supports \'.
 * Typographic quotes (“ ” ‘ ’, as pasted from slides) are accepted as quotes.
 * Returns [{ raw, tokens: [{ text, start, end }] }]. Throws on unbalanced quotes.
 */
export function parseLine(line) {
  const commands = [];
  let tokens = [];
  let cmdStart = 0;
  let i = 0;
  const flush = (end) => {
    if (tokens.length) commands.push({ raw: line.slice(cmdStart, end).trim(), tokens });
    tokens = [];
  };
  while (i < line.length) {
    const c = line[i];
    if (/\s/.test(c)) { i++; continue; }
    if (c === ';') { flush(i); i++; cmdStart = i; continue; }
    const start = i;
    let text = '';
    while (i < line.length && !/\s/.test(line[i]) && line[i] !== ';') {
      const q = line[i];
      const close = OPEN_QUOTES[q];
      if (!close) { text += q; i++; continue; }
      i++;
      let closed = false;
      while (i < line.length) {
        const ch = line[i];
        if (ch === close || (close === '”' && ch === '"') || (q === '"' && ch === '”')) { closed = true; i++; break; }
        if (ch === '\\' && q !== '“' && i + 1 < line.length) {
          const n = line[i + 1];
          if (q === "'") { if (n === "'") { text += "'"; i += 2; continue; } text += ch; i++; continue; }
          const map = { n: '\n', r: '\r', t: '\t', b: '\b', a: '\x07', '"': '"', '\\': '\\' };
          if (n === 'x' && /^[0-9a-fA-F]{2}$/.test(line.slice(i + 2, i + 4))) { text += String.fromCharCode(parseInt(line.slice(i + 2, i + 4), 16)); i += 4; continue; }
          text += map[n] ?? n; i += 2; continue;
        }
        text += ch; i++;
      }
      if (!closed) throw new Error('Invalid argument(s): unbalanced quotes');
    }
    tokens.push({ text, start, end: i });
  }
  flush(line.length);
  return commands;
}

const utf8 = (s) => new TextEncoder().encode(s);

/** CRC16-CCITT (XMODEM), the variant Redis Cluster uses for key slots. */
export function crc16(bytes) {
  let crc = 0;
  for (const b of bytes) {
    crc ^= b << 8;
    for (let k = 0; k < 8; k++) crc = crc & 0x8000 ? ((crc << 1) ^ 0x1021) & 0xffff : (crc << 1) & 0xffff;
  }
  return crc;
}

export const SLOTS = 16384;
export const MASTERS = [
  { name: 'Master A', from: 0, to: 5460 },
  { name: 'Master B', from: 5461, to: 10922 },
  { name: 'Master C', from: 10923, to: 16383 },
];

/** Hash slot of a key, honouring {hash tags}: only the part inside the first non-empty {...} is hashed. */
export function keySlot(key) {
  let hashed = key, tagStart = -1, tagEnd = -1;
  const s = key.indexOf('{');
  if (s !== -1) {
    const e = key.indexOf('}', s + 1);
    if (e !== -1 && e !== s + 1) { hashed = key.slice(s + 1, e); tagStart = s; tagEnd = e; }
  }
  const crc = crc16(utf8(hashed));
  const slot = crc % SLOTS;
  const master = MASTERS.findIndex((m) => slot >= m.from && slot <= m.to);
  return { key, hashed, tagStart, tagEnd, crc, crcHex: '0x' + crc.toString(16).toUpperCase().padStart(4, '0'), slot, master };
}

/** RESP2 request encoding: an array of bulk strings. Returns display lines (without \r\n). */
export function respRequest(args) {
  const lines = [`*${args.length}`];
  for (const a of args) lines.push(`$${utf8(a).length}`, a);
  return lines;
}

const STATUS = new Set(['OK', 'QUEUED', 'PONG']);

/** RESP2 reply encoding of a reply as returned by ioredis (strings, numbers, null, arrays). */
export function respReply(reply, error) {
  if (error) return [`-${error}`];
  if (reply === null || reply === undefined) return ['$-1'];
  if (typeof reply === 'number') return [`:${reply}`];
  if (Array.isArray(reply)) return [`*${reply.length}`, ...reply.flatMap((r) => respReply(r))];
  const s = String(reply);
  if (STATUS.has(s)) return [`+${s}`];
  return [`$${utf8(s).length}`, s];
}

const quote = (s) => '"' + String(s).replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\n/g, '\\n').replace(/\r/g, '\\r') + '"';

/** Format a reply the way redis-cli prints it. */
export function formatReply(reply, error, indent = '') {
  if (error) return `(error) ${error}`;
  if (reply === null || reply === undefined) return '(nil)';
  if (typeof reply === 'number') return `(integer) ${reply}`;
  if (Array.isArray(reply)) {
    if (!reply.length) return '(empty array)';
    const w = String(reply.length).length;
    return reply.map((r, i) => {
      const label = `${String(i + 1).padStart(w)}) `;
      const body = formatReply(r, null, indent + ' '.repeat(label.length));
      return (i ? indent : '') + label + body;
    }).join('\n');
  }
  const s = String(reply);
  // INFO-style text ("# Section" / "key:value" lines) prints as lines, like redis-cli does; other values stay quoted.
  const lines = s.replace(/\r\n/g, '\n').trimEnd().split('\n');
  if (lines.length > 1 && lines.every((l) => l === '' || l.startsWith('#') || /^[\w.-]+[:=]/.test(l))) return lines.join('\n' + indent);
  return STATUS.has(s) ? s : quote(s);
}
