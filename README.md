<p align="center">
  <img src="client/public/redis-logo.png" width="90" alt="Redis logo" />
</p>

<h1 align="center">RedisThat</h1>

<p align="center"><b>See Redis think.</b><br/>
Type a real Redis command and watch what happens inside, step by step.</p>

---

## What is this?

Redis is fast, but everything it does is invisible. RedisThat makes it visible.

You get a **real Redis terminal** on the left. Every command you type plays an **animation** on the right that follows it all the way through Redis:

```
your text → tokens → RESP bytes → event loop → hash slot → memory → replica → reply
```

Nothing is faked: every command runs on a real Redis server, and the animations are built from what Redis actually reports back.

## Quick start

You need **Node.js 22.9+**, **Redis 7+** (8 recommended) and **MongoDB**.

**1. Start Redis and MongoDB.** The easiest way is Docker:

```bash
docker compose up -d
```

**2. Install and run:**

```bash
npm install
npm run dev
```

**3. Open http://localhost:5173** and click a demo account. That's it.

| Username | Password |
|---|---|
| `demo` | `demo123` |
| `alice` | `alice123` |
| `bob` | `bob123` |

> No Docker? See [Installing without Docker](#installing-without-docker) below.

## What you can do

### 🔐 Learn from your own login
Logging in is the first lesson. You watch the app check your account in MongoDB, then create your session in Redis with a 1-hour timer. The timer counts down in the top bar, and when Redis deletes the key, you're logged out.

### ⌨️ Type real commands
A redis-cli style terminal with history, clickable examples, pipelines (`SET a 1; GET a`), transactions (`MULTI` / `EXEC`) and live pub/sub messages. Drag the bars to resize any panel.

### 🎬 Watch every command animate
Each command gets its own story:
- **Writes** (`SET`, `HSET`, `LPUSH`, `SADD`, `ZADD`…): new items drop into the structure.
- **Reads** (`GET`, `LRANGE`, `SMEMBERS`…): the matching data lights up and flies back.
- **`INCR`**: read → +1 → write, shown as one atomic step.
- **`EXPIRE` / `TTL`**: a countdown ring; the key vanishes at zero.
- **`DEL` / `UNLINK`**: the key is removed from memory.

Pause, step back and forth, or change the speed at any time.

### 📚 Follow the course
The **Learn** tab has 16 short sections covering data types, use cases, TTLs, memory limits, clustering, replication, persistence and security. Small simulations explain each one, and every example has a play button that runs it in the live terminal.

### 🍃 See MongoDB and Redis work together
A live demo on your own profile: read it from the Redis cache (fast), clear the cache and read again (it falls back to MongoDB, then refills Redis), or change your name and watch the cache get invalidated. Every step shows how long it took.

### 🛡️ Try to break it
The **Attack lab** launches eight real attacks against the app, from forged sessions and `FLUSHALL` to protocol injection, memory exhaustion and request flooding. Each one shows how the server responded and what protects it.

## Installing without Docker

- **Redis**
  - Linux: `sudo apt install redis-server`
  - macOS: `brew install redis`
  - Windows: use WSL, or [Memurai](https://www.memurai.com/) (`winget install Memurai.MemuraiDeveloper`)
- **MongoDB:** install [MongoDB Community Server](https://www.mongodb.com/try/download/community) and keep it running on port 27017.
- **Replica (optional):** the replication step uses a second Redis on port 6380:
  ```bash
  redis-server --port 6380 --replicaof 127.0.0.1 6379
  ```
  No replica? Create `server/.env` with `REDIS_REPLICA_URL=` (empty).

Check Redis is up with `redis-cli ping`. It should answer `PONG`.

## Settings

Copy `server/.env.example` to `server/.env` to change anything. The defaults work on a normal local setup.

| Variable | Default | What it does |
|---|---|---|
| `PORT` | `4000` | API port |
| `MONGO_URL` | `mongodb://127.0.0.1:27017/redisthat` | Where user accounts are stored |
| `REDIS_URL` | `redis://127.0.0.1:6379` | The main Redis server |
| `REDIS_REPLICA_URL` | `redis://127.0.0.1:6380` | Replica for the replication step (empty = none) |
| `SESSION_TTL` | `3600` | How long a login lasts, in seconds |
| `RATE_LIMIT_PER_MIN` | `120` | Commands each user may run per minute |

## Useful commands

| Command | What it does |
|---|---|
| `npm run dev` | Start the app in development mode (http://localhost:5173) |
| `npm run build` then `npm start` | Run the production version (http://localhost:4000) |
| `npm test` | Run the tests |
| `npm run seed` | Recreate the demo accounts |

<details>
<summary><b>How it works under the hood</b></summary>

<br/>

**Architecture.** The React page talks to a Node.js (Express) API. The API is the only thing that talks to the databases:
- **MongoDB** stores user accounts durably, on disk.
- **Redis DB 0** holds sessions, cached profiles and rate-limit counters.
- **Redis DB 1** is the shared playground the terminal uses. Keeping the two apart means nobody can read another user's session from the terminal.

**Tracing a command.** For every command, the API asks Redis about it (`COMMAND INFO`, `COMMAND GETKEYS`) and snapshots the keys before and after (`TYPE`, `PTTL`, `OBJECT ENCODING`, `MEMORY USAGE`, contents). It then times the call and, after a write, runs `WAIT` to get the replicas' acknowledgements. The browser turns that record into the animation.

**Live updates.** The real `MONITOR` feed, key-expiry notifications, pub/sub messages and `INFO` stats are streamed to the page with Server-Sent Events.

**Safety.** Commands that could wipe, freeze or flood the shared server (`FLUSHALL`, `CONFIG SET`, `DEBUG`, `EVAL`, `BLPOP`, `SETRANGE` with a huge offset…) are refused with an explanation, which doubles as a security lesson. Each user is also rate-limited with Redis itself (`INCR` + `EXPIRE`).

**Project layout**

```
shared/redislib.js       tokenizer, RESP encoder, CRC16 hash slot, reply formatter (+ tests)
server/src/index.js      routes: login, sessions, /api/exec, live events, cache demo
server/src/trace.js      sandbox rules and command tracing
server/src/db.js         Redis + MongoDB connections, user model, demo accounts
client/src/anim/         command → animation mapper, stage visuals, player
client/src/components/   login, lab, terminal, panels, Learn, cache demo, attack lab
```

</details>

## Credits

- Icons: [Font Awesome Free](https://fontawesome.com) (CC BY 4.0 icons, MIT code)
- Fonts: Inter and JetBrains Mono (SIL Open Font License), via Fontsource
- The Redis logo is a trademark of Redis Ltd., used here for an educational project.
