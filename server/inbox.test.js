import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { createInbox, LIMITS } from './inbox.js';

const tok = 'secret-token-123', th = createHash('sha256').update(tok).digest('base64url');

test('register, post, read, clear', () => {
  let t = 0; const ib = createInbox(() => t);
  assert.deepEqual(ib.register('abcdEFGH12', th), [201, 'ok']);
  assert.equal(ib.register('abcdEFGH12', th)[0], 409);
  assert.equal(ib.post('abcdEFGH12', 'abcdEFGH12.eph.iv.ct')[0], 201);
  assert.equal(ib.post('abcdEFGH12', 'otherid.eph.iv.ct')[0], 400, 'reply must belong to the challenge');
  assert.equal(ib.post('abcdEFGH12', '<script>')[0], 400);
  assert.equal(ib.post('nopeNOPE12', 'nopeNOPE12.x')[0], 404, 'unregistered ids are refused');
  assert.equal(ib.read('abcdEFGH12', 'wrong')[0], 403);
  const [code, body] = ib.read('abcdEFGH12', tok);
  assert.equal(code, 200); assert.equal(body.replies.length, 1); assert.equal(body.replies[0].reply, 'abcdEFGH12.eph.iv.ct');
  ib.read('abcdEFGH12', tok, { clear: true });
  assert.equal(ib.read('abcdEFGH12', tok)[0], 404);
});

test('expires after the TTL', () => {
  let t = 0; const ib = createInbox(() => t);
  ib.register('abcdEFGH12', th); t = LIMITS.ttlMs + 1; ib.sweep();
  assert.equal(ib.size(), 0);
});

test('caps replies per challenge', () => {
  const ib = createInbox(); ib.register('abcdEFGH12', th);
  for (let i = 0; i < LIMITS.maxReplies; i++) ib.post('abcdEFGH12', 'abcdEFGH12.' + i);
  assert.equal(ib.post('abcdEFGH12', 'abcdEFGH12.x')[0], 429);
});
