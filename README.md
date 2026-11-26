# RedisThat

An interactive tool that shows how Redis works inside. Log in, type real Redis commands in the terminal on the left, and the canvas on the right animates each command's full path:

**raw text → tokens → RESP bytes → command table / event loop → CRC16 hash slot → data structure in RAM → replica (WAIT) → RESP reply → terminal**

Everything is driven by a **real Redis server**. The backend traces each command: `COMMAND INFO` (flags, ACL categories), `COMMAND GETKEYS`, before/after snapshots (`TYPE`, `PTTL`, `OBJECT ENCODING`, `OBJECT IDLETIME`, `MEMORY USAGE`, contents), the reply, server-side latency, and `WAIT` acknowledgements from replicas. It also streams the real `MONITOR` feed, keyspace expiry notifications and `INFO` into the UI.

## Features

- **Login is the first lesson.** Accounts live in MongoDB; on login the app runs and animates `SET session:<token> <userId> EX 3600`, `HSET user:<id> …` (profile cached as a hash), `EXPIRE`, `TTL`. The session TTL ticks down in the header. When Redis expires the key you are logged out, live.
- **Sign up** and **seeded demo accounts**: `demo / demo123`, `alice / alice123`, `bob / bob123` (created on server start if missing; also `npm run seed`).
- **Terminal**: redis-cli style output (INFO prints as readable lines), history (Up/Down), resizable panes (drag the bars between terminal, canvas, command area and bottom panels), clickable examples (including all 12 CRUD commands from the course), `;` to pipeline commands, `MULTI`/`EXEC`/`DISCARD`, `SUBSCRIBE` with messages pushed live, “smart quotes” pasted from slides accepted.
- **Command → animation mapper** (`client/src/anim/mapper.js`): every command gets Tokenize → RESP → Event loop → Hash slot → memory stage → Replicate → Reply. The memory stage is chosen from the real command table plus overrides:
  - writes (SET, HSET, LPUSH/RPUSH, SADD, ZADD, XADD, PFADD, SETBIT…) show the structure before/after with new items dropping in (list nodes at head/tail, set members falling into the bag, sorted-set members sliding into the score ladder);
  - reads (GET, HGET, LRANGE, SMEMBERS, ZRANGE…) highlight the entries extracted into the reply buffer;
  - INCR family: read → modify → write, shown atomically; DEL/UNLINK: key removed from its bucket (UNLINK → lazyfree);
  - EXPIRE/TTL/PERSIST: countdown ring; expired keys flash and vanish in the Keyspace panel (real `__keyevent@1__:expired` notifications);
  - KEYS vs SCAN, PUBLISH/SUBSCRIBE, encoding conversions (listpack → hashtable, intset → listpack…) with the server's real thresholds.
- **Panels**: Keyspace (keys grouped by the cluster master that would own their slot, live TTLs), MONITOR & pub/sub feed, Server (memory, eviction policy, RDB/AOF persistence, replication offsets, hit ratio).
- **Learn tab** (sections 01–16): one section per slide of the course (overview, types, history, use cases, Redis + MongoDB, keys/TTL/maxmemory, distribution, replication/Sentinel/Cluster/persistence, failures & attacks, installation, CRUD, strengths/limits, live demo, references). It includes simulations (latency race, cache-aside, LRU / volatile-ttl / noeviction eviction, CRC16 slot calculator with hash tags, event loop + pipelining, replication + Sentinel failover with data loss and WAIT, RDB/AOF crash recovery, server hardening), and every example has a play button that runs it in the live terminal.
- **MongoDB + Redis, live** (Learn 06): real cache-aside on your own profile. Read (HIT, or MISS → MongoDB → refill), evict with `DEL`, expire in 10 s, and update your name (MongoDB write, then Redis invalidation), with per-step timings for each store.
- **Attack lab** (Learn 11): eight real attacks against the running app (no credentials, forged session, FLUSHALL/CONFIG/SHUTDOWN, reading other sessions, protocol injection, denial of service, memory exhaustion, request flooding), each showing the server's actual answer and the countermeasure.
- **Rate limiting with Redis**: 120 commands/minute per user via `INCR ratelimit:<user>:<minute>` + `EXPIRE 60` (shown in the header).
- **Sandbox safety**: sessions live in DB 0, the shared playground in DB 1, so terminal users can never read session tokens. Dangerous, blocking or memory-exhausting commands (`FLUSHALL`, `CONFIG SET`, `DEBUG`, `SELECT`, `EVAL`, `BLPOP`, `SETRANGE`/`SETBIT` with huge offsets…) are rejected with an explanation, which doubles as the "dangerous commands disabled" lesson.

## Requirements

- Node.js 22.9+ (tested on 24)
- Redis 7+ (Redis 8 recommended; JSON commands need Redis 8). The server user must be allowed `CONFIG SET notify-keyspace-events` and `MONITOR` (true for a default local install).
- MongoDB 6+

### Option A: Docker (Redis 8 + replica + MongoDB)

```bash
docker compose up -d
```

This starts a replica on port 6380, which the API uses by default for the live replication step.

### Option B: local installs

- Redis on Linux/macOS: `sudo apt install redis-server` / `brew install redis`.
- Redis on Windows: use Docker or WSL, or Memurai (a Redis-compatible server): `winget install Memurai.MemuraiDeveloper`.
- Optional replica on the same machine: `redis-server --port 6380 --replicaof 127.0.0.1 6379` (Memurai: `memurai --port 6380 --replicaof 127.0.0.1 6379`).
- MongoDB Community Server, running on 27017.

Check: `redis-cli ping` → `PONG`.

## Setup

```bash
npm install                       # installs server + client (npm workspaces)
cp server/.env.example server/.env   # optional, defaults work for localhost
npm run dev                       # API on :4000, web on http://localhost:5173
```

Open http://localhost:5173 and click a demo account.

Production: `npm run build && npm start` serves the built client from the API on http://localhost:4000.

### Environment variables (`server/.env`)

| Variable | Default | Meaning |
|---|---|---|
| `PORT` | `4000` | API port |
| `MONGO_URL` | `mongodb://127.0.0.1:27017/redisthat` | MongoDB for user accounts |
| `REDIS_URL` | `redis://127.0.0.1:6379` | Redis master (DB 0 = sessions, DB 1 = playground) |
| `REDIS_REPLICA_URL` | `redis://127.0.0.1:6380` | Replica of `REDIS_URL` for the Replicate step. Set it empty (`REDIS_REPLICA_URL=`) if you run without a replica |
| `SESSION_TTL` | `3600` | Session TTL in seconds |
| `RATE_LIMIT_PER_MIN` | `120` | Terminal commands per user per minute |

## Project layout

```
shared/redislib.js        tokenizer, RESP encoder, CRC16 hash slot, redis-cli formatter (+ tests)
server/src/db.js          Redis connections, Mongo user model, password hashing, seeding
server/src/trace.js       sandbox rules + real-Redis tracing (snapshots, command table, WAIT)
server/src/index.js       auth/session routes, /api/exec, keyspace, SSE (MONITOR, expiry, pub/sub, INFO)
client/src/anim/          mapper.js (command → stages), stages.jsx (visuals), Player.jsx
client/src/components/    Login, SessionViz, Lab, Terminal, Panels, Learn, MongoRedisLive, AttackLab, Splitter
client/src/icons.js       Font Awesome icons used by the UI
```

## Credits

Icons: [Font Awesome Free](https://fontawesome.com) (CC BY 4.0 icons, MIT code). Fonts: Inter and JetBrains Mono (SIL OFL), bundled via Fontsource. The Redis logo is a trademark of Redis Ltd., used here for an educational project.

## Tests

```bash
npm test    # CRC16 reference vector, hash tags, tokenizer, RESP + formatter
```
