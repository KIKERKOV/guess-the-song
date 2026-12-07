# 🎵 Guess the Song

A tiny party game you play through short links. No accounts, no names, no permissions.

1. **Paste a song link** (YouTube, YouTube Music, Spotify, SoundCloud, Apple Music, Deezer…). The song name and artist fill in by themselves.
2. **Pick the 10 seconds** your friend hears with the slider (▶ to hear it).
3. **Share**: one tap opens your phone's share sheet with a short link like `kikerkov.github.io/guess-the-song/#aB3xK9q`.
4. **Your friend** taps the circle, hears the clip once, and has 10 seconds after it ends to type the answer. They see right away whether it was right (70%+ match counts, so typos and a missing word are fine) and what the song was.
5. **📬 Your songs** shows how everyone did on the songs you shared.
6. **🎲 Random**: play songs other people shared (anonymous; uncheck "Add to Random play" to keep a song out).

## How it's built

- `index.html`: the whole game, a static page on GitHub Pages. Its Content-Security-Policy only allows talking to the game server and YouTube's player.
- `server/`: a small Node app (no dependencies) on Railway.
  - `GET /resolve?url=`: song, artist and YouTube video for a link (YouTube oEmbed; Spotify embed page; other pages' titles; YouTube search to match non-YouTube links).
  - `POST /c` → short id · `PATCH /c/:id` (creator token) · `GET /c/:id` → video + clip only, never the answer.
  - `POST /c/:id/guess` → judged on the server, so the answer can't be peeked at from the link.
  - `POST /mine` → results for the creator's own songs (proved with a secret token kept on their device).
  - `GET /random` → a random shared song.
  - Challenges are saved to `challenges.jsonl` in `DATA_DIR` or the Railway volume (`RAILWAY_VOLUME_MOUNT_PATH`). **Without a volume they're lost on every redeploy.** Unshared drafts are dropped after 24 h.

### iPhone playback

iPhones only allow sound when the tap lands on YouTube's own player. The big round "Tap to play" button is the (hidden) YouTube player itself, so the tap starts playback directly. A cover hides the video, because its title would give the answer away.

### Deploy on Railway

1. New Project → Deploy from GitHub repo → `guess-the-song` (the root `package.json` starts `server/index.js`).
2. Settings → Networking → Generate Domain; put it in `index.html`: `<meta name="gts-api" content="https://…up.railway.app">`.
3. **Add a volume** (right-click the service → Attach Volume, mount path `/data`) so shared links survive redeploys.

Tests: `cd server && npm test`.

## Privacy

- No names, accounts, cookies, analytics or request logs. Guesses are stored as anonymous text with their score and time.
- Clips play through YouTube's privacy-enhanced (`youtube-nocookie.com`) player, so YouTube sees the video being played. Hiding the player isn't allowed by YouTube's API terms, and the server reads YouTube search results to match Spotify links; both are risks for a public site.
- Random play only uses songs whose creator left "Add to Random play" on.
