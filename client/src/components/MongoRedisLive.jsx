import { useCallback, useEffect, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { api } from '../api.js';
import { Icon, faServer, faMemory, faDatabase, faArrowsLeftRight, faArrowRight, faBookOpen, faTrashCan, faStopwatch, faPen } from '../icons.js';

// Real cache-aside on YOUR profile: every button calls the API, which runs the actual Redis and MongoDB operations and times them.
export default function MongoRedisLive({ onProfileChange }) {
  const [state, setState] = useState(null);
  const [runs, setRuns] = useState([]); // [{ id, label, steps }]
  const [active, setActive] = useState(null); // 'redis' | 'mongo' while a step plays
  const [name, setName] = useState('');
  const [stats, setStats] = useState({ hit: [], miss: [] });
  const [error, setError] = useState('');
  const [now, setNow] = useState(Date.now());
  const [fetchedAt, setFetchedAt] = useState(Date.now());

  const load = useCallback(() => api('/cache/state').then((s) => { setState(s); setFetchedAt(Date.now()); setName((n) => n || s.mongo?.displayName || ''); }).catch((e) => setError(e.message)), []);
  useEffect(() => { load(); const t = setInterval(() => setNow(Date.now()), 250); return () => clearInterval(t); }, [load]);

  const ttlLeft = state?.redis.ttl > 0 ? Math.max(0, Math.ceil(state.redis.ttl - (now - fetchedAt) / 1000)) : state?.redis.ttl;
  useEffect(() => { if (state?.redis.ttl > 0 && ttlLeft === 0) setTimeout(load, 600); }, [ttlLeft]); // eslint-disable-line react-hooks/exhaustive-deps

  const act = async (label, path, body) => {
    setError('');
    try {
      const d = await api(path, { method: 'POST', body });
      setRuns((r) => [{ id: Date.now(), label, steps: d.steps, cache: d.cache }, ...r].slice(0, 6));
      for (const s of d.steps) { setActive(s.store); await new Promise((r) => setTimeout(r, 450)); }
      setActive(null);
      if (d.cache) {
        const total = d.steps.reduce((n, s) => n + s.ms, 0);
        setStats((st) => ({ ...st, [d.cache]: [...st[d.cache], total] }));
      }
      await load();
      if (path === '/cache/update' || path === '/cache/read') onProfileChange?.();
    } catch (e) { setError(e.message); }
  };
  const avg = (a) => (a.length ? (a.reduce((x, y) => x + y, 0) / a.length).toFixed(2) : '—');
  const hash = state?.redis.hash ?? {};
  const cached = Object.keys(hash).length > 0;
  const maxMs = Math.max(1, ...runs.flatMap((r) => r.steps.map((s) => s.ms)));

  return (
    <div>
      <p>Everything below is your real account. Your profile document lives in MongoDB; the app keeps a copy as a Redis hash so most requests never touch the disk. Use the buttons and watch both stores change.</p>

      <div className="flow">
        <div className="flow-node"><Icon icon={faServer} /> Express API</div>
        <Icon icon={faArrowsLeftRight} className="flow-arrow" />
        <motion.div className={`flow-node ${active === 'redis' ? 'on' : ''}`} animate={active === 'redis' ? { scale: 1.06 } : { scale: 1 }}><Icon icon={faMemory} /> Redis · RAM</motion.div>
        <span className="dim">then, only on a miss</span>
        <Icon icon={faArrowRight} className="flow-arrow" />
        <motion.div className={`flow-node ${active === 'mongo' ? 'on' : ''}`} animate={active === 'mongo' ? { scale: 1.06 } : { scale: 1 }}><Icon icon={faDatabase} /> MongoDB · disk</motion.div>
      </div>

      <div className="mr-actions">
        <button className="btn primary" onClick={() => act('Read profile', '/cache/read')}><Icon icon={faBookOpen} /> Read profile</button>
        <button className="btn" onClick={() => act('Evict cache', '/cache/evict')}><Icon icon={faTrashCan} /> Evict cache (DEL)</button>
        <button className="btn" onClick={() => act('Expire in 10 s', '/cache/expire', { seconds: 10 })}><Icon icon={faStopwatch} /> Expire in 10 s</button>
        <form className="mr-update" onSubmit={(e) => { e.preventDefault(); act(`Update name to "${name}"`, '/cache/update', { displayName: name }); }}>
          <input className="input" value={name} maxLength={64} onChange={(e) => setName(e.target.value)} aria-label="Display name" />
          <button className="btn"><Icon icon={faPen} /> Update name</button>
        </form>
      </div>
      {error && <div className="error">{error}</div>}

      <div className="mr-stores">
        <div className={`mr-store ${active === 'redis' ? 'on' : ''}`}>
          <header>
            <span><Icon icon={faMemory} /> Redis hash <code>{state?.redis.key}</code></span>
            <span className={`chip ${cached ? '' : 'dim'}`}><Icon icon={faStopwatch} /> {cached ? `${ttlLeft}s` : 'not cached'}</span>
          </header>
          <AnimatePresence mode="popLayout">
            {cached ? (
              <motion.div key="h" className="htable" initial={{ opacity: 0, y: -8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, scale: 0.95 }}>
                {Object.entries(hash).map(([f, v]) => [<div key={'f' + f}>{f}</div>, <div key={'v' + f}>{v}</div>])}
              </motion.div>
            ) : (
              <motion.div key="e" className="mr-empty" initial={{ opacity: 0 }} animate={{ opacity: 1 }}>Empty. The next read is a cache MISS and goes to MongoDB.</motion.div>
            )}
          </AnimatePresence>
          <p className="dim mr-note">In RAM, microseconds to read, gone when the TTL ends.</p>
        </div>
        <div className={`mr-store ${active === 'mongo' ? 'on' : ''}`}>
          <header><span><Icon icon={faDatabase} /> MongoDB document <code>users</code></span><span className="chip">source of truth</span></header>
          <pre className="code mr-doc">{state?.mongo ? JSON.stringify(state.mongo, null, 2) : '…'}</pre>
          <p className="dim mr-note">On disk, durable, slower. Survives restarts. The password hash is never shown.</p>
        </div>
      </div>

      <div className="mr-stats">
        <div className="card"><div className="big">{stats.hit.length}</div>cache hits · avg {avg(stats.hit)} ms</div>
        <div className="card"><div className="big">{stats.miss.length}</div>cache misses · avg {avg(stats.miss)} ms</div>
      </div>

      <h3>What happened</h3>
      {!runs.length && <p className="dim">Press a button above. Try: Read (HIT), Evict, Read again (MISS → MongoDB → cached), Read once more (HIT).</p>}
      <AnimatePresence initial={false}>
        {runs.map((run) => (
          <motion.div key={run.id} className="mr-run" initial={{ opacity: 0, y: -10 }} animate={{ opacity: 1, y: 0 }}>
            <div className="mr-run-head"><b>{run.label}</b>{run.cache && <span className={`verdict ${run.cache === 'hit' ? 'blocked' : 'exposed'}`}>{run.cache === 'hit' ? 'HIT' : 'MISS'}</span>}<span className="dim">total {run.steps.reduce((n, s) => n + s.ms, 0).toFixed(2)} ms</span></div>
            {run.steps.map((s, i) => (
              <motion.div key={i} className="mr-step" initial={{ opacity: 0, x: -10 }} animate={{ opacity: 1, x: 0 }} transition={{ delay: i * 0.45 }}>
                <span className={`mr-badge ${s.store}`}><Icon icon={s.store === 'redis' ? faMemory : faDatabase} /> {s.store === 'redis' ? 'Redis' : 'MongoDB'}</span>
                <code>{s.op}</code>
                <span className="mr-result">{s.result}</span>
                <span className="mr-bar"><motion.i initial={{ width: 0 }} animate={{ width: `${(s.ms / maxMs) * 100}%` }} transition={{ delay: i * 0.45, duration: 0.4 }} className={s.store} /></span>
                <span className="mono mr-ms">{s.ms} ms</span>
              </motion.div>
            ))}
          </motion.div>
        ))}
      </AnimatePresence>

      <ul className="bullets">
        <li><b>Read path (cache-aside):</b> ask Redis first; on a miss read MongoDB, then write the result back to Redis with a TTL.</li>
        <li><b>Write path:</b> update MongoDB first (the source of truth), then DEL the Redis copy so nobody reads stale data. The next read refills it.</li>
        <li><b>TTL:</b> even if an invalidation is missed, the copy cannot stay wrong for longer than its TTL, and memory frees itself.</li>
        <li>Timings include the network trip from the API, so compare them relative to each other: a MongoDB lookup costs several Redis reads.</li>
      </ul>
    </div>
  );
}
