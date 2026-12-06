// Guess the Song helper server.
// One job: turn a music link into { song, artist, YouTube video, most-replayed clip window }.
// Privacy: no database, no request logging, no cookies; responses are not stored.
import http from 'node:http';
import {
  extractJSON, mostReplayed, musicInfo, parseTitle, cleanSong, cleanArtist,
  firstSearchResult, youtubeId, parseSpotifyEmbed, spotifyTrack, parseGeneric, clipWindow
} from './lib.js';

const PORT = process.env.PORT || 3000;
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

async function youtubeVideo(id) {
  const { html } = await get(`https://www.youtube.com/watch?v=${id}&hl=en&gl=US`);
  const player = extractJSON(html, 'ytInitialPlayerResponse = ') || {};
  const data = extractJSON(html, 'ytInitialData = ') || {};
  const vd = player.videoDetails || {};
  if (!vd.videoId) throw Object.assign(new Error('video not found or unavailable'), { status: 404 });
  if (player.playabilityStatus?.playableInEmbed === false) throw Object.assign(new Error('this video can’t be played outside YouTube; try another upload'), { status: 422 });
  const duration = +vd.lengthSeconds || 0;
  const peak = mostReplayed(data, duration);
  const music = musicInfo(data);
  const guess = parseTitle(vd.title || '', vd.author || '');
  return {
    videoId: vd.videoId, title: vd.title, channel: vd.author, duration,
    song: music.song ? cleanSong(music.song) : guess.song,
    artist: music.artist ? cleanArtist(music.artist) : guess.artist,
    peak
  };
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
  const song = meta?.song || v.song, artist = meta?.artist || v.artist;
  const peakSec = v.peak ? v.peak.sec : Math.max(0, v.duration * 0.33);
  const { start, end } = clipWindow(peakSec, v.duration);
  return {
    platform, videoId: v.videoId, song, artist, videoTitle: v.title, duration: v.duration,
    peak: Math.round(peakSec * 10) / 10, start, end,
    timing: v.peak ? v.peak.how : 'estimate' // most-replayed | heatmap | estimate
  };
}

// Tiny in-memory rate limit (per IP, per minute). Nothing is written anywhere.
const hits = new Map();
setInterval(() => hits.clear(), 60_000).unref();

http.createServer(async (req, res) => {
  const origin = req.headers.origin || '';
  const allow = ALLOWED.includes('*') || ALLOWED.includes(origin);
  res.setHeader('Vary', 'Origin');
  if (allow) res.setHeader('Access-Control-Allow-Origin', origin || '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, OPTIONS');
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('Referrer-Policy', 'no-referrer');
  if (req.method === 'OPTIONS') { res.writeHead(204).end(); return; }

  const url = new URL(req.url, 'http://x');
  const send = (code, body) => { res.writeHead(code, { 'content-type': 'application/json; charset=utf-8' }); res.end(JSON.stringify(body)); };
  if (url.pathname === '/health') return send(200, { ok: true });
  if (url.pathname !== '/resolve' || req.method !== 'GET') return send(404, { error: 'not found' });
  if (origin && !allow) return send(403, { error: 'origin not allowed' });

  const ip = (req.headers['x-forwarded-for'] || req.socket.remoteAddress || '').split(',')[0].trim();
  const n = (hits.get(ip) || 0) + 1; hits.set(ip, n);
  if (n > 30) return send(429, { error: 'too many requests, wait a minute' });

  const link = url.searchParams.get('url');
  if (!link || link.length > 2000) return send(400, { error: 'missing url' });
  try { send(200, await resolve(link)); }
  catch (e) { send(e.status || 500, { error: e.status ? e.message : 'something went wrong reading that link' }); }
}).listen(PORT, () => console.log('guess-the-song server ready')); // the only log line
