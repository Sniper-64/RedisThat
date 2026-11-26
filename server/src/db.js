import crypto from 'node:crypto';
import { promisify } from 'node:util';
import mongoose from 'mongoose';
import Redis from 'ioredis';

export const config = {
  port: Number(process.env.PORT || 4000),
  mongoUrl: process.env.MONGO_URL || 'mongodb://127.0.0.1:27017/redisthat',
  redisUrl: process.env.REDIS_URL || 'redis://127.0.0.1:6379',
  replicaUrl: process.env.REDIS_REPLICA_URL ?? 'redis://127.0.0.1:6380', // set REDIS_REPLICA_URL= (empty) to run without a replica
  sessionTtl: Number(process.env.SESSION_TTL || 3600),
  rateLimit: Number(process.env.RATE_LIMIT_PER_MIN || 120),
};

// DB 0 holds sessions, cached profiles and rate-limit counters; DB 1 is the shared playground.
// Keeping them apart means terminal users can never read another user's session token.
export const AUTH_DB = 0;
export const PLAY_DB = 1;

const opts = (db, name) => ({ db, connectionName: `redisthat:${name}`, maxRetriesPerRequest: 2 });
export const authRedis = new Redis(config.redisUrl, opts(AUTH_DB, 'auth'));
export const execRedis = new Redis(config.redisUrl, opts(PLAY_DB, 'exec'));
export const inspectRedis = new Redis(config.redisUrl, opts(PLAY_DB, 'inspect'));
export const subRedis = new Redis(config.redisUrl, opts(PLAY_DB, 'sub'));
export const replicaRedis = config.replicaUrl ? new Redis(config.replicaUrl, opts(PLAY_DB, 'replica')) : null;
for (const r of [authRedis, execRedis, inspectRedis, subRedis, replicaRedis].filter(Boolean)) {
  // Log once per outage instead of on every reconnect attempt.
  let down = false;
  r.on('error', (e) => {
    if (!down) console.error(`[redis ${r.options.connectionName}] ${e.message}. Is Redis running at ${r.options.host}:${r.options.port}? Retrying in the background.`);
    down = true;
  });
  r.on('ready', () => { if (down) console.log(`[redis ${r.options.connectionName}] reconnected`); down = false; });
}

const userSchema = new mongoose.Schema({
  username: { type: String, required: true, unique: true, lowercase: true, trim: true, match: /^[a-z0-9_]{3,32}$/ },
  displayName: { type: String, required: true, maxlength: 64 },
  passwordHash: { type: String, required: true },
  loginCount: { type: Number, default: 0 },
  lastLoginAt: Date,
}, { timestamps: true });
export const User = mongoose.model('User', userSchema);

const scrypt = promisify(crypto.scrypt);
export async function hashPassword(pw) {
  const salt = crypto.randomBytes(16).toString('hex');
  return `${salt}:${(await scrypt(pw, salt, 64)).toString('hex')}`;
}
export async function verifyPassword(pw, stored) {
  const [salt, hex] = stored.split(':');
  const got = await scrypt(pw, salt, 64);
  return crypto.timingSafeEqual(got, Buffer.from(hex, 'hex'));
}

export const DEMO_USERS = [
  { username: 'demo', password: 'demo123', displayName: 'Demo User' },
  { username: 'alice', password: 'alice123', displayName: 'Alice' },
  { username: 'bob', password: 'bob123', displayName: 'Bob' },
];

/** Create the demo accounts if they are missing (idempotent). */
export async function seedUsers() {
  for (const u of DEMO_USERS) {
    if (await User.exists({ username: u.username })) continue;
    await User.create({ username: u.username, displayName: u.displayName, passwordHash: await hashPassword(u.password) });
    console.log(`seeded user ${u.username} / ${u.password}`);
  }
}

export const connectMongo = () => mongoose.connect(config.mongoUrl, { serverSelectionTimeoutMS: 5000 });
