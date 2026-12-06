# 🎵 Guess the Song

A tiny private party game you play through links.

1. **Create**: paste a song link (YouTube, YouTube Music, Spotify, SoundCloud, Apple Music, Deezer…). The game reads the song name and artist and fills in the answer; your friend hears the **first 10 seconds** (you can shift it in 5-second steps to skip a video's spoken intro). Or upload a song / hum it instead.
2. **Share**: you get a challenge link. Send it to a friend over any messenger.
3. **Play**: the clip plays once, then your friend has **10 seconds** to answer by **typing**, **voice**, or **photo**.
4. **Instant result**: your friend immediately sees **Correct 🎉 / Wrong ✗** and what the song was. Typed answers get a **% match** against the song, the artist or both; **70%+ counts as correct**, so up to 30% can be missing or misspelled. Voice and photo answers are yours to judge.
5. **Results come to you**: the answer lands in **Your challenges** on the create page (live, every 10 s), on the device you created the challenge on. If the server can't be reached, your friend gets a reply link to send back instead.

## Helper server (for song links)

`server/` is a tiny Node app with no dependencies. It turns a link into `{ song, artist, YouTube video }`:

- **YouTube / YouTube Music**: song and artist from YouTube's public oEmbed endpoint (title + channel).
- **Spotify**: song and artist from Spotify's embed page, then the song is found on YouTube.
- **Anything else**: the page title (e.g. "Song by Artist on Apple Music"), then found on YouTube.

The clip is the song's first 10 seconds. (An earlier version used YouTube's "Most replayed" heatmap, but YouTube blocks cloud servers from the page that holds it, and there's no official API for it.)

It keeps no database, writes no request logs and stores nothing. It only answers requests from `https://kikerkov.github.io` (change with the `ALLOWED_ORIGINS` variable) and allows 30 lookups per minute per visitor.

### Deploy on Railway

1. railway.com → **New Project** → **Deploy from GitHub repo** → pick `guess-the-song`.
2. (No root-directory setting needed: the root `package.json` starts `server/index.js`.)
3. **Settings** → **Networking** → **Generate Domain**.
4. Put that address in `index.html`: `<meta name="gts-api" content="https://YOUR-APP.up.railway.app">`.

Run locally: `cd server && npm start`, tests: `npm test`.

### Results inbox

`POST /inbox {id, tokenHash}` registers a challenge (the creator keeps the token); `POST /inbox/:id {reply}` drops an encrypted reply; `GET`/`DELETE /inbox/:id` with header `x-inbox-token` reads or deletes them. Replies are ciphertext the server can't open, kept **in memory** for up to 7 days (max 50 per challenge). A server restart or redeploy clears them; add a Railway volume or Redis if that matters.

## Privacy design

- **No accounts, no analytics.** The page is one static `index.html`. Its Content-Security-Policy only allows talking to the helper server and YouTube's player, nothing else.
- **Link mode trade-off:** the clip plays through YouTube's privacy-enhanced (`youtube-nocookie.com`) player, so YouTube sees the video being played. The player is hidden so its title doesn't give the answer away; note that YouTube's API terms don't allow hiding the player, so that's a risk for a public site. The helper server reads YouTube search results to match Spotify and other links to a video, which YouTube's terms don't formally allow.
- **Everything travels in the link fragment** (the part after `#`). Browsers never send fragments to the web server, so the host never sees clips or answers.
- **Answers are end-to-end encrypted.** Each challenge has its own P-256 key pair. The public key goes in the challenge link and the private key stays in the creator's browser (`localStorage`). Replies are encrypted with ECDH + AES-GCM-256, so only the creator's device can open them, even if a reply link leaks.
- **The correct answer rides inside the challenge link** (compressed, not readable at a glance) so your friend can be told instantly whether they were right. A determined friend could decode it before playing, the same as the video id.
- "Forget this challenge" deletes the key. After that, replies to that challenge can't be opened by anyone.

Limits: the song clip itself isn't secret (anyone with the challenge link can hear it). The web host (e.g. GitHub Pages) sees normal page loads (IP address, time) but not the content after `#`. The messenger you share links through sees the links, but replies stay encrypted.

## Run it

It's a single static file. Open `index.html` from any HTTPS host (mic access needs HTTPS), e.g. GitHub Pages, Netlify or Vercel. Locally: `python3 -m http.server` and open `http://localhost:8000`.

## Prototype limitations

- Replies open only on the creator's device and browser (that's where the key lives). Private/incognito windows lose the key when closed.
- A player could reload the challenge link to hear the clip again; there's no server to enforce one try.
- Photo answers use the phone's camera app. If the photo arrives after the buzzer, it's sent marked "late".
- Upload/hum links are long (~10 KB) because the audio rides inside them; song-link challenges are short (~350 characters).
- Anyone curious enough to decode a song-link challenge can find the video id. It's a party game, not a vault.
