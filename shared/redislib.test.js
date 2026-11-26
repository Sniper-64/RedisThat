import test from 'node:test';
import assert from 'node:assert/strict';
import { parseLine, crc16, keySlot, respRequest, respReply, formatReply } from './redislib.js';

test('crc16 matches the Redis Cluster reference vector', () => {
  assert.equal(crc16(new TextEncoder().encode('123456789')), 0x31c3);
  assert.equal(keySlot('foo').slot, 12182);
});

test('hash tags group keys on one slot', () => {
  assert.equal(keySlot('user:{42}:cart').slot, keySlot('user:{42}:profile').slot);
  assert.equal(keySlot('user:{42}:cart').hashed, '42');
  assert.equal(keySlot('foo{}{bar}').hashed, 'foo{}{bar}'); // empty tag -> whole key
  assert.equal(keySlot('foo{{bar}}zap').hashed, '{bar');
});

test('tokenizer handles quotes, escapes, smart quotes and ;', () => {
  const [c] = parseLine('SET user:1:name “Yassine"');
  assert.deepEqual(c.tokens.map((t) => t.text), ['SET', 'user:1:name', 'Yassine']);
  assert.deepEqual(parseLine('set k "a b\\n" \'it\\\'s\'')[0].tokens.map((t) => t.text), ['set', 'k', 'a b\n', "it's"]);
  const many = parseLine('SET a 1; GET "x;y"');
  assert.equal(many.length, 2);
  assert.equal(many[1].tokens[1].text, 'x;y');
  assert.throws(() => parseLine('SET a "oops'));
});

test('RESP encoding and redis-cli formatting', () => {
  assert.deepEqual(respRequest(['GET', 'k']), ['*2', '$3', 'GET', '$1', 'k']);
  assert.deepEqual(respReply('OK'), ['+OK']);
  assert.deepEqual(respReply(null), ['$-1']);
  assert.deepEqual(respReply(3), [':3']);
  assert.equal(formatReply(['a', 2]), '1) "a"\n2) (integer) 2');
  assert.equal(formatReply(null, 'ERR x'), '(error) ERR x');
  assert.equal(formatReply('# Replication\r\nrole:master\r\n'), '# Replication\nrole:master');
  assert.equal(formatReply('x\r\nFLUSHALL\r\n'), '"x\\r\\nFLUSHALL\\r\\n"'); // data stays quoted
});
