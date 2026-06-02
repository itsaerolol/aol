import { invoke } from "@tauri-apps/api/core";
import { C2Status, ProcessStats } from "../types";
import { useAPI } from "../hooks/useAPI";
import { useEffect, useState } from "react";

interface Props {
  status: C2Status | null;
  wsConnected: boolean;
}

function StatusDot({ on }: { on: boolean }) {
  return (
    <span
      className={`inline-block w-2 h-2 rounded-full mr-1.5 ${
        on ? "bg-green-400" : "bg-gray-700"
      }`}
    />
  );
}

function Badge({ label, active }: { label: string; active: boolean }) {
  return (
    <span
      className={`font-mono text-[10px] px-1.5 py-0.5 rounded-sm border ${
        active
          ? "border-yellow-800 text-yellow-400 bg-yellow-950/30"
          : "border-gray-800 text-gray-600"
      }`}
    >
      {label}
    </span>
  );
}

export function ControlPanel({ status, wsConnected }: Props) {
  const api = useAPI();
  const [spStats, setSpStats] = useState<ProcessStats | null>(null);

  // Poll CPU/mem for screenpipe PID every 30s
  useEffect(() => {
    const pid = status?.sp_pid;
    if (!pid) { setSpStats(null); return; }
    const poll = () =>
      invoke<ProcessStats | null>("get_process_stats", { pid }).then(setSpStats);
    poll();
    const t = setInterval(poll, 30_000);
    return () => clearInterval(t);
  }, [status?.sp_pid]);

  const sp = status?.screenpipe ?? "stopped";
  const fa = status?.filter_agent ?? "stopped";

  const confirmAction = (msg: string, action: () => void) => {
    if (window.confirm(msg)) action();
  };

  return (
    <div className="flex flex-col gap-0 border border-c2-border rounded-sm overflow-hidden">
      {/* ── Header strip ── */}
      <div className="flex items-center justify-between px-4 py-2 bg-c2-panel border-b border-c2-border">
        <div className="flex items-center gap-3">
          <span className="font-mono text-sm font-bold tracking-widest text-gray-200">
            AOL // C2
          </span>
          <StatusDot on={wsConnected} />
        </div>

        <div className="flex items-center gap-2">
          {status && (
            <>
              <span className="font-mono text-[11px] text-gray-500">
                idle {status.idle_display}
              </span>
              <Badge label="BLACKOUT" active={status.blackout} />
              <Badge label="OVERRIDE" active={status.override_pause} />
            </>
          )}
          <button
            onClick={() =>
              confirmAction("Restart C2 backend?", () => api.restart())
            }
            className="btn-c2 ml-2"
          >
            Restart
          </button>
          <button
            onClick={() =>
              confirmAction(
                "Shut down C2? The health loop will restart it automatically.",
                () => api.shutdown()
              )
            }
            className="btn-c2 border-red-900 text-red-400 hover:bg-red-950/30"
          >
            Shutdown
          </button>
        </div>
      </div>

      {/* ── SP + FA panels ── */}
      <div className="grid grid-cols-2 divide-x divide-c2-border">
        {/* Screenpipe panel */}
        <div className="px-4 py-3 bg-c2-panel">
          <div className="flex items-center justify-between mb-2">
            <div className="flex items-center">
              <span
                className={`inline-block w-2 h-2 rounded-full mr-2 ${
                  sp === "running" ? "bg-green-400" : "bg-gray-700"
                }`}
              />
              <span className="font-mono text-xs text-gray-400 uppercase tracking-widest">
                Screenpipe
              </span>
            </div>
            <span
              className={`font-mono text-xs font-bold ${
                sp === "running" ? "text-green-400" : "text-gray-600"
              }`}
            >
              {sp.toUpperCase()}
            </span>
          </div>

          <div className="font-mono text-[10px] text-gray-600 mb-2">
            PID: {status?.sp_pid ?? "—"}
            {spStats && (
              <span className="ml-3">
                CPU: {spStats.cpu.toFixed(1)}%  MEM: {spStats.memory_mb}MB
              </span>
            )}
          </div>

          <div className="flex gap-1.5">
            <button onClick={() => api.start()} className="btn-c2">Start</button>
            <button onClick={() => api.stop()} className="btn-c2">Stop</button>
            <button onClick={() => api.resume()} className="btn-c2">Auto</button>
          </div>
        </div>

        {/* Filter Agent panel */}
        <div className="px-4 py-3 bg-c2-panel">
          <div className="flex items-center justify-between mb-2">
            <div className="flex items-center">
              <span
                className={`inline-block w-2 h-2 rounded-full mr-2 ${
                  fa === "running" ? "bg-blue-400" : "bg-gray-700"
                }`}
              />
              <span className="font-mono text-xs text-gray-400 uppercase tracking-widest">
                Filter Agent
              </span>
            </div>
            <span
              className={`font-mono text-xs font-bold ${
                fa === "running" ? "text-blue-400" : "text-gray-600"
              }`}
            >
              {fa.toUpperCase()}
            </span>
          </div>

          <div className="font-mono text-[10px] text-gray-600 mb-2">
            PID: {status?.fa_pid ?? "—"}
            <span className="ml-3">Next: {status?.fa_next_run ?? "—"}</span>
          </div>

          <div className="flex gap-1.5">
            <button onClick={() => api.filterStart()} className="btn-c2">
              Run Now
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
