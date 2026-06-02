import { listen } from "@tauri-apps/api/event";
import { useEffect } from "react";
import { AOLEvent } from "../events";

/// Subscribe to all Rust→React AOL events.
/// Handler is stable-ref friendly — wrap in useCallback at the call site if needed.
export function useAOLEvents(handler: (event: AOLEvent) => void): void {
  useEffect(() => {
    const unlisten = listen<AOLEvent>("aol-event", (e) => {
      handler(e.payload);
    });
    return () => {
      unlisten.then((fn) => fn());
    };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
}
