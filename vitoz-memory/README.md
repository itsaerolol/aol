# Vitoz Memory

A private record of your day on your own PC. This folder holds steps 1 to 3 of the plan.

1. **A recorder you can trust.** Screenpipe, locked to one version, kept alive by a small supervisor.
2. **Your whole day, with no AI.** Time by project, app and site, with a reason for every gap.
3. **Notes from an AI.** Up to five short notes each for one-off things, ongoing work, and what stays true about you. Every note links to its proof.
4. **Clean music from Spotify and YouTube Music.** Windows reports what is playing. Spotify can add playlists, liked songs and top lists. Old history comes from the exports you download.

Nothing leaves the PC unless you pick an OpenRouter model, or you connect Spotify so this PC can read your own library. The AI runs in [Ollama](https://ollama.com) on the same PC.

## Set up on Windows

You need Node 24. Then double click `Setup.cmd`. It needs no admin rights.

It downloads Screenpipe 0.4.15 (MIT), checks it against a locked fingerprint, starts it, and opens the page.
It starts again each time you sign in. To stop it for a while, use Pause on the page. Open the page any time from **Vitoz Memory** in the Start menu.

Run `Setup.cmd` again to update. To remove it, run this. Add `-DeleteData` to erase the data too.

```powershell
powershell -ExecutionPolicy Bypass -File "$env:USERPROFILE\VitozMemory\app\windows\uninstall.ps1"
```

## Notes

Open **Notes** on the page and press Download once. It gets `gemma4:e4b` (Apache 2.0, about 6.6 GB) through Ollama. That model takes text, pictures and sound.
Notes for a finished day are written from 4:15 AM, or later when you step away. "Write them now" does it right away.

How a note earns its place:

1. The AI must copy the exact words that prove it. Code looks for those words in the record.
2. Code checks that every name and number in the note is in that record too.
3. The AI looks a second time, with only the proof in view, and can turn the note down.
4. A note that fails gets one repair from its own record, then goes through every check again.
5. The AI then picks the best ones by number. Nothing is rewritten after the checks.

A group can have fewer than three notes, or none. It never fills up space with guesses.

If Ollama is closed, it is opened for the work and closed again after.
It shares the graphics card politely. When something else is using the card, like model training, it runs on the processor.
It stops when you come back, works at most 45 minutes a night, and saves each finished part.
Models that run in Ollama's cloud are refused.

### A stronger model, over the internet

Pick an OpenRouter model in Settings, and save your key as a Windows user variable named `OPENROUTER_API_KEY`. The whole day then goes out: text, pictures, sound, and clips made from the pictures.

| Model | Text | Pictures | Sound | Video |
| --- | --- | --- | --- | --- |
| `xiaomi/mimo-v2.6-flash` | yes | yes | yes | yes |
| `xiaomi/mimo-v2.6-pro` | yes | yes | yes | yes |

MiMo does everything, and Pro is the backup. Muse Ember isn't used: it only sees and hears at Meta, which keeps prompts.

- Each request asks for zero data retention and no training. The makers' own servers, Google and MiniMax are left out. A model with no such provider is not used at all.
- Windows on your block list are never sent. A picture or clip whose text holds a password, a code or a card number stays on the PC.
- The model writes down what it sees and hears. Each note is then checked against the picture or the sound itself, and you can open that same picture or sound under the note.
- Turn off Safety Retention in your OpenRouter privacy settings. Some providers may otherwise keep prompts to look for abuse.

## Where things live

| What | Where | Kept |
| --- | --- | --- |
| Screen text and sound | `K:\VitozMemory\raw`, or `VitozMemory\raw` in your user folder with no K drive | 7 days |
| Screenshots | Same place | About a minute |
| Window titles in the day view | `VitozMemory\vitoz.sqlite` | 7 days |
| Time by app, site and project | Same file | Until you delete it |
| Notes, each with a short quote as proof | Same file | Until you delete it |
| Songs, skips, playlists and imported history | Same file | Until you delete it |
| Spotify tokens | Windows Credential Manager | Until you disconnect |

## What it does for you

- **Restarts itself.** A frozen or crashed recorder comes back. If something closes Vitoz itself, a Windows task reopens it within 5 minutes. After four failures in a row it slows down and says so.
- **Remembers a pause.** Only you, or the time you picked, can end it. A restart does not.
- **Blocks private windows.** Banks, password managers and private tabs are never saved. Edit the list in Settings.
- **Explains gaps.** Paused, quiet hours, locked, asleep, off, restarting, or a blocked window.
- **Catches up.** It reads one hour at a time and picks up where it stopped.

## Music

Windows is the live source for both Spotify and YouTube Music. It records start, pause, resume, the end of a track, and a skip when the song changes before it finishes, with the place it stopped. The window in front is saved with the play. Screen titles still fill a day that has no Windows or import rows.

Spotify, once connected, adds playlists and their songs, liked songs, top tracks and artists, and recently played. Artist genres are stored when Spotify still returns them. YouTube Music has no official library API. The unofficial route needs browser cookies and breaks often, so it is left out. History still comes from Google Takeout.

### Spotify developer app

1. Open [Spotify for Developers](https://developer.spotify.com/dashboard) and create an app.
2. Redirect URI: `http://127.0.0.1:3737/spotify/callback`. Use `127.0.0.1`, not `localhost`. If you change the port, use that port.
3. Tick Web API. Save.
4. Copy the Client ID into Settings. There is no client secret in Vitoz.
5. Press Connect Spotify and approve:
   `user-read-recently-played`, `user-top-read`, `user-library-read`, `playlist-read-private`, `playlist-read-collaborative`.
6. A new Development Mode app needs Spotify Premium, and only a few people can use it.

Spotify has removed some endpoints for new apps. Playlist items are read from `/playlists/{id}/items`, with the older `/tracks` path as a fallback. If a call is refused, that part is skipped and the rest still syncs.

### History exports

Spotify: [Download your data](https://www.spotify.com/account/privacy/), ask for **Extended streaming history**, wait for the email, then import the folder or zip. Podcasts are left out. The same file can be imported twice.

Google: [Takeout](https://takeout.google.com), deselect all, tick **YouTube and YouTube Music**, set history to JSON, then import `watch-history.json` or the zip. Only YouTube Music rows are kept.

```
node src/main.ts import "C:\path\to\export"
node src/main.ts spotify
```

## Known limits

- A blocked window is skipped while it is in front. If it only sits on another monitor, text from it can still be read
  from the picture in rare cases. That text stays in the raw data for up to 7 days and never reaches the day view.
  A snapshot that names anything on your block list is not shown to the AI.
- It cannot tell who is speaking near your mic. The proof says a note came from there, so you can judge.
- A small model misses things. It is tuned to leave a note out rather than get it wrong.
- "Away" means 10 minutes with no input and no movement on screen. A moving ad on another monitor can hide it.
- The first start downloads speech models, and ffmpeg if it is missing.

## For developers

```
npm test            all checks, with a stand in recorder and a stand in AI
npm run try-notes   scores a real model on three made up days with an answer key. Add --download to get the model
npm run try-media   scores it on made up pictures, sound, video and files
node src/main.ts    status, pause [minutes], resume, guard, serve, import <path>, spotify
```

No packages to install. Set `VITOZ_HOME` to run a second copy somewhere else.

- `src/recorder.ts` decides when to record, watches health, writes down reasons
- `src/ingest.ts` turns raw rows into blocks of time, one hour per transaction
- `src/evidence.ts` turns a day into numbered records, without secrets or private windows
- `src/notes.ts` the questions for the AI and the checks on its answers
- `src/senses.ts` turns a picture, a sound clip, a video or a file into short facts. The page does not use it yet
- `src/writer.ts` decides when notes are written, and picks up where it stopped
- `src/ollama.ts` the only place that talks to the AI
- `src/day.ts` builds the day the page shows
- `src/session.ts` turns Windows media snapshots into plays and skips
- `src/spotify.ts` reads your Spotify library with PKCE, no client secret
- `src/import.ts` reads Spotify and YouTube Music history exports
- `src/server.ts` the page, open to this PC only and only with its key
