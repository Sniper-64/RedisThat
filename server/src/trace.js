// Runs commands against real Redis and records everything the animations need:
// tokens, RESP bytes, command-table metadata, key slots, before/after snapshots,
// reply, latency and replication acknowledgement.
import { respRequest, respReply, keySlot } from '../../shared/redislib.js';
import { execRedis, inspectRedis, replicaRedis } from './db.js';

const BLOCKING = 'blocking commands would freeze the shared connection for every user';
const DENY = {
  FLUSHALL: 'it wipes every database on the server', FLUSHDB: 'it would wipe the shared playground for every user',
  SHUTDOWN: 'it stops the server', DEBUG: 'it can crash or freeze the server', MODULE: 'it loads native code',
  SELECT: 'the playground is pinned to DB 1 (sessions live in DB 0)', SWAPDB: 'the playground is pinned to DB 1', MOVE: 'the playground is pinned to DB 1',
  MIGRATE: 'it moves data to another server', REPLICAOF: 'it changes the replication topology', SLAVEOF: 'it changes the replication topology',
  SYNC: 'it is the replica handshake', PSYNC: 'it is the replica handshake', CLUSTER: 'this server runs standalone (see Learn → Cluster)',
  FAILOVER: 'it changes the replication topology (see Learn → Sentinel)',
  EVAL: 'long Lua scripts block the single-threaded server (denial of service); use MULTI/EXEC for atomic steps',
  EVALSHA: 'Lua is disabled in this sandbox', EVAL_RO: 'Lua is disabled in this sandbox', EVALSHA_RO: 'Lua is disabled in this sandbox',
  SCRIPT: 'Lua is disabled in this sandbox', FUNCTION: 'Lua is disabled in this sandbox', FCALL: 'Lua is disabled in this sandbox', FCALL_RO: 'Lua is disabled in this sandbox',
  SAVE: 'SAVE blocks the server while the RDB is written; try BGSAVE', AUTH: 'the app is already authenticated', HELLO: 'the app speaks RESP2',
  RESET: 'it would reset the shared connection', QUIT: 'close the browser tab instead', MONITOR: 'MONITOR is already streaming in the Monitor panel',
  WATCH: 'optimistic locking needs a dedicated connection per user', UNWATCH: 'optimistic locking needs a dedicated connection per user',
  PSUBSCRIBE: 'use SUBSCRIBE', PUNSUBSCRIBE: 'use UNSUBSCRIBE', SSUBSCRIBE: 'use SUBSCRIBE', SUNSUBSCRIBE: 'use UNSUBSCRIBE',
  BLPOP: BLOCKING, BRPOP: BLOCKING, BLMOVE: BLOCKING, BRPOPLPUSH: BLOCKING, BZPOPMIN: BLOCKING, BZPOPMAX: BLOCKING, BLMPOP: BLOCKING, BZMPOP: BLOCKING,
  WAIT: 'the app runs WAIT for you after each write (see the Replication step)', WAITAOF: BLOCKING, PFDEBUG: 'internal command', PFSELFTEST: 'internal command',
};
const SENSITIVE_CONFIG = /pass|user|acl|dir|file|tls|key|cert|bind|port|socket|rename/i;

/** Returns an error message if the command is not allowed in the shared sandbox (trust boundary). */
export function checkCommand(argv) {
  const name = argv[0].toUpperCase();
  const sub = (argv[1] || '').toUpperCase();
  const deny = (why) => `ERR '${name}' is disabled in this sandbox: ${why}`;
  if (DENY[name]) return deny(DENY[name]);
  if (name === 'CONFIG') {
    if (sub !== 'GET') return deny('only CONFIG GET is allowed; settings are shared by every user');
    const bad = argv.slice(2).find((p) => !/^[a-z0-9-]+$/i.test(p) || SENSITIVE_CONFIG.test(p));
    if (argv.length < 3 || bad !== undefined) return deny('ask for one parameter by its exact name, e.g. CONFIG GET maxmemory-policy');
  }
  if (name === 'CLIENT' && !['ID', 'INFO', 'GETNAME'].includes(sub)) return deny('only CLIENT ID / INFO / GETNAME are allowed');
  if (name === 'ACL' && !['WHOAMI', 'CAT'].includes(sub)) return deny('only ACL WHOAMI / CAT are allowed');
  if (name === 'COPY' && argv.some((a) => a.toUpperCase() === 'DB')) return deny('the playground is pinned to DB 1');
  if ((name === 'XREAD' || name === 'XREADGROUP') && argv.some((a) => a.toUpperCase() === 'BLOCK')) return deny(BLOCKING);
  // Memory exhaustion: one short command can make Redis allocate up to 512 MB or build a giant reply.
  const big = (v, max) => Math.abs(Number(String(v).replace(/^#/, ''))) > max;
  if (name === 'SETRANGE' && big(argv[2], 1e6)) return deny(MEMORY);
  if (name === 'SETBIT' && big(argv[2], 8e6)) return deny(MEMORY);
  if ((name === 'BITFIELD' || name === 'BITFIELD_RO') && argv.slice(2).some((a) => /^#?-?\d+$/.test(a) && big(a, 8e6))) return deny(MEMORY);
  if (['SRANDMEMBER', 'HRANDFIELD', 'ZRANDMEMBER'].includes(name) && argv[2] !== undefined && big(argv[2], 1e4)) return deny(MEMORY);
  return null;
}
const MEMORY = 'a huge offset or count makes Redis allocate hundreds of MB in one call (memory exhaustion)';

export function warningsFor(name) {
  if (name === 'KEYS') return ['KEYS walks the entire keyspace in one blocking call. On a big dataset it freezes the server (a classic denial of service). Prefer the cursor-based SCAN.'];
  if (name === 'FLUSHALL' || name === 'FLUSHDB' || name === 'CONFIG') return ['Dangerous commands are disabled or renamed in production (rename-command / ACLs).'];
  return [];
}

const infoCache = new Map();
async function commandInfo(name) {
  const k = name.toLowerCase();
  if (!infoCache.has(k)) {
    const rows = await inspectRedis.call('COMMAND', 'INFO', k).catch(() => [null]);
    const row = rows?.[0];
    infoCache.set(k, row ? { arity: row[1], flags: row[2] || [], categories: row[6] || [] } : null);
  }
  return infoCache.get(k);
}

const getKeys = (conn, argv) => conn.call('COMMAND', 'GETKEYS', ...argv).then((k) => k.slice(0, 5)).catch(() => []);

export const parseInfo = (text) => Object.fromEntries(text.split(/\r?\n/).filter((l) => l && !l.startsWith('#')).map((l) => [l.slice(0, l.indexOf(':')), l.slice(l.indexOf(':') + 1)]));

const pairs = (flat) => { const out = []; for (let i = 0; i < flat.length; i += 2) out.push([flat[i], flat[i + 1]]); return out; };

/** Read-only picture of one key: type, TTL, encoding, memory and (capped) contents. */
export async function snapshot(conn, key, withBits = false) {
  const [type, pttl] = await Promise.all([conn.type(key), conn.pttl(key)]);
  if (type === 'none') return { key, exists: false };
  const [encoding, memory, idle] = await Promise.all([
    conn.call('OBJECT', 'ENCODING', key).catch(() => null),
    conn.call('MEMORY', 'USAGE', key).catch(() => null),
    conn.call('OBJECT', 'IDLETIME', key).catch(() => null),
  ]);
  const s = { key, exists: true, type, pttl, encoding, memory, idle };
  if (type === 'string') {
    const v = await conn.getBuffer(key);
    s.size = v.length;
    if (v.subarray(0, 4).toString() === 'HYLL') { s.hll = true; s.value = await conn.pfcount(key); }
    else {
      s.value = v.subarray(0, 512).toString();
      if (withBits) s.bits = [...v.subarray(0, 16)].map((b) => b.toString(2).padStart(8, '0')).join('');
    }
  } else if (type === 'hash') {
    s.size = await conn.hlen(key);
    s.value = s.size <= 200 ? pairs(await conn.call('HGETALL', key)) : pairs((await conn.hscan(key, 0, 'COUNT', 50))[1]);
  } else if (type === 'list') {
    s.size = await conn.llen(key);
    s.value = await conn.lrange(key, 0, 49);
  } else if (type === 'set') {
    s.size = await conn.scard(key);
    s.value = (s.size <= 200 ? await conn.smembers(key) : (await conn.sscan(key, 0, 'COUNT', 50))[1]).sort();
  } else if (type === 'zset') {
    s.size = await conn.zcard(key);
    s.value = pairs(await conn.zrange(key, 0, 49, 'WITHSCORES')).map(([m, sc]) => [m, Number(sc)]);
  } else if (type === 'stream') {
    s.size = await conn.xlen(key);
    s.value = (await conn.xrevrange(key, '+', '-', 'COUNT', 12)).reverse().map(([id, f]) => [id, pairs(f)]);
  } else {
    s.value = await conn.call('JSON.GET', key).catch(() => null);
  }
  return s;
}

async function replication(keys) {
  const info = parseInfo(await inspectRedis.info('replication'));
  const replicas = Number(info.connected_slaves || 0);
  const out = { replicas, offset: Number(info.master_repl_offset || 0), configured: !!replicaRedis };
  if (replicas > 0) {
    const t = Date.now();
    out.acked = await execRedis.call('WAIT', replicas, 200).catch(() => 0);
    out.waitMs = Date.now() - t;
    if (replicaRedis && keys[0]) out.replicaSnapshot = await snapshot(replicaRedis, keys[0]).catch(() => null);
  }
  return out;
}

/**
 * Execute argvs ('single' | 'pipeline' | 'multi') on `conn`, tracing each command.
 * `inspect` must point at the same DB as `conn`.
 */
export async function trace(argvs, { conn = execRedis, inspect = inspectRedis, mode = 'single', replicate = true } = {}) {
  const metas = await Promise.all(argvs.map(async (argv) => {
    const name = argv[0].toUpperCase();
    const [info, keys] = await Promise.all([commandInfo(name), getKeys(inspect, argv)]);
    return { name, info, keys, bits: name.includes('BIT') };
  }));
  const snapAll = () => Promise.all(metas.map((m) => Promise.all(m.keys.map((k) => snapshot(inspect, k, m.bits)))));
  const before = await snapAll();

  const t0 = process.hrtime.bigint();
  let replies;
  if (mode === 'single') {
    replies = [await conn.call(...argvs[0]).then((r) => [null, r], (e) => [e, null])];
  } else {
    const p = mode === 'multi' ? conn.multi() : conn.pipeline();
    for (const a of argvs) p.call(...a);
    replies = await p.exec().catch((e) => argvs.map(() => [e, null]));
    if (!replies) replies = argvs.map(() => [new Error('EXECABORT Transaction discarded'), null]);
  }
  const micros = Math.round(Number(process.hrtime.bigint() - t0) / 1000);

  const after = await snapAll();
  const writes = metas.filter((m, i) => m.info?.flags?.includes('write') && !replies[i][0]);
  const repl = replicate && writes.length ? await replication(writes.flatMap((m) => m.keys)).catch(() => null) : null;

  return argvs.map((argv, i) => {
    const m = metas[i];
    const error = replies[i][0]?.message ?? null;
    const reply = replies[i][1] ?? null;
    return {
      argv, name: m.name, resp: respRequest(argv),
      arity: m.info?.arity ?? null, flags: m.info?.flags ?? [], categories: m.info?.categories ?? [],
      keys: m.keys.map(keySlot), before: before[i], after: after[i],
      reply, error, respReply: respReply(reply, error), micros, mode, batchSize: argvs.length,
      replication: m.info?.flags?.includes('write') && !error ? repl : null,
      warnings: warningsFor(m.name),
    };
  });
}
