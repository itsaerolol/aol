# Vitoz Memory

A private record of your day on your own PC. This folder holds steps 1 and 2 of the plan.

1. **A recorder you can trust.** Screenpipe, locked to one version, kept alive by a small supervisor.
2. **Your whole day, with no AI.** Time by project, app and site, with a reason for every gap.

Nothing leaves the PC. There is no account, no cloud and no AI call.

## Set up on Windows

You need Node 24. Then double click `Setup.cmd`. It needs no admin rights.

It downloads Screenpipe 0.4.15 (MIT), checks it against a locked fingerprint, starts it, and opens the page.
It starts again each time you sign in. To stop it for a while, use Pause on the page. Open the page any time from **Vitoz Memory** in the Start menu.

Run `Setup.cmd` again to update. To remove it, run this. Add `-DeleteData` to erase the data too.

```powershell
powershell -ExecutionPolicy Bypass -File "$env:USERPROFILE\VitozMemory\app\windows\uninstall.ps1"
```

## Where things live

| What | Where | Kept |
| --- | --- | --- |
| Screen text and sound | `K:\VitozMemory\raw`, or `VitozMemory\raw` in your user folder with no K drive | 7 days |
| Screenshots | Same place | About a minute |
| Window titles in the day view | `VitozMemory\vitoz.sqlite` | 7 days |
| Time by app, site and project | Same file | Until you delete it |

## What it does for you

- **Restarts itself.** A frozen or crashed recorder comes back. If something closes Vitoz itself, a Windows task reopens it within 5 minutes. After four failures in a row it slows down and says so.
- **Remembers a pause.** Only you, or the time you picked, can end it. A restart does not.
- **Blocks private windows.** Banks, password managers and private tabs are never saved. Edit the list in Settings.
- **Explains gaps.** Paused, quiet hours, locked, asleep, off, restarting, or a blocked window.
- **Catches up.** It reads one hour at a time and picks up where it stopped.

## Known limits

- A blocked window is skipped while it is in front. If it only sits on another monitor, text from it can still be read
  from the picture in rare cases. That text stays in the raw data for up to 7 days and never reaches the day view.
- "Away" means 10 minutes with no input and no movement on screen. A moving ad on another monitor can hide it.
- The first start downloads speech models, and ffmpeg if it is missing.

## For developers

```
npm test            all checks, with a stand in recorder
node src/main.ts    status, pause [minutes], resume, guard, serve
```

No packages to install. Set `VITOZ_HOME` to run a second copy somewhere else.

- `src/recorder.ts` decides when to record, watches health, writes down reasons
- `src/ingest.ts` turns raw rows into blocks of time, one hour per transaction
- `src/day.ts` builds the day the page shows
- `src/server.ts` the page, open to this PC only and only with its key
