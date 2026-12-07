// Pure parsing helpers: no network, so they can be tested on saved pages.

/** Extract the JSON object assigned after `marker` in an HTML page (string-aware brace matching). */
export function extractJSON(html, marker) {
  let i = html.indexOf(marker);
  if (i < 0) return null;
  i = html.indexOf('{', i + marker.length);
  if (i < 0) return null;
  let depth = 0, inStr = false, esc = false;
  for (let j = i; j < html.length; j++) {
    const c = html[j];
    if (inStr) {
      if (esc) esc = false;
      else if (c === '\\') esc = true;
      else if (c === '"') inStr = false;
      continue;
    }
    if (c === '"') inStr = true;
    else if (c === '{') depth++;
    else if (c === '}' && --depth === 0) {
      try { return JSON.parse(html.slice(i, j + 1)); } catch { return null; }
    }
  }
  return null;
}

/** Depth-first walk over every object in a JSON tree. */
export function walk(node, fn, depth = 0) {
  if (!node || typeof node !== 'object' || depth > 80) return;
  fn(node);
  for (const k in node) walk(node[k], fn, depth + 1);
}

const text = t => !t ? '' : typeof t === 'string' ? t : t.simpleText || (t.runs || []).map(r => r.text).join('') || t.content || '';

/**
 * Most-replayed moment in seconds, from ytInitialData's heatmap.
 * The very start of a video is always "hot" (everyone starts there, many restart), so the
 * first max(10 s, 5%) is ignored, and the heatmap is lightly smoothed so one spike doesn't win.
 */
export function mostReplayed(data, durationSec) {
  const heat = [];
  walk(data, o => {
    if (o.heatMarkerRenderer) { // older format
      const h = o.heatMarkerRenderer;
      heat.push({ start: +h.timeRangeStartMillis, dur: +h.markerDurationMillis, v: +h.heatMarkerIntensityScoreNormalized });
    }
    if (o.startMillis != null && o.intensityScoreNormalized != null) { // macroMarkersListEntity
      heat.push({ start: +o.startMillis, dur: +o.durationMillis, v: +o.intensityScoreNormalized });
    }
  });
  if (!heat.length) return null;
  heat.sort((a, b) => a.start - b.start);
  const skip = Math.max(10_000, (durationSec || 0) * 1000 * 0.05);
  let best = null;
  heat.forEach((h, i) => {
    if (h.start < skip || isNaN(h.v)) return;
    const near = heat.slice(Math.max(0, i - 1), i + 2).filter(x => !isNaN(x.v));
    const score = near.reduce((t, x) => t + x.v, 0) / near.length;
    if (!best || score > best.score) best = { score, sec: (h.start + h.dur / 2) / 1000 };
  });
  return best ? { sec: best.sec, how: 'most-replayed' } : null;
}

/** Song/artist from YouTube's "Music in this video" panel, if present. */
export function musicInfo(data) {
  const out = {};
  walk(data, o => {
    const r = o.infoRowRenderer;
    if (r) {
      const k = text(r.title).trim().toUpperCase();
      const v = text(r.defaultMetadata) || text(r.expandedMetadata);
      if (k === 'SONG' && v && !out.song) out.song = v;
      if (k === 'ARTIST' && v && !out.artist) out.artist = v;
    }
    // Newer layout: video attribute view model (song card)
    const vm = o.videoAttributeViewModel;
    if (vm && !out.song && vm.title && vm.subtitle) { out.song = text(vm.title); out.artist = text(vm.subtitle); }
  });
  return out;
}

const JUNK = /\s*[([【](?:[^)\]】]*?(?:official|video|audio|lyric|lyrics|visuali[sz]er|hd|hq|4k|remaster(?:ed)?|live|mv|m\/v|explicit|clean|color coded|letra|music video|full version|extended)[^)\]】]*)[)\]】]/gi;

/** Clean a song title: drop "(Official Video)", "[HD]", "feat. X" etc. */
export function cleanSong(s) {
  return s.replace(JUNK, '')
    .replace(/\s+-\s+(?:[^-]*\b(?:remaster(?:ed)?|live|radio edit|edit|mono|stereo|version|mix|single|acoustic|demo|bonus)\b[^-]*)$/i, '') // Spotify " - Remastered 2011"
    .replace(/\s*[([][^)\]]*[)\]]\s*$/g, '') // any trailing (…) / […]
    .replace(/\s+(?:ft\.?|feat\.?|featuring)\s.+$/i, '')
    .replace(/\s*\|.*$/, '')
    .replace(/["“”]/g, '')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

/** Clean a channel name: "Queen - Topic", "QueenVEVO", "Queen Official" → "Queen". */
export function cleanArtist(s) {
  return s.replace(/\s*-\s*Topic$/i, '').replace(/VEVO$/i, '').replace(/\s+(?:official|music|tv)$/i, '').replace(/\s*,.*$/, '').trim();
}

/** Guess song and artist from a video title like "Queen – Bohemian Rhapsody (Official Video)". */
export function parseTitle(title, channel = '') {
  const t = title.replace(JUNK, '').trim();
  const m = t.match(/^(.+?)\s+[-–—~|]\s+(.+)$/);
  if (m) return { artist: cleanArtist(m[1]), song: cleanSong(m[2]) };
  return { song: cleanSong(t), artist: cleanArtist(channel) };
}

/** First video id from a YouTube search results page's ytInitialData. */
export function firstSearchResult(data) {
  let id = null;
  walk(data, o => { if (!id && o.videoRenderer && o.videoRenderer.videoId && o.videoRenderer.lengthText) id = o.videoRenderer.videoId; });
  return id;
}

export const youtubeId = url => {
  const m = String(url).match(/(?:[?&]v=|youtu\.be\/|\/shorts\/|\/embed\/|\/live\/|\/v\/)([\w-]{11})/);
  return m ? m[1] : null;
};

/** Song/artist from a Spotify embed page (open.spotify.com/embed/track/ID). */
export function parseSpotifyEmbed(html) {
  const m = html.match(/<script id="__NEXT_DATA__" type="application\/json">([\s\S]*?)<\/script>/);
  if (!m) return null;
  try {
    const e = JSON.parse(m[1])?.props?.pageProps?.state?.data?.entity;
    if (!e || !(e.name || e.title)) return null;
    return { song: cleanSong(e.name || e.title), artist: cleanArtist((e.artists || []).map(a => a.name)[0] || e.subtitle || '') };
  } catch { return null; }
}

export const spotifyTrack = url => String(url).match(/open\.spotify\.com\/(?:intl-[\w-]+\/)?(?:embed\/)?track\/([A-Za-z0-9]{22})/)?.[1] || null;

/** Song/artist from any other page (SoundCloud, Apple Music, Deezer, Vimeo, Bandcamp, …). */
export function parseGeneric(html) {
  const og = decodeEntities(meta(html, 'og:title') || html.match(/<title>([^<]+)<\/title>/i)?.[1] || '').trim();
  if (!og) return null;
  let m = og.match(/^(.+?) by (.+?)(?: on (?:Apple Music|SoundCloud|Spotify|Deezer).*)?$/i); // "Song by Artist on Apple Music"
  if (m) return { song: cleanSong(m[1]), artist: cleanArtist(m[2]) };
  m = og.match(/^(.+?)\s+[-–—|]\s+(.+?)(?:\s+[-–—|]\s+.*)?$/);
  if (m) return { song: cleanSong(m[1]), artist: cleanArtist(m[2]), ambiguous: true };
  return { song: cleanSong(og), artist: '' };
}

export function meta(html, prop) {
  const re = new RegExp(`<meta[^>]+(?:property|name)=["']${prop}["'][^>]*content=["']([^"']*)["']|<meta[^>]+content=["']([^"']*)["'][^>]*(?:property|name)=["']${prop}["']`, 'i');
  const m = html.match(re);
  return m ? decodeEntities(m[1] ?? m[2]) : '';
}

export function decodeEntities(s) {
  return s.replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#39;|&#x27;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&#(\d+);/g, (_, n) => String.fromCharCode(+n));
}

/** Pick the 10-second window: 5 s either side of the peak, kept inside the video. */
export function clipWindow(peakSec, durationSec, half = 5) {
  const d = durationSec || peakSec + half;
  let start = Math.max(0, peakSec - half);
  let end = Math.min(d, start + half * 2);
  start = Math.max(0, end - half * 2);
  return { start: Math.round(start * 10) / 10, end: Math.round(end * 10) / 10 };
}

// ---------- Answer judging (server-side, so answers never reach the player before they guess) ----------

export const PASS = 0.7; // 70%+ counts as correct: up to 30% missing or misspelled

export const norm = s => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()
  .replace(/&/g, ' and ').replace(/[^\p{L}\p{N}]+/gu, ' ').replace(/\b(the|a)\b/g, ' ').replace(/\s+/g, ' ').trim();

export function similar(a, b) {
  if (!a || !b) return 0;
  const m = a.length, n = b.length;
  let prev = Array.from({ length: n + 1 }, (_, j) => j);
  for (let i = 1; i <= m; i++) {
    const cur = [i];
    for (let j = 1; j <= n; j++) cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    prev = cur;
  }
  return 1 - prev[n] / Math.max(m, n);
}

/** 0–1: how well a guess matches the song, the artist, or both (best of chars and word-by-word). */
export function matchScore(guess, answers) {
  const g = norm(guess).slice(0, 200);
  if (!g) return 0;
  const vs = answers.filter(Boolean);
  if (vs.length >= 2) vs.push(vs[0] + ' ' + vs[1], vs[1] + ' ' + vs[0]);
  const gw = g.split(' ');
  let best = 0;
  for (const a of vs.map(norm).filter(Boolean)) {
    if (g === a || (a.length >= 4 && g.includes(a))) return 1;
    const aw = a.split(' ');
    const words = aw.reduce((t, w) => t + Math.max(...gw.map(x => similar(x, w))) * w.length, 0) / aw.reduce((t, w) => t + w.length, 0);
    best = Math.max(best, similar(g, a), words);
  }
  return Math.round(best * 100) / 100;
}
