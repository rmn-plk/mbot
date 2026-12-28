# mbot — Telegram audio downloader

Sends back audio (`.m4a`) for SoundCloud, YouTube and Spotify links. grammY, long polling, no server, no DB.

## Run (Docker)

1. Get a token from [@BotFather](https://t.me/BotFather).
2. `cp .env.example .env` and put the token in `BOT_TOKEN`.
3. `docker compose up -d --build`, logs: `docker compose logs -f bot`.

## Local dev (no Docker)

```
npm i
BOT_TOKEN=... npm run dev      # or: npm run build && BOT_TOKEN=... npm start
```

SoundCloud works on plain Node. YouTube needs `yt-dlp` and `ffmpeg` in PATH.

## What it supports

- SoundCloud tracks (`soundcloud.com/<artist>/<track>`, short links `on.soundcloud.com/…`) and playlists (`/sets/…`).
- YouTube videos (`youtube.com/watch?v=…`, `youtu.be/…`, `shorts`, `live`, `music.`) and playlists (`/playlist?list=…`). A `watch?v=…&list=…` link counts as a single video, not the playlist.
- Spotify public tracks, albums and playlists (`open.spotify.com/track|album|playlist/<id>`, with or without `intl-xx/` and query params). Private, region-locked or unavailable objects are rejected. Only the first 30 tracks of a list are offered. Metadata comes from the public embed page (an unofficial format — if Spotify changes it, you get a clear error); audio is found by searching YouTube for `<performer> <title> official audio` and taking the first result — no Spotify API, no guarantee the exact version matches.
- Playlists (both platforms) show a numbered track menu: reply with numbers (`1 3 5-9`) to download selected tracks, or tap "Download all". Up to 30 tracks per playlist; the selection lives in memory for 30 minutes.
- Metadata (title, performer, duration, cover) is passed as `sendAudio` parameters; no tags are written into files.
- Hard limit: 50 MB — the Telegram Bot API ceiling for bots. Oversized SC tracks fall back from `sq` to `lq` quality; YouTube downloads >50 MB are rejected.

## Groups

For the bot to see links in groups, disable privacy mode via @BotFather (`/setprivacy` → Disable). In groups the bot reacts only to matching links and stays silent on other text.

## Whitelist

Set `WHITELIST` in `.env` to a comma-separated list of Telegram user IDs (get yours from @userinfobot) — then only those users can use the bot. Empty/unset = open to everyone. Apply changes with `docker compose up -d`.

## How it works

- **SoundCloud** (`src/sc.ts`): no external deps. Scrapes `client_id` from the site's JS bundles (auto-refresh on 401/403), resolves via `api-v2.soundcloud.com/resolve`, downloads the HLS fMP4 playlist (`init.mp4` + segments) and concatenates them in memory — the result is a valid `.m4a`. Progressive MP3 is deprecated by SoundCloud; ffmpeg is not needed.
- **YouTube** (`src/ytdl.ts`): spawns `yt-dlp -f bestaudio -x --audio-format m4a` into a temp dir, reads the file, cleans up. Notable flags: `--no-simulate` (`--dump-json` alone implies simulate → no download), `--js-runtimes node` (yt-dlp needs a JS runtime for YouTube challenges), `--` before the URL (option-injection guard), 10 min timeout.
- **Spotify** (`src/spotify.ts`): no Spotify API. Fetches `open.spotify.com/embed/{type}/{id}` (15 s timeout) and parses the JSON inside `<script id="__NEXT_DATA__">`; only `track`, `album`, `playlist` with 22-char ids are accepted, the embed URL is always built from the validated parts. Download reuses the YouTube chain via `ytsearch1:` lookup; Telegram title/performer/filename are set from Spotify data, audio and duration come from YouTube.
- **Routing** (`src/bot.ts`): three regexes (`SC_RE`, `YT_RE`, `SPOT_RE`) via `bot.hears`; order matters — the catch-all private-chat hint is registered last.

## Notes

- The Docker image installs yt-dlp via pip on purpose: apt's version is outdated and breaks on YouTube changes.
- Files are not stored: SoundCloud audio is assembled in RAM; YouTube audio lives in a temp dir only for the duration of the download.
- Download attempts are logged to stdout (`yt-dlp: <url>`); failures log the full yt-dlp output (`yt-dlp failed (<code>): <url>`) and a `… failed:` line with the reason — see `docker compose logs -f bot`. The `❌` reply in Telegram is truncated to 200 chars, so the log is the place to diagnose geo-blocks and extractor errors.
