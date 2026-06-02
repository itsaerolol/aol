/// Typed AOL events emitted by Rust → received in React via useAOLEvents.
/// Adding a new event: add a variant here AND in src-tauri/src/events.rs AOLEvent enum.
export type AOLEvent =
  | { type: "backend-ready" }
  | { type: "backend-crashed"; exit_code: number | null }
  | { type: "backend-restarting" }
  | { type: "backend-online" }
  | { type: "memory-updated"; path: string }
  | { type: "process-stats"; pid: number; cpu: number; memory_mb: number }
  | { type: "filter-agent-complete" };
