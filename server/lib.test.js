import { test } from 'node:test';
import assert from 'node:assert/strict';
import { extractJSON, mostReplayed, musicInfo, parseTitle, cleanSong, cleanArtist, youtubeId, parseSpotifyEmbed, spotifyTrack, parseGeneric, clipWindow, firstSearchResult } from './lib.js';

const heatmap = values => ({ frameworkUpdates: { entityBatchUpdate: { mutations: [{ payload: { macroMarkersListEntity: { markersList: { markers:
  values.map((v, i) => ({ startMillis: String(i * 2000), durationMillis: '2000', intensityScoreNormalized: v })) } } } }] } } });

test('most replayed ignores the always-hot opening and finds the chorus', () => {
  // Shaped like Rick Astley's real heatmap: 1.0 at 0 s, chorus bump around 43 s.
  const v = Array(100).fill(0.1); v[0] = 1; v[1] = 0.42; v[2] = 0.35; v[3] = 0.3; v[4] = 0.28;
  v[20] = 0.25; v[21] = 0.27; v[22] = 0.26;
  const r = mostReplayed(heatmap(v), 200);
  assert.equal(r.how, 'most-replayed');
  assert.equal(r.sec, 43);
});

test('no heatmap → null', () => assert.equal(mostReplayed({ a: 1 }, 100), null));

test('extractJSON handles braces inside strings', () => {
  const html = '<script>var ytInitialData = {"a":"}{","b":{"c":1}};</script>';
  assert.deepEqual(extractJSON(html, 'ytInitialData = '), { a: '}{', b: { c: 1 } });
});

test('music panel', () => {
  const d = { x: [{ infoRowRenderer: { title: { simpleText: 'SONG' }, defaultMetadata: { runs: [{ text: 'Despacito' }] } } }, { infoRowRenderer: { title: { simpleText: 'ARTIST' }, defaultMetadata: { simpleText: 'Luis Fonsi' } } }] };
  assert.deepEqual(musicInfo(d), { song: 'Despacito', artist: 'Luis Fonsi' });
});

test('titles from real videos', () => {
  assert.deepEqual(parseTitle('Queen – Bohemian Rhapsody (Official Video Remastered)', 'Queen Official'), { artist: 'Queen', song: 'Bohemian Rhapsody' });
  assert.deepEqual(parseTitle('Luis Fonsi - Despacito ft. Daddy Yankee', 'LuisFonsiVEVO'), { artist: 'Luis Fonsi', song: 'Despacito' });
  assert.deepEqual(parseTitle('Rick Astley - Never Gonna Give You Up (Official Video) (4K Remaster)', 'Rick Astley'), { artist: 'Rick Astley', song: 'Never Gonna Give You Up' });
  assert.equal(cleanSong('Never Gonna Give You Up (7" Mix)'), 'Never Gonna Give You Up');
  assert.equal(cleanSong('Bohemian Rhapsody - Remastered 2011'), 'Bohemian Rhapsody');
  assert.equal(cleanSong('Hey Jude - Remastered 2015'), 'Hey Jude');
  assert.equal(cleanArtist('Adele - Topic'), 'Adele');
});

test('link ids', () => {
  assert.equal(youtubeId('https://music.youtube.com/watch?v=fJ9rUzIMcZQ&si=abc'), 'fJ9rUzIMcZQ');
  assert.equal(youtubeId('https://youtu.be/dQw4w9WgXcQ?t=10'), 'dQw4w9WgXcQ');
  assert.equal(youtubeId('https://www.youtube.com/shorts/dQw4w9WgXcQ'), 'dQw4w9WgXcQ');
  assert.equal(spotifyTrack('https://open.spotify.com/intl-de/track/7tFiyTwD0nx5a1eklYtX2J?si=1'), '7tFiyTwD0nx5a1eklYtX2J');
});

test('spotify embed page (shape seen on open.spotify.com/embed)', () => {
  const nd = { props: { pageProps: { state: { data: { entity: { name: 'Bohemian Rhapsody - Remastered 2011', artists: [{ name: 'Queen' }] } } } } } };
  const html = `<script id="__NEXT_DATA__" type="application/json">${JSON.stringify(nd)}</script>`;
  assert.deepEqual(parseSpotifyEmbed(html), { song: 'Bohemian Rhapsody', artist: 'Queen' });
});

test('other platforms', () => {
  assert.deepEqual(parseGeneric('<meta property="og:title" content="Bohemian Rhapsody by Queen on Apple Music">'), { song: 'Bohemian Rhapsody', artist: 'Queen' });
});

test('search result', () => {
  assert.equal(firstSearchResult({ a: [{ videoRenderer: { videoId: 'shortsXXXXX' } }, { videoRenderer: { videoId: 'xG16sdjLtc0', lengthText: {} } }] }), 'xG16sdjLtc0');
});

test('clip window stays inside the video', () => {
  assert.deepEqual(clipWindow(43, 213), { start: 38, end: 48 });
  assert.deepEqual(clipWindow(2, 213), { start: 0, end: 10 });
  assert.deepEqual(clipWindow(211, 213), { start: 203, end: 213 });
});
