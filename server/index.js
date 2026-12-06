// Guess the Song helper server.
// One job: turn a music link into { song, artist, YouTube video } so the game can play its first 10 seconds.
// Privacy: no database, no request logging, no cookies; responses are not stored.
import http from 'node:http';
import { createInbox } from './inbox.js';
import { extractJSON, parseTitle, firstSearchResult, youtubeId, parseSpotifyEmbed, spotifyTrack, parseGeneric } from './lib.js';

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

// Tiny in-memory rate limit (per IP, per minute). Nothing is written anywhere.
const hits = new Map();
setInterval(() => hits.clear(), 60_000).unref();
const inbox = createInbox();
setInterval(() => inbox.sweep(), 3600_000).unref();

function readBody(req, max) {
  return new Promise((res, rej) => {
    let size = 0; const chunks = [];
    req.on('data', c => { size += c.length; if (size > max) { rej(Object.assign(new Error('too big'), { status: 413 })); req.destroy(); } else chunks.push(c); });
    req.on('end', () => { try { res(JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}')); } catch { rej(Object.assign(new Error('bad json'), { status: 400 })); } });
    req.on('error', rej);
  });
}

http.createServer(async (req, res) => {
  const origin = req.headers.origin || '';
  const allow = ALLOWED.includes('*') || ALLOWED.includes(origin);
  res.setHeader('Vary', 'Origin');
  if (allow) res.setHeader('Access-Control-Allow-Origin', origin || '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, DELETE, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'content-type, x-inbox-token');
  res.setHeader('Access-Control-Max-Age', '600');
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('Referrer-Policy', 'no-referrer');
  if (req.method === 'OPTIONS') { res.writeHead(204).end(); return; }

  const url = new URL(req.url, 'http://x');
  const send = (code, body) => { res.writeHead(code, { 'content-type': 'application/json; charset=utf-8' }); res.end(JSON.stringify(typeof body === 'string' ? (code < 300 ? { ok: true } : { error: body }) : body)); };
  if (url.pathname === '/health') return send(200, { ok: true });
  if (origin && !allow) return send(403, { error: 'origin not allowed' });

  const ip = (req.headers['x-forwarded-for'] || req.socket.remoteAddress || '').split(',')[0].trim();
  const n = (hits.get(ip) || 0) + 1; hits.set(ip, n);
  if (n > 120) return send(429, { error: 'too many requests, wait a minute' });

  try {
    if (url.pathname === '/resolve' && req.method === 'GET') {
      if (n > 30) return send(429, { error: 'too many lookups, wait a minute' });
      const link = url.searchParams.get('url');
      if (!link || link.length > 2000) return send(400, { error: 'missing url' });
      return send(200, await resolve(link));
    }
    // Inbox: POST /inbox {id, tokenHash} · POST /inbox/:id {reply} · GET|DELETE /inbox/:id (x-inbox-token)
    const m = url.pathname.match(/^\/inbox(?:\/([A-Za-z0-9_-]{8,32}))?$/);
    if (m) {
      const id = m[1];
      if (!id && req.method === 'POST') { const b = await readBody(req, 2_000); return send(...inbox.register(b.id, b.tokenHash)); }
      if (id && req.method === 'POST') { const b = await readBody(req, 200_000); return send(...inbox.post(id, b.reply)); }
      if (id && req.method === 'GET') return send(...inbox.read(id, req.headers['x-inbox-token']));
      if (id && req.method === 'DELETE') return send(...inbox.read(id, req.headers['x-inbox-token'], { clear: true }));
    }
    return send(404, { error: 'not found' });
  } catch (e) {
    send(e.status || 500, { error: e.status ? e.message : 'something went wrong' });
  }
}).listen(PORT, () => console.log('guess-the-song server ready')); // the only log line
