import { useEffect, useRef, useState, useCallback } from 'react';
import { getIdToken } from '../lib/firebase';
import { resolveWsUrl } from '../lib/endpoints';

export type WsEvent = Record<string, unknown> & { type: string };

export function useWebSocket(enabled: boolean, onEvent: (event: WsEvent) => void) {
  const [connected, setConnected] = useState(false);
  const wsRef = useRef<WebSocket | null>(null);
  const onEventRef = useRef(onEvent);
  onEventRef.current = onEvent;

  const send = useCallback((payload: Record<string, unknown>) => {
    const ws = wsRef.current;
    if (ws && ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify(payload));
      return true;
    }
    return false;
  }, []);

  useEffect(() => {
    if (!enabled) {
      setConnected(false);
      return;
    }

    let cancelled = false;
    let reconnectTimer: number | null = null;
    let attempt = 0;

    const connect = async () => {
      if (cancelled) return;
      try {
        const token = await getIdToken();
        if (!token || cancelled) return;

        const ws = new WebSocket(resolveWsUrl(token));
        wsRef.current = ws;

        ws.onopen = () => {
          if (cancelled) {
            ws.close();
            return;
          }
          attempt = 0;
          setConnected(true);
        };

        ws.onmessage = (evt) => {
          try {
            const parsed = JSON.parse(String(evt.data)) as WsEvent;
            onEventRef.current(parsed);
          } catch {
            // Ignore malformed event
          }
        };

        ws.onclose = () => {
          if (cancelled) return;
          setConnected(false);
          wsRef.current = null;
          const delay = Math.min(12000, 1000 * Math.pow(1.6, attempt++));
          reconnectTimer = window.setTimeout(connect, delay);
        };

        ws.onerror = () => {
          ws.close();
        };
      } catch {
        if (!cancelled) {
          const delay = Math.min(12000, 1500 * Math.pow(1.6, attempt++));
          reconnectTimer = window.setTimeout(connect, delay);
        }
      }
    };

    connect();

    return () => {
      cancelled = true;
      if (reconnectTimer !== null) clearTimeout(reconnectTimer);
      if (wsRef.current) {
        wsRef.current.close();
        wsRef.current = null;
      }
    };
  }, [enabled]);

  return { connected, send };
}
