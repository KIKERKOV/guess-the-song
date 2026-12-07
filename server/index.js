// Guess the Song server.
// 1. Turns a music link into { song, artist, YouTube video }.
// 2. Stores challenges under short ids, judges guesses (so answers never reach a player before
//    they guess), shows creators their results, and serves Random play from shared songs.
// Privacy: no names, accounts, cookies or request logs. Guesses are stored as anonymous text.
import http from 'node:http';
import { createHash, timingSafeEqual } from 'node:crypto';
import { createStore } from './store.js';
import { extractJSON, parseTitle, firstSearchResult, youtubeId, parseSpotifyEmbed, spotifyTrack, parseGeneric, matchScore, PASS } from './lib.js';

const PORT = process.env.PORT || 3000;
const CLIP_SECONDS = 10;
const ALLOWED = (process.env.ALLOWED_ORIGINS || 'https://kikerkov.github.io').split(',').map(s => s.trim()).filter(Boolean);
const HEADERS = {
  'user-agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
  'accept-language': 'en-US,en;q=0.9',
  cookie: 'CONSENT=YES+cb; SOCS=CAI' // skip YouTube's EU consent page
};

async function get(url) {
  const r = await fetch(url, { headers: HEADERS, redirect: 'follow', signal: AbortSignal.timeout(8000) });
  if (!r.ok) throw Object.assign(new Error('upstream ' + r.status), { status: 502 });
  return { html: await r.text(), url: r.url };
}

// Song info for a YouTube video via YouTube's public oEmbed endpoint (the official way to
// read a video's title and channel; no API key, no page scraping).
async function youtubeVideo(id) {
  const url = `https://www.youtube.com/oembed?format=json&url=${encodeURIComponent('https://www.youtube.com/watch?v=' + id)}`;
  const r = await fetch(url, { headers: HEADERS, signal: AbortSignal.timeout(8000) });
  if (r.status === 401 || r.status === 403) throw Object.assign(new Error('this video can’t be played outside YouTube; try another upload'), { status: 422 });
  if (r.status === 404 || r.status === 400) throw Object.assign(new Error('video not found or private'), { status: 404 });
  if (!r.ok) throw Object.assign(new Error('YouTube didn’t answer, try again'), { status: 502 });
  const j = await r.json();
  const guess = parseTitle(j.title || '', j.author_name || '');
  return { videoId: id, title: j.title, channel: j.author_name, song: guess.song, artist: guess.artist };
}

async function searchYouTube(q) {
  const { html } = await get(`https://www.youtube.com/results?search_query=${encodeURIComponent(q)}&hl=en&gl=US`);
  const id = firstSearchResult(extractJSON(html, 'ytInitialData = ') || {});
  if (!id) throw Object.assign(new Error('couldn’t find this song on YouTube'), { status: 404 });
  return id;
}

async function resolve(link) {
  let u;
  try { u = new URL(link); } catch { throw Object.assign(new Error('that doesn’t look like a link'), { status: 400 }); }
  if (!/^https?:$/.test(u.protocol)) throw Object.assign(new Error('only http(s) links'), { status: 400 });
  if (/^(localhost|127\.|10\.|192\.168\.|169\.254\.|172\.(1[6-9]|2\d|3[01])\.|\[?::1|0\.)/.test(u.hostname)) throw Object.assign(new Error('not allowed'), { status: 400 });

  let platform = u.hostname.replace(/^www\./, ''), meta = null, id = null;
  if (/(^|\.)youtube\.com$|(^|\.)youtu\.be$/.test(u.hostname)) {
    platform = u.hostname.startsWith('music.') ? 'YouTube Music' : 'YouTube';
    id = youtubeId(link);
    if (!id) throw Object.assign(new Error('couldn’t find a video in that YouTube link'), { status: 400 });
  } else {
    let track = spotifyTrack(link);
    if (!track && /(^|\.)spotify\.(com|link)$|(^|\.)spoti\.fi$/.test(u.hostname)) track = spotifyTrack((await get(link)).url); // short links
    if (track) {
      platform = 'Spotify';
      meta = parseSpotifyEmbed((await get(`https://open.spotify.com/embed/track/${track}`)).html);
    } else if (/spotify/.test(u.hostname)) {
      throw Object.assign(new Error('only Spotify song links work (not albums or playlists)'), { status: 400 });
    } else {
      meta = parseGeneric((await get(link)).html);
    }
    if (!meta || !meta.song) throw Object.assign(new Error('couldn’t read a song name from that page'), { status: 422 });
    id = await searchYouTube(`${meta.artist} ${meta.song} audio`.trim());
  }

  const v = await youtubeVideo(id);
  // "Guess the start": the clip is the song's first 10 seconds.
  return {
    platform, videoId: v.videoId, song: meta?.song || v.song, artist: meta?.artist || v.artist,
    videoTitle: v.title, start: 0, end: CLIP_SECONDS, timing: 'start'
  };
}

// ---------- challenges ----------
const DATA_DIR = process.env.DATA_DIR || process.env.RAILWAY_VOLUME_MOUNT_PATH || '';
const store = createStore(DATA_DIR || null);
const sha = s => createHash('sha256').update(String(s)).digest('base64url');
const owns = (rec, token) => {
  if (!rec || !token) return false;
  const a = Buffer.from(sha(token)), b = Buffer.from(rec.tokenHash);
  return a.length === b.length && timingSafeEqual(a, b);
};
const err = (status, message) => Object.assign(new Error(message), { status });
const clean = (s, max = 120) => String(s ?? '').replace(/[\u0000-\u001f]/g, '').trim().slice(0, max);
const num = (v, lo, hi) => { const n = Number(v); if (!Number.isFinite(n) || n < lo || n > hi) throw err(400, 'bad number'); return Math.round(n * 10) / 10; };
const pub = r => ({ id: r.id, videoId: r.videoId, start: r.start, end: r.end });

function createChallenge(b) {
  if (!/^[\w-]{11}$/.test(b.videoId || '')) throw err(400, 'bad video');
  if (!/^[A-Za-z0-9_-]{43}$/.test(b.tokenHash || '')) throw err(400, 'bad token');
  const song = clean(b.song), artist = clean(b.artist);
  if (!song && !artist) throw err(400, 'missing answer');
  const start = num(b.start ?? 0, 0, 7200);
  const rec = store.create({ videoId: b.videoId, start, end: start + CLIP_SECONDS, song, artist, pool: b.pool !== false, tokenHash: b.tokenHash });
  if (!rec) throw err(503, 'full, try later');
  return { id: rec.id };
}

function patchChallenge(id, token, b) {
  const rec = store.get(id);
  if (!owns(rec, token)) throw err(rec ? 403 : 404, rec ? 'not yours' : 'not found');
  const patch = {};
  if (b.start != null) { patch.start = num(b.start, 0, 7200); patch.end = patch.start + CLIP_SECONDS; }
  if (b.song != null) patch.song = clean(b.song);
  if (b.artist != null) patch.artist = clean(b.artist);
  if (b.pool != null) patch.pool = !!b.pool;
  if (b.final === true) patch.final = true;
  store.patch(id, patch);
  return { ok: true };
}

function judge(id, b) {
  const rec = store.get(id);
  if (!rec) throw err(404, 'this challenge doesn’t exist (any more)');
  const text = clean(b.text, 200);
  const score = text ? matchScore(text, [rec.song, rec.artist]) : 0;
  const correct = score >= PASS;
  const ms = Math.min(Math.max(Number(b.ms) || 0, 0), 60_000);
  store.guess(id, { text, score, correct, ms, at: Date.now(), random: b.mode === 'random' });
  return { correct, score, song: rec.song, artist: rec.artist };
}

function results(items) {
  if (!Array.isArray(items) || items.length > 50) throw err(400, 'bad request');
  const out = {};
  for (const { id, token } of items) {
    const rec = store.get(id);
    if (!rec) { out[id] = { gone: true }; continue; }
    if (!owns(rec, token)) continue;
    out[id] = { song: rec.song, artist: rec.artist, created: rec.created, guesses: rec.guesses.map(g => ({ text: g.text, score: g.score, correct: g.correct, ms: g.ms, at: g.at, random: g.random })) };
  }
  return { results: out };
}

// ---------- HTTP ----------
// Tiny in-memory rate limit (per IP, per minute). Nothing is written anywhere.
const hits = new Map();
setInterval(() => hits.clear(), 60_000).unref();

function readBody(req, max = 4000) {
  return new Promise((res, rej) => {
    let size = 0; const chunks = [];
    req.on('data', c => { size += c.length; if (size > max) { rej(err(413, 'too big')); req.destroy(); } else chunks.push(c); });
    req.on('end', () => { try { res(JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}')); } catch { rej(err(400, 'bad json')); } });
    req.on('error', rej);
  });
}

http.createServer(async (req, res) => {
  const origin = req.headers.origin || '';
  const allow = ALLOWED.includes('*') || ALLOWED.includes(origin);
  res.setHeader('Vary', 'Origin');
  if (allow) res.setHeader('Access-Control-Allow-Origin', origin || '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PATCH, DELETE, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'content-type, x-token');
  res.setHeader('Access-Control-Max-Age', '600');
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('Referrer-Policy', 'no-referrer');
  if (req.method === 'OPTIONS') { res.writeHead(204).end(); return; }

  const url = new URL(req.url, 'http://x');
  const send = (code, body) => { res.writeHead(code, { 'content-type': 'application/json; charset=utf-8' }); res.end(JSON.stringify(body)); };
  if (url.pathname === '/health') return send(200, { ok: true, persistent: store.persistent, challenges: store.size(), pool: store.poolSize() });
  if (origin && !allow) return send(403, { error: 'origin not allowed' });

  const ip = (req.headers['x-forwarded-for'] || req.socket.remoteAddress || '').split(',')[0].trim();
  const n = (hits.get(ip) || 0) + 1; hits.set(ip, n);
  if (n > 120) return send(429, { error: 'too many requests, wait a minute' });

  try {
    const p = url.pathname, m = req.method;
    if (p === '/resolve' && m === 'GET') {
      if (n > 40) return send(429, { error: 'too many lookups, wait a minute' });
      const link = url.searchParams.get('url');
      if (!link || link.length > 2000) return send(400, { error: 'missing url' });
      return send(200, await resolve(link));
    }
    if (p === '/c' && m === 'POST') return send(201, createChallenge(await readBody(req)));
    if (p === '/mine' && m === 'POST') return send(200, results((await readBody(req, 20_000)).items));
    if (p === '/random' && m === 'GET') {
      const not = new Set((url.searchParams.get('not') || '').split(',').filter(Boolean).slice(0, 500));
      const r = store.random(not);
      return r ? send(200, { ...pub(r), left: store.poolSize() - not.size - 1 }) : send(404, { error: 'no more songs yet' });
    }
    const c = p.match(/^\/c\/([A-Za-z0-9]{5,12})(\/guess)?$/);
    if (c) {
      const [, id, guess] = c;
      if (guess && m === 'POST') return send(200, judge(id, await readBody(req, 2000)));
      if (!guess && m === 'GET') { const r = store.get(id); return r ? send(200, pub(r)) : send(404, { error: 'this challenge doesn’t exist (any more)' }); }
      if (!guess && m === 'PATCH') return send(200, patchChallenge(id, req.headers['x-token'], await readBody(req)));
      if (!guess && m === 'DELETE') { const r = store.get(id); if (!owns(r, req.headers['x-token'])) throw err(r ? 403 : 404, 'not yours'); store.del(id); return send(200, { ok: true }); }
    }
    return send(404, { error: 'not found' });
  } catch (e) {
    send(e.status || 500, { error: e.status ? e.message : 'something went wrong' });
  }
}).listen(PORT, () => console.log('guess-the-song server ready' + (store.persistent ? ' (saving to disk)' : ' (memory only: add a Railway volume to keep challenges)')));
