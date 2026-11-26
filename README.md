# RedisThat

A web app for learning how Redis works internally. You type Redis commands in a terminal, they run on a real Redis server, and the right side of the screen animates what Redis did with each one: how the command was split into arguments, how it was encoded in RESP, which hash slot the key maps to, what changed in memory, whether a replica received it, and what came back.

Made by Yassine Aroua for a Big Data course presentation on Redis. The Learn tab follows the slides of that presentation.

## Running it

You need Node.js 22.9 or newer, Redis 7 or newer (Redis 8 if you want the JSON commands) and MongoDB.

If you have Docker, this starts Redis, a Redis replica and MongoDB:

```bash
docker compose up -d
```

Then install and start the app:

```bash
npm install
npm run dev
```

Open http://localhost:5173. Three accounts are created automatically on first start:

| Username | Password |
|---|---|
| demo | demo123 |
| alice | alice123 |
| bob | bob123 |

You can also sign up with a new account.

### Without Docker

- Redis: `sudo apt install redis-server` on Linux, `brew install redis` on macOS. On Windows use WSL or Memurai (`winget install Memurai.MemuraiDeveloper`).
- MongoDB: install MongoDB Community Server and leave it running on port 27017.
- The replication step expects a replica on port 6380: `redis-server --port 6380 --replicaof 127.0.0.1 6379`. If you don't want one, put `REDIS_REPLICA_URL=` (empty) in `server/.env`.

`redis-cli ping` should answer `PONG`.

## What's in it

**Login.** Accounts are stored in MongoDB. Sessions are stored in Redis as `session:<token>` with a one-hour TTL, and the profile is cached as a Redis hash. Right after logging in, the app replays these steps as an animation. The session countdown stays in the top bar, and you get logged out when Redis expires the key.

**Terminal.** Works like redis-cli: command history, `MULTI`/`EXEC`, `SUBSCRIBE` with messages arriving live, and several commands on one line separated by `;` (sent as a pipeline). There are example commands to click, including the CRUD examples from the slides. The panels can be resized by dragging the bars between them.

**Animations.** Each command goes through the same steps: tokenize, RESP, event loop, hash slot, memory, replication, reply. The memory step depends on the command. A `LPUSH` shows nodes added at the head of the list, `ZADD` shows the member moving into place by score, `INCR` shows the read, the increment and the write, `EXPIRE` shows a countdown, and so on. You can pause, step through and change the speed.

**Bottom panels.** The keys currently in memory (with their TTLs, encodings and sizes), the live `MONITOR` output, and server stats from `INFO` (memory, eviction policy, persistence, replication).

**Learn tab.** Sixteen sections covering what was in the presentation: data types, use cases, keys and TTLs, eviction, hash slots and clustering, replication and Sentinel, persistence, failures, installation and CRUD. Most sections have a small simulation, and the example commands can be run in the terminal from there.

**MongoDB and Redis together.** One Learn section works on your own profile. You can read it (from Redis if cached, otherwise from MongoDB, which then refills the cache), delete the cached copy, make it expire in 10 seconds, or change your display name (written to MongoDB, then the Redis copy is deleted). Each step is timed so you can compare the two databases.

**Attack lab.** Eight attacks you can run against the app: no credentials, a forged session token, `FLUSHALL` and `CONFIG SET`, trying to read other users' sessions, protocol injection, slow commands, commands that allocate huge amounts of memory, and flooding the API. Each shows what the server answered and what prevents the attack.

## Settings

Copy `server/.env.example` to `server/.env` if you need to change anything.

| Variable | Default | |
|---|---|---|
| `PORT` | `4000` | API port |
| `MONGO_URL` | `mongodb://127.0.0.1:27017/redisthat` | MongoDB connection |
| `REDIS_URL` | `redis://127.0.0.1:6379` | Redis server |
| `REDIS_REPLICA_URL` | `redis://127.0.0.1:6380` | Replica, empty to disable |
| `SESSION_TTL` | `3600` | Session length in seconds |
| `RATE_LIMIT_PER_MIN` | `120` | Commands per user per minute |

## Commands

- `npm run dev` starts the API (port 4000) and the web app (port 5173) with auto-reload.
- `npm run build` then `npm start` runs the production build, served by the API on port 4000.
- `npm test` runs the tests.
- `npm run seed` recreates the demo accounts.

## How it works

The browser only talks to the Express API, and the API talks to MongoDB and Redis. Redis database 0 holds sessions, cached profiles and rate-limit counters. Database 1 is the shared playground used by the terminal, so a user can't reach anyone's session from it.

When you run a command, the API looks it up with `COMMAND INFO` and `COMMAND GETKEYS`, reads the keys before and after (`TYPE`, `PTTL`, `OBJECT ENCODING`, `MEMORY USAGE` and the contents), times the call, and runs `WAIT` after writes to check the replica. The browser builds the animation from that data. `MONITOR` output, key expiry notifications, pub/sub messages and `INFO` are pushed to the page with server-sent events.

Since the Redis server is shared, the API refuses commands that could wipe, block or overload it (`FLUSHALL`, `CONFIG SET`, `DEBUG`, `EVAL`, `BLPOP`, `SETRANGE` with a huge offset, and others), and each user is limited to 120 commands a minute using `INCR` and `EXPIRE`.

```
shared/redislib.js       tokenizer, RESP encoding, CRC16 hash slots, reply formatting, tests
server/src/index.js      login, sessions, /api/exec, live events, cache demo
server/src/trace.js      blocked commands and command tracing
server/src/db.js         Redis and MongoDB connections, user model, demo accounts
client/src/anim/         command-to-animation mapping and the animation stages
client/src/components/   pages and panels
```

## Credits

Written by Yassine Aroua.

Icons from Font Awesome Free (CC BY 4.0 icons, MIT code). Fonts are Inter and JetBrains Mono (SIL Open Font License). The Redis logo is a trademark of Redis Ltd. and is used here for a school project.
