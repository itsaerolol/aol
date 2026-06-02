# AOL C2 Tauri: Core Scope (W11 Only)

**Goal:** Replace `dashboard.py` with native Tauri app. Windows 11. Same three-panel layout.

## Current → Target

```
Current:  Task Scheduler → pythonw aol_c2.py (FastAPI) → browser dashboard.py
Target:   Task Scheduler → aol-c2.exe (Tauri) → Tauri app → FastAPI (unchanged)
```

Backend (aol_c2.py, filter_agent.py, server.py, memory_api.py) stays identical. Tauri just replaces the web UI.

## Phase 1: Weeks 1–4

### Week 1: Scaffold + Rust Lifecycle

```bash
npm create tauri-app@latest -- --project-name aol-c2 --template react --typescript true
cd aol-c2
npm install -D @tauri-apps/cli @tauri-apps/api
npm install axios zustand reqwest
npx tailwindcss init -p
```

**`src-tauri/src/main.rs`:** Spawn aol_c2.py, health checks, tray menu.

```rust
#[tauri::command]
fn start_aol(manager: State<ProcessManager>) -> Result<ProcessStatus, String> {
    let child = Command::new("pythonw")
        .arg("aol_c2.py")
        .current_dir("C:\\path\\to\\aol")
        .spawn()
        .map_err(|e| format!("Failed: {}", e))?;
    // Manage child process
    Ok(ProcessStatus { running: true, ... })
}

#[tauri::command]
async fn check_api_health() -> Result<bool, String> {
    reqwest::get("http://localhost:45139/health").await?.status().is_success()
}
```

**`src-tauri/tauri.conf.json`:**
```json
{
  "app": { "windows": [{ "title": "AOL C2", "width": 1400, "height": 900 }] },
  "bundle": { "active": true, "targets": ["nsis"] }
}
```

### Week 2: Three-Panel Dashboard

**Components:**
- `C2Panel.tsx` — logs (poll `/logs/recent`), restart button
- `ActivityPanel.tsx` — `/activity-summary?interval=5m`, app timeline
- `MemoryPanel.tsx` — `/memory/search?limit=20`, priority-colored cards

**`src/hooks/useAPI.ts`:**
```typescript
export function useAPI() {
  const [activity, setActivity] = useState(null);
  const [memories, setMemories] = useState([]);

  useEffect(() => {
    const fetchActivity = async () => {
      const resp = await axios.get('http://localhost:45139/activity-summary');
      setActivity(resp.data);
    };
    const fetchMemories = async () => {
      const resp = await axios.get('http://localhost:45139/memory/search?limit=20');
      setMemories(resp.data.results);
    };
    fetchActivity();
    fetchMemories();
    const ai = setInterval(fetchActivity, 30000);
    const mi = setInterval(fetchMemories, 60000);
    return () => { clearInterval(ai); clearInterval(mi); };
  }, []);

  return { activity, memories };
}
```

**Grid layout (Tailwind CSS):**
```
┌─ C2 Control ─┬─ Activity ─┬─ Memory ─┐
│ 33%          │ 33%        │ 33%      │
└──────────────┴────────────┴──────────┘
```

### Week 3: Tray + Settings

**System tray menu:**
```
AOL C2
├─ Show Window
├─ Restart C2
├─ Settings
└─ Quit
```

**Settings stored in appDataDir (`~\AppData\Local\aol-c2\settings.json`):**
```typescript
const DEFAULT_SETTINGS = {
  aolRootDir: "C:\\aol",
  apiUrl: "http://localhost:45139",
  refreshInterval: 30,
  theme: "dark",
  autoStartC2: true
};
```

### Week 4: Build & Package

```bash
npm run tauri build
# Output: src-tauri/target/release/bundle/nsis/AOL_C2_*.exe
```

Installer uses NSIS, auto-copies icon, creates Start Menu shortcut, uninstaller in Add/Remove Programs.

## Endpoints Required

**Existing (no changes):**
- `GET /health`
- `GET /activity-summary?interval=5m`
- `GET /search?q=...`
- `GET /memory/search?limit=N`
- `GET /knowledge-graph/facts?limit=N`

**New optional (add to server.py):**
```python
@app.get("/logs/recent")
def recent_logs(count: int = 50):
    # Return last N lines from C2 log file
    return {"logs": [log1, log2, ...]}

@app.get("/system/status")
def system_status():
    # Return screenpipe running, filter agent running, resource usage
    return {"screenpipe_running": bool, "filter_agent_running": bool, "cpu": float, "memory": float}
```

## File Checklist

**Create:**
- `src-tauri/src/main.rs` — Process lifecycle, health check, tray
- `src-tauri/Cargo.toml` — tauri, reqwest, tokio, serde, chrono
- `src-tauri/tauri.conf.json` — Window config, NSIS bundler
- `src/components/DashboardLayout.tsx` — Grid layout (3 columns)
- `src/components/C2Panel.tsx` — Log viewer, restart button
- `src/components/ActivityPanel.tsx` — App timeline
- `src/components/MemoryPanel.tsx` — Memory cards (HIGH/MEDIUM/LOW colors)
- `src/hooks/useAPI.ts` — Axios polling to localhost:45139
- `src/hooks/useSettings.ts` — Read/write appDataDir JSON
- `src/App.tsx` — Mount dashboard, auto-start C2
- `src/components/DashboardLayout.css` — Grid + panel styling
- `package.json` scripts: `npm run tauri dev`, `npm run tauri build`

**Preserve (no changes):**
- All Python: `aol_c2.py`, `server.py`, `filter_agent.py`, etc.

## Success Criteria

1. Double-click .exe → AOL C2 window (no terminal)
2. Auto-spawns aol_c2.py
3. All three panels populate with live data (<100ms)
4. Right-click tray → Restart/Settings/Quit
5. Close app → kills aol_c2 cleanly
6. Settings persist
7. 99.5%+ uptime (health checks)

## Testing

```bash
# Manual test during dev
npm run tauri dev

# With manual Python start:
# 1. Start aol_c2.py separately
# 2. Run `npm run tauri dev`
# 3. Verify all panels populate
# 4. Click "Restart C2" button
# 5. Close app, verify process dies

# End-to-end (build)
npm run tauri build
# Test the .exe installer
```

## Config Assumptions

Update hardcoded paths:
- `src-tauri/src/main.rs` line: `.current_dir("C:\\path\\to\\aol")` → your AOL root
- `useSettings.ts` default: aolRootDir → match your setup

## Next: Today

1. Run scaffold command
2. Implement `main.rs` with `start_aol()` + `check_api_health()`
3. Wire `useAPI.ts` hook
4. Build three components
5. `npm run tauri dev` → verify it starts aol_c2.py
6. Iterate UI over next 7 days
7. Week 4: `npm run tauri build` → .exe ready

**No backend changes needed. Transmutation is pure presentation layer.**
