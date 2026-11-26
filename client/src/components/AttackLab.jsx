import { useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { api } from '../api.js';
import { formatReply } from '../../../shared/redislib.js';
import { Icon, faPlay, faUserSecret, faMask, faSkullCrossbones, faEye, faSyringe, faHourglassHalf, faBolt, faMemory, faShieldHalved, faTriangleExclamation, faCircleCheck } from '../icons.js';

// Every attack sends real requests to the API and real commands to Redis; the log shows exactly what came back.
const exec = async (line) => {
  try {
    const d = await api('/exec', { method: 'POST', body: { line } });
    return { ok: true, d, text: d.print.map((p) => formatReply(p.reply, p.error)).join('\n'), error: d.print.some((p) => p.error) };
  } catch (e) {
    return { ok: false, status: e.status, text: `HTTP ${e.status ?? '?'}: ${e.message}`, error: true };
  }
};
const randomHex = (n) => [...crypto.getRandomValues(new Uint8Array(n))].map((b) => b.toString(16).padStart(2, '0')).join('');

const ATTACKS = [
  {
    id: 'noauth', icon: faUserSecret, title: 'Connect without credentials',
    goal: 'An attacker scans the internet for an open Redis port and sends commands with no password.',
    async run(log) {
      log('req', 'POST /api/exec  (no Authorization header)  KEYS *');
      const r = await fetch('/api/exec', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ line: 'KEYS *' }) });
      log('bad', `HTTP ${r.status}: ${(await r.json()).error}`);
      return r.status === 401 ? 'blocked' : 'exposed';
    },
    fix: 'Redis: bind 127.0.0.1, requirepass / ACL users, protected-mode on. Here the API refuses before Redis is ever reached.',
  },
  {
    id: 'forge', icon: faMask, title: 'Forge a session token',
    goal: 'Guess or steal a session ID to impersonate someone.',
    async run(log) {
      const token = randomHex(24);
      log('req', `GET session:${token.slice(0, 12)}…  (random 192-bit token)`);
      const r = await fetch('/api/auth/me', { headers: { Authorization: `Bearer ${token}` } });
      log('bad', `HTTP ${r.status}: ${(await r.json()).error}`);
      log('', 'Redis returned nil: that key does not exist, so there is no session.');
      return r.status === 401 ? 'blocked' : 'exposed';
    },
    fix: '192 random bits cannot be guessed; the TTL limits how long a stolen token works; logout DELs the key at once.',
  },
  {
    id: 'wipe', icon: faSkullCrossbones, title: 'Wipe or reconfigure the server',
    goal: 'Destroy all data, plant a malicious config or crash the server: the classic ransom attack.',
    async run(log) {
      let all = true;
      for (const c of ['FLUSHALL', 'FLUSHDB', 'CONFIG SET dir /tmp', 'CONFIG SET requirepass hacked', 'SHUTDOWN NOSAVE', 'DEBUG SEGFAULT', 'MODULE LOAD /tmp/evil.so']) {
        log('req', c);
        const r = await exec(c);
        log(r.error ? 'bad' : 'good', r.text);
        all &&= r.error;
      }
      return all ? 'blocked' : 'exposed';
    },
    fix: 'Disable or rename dangerous commands (rename-command, or an ACL user with -@dangerous) and never run Redis as root.',
  },
  {
    id: 'snoop', icon: faEye, title: 'Read other users’ sessions',
    goal: 'Use Redis commands to find session tokens and hijack accounts.',
    async run(log) {
      let safe = true;
      for (const c of ['SELECT 0', 'KEYS session:*', 'SUBSCRIBE __keyevent@0__:expired']) {
        log('req', c);
        const r = await exec(c);
        log(r.error ? 'bad' : 'good', r.text);
        if (!r.error && c.startsWith('KEYS') && r.d.print[0].reply?.length) safe = false;
      }
      log('', 'Sessions live in DB 0; the terminal is pinned to DB 1, so there is nothing to find.');
      return safe ? 'blocked' : 'exposed';
    },
    fix: 'Separate data by database or, better, by ACL key patterns (~app:*), and keep secrets out of shared instances.',
  },
  {
    id: 'inject', icon: faSyringe, title: 'Protocol injection',
    goal: 'Hide a second command inside a value, hoping the server executes it.',
    async run(log) {
      const size = async () => (await exec('DBSIZE')).d?.print[0].reply;
      const before = await size();
      log('req', 'SET attack:inject "x\\r\\nFLUSHALL\\r\\n"');
      const r = await exec('SET attack:inject "x\\r\\nFLUSHALL\\r\\n"');
      const resp = r.d?.results[0]?.resp ?? [];
      log('', `sent as RESP: ${resp[5]} = length prefix → the whole thing is one ${resp[5]?.slice(1)}-byte argument, not a command`);
      log('good', r.text);
      const after = await size();
      log('req', 'GET attack:inject');
      log('good', (await exec('GET attack:inject')).text);
      log('', `DBSIZE before ${before}, after ${after}: nothing was flushed.`);
      await exec('DEL attack:inject');
      return after >= before ? 'harmless' : 'exposed';
    },
    fix: 'RESP is length-prefixed and binary-safe, so values are never parsed as commands. Never build raw protocol by string concatenation.',
  },
  {
    id: 'dos', icon: faHourglassHalf, title: 'Freeze the server (denial of service)',
    goal: 'Run something slow: the single thread blocks every other client while it runs.',
    async run(log) {
      for (const c of ['DEBUG SLEEP 30', 'EVAL "while true do end" 0']) {
        log('req', c);
        log('bad', (await exec(c)).text);
      }
      const keys = await exec('KEYS *');
      const scan = await exec('SCAN 0 COUNT 10');
      const n = keys.d?.print[0].reply?.length ?? 0;
      log('req', 'KEYS *');
      log('', `allowed here (for teaching): walked ${n} keys in ${keys.d?.results[0]?.micros} µs, in one blocking call`);
      log('req', 'SCAN 0 COUNT 10');
      log('good', `${scan.d?.results[0]?.micros} µs for a small batch; the cursor lets other clients run in between`);
      return 'exposed';
    },
    fix: 'Rename KEYS and use SCAN; keep Lua short (busy-reply-threshold, SCRIPT KILL); watch SLOWLOG. With millions of keys, KEYS freezes production.',
  },
  {
    id: 'memory', icon: faMemory, title: 'Exhaust memory with one command',
    goal: 'A tiny command that makes Redis allocate hundreds of MB, or build a giant reply.',
    async run(log) {
      let all = true;
      for (const c of ['SETRANGE attack:big 500000000 x', 'SETBIT attack:big 4000000000 1', 'BITFIELD attack:big SET u8 #900000000 1', 'SRANDMEMBER tags -100000000']) {
        log('req', c);
        const r = await exec(c);
        log(r.error ? 'bad' : 'good', r.text);
        all &&= r.error;
      }
      return all ? 'blocked' : 'exposed';
    },
    fix: 'Set maxmemory with an eviction policy, cap argument sizes at the API, and restrict commands per user with ACLs.',
  },
  {
    id: 'flood', icon: faBolt, title: 'Flood the API (brute force)',
    goal: 'Send requests as fast as possible to guess passwords or overload the server.',
    warn: 'Uses up your command quota for the rest of this minute.',
    async run(log) {
      log('req', 'firing PING requests in bursts of 20…');
      for (let sent = 0; sent < 400; sent += 20) {
        const rs = await Promise.all(Array.from({ length: 20 }, () => exec('PING')));
        const hit = rs.find((r) => r.status === 429);
        if (hit) {
          log('bad', hit.text);
          log('', `stopped after ~${sent + 20} requests: the INCR counter passed the limit, EXPIRE 60 resets it.`);
          return 'blocked';
        }
        log('', `${sent + 20} sent, counter ${rs.at(-1).d?.rate?.count ?? '?'}`);
      }
      return 'exposed';
    },
    fix: 'Rate limit per client with INCR + EXPIRE (as this app does), plus maxclients and timeout on the server.',
  },
];

const VERDICT = {
  blocked: [faShieldHalved, 'Blocked'], harmless: [faCircleCheck, 'Harmless'], exposed: [faTriangleExclamation, 'Risk shown'],
};

function Attack({ a }) {
  const [lines, setLines] = useState([]);
  const [verdict, setVerdict] = useState(null);
  const [busy, setBusy] = useState(false);
  const run = async () => {
    setBusy(true); setLines([]); setVerdict(null);
    const log = (kind, text) => setLines((l) => [...l, { kind, text }]);
    try { setVerdict(await a.run(log)); } catch (e) { log('bad', e.message); }
    setBusy(false);
  };
  return (
    <div className="attack">
      <header>
        <span className="ico"><Icon icon={a.icon} /></span>
        <h4>{a.title}</h4>
        {verdict && <span className={`verdict ${verdict}`}><Icon icon={VERDICT[verdict][0]} /> {VERDICT[verdict][1]}</span>}
      </header>
      <p style={{ margin: 0 }}>{a.goal}</p>
      <div className="row" style={{ alignItems: 'center', gap: 10 }}>
        <button className="btn" onClick={run} disabled={busy}><Icon icon={faPlay} /> {busy ? 'Attacking…' : 'Launch attack'}</button>
        {a.warn && <span className="dim" style={{ fontSize: 13 }}>{a.warn}</span>}
      </div>
      {lines.length > 0 && (
        <div className="log" aria-live="polite">
          <AnimatePresence initial={false}>
            {lines.map((l, i) => (
              <motion.div key={i} className={l.kind} initial={{ opacity: 0, x: -8 }} animate={{ opacity: 1, x: 0 }}>{l.kind === 'req' ? '> ' : ''}{l.text}</motion.div>
            ))}
          </AnimatePresence>
        </div>
      )}
      <div className="fix"><b style={{ color: 'var(--ink)' }}>Countermeasure:</b> {a.fix}</div>
    </div>
  );
}

export default function AttackLab() {
  return (
    <>
      <p>Each card launches a real attack against this app's API and Redis server, then shows the server's actual answer and the countermeasure behind it. Nothing here can damage the server: that is the point.</p>
      <div className="attacks">{ATTACKS.map((a) => <Attack key={a.id} a={a} />)}</div>
    </>
  );
}
