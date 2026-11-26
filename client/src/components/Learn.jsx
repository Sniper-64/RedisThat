import { useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { keySlot, MASTERS } from '../../../shared/redislib.js';
import { SlotBar } from '../anim/stages.jsx';
import { Icon, faPlay, faCheck, faArrowLeft, faArrowRight } from '../icons.js';
import AttackLab from './AttackLab.jsx';
import MongoRedisLive from './MongoRedisLive.jsx';

const T = ({ c, onTry }) => <button className="try" onClick={() => onTry(c)} title="Run in the live terminal"><Icon icon={faPlay} className="try-icon" /> {c}</button>;

// ------------------------------------------------------------------ simulations
function LatencyRace() {
  const [go, setGo] = useState(0);
  const rows = [['Redis (RAM)', 0.2, 'var(--red)'], ['SSD read', 1.5, 'var(--amber)'], ['Disk database query', 8, 'var(--green)']];
  return (
    <div className="sim">
      <div className="row" style={{ alignItems: 'center' }}><b>Latency race</b><button className="btn small" onClick={() => setGo(go + 1)}><Icon icon={faPlay} /> Race</button><span className="dim">illustrative orders of magnitude</span></div>
      {rows.map(([n, ms, c]) => (
        <div key={n} style={{ margin: '10px 0' }}>
          <div className="row" style={{ justifyContent: 'space-between' }}><span>{n}</span><span className="mono dim">~{ms} ms</span></div>
          <div style={{ height: 8, background: 'var(--bg)', borderRadius: 4 }}>
            <motion.div key={go} style={{ height: 8, background: c, borderRadius: 4 }} initial={{ width: 0 }} animate={{ width: '100%' }} transition={{ duration: ms / 2, ease: 'linear' }} />
          </div>
        </div>
      ))}
    </div>
  );
}

function CacheAside() {
  const [cached, setCached] = useState(false);
  const [log, setLog] = useState([]);
  const get = () => {
    const lines = cached
      ? [['redis', 'GET user:42 → HIT', 0.2]]
      : [['redis', 'GET user:42 → MISS (nil)', 0.2], ['mongo', 'db.users.findOne({_id: 42})', 8.1], ['redis', 'SET user:42 {...} EX 60', 0.2]];
    setLog((l) => [{ id: Date.now(), lines, total: lines.reduce((n, x) => n + x[2], 0) }, ...l].slice(0, 4));
    setCached(true);
  };
  return (
    <div className="sim">
      <div className="row" style={{ alignItems: 'center' }}>
        <b>Cache-aside pattern</b>
        <button className="btn small" onClick={get}>Read user 42</button>
        <button className="btn small ghost" onClick={() => setCached(false)}>TTL expires</button>
        <span className="chip">{cached ? 'cached in Redis' : 'not cached'}</span>
      </div>
      <AnimatePresence initial={false}>
        {log.map((r) => (
          <motion.div key={r.id} initial={{ opacity: 0, height: 0 }} animate={{ opacity: 1, height: 'auto' }} style={{ marginTop: 10 }}>
            {r.lines.map(([db, t, ms], i) => (
              <motion.div key={i} className="mono" style={{ fontSize: 12 }} initial={{ opacity: 0, x: -10 }} animate={{ opacity: 1, x: 0 }} transition={{ delay: i * 0.4 }}>
                <span style={{ color: db === 'redis' ? 'var(--red)' : 'var(--green)' }}>{db.padEnd(6)}</span> {t} <span className="dim">{ms} ms</span>
              </motion.div>
            ))}
            <div className="dim" style={{ fontSize: 12 }}>total ≈ {r.total.toFixed(1)} ms</div>
          </motion.div>
        ))}
      </AnimatePresence>
      <p className="dim" style={{ fontSize: 12 }}>This app does exactly this for your profile: HGETALL user:&lt;id&gt;, and on a miss it reads MongoDB and writes the hash back with a TTL.</p>
    </div>
  );
}

function EvictionSim() {
  const CAP = 8;
  const [policy, setPolicy] = useState('allkeys-lru');
  const [items, setItems] = useState([]);
  const [msg, setMsg] = useState('');
  const [evicted, setEvicted] = useState(null);
  const clock = useRef(0);
  const add = (withTtl) => {
    clock.current++;
    const k = { k: `k${clock.current}`, used: clock.current, ttl: withTtl ? 10 + Math.floor(Math.random() * 90) : null };
    if (items.length < CAP) { setItems([...items, k]); setMsg(`SET ${k.k} → stored`); return; }
    let victim = null;
    if (policy === 'allkeys-lru') victim = items.reduce((a, b) => (a.used <= b.used ? a : b));
    if (policy === 'volatile-ttl') victim = items.filter((x) => x.ttl != null).sort((a, b) => a.ttl - b.ttl)[0];
    if (!victim) { setMsg(`(error) OOM command not allowed when used memory > 'maxmemory' (${policy}${policy === 'volatile-ttl' ? ': no key has a TTL' : ''})`); return; }
    setEvicted(victim.k);
    setTimeout(() => { setItems((it) => [...it.filter((x) => x !== victim), k]); setEvicted(null); }, 600);
    setMsg(`memory full → ${policy} evicts ${victim.k} (${policy === 'allkeys-lru' ? 'least recently used' : `shortest TTL ${victim.ttl}s`})`);
  };
  const touch = (x) => { clock.current++; setItems(items.map((i) => (i === x ? { ...i, used: clock.current } : i))); setMsg(`GET ${x.k} → access time updated`); };
  return (
    <div className="sim">
      <div className="row" style={{ alignItems: 'center' }}>
        <b>maxmemory = {CAP} keys</b>
        <select className="select" value={policy} onChange={(e) => setPolicy(e.target.value)} aria-label="Eviction policy">{['allkeys-lru', 'volatile-ttl', 'noeviction'].map((p) => <option key={p}>{p}</option>)}</select>
        <button className="btn small" onClick={() => add(false)}>SET key</button>
        <button className="btn small" onClick={() => add(true)}>SET key EX …</button>
        <button className="btn small ghost" onClick={() => { setItems([]); setMsg(''); }}>reset</button>
      </div>
      <div className="memslots" style={{ marginTop: 12 }}>
        {Array.from({ length: CAP }, (_, i) => items[i]).map((x, i) => (
          <motion.button key={x?.k ?? 'e' + i} className={`memslot ${x?.k === evicted ? 'evict' : ''}`} onClick={() => x && touch(x)} animate={x?.k === evicted ? { scale: [1, 1.1, 0.8], opacity: [1, 1, 0.2] } : { scale: 1, opacity: 1 }} title={x ? 'click = GET (marks as recently used)' : ''}>
            {x ? <><b>{x.k}</b><div className="dim">used @{x.used}</div>{x.ttl != null && <div style={{ color: 'var(--amber)' }}>ttl {x.ttl}s</div>}</> : <span className="dim">free</span>}
          </motion.button>
        ))}
      </div>
      <p className="mono" style={{ fontSize: 12, color: msg.startsWith('(error)') ? 'var(--red)' : 'var(--muted)' }}>{msg || 'Fill memory, click keys to "use" them, then keep writing.'}</p>
    </div>
  );
}

function SlotCalc() {
  const [key, setKey] = useState('user:42:profile');
  const s = keySlot(key);
  return (
    <div className="sim">
      <div className="row" style={{ alignItems: 'center' }}>
        <input className="input" value={key} onChange={(e) => setKey(e.target.value)} aria-label="Key" style={{ width: 280 }} />
        {['user:42:profile', 'user:{42}:cart', 'user:{42}:profile', 'session:9'].map((k) => <button key={k} className="btn small ghost" onClick={() => setKey(k)}>{k}</button>)}
      </div>
      <div className="calc" style={{ marginTop: 10 }}>
        CRC16("{s.hashed}") = {s.crcHex} = {s.crc} → {s.crc} mod 16384 = <b style={{ color: 'var(--amber)' }}>slot {s.slot}</b> → {MASTERS[s.master].name}
        {s.tagStart >= 0 && <div className="muted" style={{ fontSize: 13 }}>hash tag found: only "{s.hashed}" is hashed, so every user:{'{'}{s.hashed}{'}'}:* key lands on slot {s.slot}.</div>}
      </div>
      <SlotBar key={s.slot} slot={s.slot} master={s.master} />
    </div>
  );
}

function EventLoopSim() {
  const [pipe, setPipe] = useState(false);
  const [step, setStep] = useState(-1);
  const clients = [['A', 'var(--red)'], ['B', 'var(--teal)'], ['C', 'var(--violet)']];
  const cmds = [['A', 'INCR hits'], ['B', 'GET page'], ['A', 'INCR hits'], ['C', 'SADD tags x'], ['B', 'SET page v'], ['C', 'SMEMBERS tags']];
  const order = pipe ? [...cmds].sort((a, b) => a[0].localeCompare(b[0])) : cmds;
  useEffect(() => { if (step < 0 || step >= order.length) return; const t = setTimeout(() => setStep(step + 1), 600); return () => clearTimeout(t); }, [step, order.length]);
  return (
    <div className="sim">
      <div className="row" style={{ alignItems: 'center' }}>
        <b>One thread, one command at a time</b>
        <label className="row" style={{ gap: 6, alignItems: 'center' }}><input type="checkbox" checked={pipe} onChange={(e) => { setPipe(e.target.checked); setStep(-1); }} /> pipelining</label>
        <button className="btn small" onClick={() => setStep(0)}><Icon icon={faPlay} /> Run</button>
        <span className="chip">network round trips: {pipe ? 3 : 6}</span>
      </div>
      <div className="listrow" style={{ marginTop: 14 }}>
        {order.map(([c, t], i) => {
          const color = clients.find((x) => x[0] === c)[1];
          return (
            <motion.div key={i} className="lnode" style={{ borderColor: color, opacity: step > i ? 0.35 : 1 }} animate={step === i ? { scale: 1.12, y: -6 } : { scale: 1, y: 0 }}>
              <small style={{ color }}>client {c}</small>{t}{step > i && <> <Icon icon={faCheck} /></>}
            </motion.div>
          );
        })}
      </div>
      <p className="dim" style={{ fontSize: 12 }}>Commands never overlap, so each one is atomic without locks. Pipelining batches a client's commands into one round trip; MULTI/EXEC (or a Lua script) also guarantees nobody runs in between.</p>
    </div>
  );
}

function HASim() {
  const fresh = () => ({ nodes: { M: { role: 'master', up: true, data: [] }, R1: { role: 'replica', up: true, data: [] }, R2: { role: 'replica', up: true, data: [] } }, log: ['3 sentinels watching master M (quorum 2)'], n: 0 });
  const [s, setS] = useState(fresh);
  const [wait, setWait] = useState(false);
  const masterId = Object.keys(s.nodes).find((k) => s.nodes[k].role === 'master' && s.nodes[k].up);
  const write = () => {
    if (!masterId) return setS((x) => ({ ...x, log: ['(error) no master available, writes rejected', ...x.log] }));
    const v = `w${s.n + 1}`;
    setS((x) => { const n = structuredClone(x); n.n++; n.nodes[masterId].data.push(v); n.log.unshift(`${masterId} ← SET ${v} → OK${wait ? ' (WAIT: replicas acked first)' : ''}`); if (wait) for (const [k, node] of Object.entries(n.nodes)) if (k !== masterId && node.up) node.data.push(v); return n; });
    if (!wait) setTimeout(() => setS((x) => { const n = structuredClone(x); const m = n.nodes[masterId]; if (!m.up) return n; for (const [k, node] of Object.entries(n.nodes)) if (k !== masterId && node.up && !node.data.includes(v)) node.data.push(v); n.log.unshift(`async replication of ${v} reached replicas`); return n; }), 1500);
  };
  const kill = (id) => {
    setS((x) => { const n = structuredClone(x); n.nodes[id].up = false; n.log.unshift(`${id} is DOWN`); return n; });
    if (s.nodes[id].role !== 'master') return;
    setTimeout(() => setS((x) => {
      const n = structuredClone(x);
      const candidates = Object.entries(n.nodes).filter(([, v]) => v.up).sort((a, b) => b[1].data.length - a[1].data.length);
      if (!candidates.length) return n;
      const [newId] = candidates[0];
      const lost = n.nodes[id].data.filter((d) => !n.nodes[newId].data.includes(d));
      n.nodes[id].role = 'replica';
      n.nodes[newId].role = 'master';
      n.log.unshift(`sentinels agree (2/3 ≥ quorum): promote ${newId} to master, notify clients${lost.length ? ` · LOST unreplicated writes: ${lost.join(', ')}` : ' · no data lost'}`);
      return n;
    }), 1600);
  };
  const revive = (id) => setS((x) => { const n = structuredClone(x); const m = Object.values(n.nodes).find((v) => v.role === 'master' && v.up); n.nodes[id].up = true; if (m) n.nodes[id].data = [...m.data]; n.log.unshift(`${id} back: resyncs from the master as a replica`); return n; });
  return (
    <div className="sim">
      <div className="row" style={{ alignItems: 'center' }}>
        <b>Replication + Sentinel failover</b>
        <button className="btn small" onClick={write}>Write</button>
        <label className="row" style={{ gap: 6, alignItems: 'center' }}><input type="checkbox" checked={wait} onChange={(e) => setWait(e.target.checked)} /> WAIT 2 100</label>
        <button className="btn small ghost" onClick={() => setS(fresh())}>reset</button>
        <span className="dim" style={{ fontSize: 12 }}>Tip: write, then kill the master within 1.5 s.</span>
      </div>
      <div className="nodes" style={{ marginTop: 12 }}>
        {Object.entries(s.nodes).map(([id, n]) => (
          <motion.div key={id} layout className={`srv ${n.role === 'master' ? 'master' : ''} ${n.up ? '' : 'down'}`}>
            <h5>{id} · {n.role}{n.up ? '' : ' (down)'}</h5>
            <div className="data">{n.data.join(' ') || '∅'}</div>
            <div style={{ marginTop: 8 }}>{n.up ? <button className="btn small" onClick={() => kill(id)}>kill</button> : <button className="btn small" onClick={() => revive(id)}>restart</button>}</div>
          </motion.div>
        ))}
        <div className="srv" style={{ minWidth: 120 }}><h5>Sentinels</h5><div className="data">S1 S2 S3<br />quorum 2</div></div>
      </div>
      <div className="code" style={{ marginTop: 10, maxHeight: 130, overflow: 'auto', fontSize: 12 }}>{s.log.join('\n')}</div>
    </div>
  );
}

function PersistenceSim() {
  const [mode, setMode] = useState('rdb');
  const [fsync, setFsync] = useState('everysec');
  const [mem, setMem] = useState([]);
  const [rdb, setRdb] = useState([]);
  const [aofBuf, setAofBuf] = useState([]);
  const [aof, setAof] = useState([]);
  const [msg, setMsg] = useState('');
  const n = useRef(0);
  const aofOn = mode === 'aof' || mode === 'both';
  useEffect(() => {
    if (!aofOn || fsync === 'always') return;
    const t = setInterval(() => setAofBuf((b) => { if (b.length) setAof((a) => [...a, ...b]); return []; }), fsync === 'everysec' ? 1000 : 5000);
    return () => clearInterval(t);
  }, [aofOn, fsync]);
  const write = () => {
    const v = `w${++n.current}`;
    setMem((m) => [...m, v]);
    if (aofOn) (fsync === 'always' ? setAof : setAofBuf)((a) => [...a, v]);
  };
  const crash = () => {
    const recovered = aofOn ? aof : mode === 'rdb' ? rdb : mode === 'none' ? [] : rdb;
    const lost = mem.filter((x) => !recovered.includes(x));
    setMem([...recovered]);
    setAofBuf([]);
    setMsg(`restart → loaded ${recovered.length} writes from ${aofOn ? 'AOF' : mode === 'rdb' ? 'RDB snapshot' : 'nothing'} · lost: ${lost.join(', ') || 'none'}`);
  };
  const Box = ({ t, d, c }) => <div className="srv" style={{ borderColor: c }}><h5>{t}</h5><div className="data">{d.join(' ') || '∅'}</div></div>;
  return (
    <div className="sim">
      <div className="row" style={{ alignItems: 'center' }}>
        <b>Persistence</b>
        <select className="select" value={mode} onChange={(e) => setMode(e.target.value)} aria-label="Persistence mode">
          <option value="none">none</option><option value="rdb">RDB snapshots</option><option value="aof">AOF</option><option value="both">RDB + AOF</option>
        </select>
        {aofOn && <select className="select" value={fsync} onChange={(e) => setFsync(e.target.value)} aria-label="appendfsync">{['always', 'everysec', 'no'].map((x) => <option key={x}>{x}</option>)}</select>}
        <button className="btn small" onClick={write}>Write</button>
        {mode !== 'none' && mode !== 'aof' && <button className="btn small" onClick={() => { setRdb([...mem]); setMsg(`BGSAVE: fork → snapshot of ${mem.length} writes`); }}>BGSAVE</button>}
        <button className="btn small primary" onClick={crash}>Crash & restart</button>
      </div>
      <div className="nodes" style={{ marginTop: 12 }}>
        <Box t="RAM (dataset)" d={mem} c="var(--red)" />
        {mode !== 'none' && mode !== 'aof' && <Box t="dump.rdb (disk)" d={rdb} c="var(--blue)" />}
        {aofOn && <Box t="AOF page cache (not yet fsynced)" d={aofBuf} c="var(--amber)" />}
        {aofOn && <Box t="appendonly.aof (disk)" d={aof} c="var(--green)" />}
      </div>
      <p className="mono" style={{ fontSize: 12 }}>{msg || 'Write a few values, maybe BGSAVE, then crash.'}</p>
    </div>
  );
}

function SecuritySim({ onTry }) {
  const measures = [
    ['bind', 'Private network (bind 127.0.0.1)', 'Internet scanners can reach port 6379.'],
    ['auth', 'Strong password + ACLs', 'Anyone connecting can read and write everything.'],
    ['tls', 'TLS on clients, replication and cluster bus', 'Traffic (and passwords) can be sniffed.'],
    ['cmds', 'Dangerous commands disabled', 'FLUSHALL / CONFIG / DEBUG let an attacker wipe data or load malware (cryptomining, ransom).'],
    ['upd', 'Security updates', 'Known CVEs stay exploitable.'],
  ];
  const [on, setOn] = useState({});
  const open = measures.filter(([k]) => !on[k]);
  return (
    <div className="sim">
      <b>Harden the server</b>
      {measures.map(([k, label]) => (
        <label key={k} className="row" style={{ gap: 8, alignItems: 'center', margin: '6px 0' }}><input type="checkbox" checked={!!on[k]} onChange={(e) => setOn({ ...on, [k]: e.target.checked })} />{label}</label>
      ))}
      <div className={`banner ${open.length ? 'warn' : 'ok'}`}>{open.length ? open.map(([, , risk]) => <div key={risk}>• {risk}</div>) : 'Hardened. This sandbox applies the command rule: try it →'}</div>
      <div style={{ marginTop: 8 }}><T c="FLUSHALL" onTry={onTry} /><T c="CONFIG SET maxmemory 1" onTry={onTry} /><T c="KEYS *" onTry={onTry} /><T c="SCAN 0 COUNT 10" onTry={onTry} /></div>
    </div>
  );
}

// ------------------------------------------------------------------ sections (one per slide)
const SECTIONS = [
  ['overview', 'What is Redis?'], ['types', 'Data types'], ['history', 'History'], ['usecases', 'Use cases'],
  ['mongo', 'Redis + MongoDB'], ['mongolive', 'MongoDB + Redis, live'], ['manage', 'Keys, TTL, memory'], ['distribution', 'Distribution & atomicity'],
  ['ha', 'Availability & persistence'], ['failures', 'Failures & attacks'], ['attacks', 'Attack lab'], ['install', 'Installation'],
  ['crud', 'CRUD commands'], ['summary', 'Strengths & limits'], ['demo', 'Live demo'], ['refs', 'References'],
].map(([id, t], i) => [id, String(i + 1).padStart(2, '0'), t]);

export default function Learn({ onTry, onProfileChange }) {
  const [sec, setSec] = useState('overview');
  const main = useRef(null);
  useEffect(() => { main.current?.scrollTo(0, 0); }, [sec]);
  const idx = SECTIONS.findIndex((s) => s[0] === sec);
  const [, num, title] = SECTIONS[idx];
  const Try = ({ c }) => <T c={c} onTry={onTry} />;

  const body = {
    overview: (<>
      <p className="muted" style={{ fontSize: 16 }}>Remote Dictionary Server: an open-source storage engine that keeps key-value pairs in memory, where each value is a true data structure.</p>
      <div className="grid3">
        <div className="card"><div className="big">&lt; 1 ms</div><h4>In memory</h4><p className="muted">Data lives in RAM: routine reads and writes complete in under a millisecond, even under heavy load. Every animation in the lab shows the real round-trip time in µs.</p></div>
        <div className="card"><div className="big">Structures</div><h4>Rich</h4><p className="muted">Strings, hashes, lists, sets, sorted sets, streams and probabilistic types, manipulated server-side.</p></div>
        <div className="card"><div className="big">Multi-purpose</div><h4>Cache, database, broker</h4><p className="muted">Application cache, primary database, sessions, message queues and publish/subscribe messaging.</p></div>
      </div>
      <LatencyRace />
    </>),
    types: (<>
      <p className="muted">Much more than strings. Each row runs a real command so you can watch the structure being built.</p>
      <table className="t"><thead><tr><th>Type</th><th>Typical use</th><th>Try it</th></tr></thead><tbody>
        <tr><td>String</td><td>Cache, counters, tokens</td><td><Try c="SET page:home <html>" /><Try c="INCR page:views" /></td></tr>
        <tr><td>Hash</td><td>Objects with fields, e.g. a user profile</td><td><Try c="HSET user:42:profile name Lina city Sfax" /><Try c="HGETALL user:42:profile" /></td></tr>
        <tr><td>List</td><td>Queues, latest items</td><td><Try c="LPUSH latest:posts p3 p2 p1" /><Try c="RPOP latest:posts" /></td></tr>
        <tr><td>Set</td><td>Tags, membership, intersections</td><td><Try c="SADD post:1:tags redis db" /><Try c="SADD post:2:tags redis cache" /><Try c="SINTER post:1:tags post:2:tags" /></td></tr>
        <tr><td>Sorted set</td><td>Leaderboards, time windows</td><td><Try c="ZADD scores 300 ana 120 ben 450 cid" /><Try c="ZREVRANGE scores 0 2 WITHSCORES" /></td></tr>
        <tr><td>Stream</td><td>Event log, consumer groups</td><td><Try c="XADD orders * item book qty 2" /><Try c="XRANGE orders - +" /></td></tr>
        <tr><td>HyperLogLog, bitmap</td><td>Approximate counting, presence at scale</td><td><Try c="PFADD uniq:today u1 u2 u3 u2" /><Try c="PFCOUNT uniq:today" /><Try c="SETBIT present 3 1" /><Try c="BITCOUNT present" /></td></tr>
      </tbody></table>
      <div className="card" style={{ marginTop: 14 }}><div className="big">Redis 8</div><p className="muted">JSON, search, time series and probabilistic filters are built into the core engine. <Try c={'JSON.SET doc $ \'{"name":"Redis","v":8}\''} /> <Try c="JSON.GET doc $.name" /> (works when your server is Redis 8; older servers answer "unknown command").</p></div>
    </>),
    history: (<>
      <div className="timeline">
        {[['2009', 'Created by Salvatore Sanfilippo (antirez) to solve a web performance problem.'], ['2015', 'Redis 3.0: Redis Cluster, native partitioning.'], ['2018', 'Redis 5.0: the Stream type, following modules in Redis 4.0 (2017).'], ['2020', 'Redis 6.0: access control lists (ACLs) and multithreaded I/O.'], ['2024–25', 'RSALv2 / SSPL licences in 2024. Redis 8 (2025) adds AGPLv3, JSON, search and time series.']].map(([y, t], i) => (
          <motion.div key={y} className="card" style={{ position: 'relative' }} initial={{ opacity: 0, y: 20 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: i * 0.15 }}>
            <span className="dot" style={{ top: -30, left: 10, position: 'absolute', width: 20, height: 20, borderRadius: '50%', background: 'var(--red)' }} />
            <div className="big" style={{ fontSize: 24 }}>{y}</div><p className="muted" style={{ fontSize: 13 }}>{t}</p>
          </motion.div>
        ))}
      </div>
      <p className="dim" style={{ fontSize: 12 }}>Sources: documentation and release notes, redis.io. <Try c="INFO server" /> shows the version you are running.</p>
    </>),
    usecases: (<>
      <div className="grid3">
        {[['Application cache', 'Database reads kept in memory, with a TTL to limit staleness.', ['SET cache:product:7 "{json}" EX 60', 'GET cache:product:7']],
          ['Sessions', 'Web sessions shared across several servers, expired automatically. Your own login is one: see the session timer in the header.', ['SET session:demo u42 EX 30', 'TTL session:demo']],
          ['Leaderboards', 'Scores and trends updated live using sorted sets.', ['ZADD game 10 ana 25 ben', 'ZINCRBY game 30 ana', 'ZREVRANGE game 0 -1 WITHSCORES']],
          ['Rate limiting', 'Counters with expiry to limit requests per client. This app limits you the same way (header badge).', ['INCR rl:ip:1.2.3.4', 'EXPIRE rl:ip:1.2.3.4 60']],
          ['Messaging and streams', 'Pub/sub, streams and task queues to broadcast events.', ['SUBSCRIBE alerts', 'PUBLISH alerts "disk 90%"', 'XADD jobs * task resize']],
          ['AI and real time', 'Semantic caching of LLM responses, vector recommendations, agent memory.', ['SET llm:cache:9f2c "Paris is the capital of France" EX 3600', 'LPUSH agent:7:memory "user likes jazz"']],
        ].map(([t, d, cmds]) => (<div key={t} className="card"><h4>{t}</h4><p className="muted" style={{ fontSize: 13 }}>{d}</p>{cmds.map((c) => <Try key={c} c={c} />)}</div>))}
      </div>
      <div className="banner" style={{ marginTop: 16 }}><b style={{ color: 'var(--red)' }}>Redis + MongoDB</b>: Redis acts as a cache and fast ingestion buffer; MongoDB stores large volumes on disk. The two complement each other.</div>
    </>),
    mongo: (<>
      <table className="t"><thead><tr><th>Criterion</th><th>Redis</th><th>MongoDB</th></tr></thead><tbody>
        <tr><td>Model</td><td>Key-value and data structures in memory</td><td>Documents stored on disk</td></tr>
        <tr><td>Typical role</td><td>Cache, ingestion buffer, real time</td><td>Durable storage of large volumes</td></tr>
        <tr><td>Data access</td><td>Direct access by key, very fast</td><td>Rich queries on documents</td></tr>
      </tbody></table>
      <p className="muted">Together they complement each other: Redis absorbs frequent updates and speeds up reads, while MongoDB keeps the data durably. RedisThat itself is built this way: accounts in MongoDB, sessions and cached profiles in Redis.</p>
      <CacheAside />
      <p className="dim" style={{ fontSize: 12 }}>Source: IBM, “MongoDB”; Redis documentation.</p>
    </>),
    manage: (<>
      <div className="grid3">
        <div className="card"><h4>Keys</h4><p className="muted">A unique name per item, with a readable convention: <b>object:id:field</b></p><div className="code">user:42:profile</div><Try c="SET user:42:email lina@example.com" /></div>
        <div className="card"><h4>Time to live</h4><p className="muted">EXPIRE and TTL automatically remove temporary data: sessions, codes, caches.</p><div className="code">EXPIRE session:9 3600</div><Try c="SET session:9 u42" /><Try c="EXPIRE session:9 20" /><Try c="TTL session:9" /></div>
        <div className="card"><h4>Capped memory</h4><p className="muted">maxmemory sets the limit; the eviction policy (allkeys-lru, volatile-ttl, noeviction) decides what to remove.</p><div className="code">maxmemory 2gb</div><Try c="CONFIG GET maxmemory" /><Try c="CONFIG GET maxmemory-policy" /></div>
      </div>
      <h3>Eviction, simulated</h3>
      <EvictionSim />
      <h3>Compact encodings</h3>
      <p className="muted">Small structures are stored in compact form (listpack, intset), then converted automatically beyond configurable thresholds, which saves memory. Watch the encoding banner in the animation:</p>
      <Try c="SADD ids 1 2 3" /><Try c="OBJECT ENCODING ids" /><Try c="SADD ids hello" /><Try c="OBJECT ENCODING ids" /><Try c="CONFIG GET set-max-intset-entries" />
    </>),
    distribution: (<>
      <p className="muted">user:42:profile → CRC16(key) mod 16,384 → slot 0–16,383 → the master that owns the range.</p>
      <SlotCalc />
      <div className="grid3" style={{ marginTop: 14 }}>
        <div className="card"><h4>Hash tags</h4><p className="muted">Braces fix the part hashed by CRC16: these two keys land on the same slot, which enables multi-key operations. Downside: grouping can create hot spots.</p><div className="code">user:{'{42}'}:cart   user:{'{42}'}:profile</div><Try c="SET user:{42}:cart c; SET user:{42}:profile p" /></div>
        <div className="card"><h4>Atomic processing</h4><p className="muted">An event loop executes each command: every operation is atomic, with no visible locking. Pipelining batches commands; MULTI/EXEC or a Lua script runs several steps server-side.</p><Try c="INCR counter; INCR counter; GET counter" /><Try c="MULTI" /><Try c="INCR stock" /><Try c="EXEC" /></div>
      </div>
      <EventLoopSim />
    </>),
    ha: (<>
      <div className="grid3">
        <div className="card"><div className="kicker">Copy</div><h4>Replication</h4><p className="muted" style={{ fontSize: 13 }}>The master propagates its writes to replicas, which serve reads and backups. Asynchronous: fast, but a data-loss window exists. WAIT n t strengthens durability.</p></div>
        <div className="card"><div className="kicker">Failover</div><h4>Sentinel</h4><p className="muted" style={{ fontSize: 13 }}>Monitors masters and replicas, reaches a quorum, promotes a replica and notifies clients. Protects a single dataset.</p></div>
        <div className="card"><div className="kicker">Partitioning</div><h4>Redis Cluster</h4><p className="muted" style={{ fontSize: 13 }}>16,384 slots spread across at least 3 masters, per-shard replication, automatic failover. For data too large for one machine.</p></div>
        <div className="card"><div className="kicker">Disk</div><h4>Persistence</h4><p className="muted" style={{ fontSize: 13 }}>RDB: compact snapshots. AOF: write log (fsync always, everysec or no). The two can be combined. Without persistence, a restart starts empty.</p></div>
      </div>
      <HASim />
      <div className="sim">
        <b>Redis Cluster: 3 masters, each with a replica</b>
        <div className="nodes" style={{ marginTop: 10 }}>{MASTERS.map((m) => (<div key={m.name} className="srv master"><h5>{m.name}</h5><div className="data">slots {m.from}–{m.to}</div><div className="srv" style={{ marginTop: 8, minWidth: 0 }}><div className="data">replica of {m.name}</div></div></div>))}</div>
        <p className="dim" style={{ fontSize: 12 }}>Every key in the lab shows which master would own it (Hash slot step and Keyspace panel).</p>
      </div>
      <PersistenceSim />
      <div className="banner">Two distinct needs: replication = copying data · persistence = writing to disk. <Try c="INFO replication" /><Try c="INFO persistence" /><Try c="BGSAVE" /></div>
    </>),
    failures: (<>
      <div className="grid3">
        <div className="card"><h4>When a failure occurs</h4><ul className="bullets"><li>Replica down: reads are redirected, then it resyncs when it comes back.</li><li>Master down: a replica is promoted; the latest unreplicated writes may be lost.</li><li>Network partition: the minority does not fail over; min-replicas-to-write blocks isolated writes.</li></ul><p className="dim" style={{ fontSize: 12 }}>Play each case in the failover simulator (section 06).</p></div>
        <div className="card"><h4>When under attack</h4><ul className="bullets"><li>Server exposed without authentication: a classic target for cryptomining or ransom.</li><li>KEYS or long Lua scripts: denial of service. Prefer SCAN.</li><li>Injection: the protocol is binary and needs no escaping, so no injection via a normal client (see the RESP step).</li></ul></div>
      </div>
      <SecuritySim onTry={onTry} />
    </>),
    install: (<>
      <h3>Docker</h3><div className="code">docker run -d --name redis -p 6379:6379 redis:8</div>
      <h3>Ubuntu / Debian</h3><div className="code">sudo apt update && sudo apt install redis-server</div>
      <p className="muted">From source: redis-stable.tar.gz from download.redis.io, then make && make test. On Windows, use Docker, WSL or a compatible server such as Memurai (see the README).</p>
      <h3>Check</h3><div className="code">$ redis-cli ping{'\n'}<span style={{ color: 'var(--red)' }}>PONG</span></div>
      <p><Try c="PING" /> The redis.conf file sets the port, memory, persistence and security.</p>
    </>),
    crud: (<>
      <div className="grid3">
        {[['Create', ['SET user:1:name “Yassine"', 'HSET user:1 city “Djerba" age 21', 'EXPIRE user:1:name 3600']],
          ['Read', ['GET user:1:name', 'HGETALL user:1', 'TTL user:1:name']],
          ['Update', ['INCR user:1:visits', 'HSET user:1 city "Tunis"', 'SET user:1:name “Mansour" XX']],
          ['Delete', ['HDEL user:1 age', 'DEL user:1:name', 'UNLINK user:1']]].map(([t, cmds]) => (
          <div key={t} className="card"><div className="kicker">{t}</div>{cmds.map((c) => <div key={c}><Try c={c} /></div>)}</div>
        ))}
      </div>
      <p className="muted">XX: writes only if the key already exists · UNLINK: deletes without blocking the server.</p>
      <button className="btn primary" onClick={() => ['SET user:1:name “Yassine"', 'HSET user:1 city “Djerba" age 21', 'EXPIRE user:1:name 3600', 'GET user:1:name', 'HGETALL user:1', 'TTL user:1:name', 'INCR user:1:visits', 'HSET user:1 city "Tunis"', 'SET user:1:name “Mansour" XX', 'HDEL user:1 age', 'DEL user:1:name', 'UNLINK user:1'].forEach(onTry)}><Icon icon={faPlay} /> Run all 12 in order</button>
    </>),
    summary: (<>
      <div className="grid3">
        <div className="card"><h4>Strengths</h4><ul className="bullets"><li>Very low latency thanks to RAM</li><li>Rich structures, server-side operations</li><li>Replication, Sentinel and Cluster: availability and scalability</li><li>Varied uses: cache, database, broker, real time</li></ul></div>
        <div className="card"><h4 style={{ color: 'var(--red)' }}>Limitations</h4><ul className="bullets"><li>Data limited by RAM: high memory cost</li><li>No joins or relational queries</li><li>Asynchronous replication: possible data loss on failure</li><li>Large objects, forgotten TTLs: latency, saturated memory, active data evicted</li></ul></div>
      </div>
      <div className="banner"><b>Key takeaway:</b> ideal alongside a primary database, or on its own when the data fits in memory.</div>
    </>),
    demo: (<>
      <p className="muted" style={{ fontSize: 16 }}>Switch to the live platform to watch Redis work in real time: data types, TTLs, replication and the CRUD commands from earlier, running live.</p>
      <button className="btn primary" style={{ padding: '12px 22px' }} onClick={() => ['SET user:1:name “Yassine"', 'HSET user:1 city “Djerba" age 21', 'LPUSH queue job1 job2', 'SADD tags redis nosql', 'ZADD leaderboard 120 alice 95 bob', 'SET otp:1 4242 EX 12', 'INCR user:1:visits'].forEach(onTry)}>Let’s dive into the platform <Icon icon={faArrowRight} /></button>
    </>),
    attacks: <AttackLab />,
    mongolive: <MongoRedisLive onProfileChange={onProfileChange} />,
    refs: (<>
      <ol className="bullets" style={{ fontSize: 14 }}>
        <li><a href="https://redis.io/docs" target="_blank" rel="noreferrer">Redis documentation</a>, redis.io/docs (accessed 2026)</li>
        <li>Redis release notes: Redis 8.0 (2025) and the 8.x series, redis.io</li>
        <li><a href="https://redis.io/docs/latest/operate/oss_and_stack/reference/cluster-spec/" target="_blank" rel="noreferrer">Redis Cluster specification</a></li>
        <li><a href="https://redis.io/docs/latest/operate/oss_and_stack/management/security/" target="_blank" rel="noreferrer">Redis security guide</a></li>
        <li>Redis licensing announcements (2024, 2025), redis.io/blog</li>
        <li>IBM, “What is MongoDB?”, ibm.com/think</li>
        <li>J. L. Carlson, Redis in Action, Manning, 2013</li>
      </ol>
      <div className="card" style={{ marginTop: 14 }}><h4>Explore the code</h4><p className="muted">This repository is the companion: shared/redislib.js (CRC16, RESP, tokenizer), server/src/trace.js (real Redis tracing), client/src/anim (command → animation mapper). Useful for your future PFE (final-year project).</p></div>
      <div className="card" style={{ marginTop: 14 }}><h4>Author</h4><p className="muted" style={{ margin: 0 }}>RedisThat was designed and built by <b style={{ color: 'var(--ink)' }}>Yassine Aroua</b> for a Big Data course presentation on Redis.</p></div>
      <div className="banner ok" style={{ marginTop: 20 }}><b>Thank you · Questions?</b> Redis: the in-memory key-value database for Big Data.</div>
    </>),
  };

  return (
    <div className="learn">
      <nav aria-label="Lessons">
        {SECTIONS.map(([id, n, t]) => <button key={id} className={sec === id ? 'on' : ''} onClick={() => setSec(id)}><span>{n}</span>{t}</button>)}
      </nav>
      <main ref={main}>
        <div className="kicker">{num} · {title}</div>
        <h2>{title}</h2>
        <AnimatePresence mode="wait"><motion.div key={sec} initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }}>{body[sec]}</motion.div></AnimatePresence>
        <div className="row" style={{ marginTop: 30 }}>
          {idx > 0 && <button className="btn" onClick={() => setSec(SECTIONS[idx - 1][0])}><Icon icon={faArrowLeft} /> {SECTIONS[idx - 1][2]}</button>}
          <span className="spacer" />
          {idx < SECTIONS.length - 1 && <button className="btn" onClick={() => setSec(SECTIONS[idx + 1][0])}>{SECTIONS[idx + 1][2]} <Icon icon={faArrowRight} /></button>}
        </div>
      </main>
    </div>
  );
}
