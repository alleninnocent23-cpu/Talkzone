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

  const getBufferedAmount = useCallback(() => {
    return wsRef.current?.bufferedAmount ?? 0;
  }, []);

  useEffect(() => {
    if (!enabled) {
      setConnected(false);
      return;
    }

    let cancelled = false;
    let reconnectTimer: number | null = null;
    let pingTimer: number | null = null;
    let attempt = 0;

    const clearPing = () => {
      if (pingTimer !== null) {
        clearInterval(pingTimer);
        pingTimer = null;
      }
    };

    const connect = async () => {
      if (cancelled) return;
      if (
        wsRef.current &&
        (wsRef.current.readyState === WebSocket.OPEN ||
          wsRef.current.readyState === WebSocket.CONNECTING)
      ) {
        return;
      }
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
          clearPing();
          pingTimer = window.setInterval(() => {
            if (ws.readyState === WebSocket.OPEN) {
              try {
                ws.send(JSON.stringify({ type: 'ping' }));
              } catch {
                // ignore
              }
            }
          }, 20_000);
        };

        ws.onmessage = (evt) => {
          try {
            const parsed = JSON.parse(String(evt.data)) as WsEvent;
            if (parsed.type === 'pong') return;
            onEventRef.current(parsed);
          } catch {
            // Ignore malformed event
          }
        };

        ws.onclose = () => {
          clearPing();
          if (cancelled) return;
          setConnected(false);
          if (wsRef.current === ws) {
            wsRef.current = null;
          }
          const delay = Math.min(8000, 600 * Math.pow(1.5, attempt++));
          reconnectTimer = window.setTimeout(connect, delay);
        };

        ws.onerror = () => {
          ws.close();
        };
      } catch {
        if (!cancelled) {
          const delay = Math.min(8000, 900 * Math.pow(1.5, attempt++));
          reconnectTimer = window.setTimeout(connect, delay);
        }
      }
    };

    const handleWakeReconnect = () => {
      if (cancelled) return;
      if (document.visibilityState === 'visible' && navigator.onLine) {
        const ws = wsRef.current;
        if (!ws || ws.readyState === WebSocket.CLOSED || ws.readyState === WebSocket.CLOSING) {
          attempt = 0;
          void connect();
        }
      }
    };

    window.addEventListener('online', handleWakeReconnect);
    document.addEventListener('visibilitychange', handleWakeReconnect);
    void connect();

    return () => {
      cancelled = true;
      clearPing();
      window.removeEventListener('online', handleWakeReconnect);
      document.removeEventListener('visibilitychange', handleWakeReconnect);
      if (reconnectTimer !== null) clearTimeout(reconnectTimer);
      if (wsRef.current) {
        wsRef.current.close();
        wsRef.current = null;
      }
    };
  }, [enabled]);

  return { connected, send, getBufferedAmount };
}
