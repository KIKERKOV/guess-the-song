// Challenge store: an in-memory Map, persisted as an append-only JSON-lines file when a
// data directory is available (Railway volume). No names or accounts are stored.
import fs from 'node:fs';
import path from 'node:path';
import { randomInt } from 'node:crypto';

const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789'; // no look-alikes
export const LIMITS = { maxChallenges: 200_000, maxGuesses: 200, draftTtlMs: 24 * 3600_000 };

export function newId(len = 7) { let s = ''; for (let i = 0; i < len; i++) s += ALPHABET[randomInt(ALPHABET.length)]; return s; }

export function createStore(dir, now = () => Date.now()) {
  const map = new Map();
  const file = dir ? path.join(dir, 'challenges.jsonl') : null;

  const apply = op => {
    if (op.op === 'put') map.set(op.rec.id, op.rec);
    else if (op.op === 'patch') { const r = map.get(op.id); if (r) Object.assign(r, op.patch); }
    else if (op.op === 'del') map.delete(op.id);
    else if (op.op === 'guess') { const r = map.get(op.id); if (r) { r.guesses.push(op.g); if (r.guesses.length > LIMITS.maxGuesses) r.guesses.shift(); } }
  };
  const write = op => { if (!file) return; try { fs.appendFileSync(file, JSON.stringify(op) + '\n'); } catch (e) { console.error('store write failed'); } };

  // Load and compact: drop stale drafts, rewrite one line per challenge.
  if (file) {
    try {
      fs.mkdirSync(dir, { recursive: true });
      if (fs.existsSync(file)) for (const line of fs.readFileSync(file, 'utf8').split('\n')) { if (line) try { apply(JSON.parse(line)); } catch {} }
      for (const [id, r] of map) if (!r.final && now() - r.created > LIMITS.draftTtlMs) map.delete(id);
      const tmp = file + '.tmp';
      fs.writeFileSync(tmp, [...map.values()].map(rec => JSON.stringify({ op: 'put', rec }) + '\n').join(''));
      fs.renameSync(tmp, file);
    } catch (e) { console.error('store load failed'); }
  }

  return {
    persistent: !!file,
    size: () => map.size,
    get: id => map.get(id),
    create(fields) {
      if (map.size >= LIMITS.maxChallenges) return null;
      let id; do id = newId(); while (map.has(id));
      const rec = { id, created: now(), final: false, guesses: [], ...fields };
      apply({ op: 'put', rec }); write({ op: 'put', rec });
      return rec;
    },
    patch(id, patch) { if (!map.has(id)) return false; apply({ op: 'patch', id, patch }); write({ op: 'patch', id, patch }); return true; },
    del(id) { apply({ op: 'del', id }); write({ op: 'del', id }); },
    guess(id, g) { apply({ op: 'guess', id, g }); write({ op: 'guess', id, g }); },
    /** A random shared challenge for Random play, skipping ids the player has already had. */
    random(exclude = new Set()) {
      const pool = [];
      for (const r of map.values()) if (r.final && r.pool && !exclude.has(r.id)) pool.push(r);
      return pool.length ? pool[randomInt(pool.length)] : null;
    },
    poolSize() { let n = 0; for (const r of map.values()) if (r.final && r.pool) n++; return n; }
  };
}
