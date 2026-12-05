# 🎵 Guess the Song

A tiny private party game you play through links.

1. **Create**: upload a song (choose a 2–6 s slice) or hum it into your mic, then type the correct answer.
2. **Share**: you get a challenge link. Send it to a friend over any messenger.
3. **Play**: the clip plays once, then your friend has **10 seconds** to answer by **typing**, **voice**, or **photo**.
4. **Reply**: they get a reply link to send back. Open it on the device you created the challenge on to see their answer, how fast they were, and whether a typed answer matched.

## Privacy design

- **No server, no accounts, no analytics, no external scripts.** It's one static `index.html`. A Content-Security-Policy sets `connect-src 'none'`, so the page *cannot* send data anywhere.
- **Everything travels in the link fragment** (the part after `#`). Browsers never send fragments to the web server, so the host never sees clips or answers.
- **Answers are end-to-end encrypted.** Each challenge has its own P-256 key pair. The public key goes in the challenge link and the private key stays in the creator's browser (`localStorage`). Replies are encrypted with ECDH + AES-GCM-256, so only the creator's device can open them, even if a reply link leaks.
- **The correct answer never leaves your device.** The challenge carries only salted hashes, used to auto-check typed answers.
- "Forget this challenge" deletes the key. After that, replies to that challenge can't be opened by anyone.

Limits: the song clip itself isn't secret (anyone with the challenge link can hear it). The web host (e.g. GitHub Pages) sees normal page loads (IP address, time) but not the content after `#`. The messenger you share links through sees the links, but replies stay encrypted.

## Run it

It's a single static file. Open `index.html` from any HTTPS host (mic access needs HTTPS), e.g. GitHub Pages, Netlify or Vercel. Locally: `python3 -m http.server` and open `http://localhost:8000`.

## Prototype limitations

- Replies open only on the creator's device and browser (that's where the key lives). Private/incognito windows lose the key when closed.
- A player could reload the challenge link to hear the clip again; there's no server to enforce one try.
- Photo answers use the phone's camera app. If the photo arrives after the buzzer, it's sent marked "late".
- Links are long (~10 KB for a challenge) because the audio rides inside them. Most messengers handle this fine.
