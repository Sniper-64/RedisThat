// Command → animation-sequence mapper. Pure data: each stage is { id, kind, title, dur (seconds at 1x) }.
// stages.jsx renders a component per `kind`. Classification uses the real Redis command table
// (flags + ACL categories returned by COMMAND INFO) with name-based overrides for special visuals.

export const EXPLAIN = {
  SET: 'Creates or overwrites a string value in the keyspace dict. Options: EX/PX set a TTL, NX writes only if absent, XX only if the key exists.',
  GET: 'Looks the key up in the dict (O(1) hash lookup) and returns the string, or nil on a miss.',
  GETDEL: 'Reads the string and deletes the key in the same atomic step.',
  MSET: 'Writes several strings in one atomic command.', MGET: 'Reads several keys in one round trip.',
  APPEND: 'Appends bytes to a string. An embstr is converted to raw because it must grow in place.',
  STRLEN: 'Returns the byte length stored in the string header (O(1)).',
  INCR: 'Read → parse as 64-bit integer → +1 → write back. One thread executes it, so no other client can interleave.',
  INCRBY: 'Atomic read-modify-write by N.', DECR: 'Atomic read-modify-write by -1.', DECRBY: 'Atomic read-modify-write by -N.',
  INCRBYFLOAT: 'Atomic float increment; the result is stored as a string.',
  HSET: 'Sets fields in a hash (an object). Small hashes are a compact listpack; past the threshold Redis converts them to a real hashtable.',
  HGET: 'Finds the hash key, then the field inside it.', HGETALL: 'Returns every field and value of the hash.',
  HDEL: 'Removes fields from a hash. When the last field goes, the key itself disappears.',
  HINCRBY: 'Atomic increment of a single hash field.', HMGET: 'Reads several fields at once.', HLEN: 'Field count (O(1)).',
  HEXISTS: 'Checks a single field.', HKEYS: 'Lists field names.', HVALS: 'Lists values.',
  LPUSH: 'Inserts at the head of the list in O(1). Lists are quicklists: a linked list of listpack nodes.',
  RPUSH: 'Appends at the tail of the list in O(1).', LPOP: 'Removes and returns the head element.', RPOP: 'Removes and returns the tail element.',
  LRANGE: 'Walks the list from start to stop (negative indexes count from the tail).', LLEN: 'List length (O(1)).', LINDEX: 'Element at an index (O(n)).',
  LSET: 'Overwrites the element at an index.', LREM: 'Removes occurrences of a value.', LTRIM: 'Keeps only a range: the classic "latest N items" pattern.',
  SADD: 'Adds members to a set. Duplicates are ignored. Integer-only small sets use the compact intset encoding.',
  SMEMBERS: 'Returns every member (unordered).', SISMEMBER: 'Membership test in O(1).', SREM: 'Removes members.', SCARD: 'Member count (O(1)).',
  SINTER: 'Intersection of sets: e.g. common tags.', SUNION: 'Union of sets.', SDIFF: 'Difference of sets.',
  ZADD: 'Inserts members with a score. Sorted sets keep a skiplist + hash so members stay ordered by score: leaderboards.',
  ZRANGE: 'Reads members by rank (lowest score first).', ZREVRANGE: 'Reads members from the highest score down.',
  ZSCORE: 'Looks a member up in the hash side of the sorted set (O(1)).', ZINCRBY: 'Atomically adds to a member’s score and re-ranks it.',
  ZRANK: 'Position of a member (O(log n) via the skiplist).', ZREM: 'Removes members.', ZCARD: 'Member count.',
  XADD: 'Appends an entry to a stream. The ID is <milliseconds>-<sequence>, so entries are time-ordered: an event log.',
  XRANGE: 'Reads stream entries between two IDs.', XLEN: 'Entry count.',
  XREAD: 'Reads new entries after an ID.', XGROUP: 'Manages consumer groups that share a stream.', XREADGROUP: 'Reads as part of a consumer group.', XACK: 'Acknowledges processed entries.',
  PFADD: 'HyperLogLog: approximate distinct counting in at most 12 KB, ~0.81% error.', PFCOUNT: 'Estimated number of distinct items.', PFMERGE: 'Merges HyperLogLogs.',
  SETBIT: 'Bitmap: flips one bit inside a string. Presence at scale: one bit per user id.', GETBIT: 'Reads one bit.', BITCOUNT: 'Counts set bits (population count).',
  DEL: 'Removes keys and frees their memory synchronously.', UNLINK: 'Removes keys from the keyspace now; memory is reclaimed by a background thread (lazyfree), so the server never blocks.',
  EXPIRE: 'Attaches a time to live. Redis deletes the key lazily on access and actively by sampling keys with a TTL.',
  PEXPIRE: 'TTL in milliseconds.', EXPIREAT: 'Expire at a Unix timestamp.', PERSIST: 'Removes the TTL: the key lives forever again.',
  TTL: 'Remaining seconds. -1 = no expiry, -2 = key does not exist.', PTTL: 'Remaining milliseconds.',
  EXISTS: 'Counts how many of the given keys exist.', TYPE: 'Returns the data structure behind a key.', RENAME: 'Renames a key.',
  KEYS: 'Walks the WHOLE keyspace in one blocking call. Fine here, dangerous in production.',
  SCAN: 'Cursor-based iteration: a few keys per call, the server never blocks. Repeat until the cursor returns 0.',
  OBJECT: 'Introspects the internal object: ENCODING shows the compact representation (listpack, intset, embstr...).',
  MEMORY: 'MEMORY USAGE reports the bytes a key and its value take in RAM.',
  PUBLISH: 'Pub/sub: pushes a message to every client subscribed to the channel. Fire and forget, nothing is stored.',
  SUBSCRIBE: 'Puts the connection in subscriber mode for these channels.', UNSUBSCRIBE: 'Leaves channels.',
  MULTI: 'Starts a transaction: following commands are queued, not executed.', EXEC: 'Runs the queued commands as one atomic block.', DISCARD: 'Drops the queue.',
  PING: 'Health check: the server answers PONG.', ECHO: 'Echoes the message.', DBSIZE: 'Number of keys in the current database.',
  INFO: 'Server statistics: memory, persistence, replication, keyspace...', TIME: 'Server clock.',
  BGSAVE: 'Forks a child process that writes an RDB snapshot to disk while the parent keeps serving clients.',
  LASTSAVE: 'Unix time of the last successful RDB save.', BGREWRITEAOF: 'Rewrites the append-only file in the background.',
  CONFIG: 'Reads a server setting (CONFIG SET is disabled here because settings are shared).',
  'JSON.SET': 'Redis 8 core: stores a JSON document you can update by path.', 'JSON.GET': 'Reads a JSON document or a path inside it.',
};

const ATOMIC = new Set(['INCR', 'DECR', 'INCRBY', 'DECRBY', 'INCRBYFLOAT', 'HINCRBY', 'HINCRBYFLOAT']);
const DELETE = new Set(['DEL', 'UNLINK', 'GETDEL']);
const TTL = new Set(['EXPIRE', 'PEXPIRE', 'EXPIREAT', 'PEXPIREAT', 'TTL', 'PTTL', 'PERSIST', 'EXPIRETIME', 'PEXPIRETIME']);
const SCAN = new Set(['KEYS', 'SCAN']);
const PUBSUB = new Set(['PUBLISH', 'SPUBLISH', 'SUBSCRIBE', 'UNSUBSCRIBE']);

export const isWrite = (r) => r.flags?.includes('write');

/** Which memory-stage visual a traced command gets. */
export function visualFor(r) {
  if (r.error && !r.keys?.length) return 'server';
  if (ATOMIC.has(r.name)) return 'atomic';
  if (DELETE.has(r.name)) return 'delete';
  if (TTL.has(r.name)) return 'ttl';
  if (SCAN.has(r.name)) return 'scan';
  if (PUBSUB.has(r.name)) return 'pubsub';
  if (r.keys?.length) return 'structure';
  return 'server';
}

export function buildStages(item) {
  if (item.mongo) return [{ id: 'mongo', kind: 'mongo', title: 'MongoDB', dur: 2.8 }];
  const r = item.result;
  const stages = [
    { id: 'parse', kind: 'parse', title: 'Tokenize', dur: 2 },
    { id: 'resp', kind: 'resp', title: 'RESP', dur: 2 },
    { id: 'dispatch', kind: 'dispatch', title: r.blocked ? 'Rejected' : r.queued ? 'Queued' : 'Event loop', dur: 2 },
  ];
  if (!r.blocked && !r.queued && !(r.synthetic && ['MULTI', 'DISCARD', 'EXEC'].includes(r.name))) {
    if (r.keys?.length) stages.push({ id: 'hash', kind: 'hash', title: 'Hash slot', dur: 2.6 });
    const v = visualFor(r);
    const verb = isWrite(r) ? 'Write' : 'Read';
    const titles = { atomic: 'Atomic update', delete: 'Delete', ttl: 'TTL', scan: 'Scan keyspace', pubsub: 'Pub/Sub', structure: `${verb} memory`, server: 'Server' };
    stages.push({ id: 'memory', kind: v, title: titles[v], dur: v === 'structure' || v === 'atomic' || v === 'ttl' ? 3.4 : 2.6 });
    if (r.replication) stages.push({ id: 'repl', kind: 'repl', title: 'Replicate', dur: 2.2 });
  }
  stages.push({ id: 'reply', kind: 'reply', title: 'Reply', dur: 2 });
  return stages;
}
