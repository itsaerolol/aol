import { useCallback, useRef, useState } from "react";

import { DashboardLayout } from "./components/DashboardLayout";
import { ControlPanel } from "./components/ControlPanel";
import { LogTerminal } from "./components/LogTerminal";
import { MemoryPanel, MemoryPanelHandle } from "./components/MemoryPanel";

import { useWebSocket } from "./hooks/useWebSocket";
import { useAOLEvents } from "./hooks/useAOLEvents";
import { AOLEvent } from "./events";

type Overlay = "restarting" | "crashed" | null;

function OverlayCard({ state }: { state: Overlay }) {
  if (!state) return null;
  return (
    <div className="fixed inset-0 bg-black/70 flex items-center justify-center z-50">
      <div className="border border-c2-border rounded-sm bg-c2-panel px-8 py-6 flex flex-col items-center gap-3">
        {state === "restarting" ? (
          <>
            <span className="text-yellow-400 font-mono text-sm tracking-widest">
              RESTARTING C2…
            </span>
            <span className="text-gray-600 font-mono text-xs">
              Waiting for backend to come online
            </span>
          </>
        ) : (
          <>
            <span className="text-red-400 font-mono text-sm tracking-widest">
              BACKEND CRASHED
            </span>
            <span className="text-gray-600 font-mono text-xs">
              Health loop is attempting recovery…
            </span>
          </>
        )}
      </div>
    </div>
  );
}

export default function App() {
  const payload = useWebSocket();
  const wsConnected = payload !== null;
  const [overlay, setOverlay] = useState<Overlay>(null);
  const memoryRef = useRef<MemoryPanelHandle>(null);

  const handleAOLEvent = useCallback((event: AOLEvent) => {
    switch (event.type) {
      case "backend-restarting":
        setOverlay("restarting");
        break;
      case "backend-online":
        setOverlay(null);
        break;
      case "backend-crashed":
        setOverlay("crashed");
        break;
      case "memory-updated":
        memoryRef.current?.refresh();
        break;
      case "filter-agent-complete":
        // Notification is fired from Rust; nothing extra needed here
        break;
    }
  }, []);

  useAOLEvents(handleAOLEvent);

  // Keyboard shortcuts: Ctrl+R = restart, Ctrl+T = trigger filter
  // (handled in ControlPanel via buttons; global hotkey Win+Shift+A is in Rust)

  return (
    <DashboardLayout>
      <OverlayCard state={overlay} />

      {/* Control panel: header + SP + FA */}
      <ControlPanel
        status={payload?.status ?? null}
        wsConnected={wsConnected}
      />

      {/* Log terminals */}
      <div className="flex flex-col gap-1.5">
        <LogTerminal
          label="Screenpipe Output"
          entries={payload?.sp_logs ?? []}
          accentClass="border-green-900"
          entryClass="entry-sp log-selectable"
          defaultOpen={false}
        />
        <LogTerminal
          label="Filter Agent Output"
          entries={payload?.fa_logs ?? []}
          accentClass="border-blue-900"
          entryClass="entry-fa log-selectable"
          defaultOpen={false}
        />
        <LogTerminal
          label="C2 Log"
          entries={payload?.c2_logs ?? []}
          accentClass="border-amber-900"
          entryClass="entry-c2 log-selectable"
          defaultOpen={true}
        />
      </div>

      {/* Memory intelligence panel */}
      <MemoryPanel ref={memoryRef} />
    </DashboardLayout>
  );
}
