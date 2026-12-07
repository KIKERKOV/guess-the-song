import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path';
import { createStore, LIMITS } from './store.js';
import { matchScore, PASS } from './lib.js';

test('challenges survive a restart; stale drafts are dropped', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gts-'));
  let t = 1000; const s1 = createStore(dir, () => t);
  const a = s1.create({ videoId: 'fJ9rUzIMcZQ', start: 30, end: 40, song: 'Bohemian Rhapsody', artist: 'Queen', pool: true, tokenHash: 'x' });
  const b = s1.create({ videoId: 'kJQP7kiw5Fk', start: 0, end: 10, song: 'Despacito', artist: 'Luis Fonsi', pool: true, tokenHash: 'y' });
  assert.match(a.id, /^[A-Za-z0-9]{7}$/);
  s1.patch(a.id, { final: true, start: 45 });
  s1.guess(a.id, { text: 'queen', score: 1, correct: true });
  t += LIMITS.draftTtlMs + 1;
  const s2 = createStore(dir, () => t);
  assert.equal(s2.get(a.id).start, 45);
  assert.equal(s2.get(a.id).guesses.length, 1);
  assert.equal(s2.get(b.id), undefined, 'unshared draft expired');
});

test('random only serves shared, pooled songs and skips played ones', () => {
  const s = createStore(null);
  const a = s.create({ videoId: 'aaaaaaaaaaa', song: 'A', pool: true }); s.patch(a.id, { final: true });
  const b = s.create({ videoId: 'bbbbbbbbbbb', song: 'B', pool: false }); s.patch(b.id, { final: true });
  s.create({ videoId: 'ccccccccccc', song: 'C', pool: true }); // draft, never shared
  assert.equal(s.random().id, a.id);
  assert.equal(s.random(new Set([a.id])), null);
});

test('70% rule', () => {
  const A = ['Bohemian Rhapsody', 'Queen'];
  assert.ok(matchScore('bohemain rapsodie', A) >= PASS);
  assert.ok(matchScore('quen', A) >= PASS);
  assert.ok(matchScore('bohemian', A) < PASS);
  assert.ok(matchScore('the beatles', A) < PASS);
  assert.equal(matchScore('', A), 0);
});
