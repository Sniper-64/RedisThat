import { useEffect, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { MASTERS, keySlot } from '../../../shared/redislib.js';
import { Icon, faStopwatch, faEnvelope, faFont, faHashtag, faList, faCircleNodes, faRankingStar, faBarsStaggered, faCode, faCircleQuestion } from '../icons.js';

const useNow = (ms = 1000) => {
  const [now, setNow] = useState(Date.now());
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), ms); return () => clearInterval(t); }, [ms]);
  return now;
};
const TYPE_ICON = { string: faFont, hash: faHashtag, list: faList, set: faCircleNodes, zset: faRankingStar, stream: faBarsStaggered, 'ReJSON-RL': faCode };

export function Keyspace({ data, active, expiring }) {
  const now = useNow(250);
  const keys = data.keys ?? [];
  const cols = MASTERS.map(() => []);
  for (const k of keys) cols[keySlot(k.key).master].push(k);
  return (
    <div>
      <p className="dim" style={{ margin: '0 0 8px', fontSize: 12 }}>
        DB 1 · {keys.length}{data.truncated ? '+' : ''} keys, grouped by the master that would own their slot in a 3-master cluster. The stopwatch shows the live TTL; keys flash red and vanish when Redis expires them.
      </p>
      <div className="keyspace">
        {cols.map((list, i) => (
          <div className="master-col" key={i}>
            <h4>{MASTERS[i].name} · {MASTERS[i].from}–{MASTERS[i].to}</h4>
            <AnimatePresence>
              {list.map((k) => {
                const left = k.pttl > 0 ? k.pttl - (now - data.at) : k.pttl;
                const hot = expiring.has(k.key) || (k.pttl > 0 && left <= 0);
                return (
                  <motion.div key={k.key} layout className={`kchip ${active.has(k.key) ? 'active' : ''} ${hot ? 'expiring' : ''}`}
                    initial={{ opacity: 0, scale: 0.9 }} animate={{ opacity: 1, scale: 1 }} exit={{ opacity: 0, scale: 0.6, backgroundColor: 'rgba(220,56,45,.25)' }} transition={{ duration: 0.4 }}>
                    <span className={`badge t-${k.type}`} title={k.type}><Icon icon={TYPE_ICON[k.type] ?? faCircleQuestion} fixedWidth /></span>
                    <span className="k" title={k.key}>{k.key}</span>
                    {k.pttl > 0 && <span className="ttl"><Icon icon={faStopwatch} /> {Math.max(0, Math.ceil(left / 1000))}s</span>}
                    <span className="dim" title="OBJECT ENCODING">{k.encoding}</span>
                    <span className="dim">{k.memory}B</span>
                  </motion.div>
                );
              })}
            </AnimatePresence>
            {!list.length && <div className="dim" style={{ fontSize: 12 }}>—</div>}
          </div>
        ))}
      </div>
    </div>
  );
}

export function Monitor({ feed }) {
  return (
    <div className="monitor">
      <p className="dim" style={{ margin: '0 0 6px', fontFamily: 'var(--sans)', fontSize: 12 }}>Real MONITOR stream: every command the server processes on the playground connection, from every user, in order. (Snapshot reads used for the animations run on another connection and are hidden.)</p>
      {feed.map((m, i) => m.kind === 'msg'
        ? <div key={i} style={{ color: 'var(--violet)' }}><Icon icon={faEnvelope} /> message on "{m.channel}": {m.message}</div>
        : <div key={i}><span className="ts">{Number(m.time).toFixed(6)}</span> <span className="src">[{m.database} {m.source}]</span> {m.args.map((a) => `"${a}"`).join(' ')}</div>)}
      {!feed.length && <div className="dim">Waiting for commands…</div>}
    </div>
  );
}

const Stat = ({ title, rows, children }) => (
  <div className="card"><h4>{title}</h4><dl className="kv">{rows.filter(([, v]) => v !== undefined && v !== null && v !== '').map(([k, v]) => [<dt key={k + 't'}>{k}</dt>, <dd key={k + 'd'}>{String(v)}</dd>])}</dl>{children}</div>
);

export function ServerPanel({ status, cfg, onTry }) {
  if (!status) return <div className="dim">Loading INFO…</div>;
  const hits = Number(status.keyspace_hits || 0), misses = Number(status.keyspace_misses || 0);
  const lastSave = status.rdb_last_save_time ? new Date(Number(status.rdb_last_save_time) * 1000).toLocaleTimeString() : '';
  const T = ({ c }) => <button className="try" onClick={() => onTry(c)}>{c}</button>;
  return (
    <div className="stat-grid">
      <Stat title="Server" rows={[['version', status.redis_version], ['role', status.role], ['uptime', `${status.uptime_in_seconds}s`], ['clients', status.connected_clients], ['ops/sec', status.instantaneous_ops_per_sec], ['commands', status.total_commands_processed]]}><T c="INFO server" /></Stat>
      <Stat title="Memory & eviction" rows={[['used', status.used_memory_human], ['maxmemory', status.maxmemory_human === '0B' ? '0 (no limit)' : status.maxmemory_human], ['policy', status.maxmemory_policy], ['fragmentation', status.mem_fragmentation_ratio], ['expired keys', status.expired_keys], ['evicted keys', status.evicted_keys]]}><T c="CONFIG GET maxmemory-policy" /></Stat>
      <Stat title="Persistence (disk)" rows={[['RDB changes since save', status.rdb_changes_since_last_save], ['last RDB save', lastSave], ['BGSAVE running', status.rdb_bgsave_in_progress], ['AOF enabled', status.aof_enabled], ['appendfsync', cfg.appendfsync], ['save rules', cfg.save]]}><T c="BGSAVE" /><T c="LASTSAVE" /></Stat>
      <Stat title="Replication (copy)" rows={[['connected replicas', status.connected_slaves], ['master offset', status.master_repl_offset], ['replica link', status.replica?.master_link_status ?? 'no replica configured'], ['replica offset', status.replica?.slave_repl_offset]]}><T c="INFO replication" /></Stat>
      <Stat title="Keyspace" rows={[['db1 (playground)', status.db1 ?? 'empty'], ['hit ratio', hits + misses ? `${((hits / (hits + misses)) * 100).toFixed(1)}%` : '—'], ['hits / misses', `${hits} / ${misses}`]]}><T c="DBSIZE" /></Stat>
      <Stat title="Compact encodings" rows={Object.entries(cfg).filter(([k]) => /max-(listpack|intset|ziplist)/.test(k))}><T c="OBJECT ENCODING user:1" /></Stat>
    </div>
  );
}
