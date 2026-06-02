# AOL C2 Tauri: Full Scope

**Goal:** Cross-platform native desktop app. Replaces web dashboard. No backend changes.

## Architecture

```
Task Scheduler (boot) → aol-c2.exe → Tauri (React + Rust) → FastAPI @ localhost:45139
                                      ├─ System tray + notifications
                                      ├─ Spans aol_c2.py subprocess
                                      └─ Monitors Screenpipe, Filter Agent, API health
```

## Layers

| Layer | Component | Status |
|-------|-----------|--------|
| **0** | Installer + Lifecycle (NSIS/.exe/.dmg/.AppImage) | Phase 1 |
| **1** | Tauri Frontend (React 18 + TypeScript + Vite) | Phase 1 |
| **2** | Tauri Rust Backend (subprocess mgmt, IPC, tray) | Phase 1 |
| **3** | FastAPI Backend (unchanged) | Live |
| **4** | Multi-user (per-instance isolation) | Phase 2 |
| **5** | Approval Gates + Action Queue | Phase 2 |

## Frontend

**Three-panel dashboard:**
- **C2 Control:** Live logs (colorized DEBUG/INFO/WARN/ERROR), process status, restart buttons
- **Activity Stream:** App timeline, screenpipe search, activity summary
- **Memory Panel:** Recent extractions (priority-colored), KG facts, MemPalace snapshots

**State:** Zustand (minimal) + WebSocket to `/ws` for real-time updates.

**UI:** Dark mode, keyboard shortcuts (`Ctrl+R` restart, `Ctrl+T` trigger filter), export (JSON/CSV/markdown).

## Rust Backend

```rust
#[tauri::command]
fn start_screenpipe() -> Result<(), String> { ... }

#[tauri::command]
async fn check_api_health() -> Result<bool, String> {
    reqwest::get("http://localhost:45139/health").await?.status().is_success()
}

#[tauri::command]
fn stop_screenpipe() -> Result<(), String> { ... }
```

**Responsibilities:**
- Spawn/kill aol_c2.py as subprocess
- System tray menu (Open, Restart C2, Settings, Quit)
- Native notifications for approvals
- File dialogs + log export
- Health check loop (30s interval)

## FastAPI Integration

**No changes to existing code.** Tauri calls these endpoints:

```
GET  /health                    → API readiness
GET  /activity-summary?interval=5m
GET  /search?q=...
GET  /memory/search?limit=10
GET  /knowledge-graph/facts?limit=50
POST /screenpipe/restart
POST /filter-agent/run
GET  /logs/recent?count=50     ← New (for Tauri)
GET  /system/status            ← New (process stats)
WS   /ws                        ← Real-time log stream
```

## Tech Stack

| Component | Choice | Why |
|-----------|--------|-----|
| Desktop | Tauri v2 | Lightweight (7MB), native integration |
| Frontend | React 18 + TS | Familiar, Vite fast dev |
| State | Zustand | Minimal boilerplate |
| Styling | Tailwind + shadcn/ui | Consistent, accessible |
| Packaging | NSIS (Windows), DMG (macOS), AppImage (Linux) | Standard installers |

## Roadmap

**Phase 1 (Weeks 1–4):** Core Tauri app + three-panel dashboard
- Week 1: Scaffold + Rust lifecycle + basic health checks
- Week 2: Dashboard panels (C2, Activity, Memory) wired to API
- Week 3: Tray + Settings dialog
- Week 4: Build + package .exe

**Phase 2 (Weeks 5–8):** Advanced features
- WebSocket real-time updates
- Approval queue + action gates
- Multi-user support (per-instance vaults)

**Phase 3 (3–6 months):** Expansion
- Mobile companion (React Native)
- CLI tools (`aol-ctl`)
- Plugin system (custom filters, data sources)
- Agent Layer UI (Layer 5 visualization)
- Workflow builder (n8n integration)

**Phase 4 (6–12 months):** Infrastructure
- Cloud sync (Supabase optional)
- Distributed AOL (CRDT-based memory sharing)
- Encrypted vaults + permissions
- LLM fine-tuning dashboard

## Risks & Mitigations

| Risk | Mitigation |
|------|-----------|
| FastAPI crash (silent fail) | Rust health check loop (30s) + restart on fail |
| Screenpipe disk exhaustion | Rotation + quota in C2 |
| Friends' vaults collide | Per-user AppData dirs (Windows), keyed by username |
| UI lag (high activity) | WebSocket + pagination |
| Update breaks compat | Semantic versioning + backwards-compatible API |

## File Structure

```
aol-c2-tauri/
├─ src-tauri/src/main.rs       # Lifecycle, tray, IPC
├─ src-tauri/Cargo.toml         # tauri, reqwest, tokio, serde
├─ src-tauri/tauri.conf.json    # Config (tray icon, build)
├─ src/components/
│  ├─ DashboardLayout.tsx
│  ├─ C2Panel.tsx
│  ├─ ActivityPanel.tsx
│  ├─ MemoryPanel.tsx
│  ├─ SettingsDialog.tsx
│  └─ SystemTray.tsx
├─ src/hooks/
│  ├─ useAPI.ts                # Axios + polling
│  └─ useSettings.ts           # AppDataDir persistence
├─ src/App.tsx
├─ package.json
├─ vite.config.ts
└─ tailwind.config.js
```

## Success Criteria

1. Double-click .exe → AOL C2 window appears (no terminal)
2. Auto-spawns aol_c2.py if not running
3. Three panels render with live data (<100ms latency)
4. Tray: Right-click → Restart/Settings/Quit
5. Close app → kills aol_c2 subprocess cleanly
6. Settings persist across restarts
7. 30-day uptime >99.5% (health checks)

## Start Now

```bash
npm create tauri-app@latest -- --project-name aol-c2 --template react --typescript true
cd aol-c2
npm install -D @tauri-apps/cli @tauri-apps/api
npm install axios zustand
npx tailwindcss init -p
npm run tauri dev
```
