import { invoke } from "@tauri-apps/api/core";
import { MemoryResult } from "../types";

const BASE = "http://localhost:45139";

async function post(endpoint: string): Promise<void> {
  await fetch(`${BASE}${endpoint}`, { method: "POST" });
}

export function useAPI() {
  return {
    // Process control — all routed through Rust IPC so Rust owns the child handle
    restart: () => invoke("restart_backend"),
    // Shutdown: POST directly to Python; health loop will detect the exit and re-spawn
    shutdown: () => post("/shutdown"),

    // Screenpipe controls
    start: () => post("/start"),
    stop: () => post("/stop"),
    resume: () => post("/resume"),

    // Filter agent
    filterStart: () => post("/filter/start"),

    // Memory queries
    searchMemory: async (
      q: string,
      domain?: string,
      limit = 15
    ): Promise<MemoryResult[]> => {
      const params = new URLSearchParams({ q, limit: String(limit) });
      if (domain) params.set("domain", domain);
      const res = await fetch(`${BASE}/memory/search?${params}`);
      const data = await res.json();
      return data.results ?? [];
    },

    recentMemory: async (
      domain?: string,
      limit = 20
    ): Promise<MemoryResult[]> => {
      const params = new URLSearchParams({ limit: String(limit) });
      if (domain) params.set("domain", domain);
      const res = await fetch(`${BASE}/memory/recent?${params}`);
      const data = await res.json();
      return data.results ?? [];
    },
  };
}
