import { useEffect, useRef, useState } from "react";
import { WSPayload } from "../types";

const WS_URL = "ws://localhost:45139/ws";
const PING_INTERVAL_MS = 25_000;
const RECONNECT_DELAY_MS = 2_500;

export function useWebSocket(): WSPayload | null {
  const [payload, setPayload] = useState<WSPayload | null>(null);
  const wsRef = useRef<WebSocket | null>(null);
  const aliveRef = useRef(true);

  useEffect(() => {
    aliveRef.current = true;

    function connect() {
      const ws = new WebSocket(WS_URL);
      wsRef.current = ws;

      let pingTimer: ReturnType<typeof setInterval>;

      ws.onopen = () => {
        pingTimer = setInterval(() => {
          if (ws.readyState === WebSocket.OPEN) ws.send("ping");
        }, PING_INTERVAL_MS);
      };

      ws.onmessage = (e: MessageEvent<string>) => {
        try {
          setPayload(JSON.parse(e.data) as WSPayload);
        } catch {
          // malformed frame — ignore
        }
      };

      ws.onclose = () => {
        clearInterval(pingTimer);
        setPayload(null);
        if (aliveRef.current) {
          setTimeout(connect, RECONNECT_DELAY_MS);
        }
      };

      ws.onerror = () => ws.close();
    }

    connect();

    return () => {
      aliveRef.current = false;
      wsRef.current?.close();
    };
  }, []);

  return payload;
}
