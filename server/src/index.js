import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import { parseLine, respRequest, respReply } from '../../shared/redislib.js';
import { config, authRedis, execRedis, inspectRedis, subRedis, replicaRedis, User, hashPassword, verifyPassword, seedUsers, connectMongo, DEMO_USERS, PLAY_DB, AUTH_DB } from './db.js';
import { trace, checkCommand, parseInfo, warningsFor } from './trace.js';

const app = express();
app.use(express.json({ limit: '16kb' }));

// Every route except the demo-account list needs Redis; say so plainly instead of hanging.
const redisUp = () => authRedis.status === 'ready';
app.use('/api', (req, res, next) => {
  if (redisUp() || req.path === '/auth/demo-users') return next();
  res.status(503).json({ error: `Redis is not running (${config.redisUrl}). Start it, for example with "docker compose up -d", then try again.` });
});

// ---------- auth ----------
const profileOf = (u) => ({
  id: String(u._id), username: u.username, displayName: u.displayName,
  loginCount: String(u.loginCount), createdAt: new Date(u.createdAt).toISOString(),
  lastLoginAt: u.lastLoginAt ? new Date(u.lastLoginAt).toISOString() : '',
});

const ms = (t) => Math.round((performance.now() - t) * 100) / 100;

/** Writes the session + cached profile to Redis and returns the traced steps for the login visualization. */
async function openSession(user, mongoSteps) {
  const token = crypto.randomBytes(24).toString('hex');
  const id = String(user._id);
  const ttl = String(config.sessionTtl);
  const profile = profileOf(user);
  const steps = [...mongoSteps];
  const run = async (argv, note) => {
    const [r] = await trace([argv], { conn: authRedis, inspect: authRedis, replicate: false });
    steps.push({ kind: 'redis', note, result: { ...r, raw: argv.join(' '), line: argv.join(' ') } });
  };
  await run(['SET', `session:${token}`, id, 'EX', ttl], 'Store the session: token → user id, expiring automatically after the TTL.');
  await run(['HSET', `user:${id}`, ...Object.entries(profile).flat()], 'Cache the user profile as a hash (object with fields) so later requests skip MongoDB.');
  await run(['EXPIRE', `user:${id}`, ttl], 'Give the cached profile the same TTL, so a forgotten cache cannot fill memory.');
  await run(['TTL', `session:${token}`], 'Ask Redis how long the session has left. This countdown is shown in the header.');
  return { token, user: profile, ttl: config.sessionTtl, steps };
}

app.get('/api/auth/demo-users', (_req, res) => res.json(DEMO_USERS.map(({ username, password }) => ({ username, password }))));

app.post('/api/auth/login', async (req, res) => {
  const username = String(req.body?.username || '').toLowerCase().trim();
  const password = String(req.body?.password || '');
  let t = performance.now();
  const user = await User.findOne({ username });
  const find = { kind: 'mongo', op: `db.users.findOne({ username: "${username}" })`, ms: ms(t), found: !!user, note: 'MongoDB (documents on disk) is the durable source of truth for accounts.' };
  if (!user || !(await verifyPassword(password, user.passwordHash))) return res.status(401).json({ error: 'Invalid username or password' });
  t = performance.now();
  user.loginCount += 1;
  user.lastLoginAt = new Date();
  await user.save();
  const upd = { kind: 'mongo', op: `db.users.updateOne({ _id: ${user._id} }, { $inc: { loginCount: 1 }, $set: { lastLoginAt } })`, ms: ms(t), note: 'Password verified (scrypt hash). The login is recorded durably in MongoDB.' };
  res.json(await openSession(user, [find, upd]));
});

app.post('/api/auth/signup', async (req, res) => {
  const username = String(req.body?.username || '').toLowerCase().trim();
  const password = String(req.body?.password || '');
  const displayName = String(req.body?.displayName || username).trim().slice(0, 64) || username;
  if (!/^[a-z0-9_]{3,32}$/.test(username)) return res.status(400).json({ error: 'Username: 3-32 characters, letters, digits or _' });
  if (password.length < 6 || password.length > 128) return res.status(400).json({ error: 'Password: at least 6 characters' });
  if (await User.exists({ username })) return res.status(409).json({ error: 'That username is taken' });
  const t = performance.now();
  const user = await User.create({ username, displayName, passwordHash: await hashPassword(password), loginCount: 1, lastLoginAt: new Date() });
  const ins = { kind: 'mongo', op: `db.users.insertOne({ username: "${username}", passwordHash: "<scrypt>", ... })`, ms: ms(t), note: 'New account written durably to MongoDB (on disk).' };
  res.status(201).json(await openSession(user, [ins]));
});

async function auth(req, res, next) {
  const token = (req.headers.authorization || '').replace(/^Bearer /, '');
  if (!/^[a-f0-9]{48}$/.test(token)) return res.status(401).json({ error: 'Not logged in' });
  const userId = await authRedis.get(`session:${token}`);
  if (!userId) return res.status(401).json({ error: 'Your session key expired in Redis (TTL reached 0) or you logged out.' });
  req.token = token;
  req.userId = userId;
  next();
}

/** Cache-aside read of a profile, timing every step: Redis first, MongoDB only on a miss, then refill Redis. */
async function readProfile(userId) {
  const key = `user:${userId}`;
  const steps = [];
  let t = performance.now();
  let user = await authRedis.hgetall(key);
  const hit = !!user.username;
  steps.push({ store: 'redis', op: `HGETALL ${key}`, ms: ms(t), result: hit ? 'HIT' : 'MISS (empty)' });
  if (!hit) {
    t = performance.now();
    const u = await User.findById(userId);
    steps.push({ store: 'mongo', op: `db.users.findOne({ _id: ${userId} })`, ms: ms(t), result: u ? 'document found' : 'not found' });
    if (!u) return null;
    user = profileOf(u);
    t = performance.now();
    await authRedis.multi().hset(key, user).expire(key, config.sessionTtl).exec();
    steps.push({ store: 'redis', op: `HSET ${key} … + EXPIRE ${config.sessionTtl}`, ms: ms(t), result: 'cached again' });
  }
  return { user, cache: hit ? 'hit' : 'miss', steps };
}

app.get('/api/auth/me', auth, async (req, res) => {
  const p = await readProfile(req.userId);
  if (!p) return res.status(401).json({ error: 'User no longer exists' });
  res.json({ user: p.user, cache: p.cache, ttl: await authRedis.ttl(`session:${req.token}`) });
});

// ---------- MongoDB + Redis, live (only ever touches the caller's own profile) ----------
app.get('/api/cache/state', auth, async (req, res) => {
  const key = `user:${req.userId}`;
  const [doc, hash, ttl, sessionTtl] = await Promise.all([
    User.findById(req.userId).select('-passwordHash -__v').lean(),
    authRedis.hgetall(key), authRedis.ttl(key), authRedis.ttl(`session:${req.token}`),
  ]);
  res.json({ mongo: doc, redis: { key, hash, ttl }, session: { key: `session:${req.token.slice(0, 8)}…`, ttl: sessionTtl } });
});

app.post('/api/cache/read', auth, async (req, res) => {
  const p = await readProfile(req.userId);
  if (!p) return res.status(404).json({ error: 'User no longer exists' });
  res.json(p);
});

app.post('/api/cache/evict', auth, async (req, res) => {
  const t = performance.now();
  const n = await authRedis.del(`user:${req.userId}`);
  res.json({ steps: [{ store: 'redis', op: `DEL user:${req.userId}`, ms: ms(t), result: n ? 'cache entry removed' : 'nothing cached' }] });
});

app.post('/api/cache/expire', auth, async (req, res) => {
  const seconds = Math.round(Number(req.body?.seconds));
  if (!(seconds >= 1 && seconds <= 3600)) return res.status(400).json({ error: 'seconds must be 1-3600' });
  const t = performance.now();
  const ok = await authRedis.expire(`user:${req.userId}`, seconds);
  res.json({ steps: [{ store: 'redis', op: `EXPIRE user:${req.userId} ${seconds}`, ms: ms(t), result: ok ? `expires in ${seconds}s` : 'nothing cached' }] });
});

// Write path: MongoDB is the source of truth, then the stale Redis copy is invalidated.
app.post('/api/cache/update', auth, async (req, res) => {
  const displayName = String(req.body?.displayName ?? '').trim();
  if (!displayName || displayName.length > 64) return res.status(400).json({ error: 'Display name: 1-64 characters' });
  let t = performance.now();
  await User.updateOne({ _id: req.userId }, { $set: { displayName } });
  const steps = [{ store: 'mongo', op: `db.users.updateOne({ _id: ${req.userId} }, { $set: { displayName } })`, ms: ms(t), result: 'written to disk' }];
  t = performance.now();
  await authRedis.del(`user:${req.userId}`);
  steps.push({ store: 'redis', op: `DEL user:${req.userId}`, ms: ms(t), result: 'stale copy invalidated' });
  res.json({ steps });
});

app.post('/api/auth/logout', auth, async (req, res) => {
  await authRedis.del(`session:${req.token}`);
  res.json({ ok: true });
});

// ---------- terminal ----------
const txQueues = new Map(); // userId -> queued argvs while in MULTI
const userChannels = new Map(); // userId -> Set(channel)

const synthetic = (argv, reply, error, extra = {}) => ({
  argv, name: argv[0].toUpperCase(), resp: respRequest(argv), keys: [], flags: [], categories: [],
  before: [], after: [], reply, error, respReply: respReply(reply, error), micros: 0, mode: 'single', batchSize: 1,
  replication: null, warnings: warningsFor(argv[0].toUpperCase()), synthetic: true, ...extra,
});

async function rateLimit(userId) {
  const bucket = `ratelimit:${userId}:${Math.floor(Date.now() / 60000)}`;
  const [[, count]] = await authRedis.multi().incr(bucket).expire(bucket, 60).exec();
  return { count, limit: config.rateLimit, key: bucket };
}

async function subscribe(userId, channels) {
  const mine = userChannels.get(userId) || new Set();
  userChannels.set(userId, mine);
  const out = [];
  for (const ch of channels) {
    mine.add(ch);
    await subRedis.subscribe(ch);
    out.push('subscribe', ch, mine.size);
  }
  return out;
}

function unsubscribe(userId, channels) {
  const mine = userChannels.get(userId) || new Set();
  const list = channels.length ? channels : [...mine];
  const out = [];
  for (const ch of list) { mine.delete(ch); out.push('unsubscribe', ch, mine.size); }
  return out.length ? out : ['unsubscribe', null, 0];
}

const SPECIAL = new Set(['MULTI', 'EXEC', 'DISCARD', 'SUBSCRIBE', 'UNSUBSCRIBE']);

app.post('/api/exec', auth, async (req, res) => {
  const line = String(req.body?.line ?? '');
  if (line.length > 4096) return res.status(400).json({ error: 'Command too long (max 4096 characters)' });
  let cmds;
  try { cmds = parseLine(line); } catch (e) { return res.json({ results: [], print: [{ error: e.message }] }); }
  if (!cmds.length) return res.json({ results: [], print: [] });
  if (cmds.length > 20) return res.json({ results: [], print: [{ error: 'ERR at most 20 commands per pipeline' }] });
  const rate = await rateLimit(req.userId);
  if (rate.count > rate.limit) return res.status(429).json({ error: `Rate limit: ${rate.limit} commands/minute (INCR ${rate.key} + EXPIRE 60)`, rate });

  const argvs = cmds.map((c) => c.tokens.map((t) => t.text));
  const names = argvs.map((a) => a[0].toUpperCase());
  const decorate = (results) => results.map((r, i) => ({ ...r, raw: cmds[i]?.raw ?? r.argv.join(' '), tokens: cmds[i]?.tokens, line }));
  const send = (results, print) => res.json({ results: decorate(results), print: print ?? results.map((r) => ({ reply: r.reply, error: r.error })), rate, inMulti: txQueues.has(req.userId) });

  if (argvs.length > 1 && names.some((n) => SPECIAL.has(n))) {
    return send([], [{ error: 'ERR MULTI/EXEC/DISCARD/SUBSCRIBE cannot be mixed into a ; pipeline' }]);
  }
  const blocked = argvs.map(checkCommand);
  if (blocked.some(Boolean)) {
    return send(argvs.map((a, i) => synthetic(a, null, blocked[i] || 'ERR not executed: another command in this pipeline was rejected', { blocked: !!blocked[i] })));
  }

  const [argv] = argvs;
  const name = names[0];
  const queue = txQueues.get(req.userId);
  if (argvs.length === 1 && name === 'MULTI') {
    if (queue) return send([synthetic(argv, null, 'ERR MULTI calls can not be nested')]);
    txQueues.set(req.userId, []);
    return send([synthetic(argv, 'OK', null, { categories: ['@transaction'], queue: [] })]);
  }
  if (argvs.length === 1 && name === 'DISCARD') {
    if (!queue) return send([synthetic(argv, null, 'ERR DISCARD without MULTI')]);
    txQueues.delete(req.userId);
    return send([synthetic(argv, 'OK', null, { categories: ['@transaction'], queue })]);
  }
  if (argvs.length === 1 && name === 'EXEC') {
    if (!queue) return send([synthetic(argv, null, 'ERR EXEC without MULTI')]);
    txQueues.delete(req.userId);
    if (!queue.length) return send([synthetic(argv, [], null, { categories: ['@transaction'] })]);
    const results = (await trace(queue, { mode: 'multi' })).map((r) => ({ ...r, raw: r.argv.join(' '), line: r.argv.join(' ') }));
    return res.json({ results, print: [{ reply: results.map((r) => r.error ? `(error) ${r.error}` : r.reply) }], rate, inMulti: false });
  }
  if (queue) {
    if (names.some((n) => n === 'SUBSCRIBE' || n === 'UNSUBSCRIBE')) return send([synthetic(argv, null, 'ERR SUBSCRIBE is not allowed inside MULTI')]);
    if (queue.length + argvs.length > 50) return send([synthetic(argv, null, 'ERR transaction too long (max 50 queued commands)')]);
    queue.push(...argvs);
    return send(argvs.map((a) => synthetic(a, 'QUEUED', null, { queued: true, queue: [...queue] })));
  }
  if (name === 'SUBSCRIBE') {
    if (argv.length < 2) return send([synthetic(argv, null, "ERR wrong number of arguments for 'subscribe' command")]);
    // DB 0 keyspace notifications would leak session tokens.
    if (argv.slice(1).some((c) => c.startsWith(`__keyspace@${AUTH_DB}__`) || c.startsWith(`__keyevent@${AUTH_DB}__`))) {
      return send([synthetic(argv, null, `ERR notifications for DB ${AUTH_DB} (sessions) are private`, { blocked: true })]);
    }
    return send([synthetic(argv, await subscribe(req.userId, argv.slice(1, 11)), null, { categories: ['@pubsub'] })]);
  }
  if (name === 'UNSUBSCRIBE') return send([synthetic(argv, unsubscribe(req.userId, argv.slice(1)), null, { categories: ['@pubsub'] })]);

  send(await trace(argvs, { mode: argvs.length > 1 ? 'pipeline' : 'single' }));
});

app.get('/api/keyspace', auth, async (_req, res) => {
  const keys = [];
  let cursor = '0';
  do {
    const [next, batch] = await inspectRedis.scan(cursor, 'COUNT', 500);
    keys.push(...batch);
    cursor = next;
  } while (cursor !== '0' && keys.length < 300);
  const list = keys.slice(0, 300).sort();
  const p = inspectRedis.pipeline();
  for (const k of list) p.type(k).pttl(k).call('OBJECT', 'ENCODING', k).call('MEMORY', 'USAGE', k);
  const r = list.length ? await p.exec() : [];
  res.json({ keys: list.map((key, i) => ({ key, type: r[i * 4][1], pttl: r[i * 4 + 1][1], encoding: r[i * 4 + 2][1], memory: r[i * 4 + 3][1] })), truncated: keys.length > 300 });
});

// ---------- live events (Server-Sent Events over fetch, so the token stays in a header) ----------
const clients = new Set();
const sendTo = (c, event, data) => c.res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
const broadcast = (event, data) => { for (const c of clients) sendTo(c, event, data); };

app.get('/api/events', auth, (req, res) => {
  res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', Connection: 'keep-alive', 'X-Accel-Buffering': 'no' });
  const client = { res, userId: req.userId, token: req.token };
  clients.add(client);
  sendTo(client, 'hello', { db: PLAY_DB, configKeys: serverConfig });
  if (lastStatus) sendTo(client, 'status', lastStatus);
  const ping = setInterval(() => res.write(': ping\n\n'), 20000);
  req.on('close', () => { clearInterval(ping); clients.delete(client); });
});

subRedis.on('message', (channel, message) => {
  if (channel === `__keyevent@${PLAY_DB}__:expired`) return broadcast('expired', { key: message });
  if (channel === `__keyevent@${AUTH_DB}__:expired`) {
    if (message.startsWith('session:')) for (const c of clients) if (`session:${c.token}` === message) sendTo(c, 'session-expired', {});
    return;
  }
  for (const c of clients) if (userChannels.get(c.userId)?.has(channel)) sendTo(c, 'message', { channel, message });
});

// The address as Redis sees it (differs from the local socket behind Docker/NAT).
let execAddr = null;
const loadExecAddr = async () => { execAddr = /addr=(\S+)/.exec(await execRedis.call('CLIENT', 'INFO'))?.[1] ?? null; };
execRedis.on('ready', () => loadExecAddr().catch(() => {}));

async function startMonitor() {
  await loadExecAddr();
  const monitor = await authRedis.monitor();
  monitor.on('monitor', (time, args, source, database) => {
    // Only the playground connection: other connections carry session tokens.
    if (source !== execAddr) return;
    broadcast('monitor', { time, args: args.map((a) => String(a).slice(0, 200)), source, database });
  });
  monitor.on('error', (e) => console.error('[monitor]', e.message));
}

let serverConfig = {};
async function loadConfig() {
  const params = ['maxmemory', 'maxmemory-policy', 'appendonly', 'appendfsync', 'save', 'hash-max-listpack-entries', 'hash-max-listpack-value',
    'list-max-listpack-size', 'set-max-intset-entries', 'set-max-listpack-entries', 'zset-max-listpack-entries', 'zset-max-listpack-value',
    'hash-max-ziplist-entries', 'zset-max-ziplist-entries', 'notify-keyspace-events', 'lazyfree-lazy-user-del'];
  for (const p of params) {
    const r = await authRedis.call('CONFIG', 'GET', p).catch(() => []);
    if (r.length) serverConfig[r[0]] = r[1];
  }
}

let lastStatus = null;
const pick = (o, keys) => Object.fromEntries(keys.filter((k) => k in o).map((k) => [k, o[k]]));
async function pollStatus() {
  if (!clients.size) return;
  const info = parseInfo(await inspectRedis.info());
  const status = pick(info, ['redis_version', 'role', 'uptime_in_seconds', 'connected_clients', 'used_memory_human', 'maxmemory_human', 'maxmemory_policy',
    'mem_fragmentation_ratio', 'rdb_changes_since_last_save', 'rdb_last_save_time', 'rdb_bgsave_in_progress', 'aof_enabled', 'aof_rewrite_in_progress',
    'connected_slaves', 'master_repl_offset', 'instantaneous_ops_per_sec', 'total_commands_processed', 'expired_keys', 'evicted_keys',
    'keyspace_hits', 'keyspace_misses', 'io_threads_active', `db${PLAY_DB}`, `db${AUTH_DB}`]);
  status.replica = null;
  if (replicaRedis) {
    const r = parseInfo(await replicaRedis.info('replication').catch(() => ''));
    status.replica = pick(r, ['role', 'master_link_status', 'slave_repl_offset', 'master_last_io_seconds_ago']);
  }
  status.at = Date.now();
  lastStatus = status;
  broadcast('status', status);
}

// ---------- static client (production build) ----------
const dist = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../client/dist');
if (fs.existsSync(dist)) {
  app.use(express.static(dist));
  app.get('/{*splat}', (req, res, next) => (req.path.startsWith('/api') ? next() : res.sendFile(path.join(dist, 'index.html'))));
}

app.use((err, _req, res, _next) => {
  console.error(err);
  res.status(500).json({ error: err.message || 'Server error' });
});

// Listen first so the page always gets a clear answer, even while a database is down.
app.listen(config.port, () => console.log(`RedisThat API on http://localhost:${config.port}`));
await connectMongo();
await seedUsers();
// Expiry events power the eviction animation and live logout. CONFIG SET is lost when Redis
// restarts without that setting in redis.conf, so re-apply it on every (re)connect.
async function enableExpiryEvents() {
  const [, events = ''] = await authRedis.call('CONFIG', 'GET', 'notify-keyspace-events');
  if (/[EA]/.test(events) && /[xA]/.test(events)) return;
  const merged = [...new Set((events + 'Ex').split(''))].join('');
  await authRedis.call('CONFIG', 'SET', 'notify-keyspace-events', merged);
  serverConfig['notify-keyspace-events'] = merged;
}
// Redis setup runs once Redis is reachable (now, or later if it was started after the API).
let redisSetupDone = false;
async function setupRedis() {
  if (redisSetupDone) return enableExpiryEvents().catch((e) => console.warn('keyspace notifications unavailable:', e.message));
  redisSetupDone = true;
  await loadConfig();
  await enableExpiryEvents().catch((e) => console.warn('keyspace notifications unavailable:', e.message));
  await subRedis.subscribe(`__keyevent@${PLAY_DB}__:expired`, `__keyevent@${AUTH_DB}__:expired`);
  await startMonitor().catch((e) => console.warn('MONITOR unavailable:', e.message));
  console.log(`Redis connected at ${config.redisUrl}`);
}
const runSetup = () => setupRedis().catch((e) => { redisSetupDone = false; console.error('Redis setup failed:', e.message); });
authRedis.on('ready', runSetup);
if (authRedis.status === 'ready') runSetup();
setInterval(() => redisUp() && pollStatus().catch((e) => console.error('[status]', e.message)), 2000);
