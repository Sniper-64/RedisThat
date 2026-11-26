import { useEffect, useState } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { MASTERS, SLOTS, formatReply } from '../../../shared/redislib.js';
import { EXPLAIN, isWrite } from './mapper.js';
import { Icon, faShieldHalved, faTriangleExclamation, faArrowLeft, faArrowRight, faStopwatch, faArrowsLeftRight, faLock, faTowerBroadcast, faCheck } from '../icons.js';

// Encoding thresholds read from the real server (CONFIG GET), filled by the Lab on connect.
export const serverCfg = {};

/** Advances 0,1,2... at the given offsets (ms at 1x speed). Remount the stage to restart. */
export function usePhase(times, speed) {
  const [p, setP] = useState(0);
  useEffect(() => {
    const ts = times.map((t, k) => setTimeout(() => setP(k + 1), t / speed));
    return () => ts.forEach(clearTimeout);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  return p;
}

const fade = { initial: { opacity: 0, y: 8 }, animate: { opacity: 1, y: 0 } };
const Title = ({ t, s }) => (<><h3 className="stage-title">{t}</h3>{s && <p className="stage-sub">{s}</p>}</>);
const bytes = (n) => (n == null ? '' : n < 1024 ? `${n} B` : `${(n / 1024).toFixed(1)} KB`);
const flat = (x) => (Array.isArray(x) ? x.flatMap(flat) : x == null ? [] : [String(x)]);
const ttlText = (pttl) => (pttl == null || pttl < 0 ? null : pttl >= 1000 ? `${Math.ceil(pttl / 1000)}s` : `${pttl}ms`);

// ---------------------------------------------------------------- 1. tokenize
function Parse({ r, speed }) {
  const p = usePhase([900, 1500], speed);
  const line = r.line ?? r.argv.join(' ');
  const tokens = r.tokens ?? [];
  const keys = new Set(r.keys?.map((k) => k.key));
  const role = (i, text) => (i === 0 ? 'cmd' : keys.has(text) ? 'key' : 'arg');
  const tokenAt = (idx) => tokens.findIndex((t) => idx >= t.start && idx < t.end);
  const shown = tokens.length ? tokens.map((t) => t.text) : r.argv;
  return (
    <div>
      <Title t="1 · Raw input → tokens" s="The client only sends text. redis-cli splits it on whitespace (quotes keep spaces inside one argument), producing an argv array. argv[0] is the command name, case-insensitive." />
      <div className="raw">
        {[...line].map((c, i) => {
          const ti = tokenAt(i);
          const color = p >= 1 ? (ti === -1 ? 'var(--dim)' : ['var(--red)', 'var(--amber)', 'var(--teal)'][['cmd', 'key', 'arg'].indexOf(role(ti, tokens[ti].text))]) : 'var(--text)';
          return (<motion.span key={i} initial={{ opacity: 0 }} animate={{ opacity: 1, color }} transition={{ delay: Math.min(i * 0.025, 0.7 * i / line.length) / speed }}>{c}</motion.span>);
        })}
      </div>
      {p >= 1 && (
        <div className="tokens">
          {shown.map((t, i) => (
            <motion.div key={i} className={`token role-${role(i, t)}`} initial={{ opacity: 0, y: -34, scale: 0.8 }} animate={{ opacity: 1, y: 0, scale: 1 }} transition={{ delay: (i * 0.09) / speed, type: 'spring', stiffness: 300, damping: 18 }}>
              {p >= 2 && <small>{role(i, t) === 'cmd' ? 'command' : role(i, t) === 'key' ? 'key' : `arg ${i}`}</small>}
              {t === '' ? '""' : t}
            </motion.div>
          ))}
        </div>
      )}
      {p >= 2 && <motion.p {...fade} className="muted">argv has {shown.length} element{shown.length > 1 ? 's' : ''}.{r.batchSize > 1 && r.mode === 'pipeline' ? ` This line holds ${r.batchSize} commands separated by ";" → they will be pipelined.` : ''}</motion.p>}
    </div>
  );
}

// ---------------------------------------------------------------- 2. RESP
function Resp({ r, speed }) {
  const total = r.resp.reduce((n, l) => n + new TextEncoder().encode(l).length + 2, 0);
  const note = (l, i) => (i === 0 ? `array of ${l.slice(1)} bulk strings` : l.startsWith('$') && i % 2 === 1 ? `next string is ${l.slice(1)} bytes` : '');
  return (
    <div>
      <Title t="2 · Tokens → RESP protocol" s="RESP (REdis Serialization Protocol) frames every argument with its length. It is binary-safe: nothing is escaped, so a value can never be interpreted as a command (no injection)." />
      <div className="resp card" style={{ display: 'inline-block', minWidth: 360 }}>
        {r.resp.slice(0, 24).map((l, i) => (
          <motion.div key={i} className="line" initial={{ opacity: 0, x: -20 }} animate={{ opacity: 1, x: 0 }} transition={{ delay: (i * 0.12) / speed }}>
            <span className={/^[*$]/.test(l) && (i === 0 || i % 2 === 1) ? 'pfx' : ''}>{l === '' ? '""' : l.length > 60 ? l.slice(0, 60) + '…' : l}</span>
            <span className="crlf">\r\n</span>
            <span className="note">{note(l, i)}</span>
          </motion.div>
        ))}
        {r.resp.length > 24 && <div className="dim">… {r.resp.length - 24} more lines</div>}
      </div>
      <motion.p {...fade} transition={{ delay: 1.1 / speed }} className="muted">{total} bytes travel over TCP to port 6379.</motion.p>
    </div>
  );
}

// ---------------------------------------------------------------- 3. event loop / dispatch
function Dispatch({ r, speed }) {
  const p = usePhase([700], speed);
  if (r.blocked) {
    return (
      <div>
        <Title t="3 · Rejected before execution" s="Countermeasure from the security checklist: dangerous commands are disabled (or renamed with ACLs) on shared servers." />
        <motion.div className="shield" initial={{ scale: 0.9, opacity: 0 }} animate={{ scale: 1, opacity: 1, x: [0, -8, 8, -4, 0] }} transition={{ duration: 0.6 / speed }}>
          <b><Icon icon={faShieldHalved} /> {r.name}</b><div className="mono" style={{ marginTop: 6 }}>{r.error}</div>
        </motion.div>
        <ul className="bullets"><li>Private network (bind 127.0.0.1), strong passwords and ACLs, TLS, disabled dangerous commands, security updates.</li><li>An exposed server without authentication is a classic target for cryptomining or ransom.</li></ul>
      </div>
    );
  }
  if (r.queued) {
    return (
      <div>
        <Title t="3 · Queued inside MULTI" s="In a transaction the server only validates and queues commands. Nothing touches memory until EXEC." />
        <div className="listrow">
          {r.queue.map((a, i) => (
            <motion.div key={i} className={`lnode ${i === r.queue.length - 1 ? 'hl-new' : ''}`} initial={i === r.queue.length - 1 ? { opacity: 0, y: -20 } : false} animate={{ opacity: 1, y: 0 }}>
              <small>#{i + 1}</small>{a.join(' ')}
            </motion.div>
          ))}
        </div>
        <p className="muted">Reply: QUEUED. Type EXEC to run all {r.queue.length} atomically, or DISCARD.</p>
      </div>
    );
  }
  const w = isWrite(r);
  return (
    <div>
      <Title t="3 · Command table → event loop" s="Redis looks argv[0] up in its command table, checks arity and permissions, then the single-threaded event loop runs it to completion. Every command is atomic, with no locks." />
      <div className="row">
        <motion.div className="card" {...fade} style={{ minWidth: 280, maxWidth: 420 }}>
          <div className="row" style={{ gap: 8, alignItems: 'center' }}>
            <b className="mono" style={{ fontSize: 18 }}>{r.name}</b>
            {r.flags.length > 0 && <span className={`badge ${w ? 'write' : 'read'}`}>{w ? 'write' : 'read'}</span>}
          </div>
          <dl className="kv" style={{ marginTop: 10 }}>
            {r.arity != null && (<><dt>arity</dt><dd>{r.arity} {r.arity < 0 ? `(≥ ${-r.arity} args)` : ''}</dd></>)}
            {r.flags.length > 0 && (<><dt>flags</dt><dd>{r.flags.join(' ')}</dd></>)}
            {r.categories.length > 0 && (<><dt>ACL</dt><dd>{r.categories.join(' ')}</dd></>)}
          </dl>
          <p style={{ margin: '10px 0 0', fontSize: 13 }}>{EXPLAIN[r.name] ?? 'Executed by the server.'}</p>
        </motion.div>
        <div className="loop">
          <motion.div style={{ position: 'absolute', inset: -2, borderRadius: '50%', border: '2px solid transparent', borderTopColor: 'var(--red)' }} animate={{ rotate: 360 }} transition={{ repeat: Infinity, duration: 1.4 / speed, ease: 'linear' }} />
          <div className="center"><b style={{ color: 'var(--text)' }}>event loop</b><br />1 thread<br />{p >= 1 ? <span style={{ color: 'var(--green)' }}>executing…</span> : 'waiting'}</div>
        </div>
      </div>
      {r.mode === 'pipeline' && <div className="banner">Pipelining: {r.batchSize} commands were sent in one network round trip instead of {r.batchSize}. Each still executes atomically, one after another.</div>}
      {r.mode === 'multi' && <div className="banner">MULTI/EXEC: {r.batchSize} queued commands run back-to-back. No other client's command can run in between.</div>}
      {r.synthetic && ['MULTI', 'EXEC', 'DISCARD', 'SUBSCRIBE', 'UNSUBSCRIBE'].includes(r.name) && <div className="banner">{EXPLAIN[r.name]}</div>}
      {r.warnings?.map((x) => <div key={x} className="banner warn"><Icon icon={faTriangleExclamation} /> {x}</div>)}
    </div>
  );
}

// ---------------------------------------------------------------- 4. hash slot
function KeyWithTag({ k }) {
  if (k.tagStart < 0) return <span>{k.key}</span>;
  return (<span>{k.key.slice(0, k.tagStart)}<span className="tag">{k.key.slice(k.tagStart, k.tagEnd + 1)}</span>{k.key.slice(k.tagEnd + 1)}</span>);
}

export function SlotBar({ slot, master, speed = 1 }) {
  return (
    <div className="slotbar">
      {MASTERS.map((m, i) => (
        <div key={m.name} className={`seg ${i === master ? 'on' : ''}`} >
          {m.name} · {m.from}–{m.to}
        </div>
      ))}
      {slot != null && (
        <motion.div className="marker" initial={{ left: '0%' }} animate={{ left: `${(slot / (SLOTS - 1)) * 100}%` }} transition={{ duration: 0.8 / speed, ease: 'easeOut' }}>slot {slot}</motion.div>
      )}
    </div>
  );
}

function Hash({ r, speed }) {
  const p = usePhase([600, 1200, 1800], speed);
  const k = r.keys[0];
  const sameSlot = r.keys.every((x) => x.slot === k.slot);
  return (
    <div>
      <Title t="4 · Key → CRC16 → hash slot" s="In Redis Cluster every key maps to one of 16,384 slots: CRC16(key) mod 16384. Each master owns a range of slots. {Hash tags} make only the part inside braces count." />
      <div className="calc">
        <div>key = <span style={{ color: 'var(--amber)' }}>"<KeyWithTag k={k} />"</span>{k.tagStart >= 0 && p >= 1 && <span className="muted" style={{ fontSize: 13 }}>  <Icon icon={faArrowLeft} /> hash tag: only "{k.hashed}" is hashed</span>}</div>
        {p >= 1 && <motion.div {...fade}>CRC16("{k.hashed}") = <b>{k.crcHex}</b> = {k.crc}</motion.div>}
        {p >= 2 && <motion.div {...fade}>{k.crc} mod 16384 = <b style={{ color: 'var(--amber)' }}>slot {k.slot}</b></motion.div>}
      </div>
      {p >= 3 && <SlotBar slot={k.slot} master={k.master} speed={speed} />}
      {p >= 3 && (
        <motion.ul className="bullets" {...fade}>
          <li>In a 3-master cluster, <b>{MASTERS[k.master].name}</b> would own this key.</li>
          {r.keys.length > 1 && <li>{r.keys.length} keys: {r.keys.map((x) => `${x.key}→${x.slot}`).join(', ')}. {sameSlot ? 'All on one slot, so multi-key commands work in a cluster.' : 'Different slots: a cluster would answer CROSSSLOT. Use {hash tags} to group them (beware hot spots).'}</li>}
          <li>This server is standalone, so every slot lives here: the key is hashed again (SipHash) into the main dictionary of DB 1.</li>
        </motion.ul>
      )}
    </div>
  );
}

// ---------------------------------------------------------------- 5. memory structures
export function KeyCard({ snap, children, className = '', style }) {
  const t = snap?.exists ? snap.type : 'none';
  return (
    <div className={`keycard ${className}`} style={style}>
      <header>
        <span className="name">{snap?.key}</span>
        <span className={`badge t-${t}`}>{snap?.hll ? 'hyperloglog' : t}</span>
        {snap?.encoding && <span className="badge">enc: {snap.encoding}</span>}
        {snap?.memory != null && <span className="badge">{bytes(snap.memory)}</span>}
        {ttlText(snap?.pttl) && <span className="badge" style={{ color: 'var(--amber)' }}><Icon icon={faStopwatch} /> {ttlText(snap.pttl)}</span>}
      </header>
      <div className="body">{children}</div>
    </div>
  );
}

const ENC_NOTES = {
  int: 'Encoding "int": the number is stored inside the object pointer itself, no extra allocation.',
  embstr: 'Encoding "embstr": strings up to 44 bytes live in one allocation with their header.',
  raw: 'Encoding "raw": a separate SDS buffer (long or modified strings).',
  listpack: 'Encoding "listpack": small structures are one compact contiguous block of memory.',
  intset: 'Encoding "intset": a small set of integers stored as a sorted array.',
  hashtable: 'Encoding "hashtable": a real hash table (bigger, O(1) for any size).',
  skiplist: 'Encoding "skiplist": skiplist + hash table, O(log n) ordered inserts.',
  quicklist: 'Encoding "quicklist": a linked list of listpack nodes.',
};
const THRESH = { hash: 'hash-max-listpack-entries', zset: 'zset-max-listpack-entries', set: 'set-max-listpack-entries' };

function Body({ snap, prev, r, phase }) {
  const read = !isWrite(r);
  const replySet = new Set(flat(r.reply));
  const isNew = (has, id) => phase >= 1 && !read && !has(id);
  const isRead = (txt) => phase >= 1 && read && replySet.has(String(txt));
  if (!snap?.exists) return <div className="strval dim">dict lookup → no entry. {read ? 'The reply is nil (a keyspace miss).' : 'Nothing stored under this key.'}</div>;

  if (snap.type === 'string') {
    if (snap.hll) return <div className="strval">≈ <b>{snap.value}</b> distinct elements <span className="dim">(HyperLogLog: 12 KB max, ~0.81% error)</span></div>;
    if (snap.bits) {
      const old = prev?.bits ?? '';
      return (<div className="bits">{[...snap.bits].map((b, i) => (<motion.div key={i} className={`bit ${b === '1' ? 'on' : ''}`} animate={phase >= 1 && old[i] !== b ? { scale: [1, 1.5, 1] } : {}}>{b}</motion.div>))}</div>);
    }
    const changed = phase >= 1 && !read && prev?.value !== snap.value;
    return <motion.div key={snap.value} className={`strval ${changed ? 'hl-new' : isRead(snap.value) ? 'hl-read' : ''}`} initial={changed ? { y: -20, opacity: 0 } : false} animate={{ y: 0, opacity: 1 }}>"{snap.value}"{snap.size > 512 ? '…' : ''}</motion.div>;
  }
  if (snap.type === 'hash') {
    const old = new Map(prev?.exists && prev.type === 'hash' ? prev.value : []);
    return (
      <div className="htable">
        <AnimatePresence>
          {snap.value.map(([f, v]) => {
            const cls = isNew((id) => old.get(id) === v, f) ? 'hl-new' : isRead(f) || isRead(v) ? 'hl-read' : '';
            return [
              <motion.div key={'f' + f} layout className={cls} initial={{ opacity: 0, x: -10 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0 }} style={{ color: 'var(--violet)' }}>{f}</motion.div>,
              <motion.div key={'v' + f} layout className={cls} initial={{ opacity: 0, x: 10 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0 }}>{v}</motion.div>,
            ];
          })}
        </AnimatePresence>
      </div>
    );
  }
  if (snap.type === 'list') {
    const fromTail = /^(L|BL)/.test(r.name) && r.name !== 'LRANGE' && r.name !== 'LINDEX';
    const ids = (arr, size) => arr.map((_, i) => (fromTail ? `t${size - i}` : `h${i}`));
    const oldIds = new Set(prev?.exists ? ids(prev.value, prev.size) : []);
    const myIds = ids(snap.value, snap.size);
    return (
      <div>
        <div className="listrow">
          <span className="dim" style={{ fontSize: 11 }}>HEAD</span>
          <AnimatePresence>
            {snap.value.map((v, i) => (
              <motion.div key={myIds[i]} layout className="row" style={{ gap: 6, alignItems: 'center' }} initial={{ opacity: 0, x: fromTail ? -40 : 40 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0, y: 20 }}>
                <div className={`lnode ${isNew((id) => oldIds.has(id), myIds[i]) ? 'hl-new' : isRead(v) ? 'hl-read' : ''}`}><small>{i}</small>{v}</div>
                {i < snap.value.length - 1 && <span className="larrow"><Icon icon={faArrowsLeftRight} /></span>}
              </motion.div>
            ))}
          </AnimatePresence>
          <span className="dim" style={{ fontSize: 11 }}>TAIL</span>
        </div>
        {snap.size > snap.value.length && <p className="dim">… {snap.size - snap.value.length} more nodes</p>}
      </div>
    );
  }
  if (snap.type === 'set') {
    const old = new Set(prev?.exists ? prev.value : []);
    return (
      <div className="setbag">
        <AnimatePresence>
          {snap.value.map((m) => (
            <motion.div key={m} layout className={`member ${isNew((id) => old.has(id), m) ? 'hl-new' : isRead(m) ? 'hl-read' : ''}`} initial={{ opacity: 0, y: -60 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, scale: 0.5 }} transition={{ type: 'spring', stiffness: 260, damping: 14 }}>{m}</motion.div>
          ))}
        </AnimatePresence>
      </div>
    );
  }
  if (snap.type === 'zset') {
    const old = new Map(prev?.exists ? prev.value : []);
    const max = Math.max(...snap.value.map(([, s]) => Math.abs(s)), 1);
    return (
      <div className="ladder">
        <AnimatePresence>
          {snap.value.map(([m, s], i) => (
            <motion.div key={m} layout className={`rung ${isNew((id) => old.get(id) === s, m) ? 'hl-new' : isRead(m) ? 'hl-read' : ''}`} initial={{ opacity: 0, x: 60 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0, x: -60 }} transition={{ layout: { duration: 0.6 } }}>
              <span className="dim">#{i}</span><span>{m}</span>
              <span style={{ textAlign: 'right' }}>{s}<div className="bar" style={{ width: `${(Math.abs(s) / max) * 100}%`, marginLeft: 'auto' }} /></span>
            </motion.div>
          ))}
        </AnimatePresence>
      </div>
    );
  }
  if (snap.type === 'stream') {
    const old = new Set(prev?.exists ? prev.value.map(([id]) => id) : []);
    return (
      <div className="ladder">
        {snap.value.map(([id, fields]) => (
          <motion.div key={id} layout className={`rung ${isNew((x) => old.has(x), id) ? 'hl-new' : isRead(id) ? 'hl-read' : ''}`} style={{ gridTemplateColumns: '190px 1fr' }} initial={{ opacity: 0, y: 20 }} animate={{ opacity: 1, y: 0 }}>
            <span style={{ color: 'var(--amber)' }}>{id}</span><span>{fields.map(([f, v]) => `${f}=${v}`).join('  ')}</span>
          </motion.div>
        ))}
      </div>
    );
  }
  return <pre className="code">{typeof snap.value === 'string' ? snap.value : JSON.stringify(snap.value, null, 2)}</pre>;
}

function Structure({ r, speed }) {
  const p = usePhase([1100, 2000], speed);
  const keys = r.after.slice(0, 2);
  const w = isWrite(r);
  return (
    <div>
      <Title t={w ? '5 · Value → data structure in RAM' : '5 · Lookup → extract value from RAM'} s={w ? 'The dict entry is created or updated in place. A red outline marks what changed.' : 'hash → bucket → entry. The matching data is copied into the reply buffer (outlined in ink).'} />
      <div className="row">
        {keys.map((after, i) => {
          const before = r.before[i];
          const snap = p >= 1 || !w ? after : before ?? after;
          return (
            <motion.div key={after.key} {...fade}>
              <KeyCard snap={snap}><Body snap={snap} prev={before} r={r} phase={p} /></KeyCard>
            </motion.div>
          );
        })}
      </div>
      {p >= 2 && keys.map((after, i) => {
        const before = r.before[i];
        const conv = before?.exists && after.exists && before.encoding !== after.encoding;
        const cfg = THRESH[after.type] && serverCfg[THRESH[after.type]];
        return (
          <motion.div key={'b' + after.key} {...fade} className={`banner ${conv ? '' : 'ok'}`}>
            {conv ? `Encoding converted ${before.encoding} → ${after.encoding}: the structure crossed a size threshold${cfg ? ` (${THRESH[after.type]} = ${cfg})` : ''}, so Redis switched to the general representation.` : ENC_NOTES[after.encoding] ?? `Type ${after.exists ? after.type : '—'}.`}
            {after.idle != null && after.exists && <span className="dim"> · OBJECT IDLETIME {after.idle}s (used by LRU eviction)</span>}
          </motion.div>
        );
      })}
      {p >= 2 && !w && r.reply != null && <motion.div initial={{ opacity: 0, x: 0 }} animate={{ opacity: 1, x: -30 }} className="packet" style={{ marginTop: 14 }}><Icon icon={faArrowLeft} /> reply buffer: {formatReply(r.reply, r.error).split('\n').slice(0, 3).join('  ')}</motion.div>}
    </div>
  );
}

function Atomic({ r, speed }) {
  const p = usePhase([800, 1600, 2400], speed);
  const isHash = r.name.startsWith('H');
  const field = r.argv[2];
  const pick = (s) => (!s?.exists ? null : isHash ? s.value.find(([f]) => f === field)?.[1] ?? null : s.value);
  const oldV = pick(r.before[0]);
  const newV = pick(r.after[0]);
  const delta = newV != null ? Number(newV) - Number(oldV ?? 0) : null;
  const box = (label, v, on, color) => (
    <motion.div className="nodebox" animate={{ borderColor: on ? color : 'var(--line2)', scale: on ? 1.05 : 1 }}>
      <div className="dim" style={{ fontSize: 11, textTransform: 'uppercase', letterSpacing: '.1em' }}>{label}</div>
      <div className="mono" style={{ fontSize: 26 }}>{v}</div>
    </motion.div>
  );
  return (
    <div>
      <Title t="5 · Atomic read → modify → write" s="The single-threaded event loop runs all three steps without interruption. Two clients incrementing at once can never lose an update, and no lock is needed." />
      <div className="row" style={{ alignItems: 'center' }}>
        {box(`read ${isHash ? field : r.argv[1]}`, oldV ?? '∅ → 0', p >= 1, 'var(--teal)')}
        <span className="larrow" style={{ fontSize: 22 }}><Icon icon={faArrowRight} /></span>
        {box('modify', p >= 2 && delta != null ? `${delta >= 0 ? '+' : ''}${Math.round(delta * 1e6) / 1e6}` : '…', p >= 2, 'var(--amber)')}
        <span className="larrow" style={{ fontSize: 22 }}><Icon icon={faArrowRight} /></span>
        {box('write', p >= 3 ? newV ?? '(error)' : '…', p >= 3, 'var(--green)')}
        <motion.div className="chip" animate={{ opacity: [0.4, 1, 0.4] }} transition={{ repeat: Infinity, duration: 1.2 }}><Icon icon={faLock} /> atomic</motion.div>
      </div>
      {r.error && <div className="banner warn">{r.error}</div>}
      {p >= 3 && r.after[0] && <div style={{ marginTop: 16 }}><KeyCard snap={r.after[0]}><Body snap={r.after[0]} prev={r.before[0]} r={r} phase={1} /></KeyCard></div>}
      <ul className="bullets"><li>Use case: counters and rate limiting. This app limits you with INCR ratelimit:&lt;user&gt;:&lt;minute&gt; + EXPIRE 60.</li></ul>
    </div>
  );
}

function Delete({ r, speed }) {
  const p = usePhase([900], speed);
  const existed = r.before.filter((s) => s.exists);
  const freed = existed.reduce((n, s) => n + (s.memory || 0), 0);
  return (
    <div>
      <Title t={`5 · ${r.name}: remove the key from its bucket`} s={EXPLAIN[r.name]} />
      <div className="row">
        <AnimatePresence>
          {existed.map((s) => (p < 1 ? (
            <motion.div key={s.key} exit={{ opacity: 0, scale: 0.6, rotate: -6, filter: 'blur(4px)' }} transition={{ duration: 0.8 / speed }}>
              <motion.div animate={{ x: [0, -6, 6, -6, 0] }} transition={{ delay: 0.3 / speed, duration: 0.4 }}>
                <KeyCard snap={s} style={{ borderColor: 'var(--red)' }}><Body snap={s} r={{ ...r, flags: ['write'] }} phase={0} /></KeyCard>
              </motion.div>
            </motion.div>
          ) : null))}
        </AnimatePresence>
        {!existed.length && <div className="strval dim">No such key: nothing to delete (reply 0).</div>}
      </div>
      {p >= 1 && existed.length > 0 && <motion.div {...fade} className="banner ok">Removed {existed.length} key{existed.length > 1 ? 's' : ''} from the dict · ~{bytes(freed)} of RAM {r.name === 'UNLINK' ? 'handed to a background thread (lazyfree) to reclaim' : 'freed immediately'}.</motion.div>}
    </div>
  );
}

export function Ring({ pttl, total, label }) {
  const [left, setLeft] = useState(pttl);
  useEffect(() => {
    setLeft(pttl);
    if (pttl == null || pttl < 0) return;
    const start = Date.now();
    const t = setInterval(() => setLeft(Math.max(0, pttl - (Date.now() - start))), 100);
    return () => clearInterval(t);
  }, [pttl]);
  const R = 64, C = 2 * Math.PI * R;
  const frac = left == null || left < 0 ? 1 : Math.min(1, left / (total || pttl || 1));
  const color = left != null && left >= 0 && left < 10000 ? 'var(--red)' : 'var(--amber)';
  return (
    <div className="ring">
      <svg width="150" height="150"><circle cx="75" cy="75" r={R} stroke="var(--line2)" strokeWidth="8" fill="none" />
        <circle cx="75" cy="75" r={R} stroke={left === -1 ? 'var(--teal)' : color} strokeWidth="8" fill="none" strokeDasharray={C} strokeDashoffset={C * (1 - frac)} strokeLinecap="round" /></svg>
      <motion.div className="val" animate={left === 0 ? { opacity: [1, 0.2, 1] } : {}} transition={{ repeat: Infinity, duration: 0.5 }}>
        <div>{left == null ? '—' : left === -1 ? '∞' : left === -2 ? 'gone' : left === 0 ? 'evict!' : `${(left / 1000).toFixed(left < 10000 ? 1 : 0)}s`}<div className="dim" style={{ fontSize: 11, fontFamily: 'var(--sans)' }}>{label}</div></div>
      </motion.div>
    </div>
  );
}

function Ttl({ r }) {
  const snap = r.after[0];
  const pttl = snap?.exists ? snap.pttl : -2;
  const setSecs = /^P?EXPIRE$/.test(r.name) ? Number(r.argv[2]) * (r.name === 'PEXPIRE' ? 1 : 1000) : null;
  return (
    <div>
      <Title t={`5 · ${r.name}: time to live`} s={EXPLAIN[r.name]} />
      <div className="row" style={{ alignItems: 'center' }}>
        <Ring pttl={pttl} total={setSecs || pttl} label={pttl === -1 ? 'no expiry' : pttl === -2 ? 'key missing' : 'until eviction'} />
        {snap?.exists && <KeyCard snap={snap}><Body snap={snap} r={{ ...r, flags: ['write'] }} phase={0} /></KeyCard>}
      </div>
      <ul className="bullets">
        <li>TTL returns seconds left; -1 means the key never expires; -2 means it does not exist.</li>
        <li>Expired keys are removed lazily (when touched) and actively (the server samples keys with a TTL about 10 times per second). Watch the Keyspace panel: the key flashes and disappears at zero.</li>
        <li>Use cases: sessions (your login is a SET session:… EX 3600), one-time codes, caches. A forgotten TTL can saturate memory.</li>
      </ul>
    </div>
  );
}

function Scan({ r, speed }) {
  const isScan = r.name === 'SCAN';
  const keys = (isScan ? r.reply?.[1] : r.reply) ?? [];
  return (
    <div>
      <Title t={isScan ? '5 · SCAN: walk the keyspace a little at a time' : '5 · KEYS: walk the entire keyspace at once'} s={EXPLAIN[r.name]} />
      <div className="row" style={{ gap: 6 }}>
        {keys.slice(0, 80).map((k, i) => (<motion.span key={k} className="chip mono" initial={{ opacity: 0, scale: 0.6 }} animate={{ opacity: 1, scale: 1 }} transition={{ delay: (i * 0.03) / speed }}>{k}</motion.span>))}
        {!keys.length && <span className="dim">no matching keys</span>}
      </div>
      {isScan ? <div className="banner ok">Next cursor: <b className="mono">{r.reply?.[0]}</b> {r.reply?.[0] === '0' ? '(0 = iteration complete)' : '→ run SCAN again with it'}. The server stays responsive between calls.</div>
        : <div className="banner warn"><Icon icon={faTriangleExclamation} /> O(N) and blocking: with millions of keys every other client waits. Prefer SCAN in production.</div>}
    </div>
  );
}

function PubSub({ r, speed }) {
  const p = usePhase([800], speed);
  if (r.name !== 'PUBLISH' && r.name !== 'SPUBLISH') {
    const chans = flat(r.reply).filter((_, i) => i % 3 === 1);
    return (<div><Title t={`5 · ${r.name}`} s={EXPLAIN[r.name]} /><div className="row">{chans.map((c) => <span key={c} className="chip"><Icon icon={faTowerBroadcast} /> {c}</span>)}</div>
      <ul className="bullets"><li>Messages published to these channels appear in your terminal and in the Monitor panel.</li><li>Pub/sub is fire-and-forget. For durable event logs use Streams (XADD) and consumer groups.</li></ul></div>);
  }
  const n = Number(r.reply) || 0;
  return (
    <div>
      <Title t="5 · PUBLISH: broadcast to subscribers" s={EXPLAIN.PUBLISH} />
      <div className="row" style={{ alignItems: 'center', gap: 30 }}>
        <div className="nodebox"><Icon icon={faTowerBroadcast} /> channel<div className="mono" style={{ color: 'var(--violet)' }}>{r.argv[1]}</div></div>
        <div style={{ position: 'relative', width: 200, height: 40 }}>
          {p >= 1 && <motion.span className="packet" style={{ position: 'absolute' }} initial={{ left: 0 }} animate={{ left: 120, opacity: [1, 1, 0] }} transition={{ duration: 0.9 / speed }}>{r.argv[2]}</motion.span>}
        </div>
        <div className="row" style={{ flexDirection: 'column', gap: 6 }}>
          {Array.from({ length: Math.min(n, 6) }, (_, i) => <motion.div key={i} className="chip" animate={p >= 1 ? { borderColor: ['#c3c0bc', '#dc382d', '#c3c0bc'] } : {}} transition={{ delay: 0.8 / speed }}>subscriber {i + 1}</motion.div>)}
          {n === 0 && <div className="chip">no subscribers: message dropped</div>}
        </div>
      </div>
    </div>
  );
}

function Server({ r }) {
  const text = formatReply(r.reply, r.error);
  return (
    <div>
      <Title t={`5 · ${r.name}`} s={EXPLAIN[r.name] ?? 'Server-level command: it does not touch a single key.'} />
      <pre className="code" style={{ maxHeight: 300, overflow: 'auto', color: r.error ? '#ff7a6b' : undefined }}>{text.split('\n').slice(0, 40).join('\n')}</pre>
      {r.name === 'BGSAVE' && <ul className="bullets"><li>RDB = compact point-in-time snapshot. AOF = log of every write (fsync always / everysec / no). Without persistence a restart starts empty.</li></ul>}
    </div>
  );
}

// ---------------------------------------------------------------- 6. replication
function Repl({ r, speed }) {
  const p = usePhase([700, 1400], speed);
  const rep = r.replication;
  const has = rep.replicas > 0;
  return (
    <div>
      <Title t="6 · Master → replica (asynchronous)" s="The master acknowledges the client first, then streams the write to its replicas. Fast, but a crash in between can lose the latest writes. WAIT n t asks for acknowledgements to strengthen durability." />
      <div className="row" style={{ alignItems: 'center', gap: 24 }}>
        <div className="nodebox" style={{ borderColor: 'var(--red)' }}><b>Master</b><div className="mono dim">offset {rep.offset}</div></div>
        <div style={{ position: 'relative', width: 220, height: 40, borderTop: '2px dashed var(--line2)', marginTop: 20 }}>
          {p >= 1 && has && <motion.span className="packet" style={{ position: 'absolute', top: -20 }} initial={{ left: 0 }} animate={{ left: 150 }} transition={{ duration: 0.7 / speed }}>{r.argv.slice(0, 3).join(' ')}</motion.span>}
        </div>
        <div className={`nodebox ${has ? '' : 'dashed'}`} style={has && p >= 2 ? { borderColor: 'var(--green)' } : {}}>
          <b>Replica</b>
          <div className="mono dim">{has ? (rep.replicaSnapshot ? (<><Icon icon={faCheck} /> {rep.replicaSnapshot.exists ? 'has the key' : 'key absent'}</>) : 'synced') : 'not connected'}</div>
        </div>
      </div>
      {p >= 2 && (has
        ? <div className="banner ok">WAIT {rep.replicas} 200 → acknowledged by {rep.acked} of {rep.replicas} replica(s) in {rep.waitMs} ms.</div>
        : <div className="banner">No replica is attached, so this write lives in one place only. Start one (see README: replicaof) to watch it propagate. Replication = copying data; persistence = writing to disk.</div>)}
    </div>
  );
}

// ---------------------------------------------------------------- 7. reply
function Reply({ r, speed }) {
  const p = usePhase([900], speed);
  return (
    <div>
      <Title t="7 · Reply → back to the client" s="The reply is RESP-encoded too: + simple string, - error, : integer, $ bulk string, * array." />
      <div className="row" style={{ alignItems: 'flex-start' }}>
        <div className="resp card" style={{ minWidth: 220 }}>
          {r.respReply.slice(0, 16).map((l, i) => (<motion.div key={i} className="line" initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ delay: (i * 0.08) / speed }}><span className={l.startsWith('-') ? 'err' : 'pfx'} style={l.startsWith('-') ? { color: '#ff7a6b' } : {}}>{l.length > 60 ? l.slice(0, 60) + '…' : l}</span><span className="crlf">\r\n</span></motion.div>))}
        </div>
        {p >= 1 && (
          <motion.div className="packet" initial={{ x: 0, opacity: 1 }} animate={{ x: -260, opacity: 0 }} transition={{ duration: 1 / speed, ease: 'easeIn' }}>
            <Icon icon={faArrowLeft} /> terminal: {formatReply(r.reply, r.error).split('\n')[0]}
          </motion.div>
        )}
      </div>
      <p className="muted">{r.synthetic ? 'Handled by the app layer.' : <>Round trip (app ⇄ Redis): <b className="mono" style={{ color: 'var(--green)' }}>{r.micros} µs</b>{r.micros < 1000 ? ' (under 1 ms: the data lives in RAM)' : ''}.</>}</p>
    </div>
  );
}

// ---------------------------------------------------------------- login: MongoDB step
function Mongo({ item, speed }) {
  const m = item.mongo;
  const p = usePhase([900], speed);
  return (
    <div>
      <Title t="MongoDB · durable documents on disk" s={m.note} />
      <div className="row" style={{ alignItems: 'center', gap: 30 }}>
        <svg className="cyl" viewBox="0 0 110 120"><ellipse cx="55" cy="18" rx="48" ry="14" fill="var(--card)" stroke="var(--ink)" /><path d="M7 18v84c0 8 21 14 48 14s48-6 48-14V18" fill="var(--card)" stroke="var(--ink)" /><text x="55" y="72" fill="var(--ink)" fontSize="13" textAnchor="middle">users</text></svg>
        <div>
          <div className="raw" style={{ fontSize: 14, color: 'var(--green)' }}>{m.op}</div>
          {p >= 1 && <motion.p {...fade} className="muted">{m.found === false ? 'No document found.' : 'Done'} in <b className="mono">{m.ms} ms</b>: a disk-backed query. Redis answers in microseconds; that is why sessions and hot data go to Redis.</motion.p>}
        </div>
      </div>
    </div>
  );
}

export const STAGE_COMPONENTS = { parse: Parse, resp: Resp, dispatch: Dispatch, hash: Hash, structure: Structure, atomic: Atomic, delete: Delete, ttl: Ttl, scan: Scan, pubsub: PubSub, server: Server, repl: Repl, reply: Reply, mongo: Mongo };
