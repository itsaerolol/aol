export interface C2Status {
  screenpipe: "running" | "stopped";
  filter_agent: "running" | "stopped";
  override_pause: boolean;
  blackout: boolean;
  idle_seconds: number;
  idle_display: string;
  blackout_window: string;
  sp_pid: number | null;
  fa_pid: number | null;
  fa_next_run: string;
}

export interface WSPayload {
  status: C2Status;
  c2_logs: string[];
  sp_logs: string[];
  fa_logs: string[];
}

export interface MemoryResult {
  summary: string;
  score: number | null;
  priority: "HIGH" | "MEDIUM" | "LOW";
  timestamp: string;
  tags: string; // JSON-encoded string — parse with JSON.parse(tags || "[]")
  domain: string;
}

export interface ProcessStats {
  cpu: number;
  memory_mb: number;
}

export interface Settings {
  aol_root: string;
  python_exe: string;
  memory_dir: string;
  api_url: string;
  autostart_enabled: boolean;
  global_shortcut: string;
}
