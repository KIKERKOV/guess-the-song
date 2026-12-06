// Private inbox for challenge results.
// Players drop end-to-end-encrypted replies here; only the creator's device holds the key,
// so the server stores ciphertext it cannot read. Everything lives in memory and expires.
import { createHash, timingSafeEqual } from 'node:crypto';

export const LIMITS = {
  ttlMs: 7 * 24 * 3600_000, // results kept for 7 days at most
  maxBoxes: 20_000,
  maxReplies: 50,           // per challenge
  maxReplyChars: 160_000    // ~ a 10 s voice note or a small photo
};

const ID = /^[A-Za-z0-9_-]{8,32}$/;
const B64 = /^[A-Za-z0-9_.-]+$/;

export function createInbox(now = () => Date.now()) {
  const boxes = new Map();
  const sha = s => createHash('sha256').update(s).digest('base64url');
  const sweep = () => { const t = now(); for (const [k, b] of boxes) if (t - b.created > LIMITS.ttlMs) boxes.delete(k); };

  return {
    sweep,
    size: () => boxes.size,
    /** Creator registers a challenge with the hash of a secret token only they know. */
    register(id, tokenHash) {
      if (!ID.test(id || '') || !/^[A-Za-z0-9_-]{43}$/.test(tokenHash || '')) return [400, 'bad request'];
      if (boxes.has(id)) return [409, 'already registered'];
      if (boxes.size >= LIMITS.maxBoxes) { sweep(); if (boxes.size >= LIMITS.maxBoxes) return [503, 'inbox full, try later']; }
      boxes.set(id, { tokenHash, created: now(), replies: [] });
      return [201, 'ok'];
    },
    /** Anyone with the challenge link can post one encrypted reply. */
    post(id, reply) {
      const b = boxes.get(id);
      if (!b) return [404, 'no inbox for this challenge'];
      if (typeof reply !== 'string' || reply.length > LIMITS.maxReplyChars || !B64.test(reply) || !reply.startsWith(id + '.')) return [400, 'bad reply'];
      if (b.replies.length >= LIMITS.maxReplies) return [429, 'this challenge has too many answers'];
      b.replies.push({ reply, at: now() });
      return [201, 'ok'];
    },
    /** Only the creator (holder of the token) can read or empty the inbox. */
    read(id, token, { clear = false } = {}) {
      const b = boxes.get(id);
      if (!b) return [404, 'no inbox for this challenge'];
      const a = Buffer.from(sha(token || '')), e = Buffer.from(b.tokenHash);
      if (a.length !== e.length || !timingSafeEqual(a, e)) return [403, 'not yours'];
      const replies = b.replies.slice();
      if (clear) boxes.delete(id);
      return [200, { replies }];
    }
  };
}
