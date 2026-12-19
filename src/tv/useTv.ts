import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { WebOsClient, type AppInfo, type ConnState } from "./webos";
import { loadKey, saveKey } from "../storage";

export interface Tv {
  button(name: string): void;
  move(dx: number, dy: number): void;
  click(): void;
  scroll(dx: number, dy: number): void;
  insertText(text: string): void;
  deleteChars(count?: number): void;
  enter(): void;
  powerOff(): void;
  launchApp(id: string): void;
  listApps(): Promise<AppInfo[]>;
}

/** Owns the TV connection: connects, auto-retries, reconnects when the app returns to the foreground. */
export function useTv(ip: string | null) {
  const [state, setState] = useState<ConnState>("idle");
  const [msg, setMsg] = useState("");
  const clientRef = useRef<WebOsClient | null>(null);
  const retryRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const aliveRef = useRef(false);

  const connect = useCallback(async () => {
    if (!ip) return;
    if (retryRef.current) clearTimeout(retryRef.current);
    clientRef.current?.close(true);
    const client = new WebOsClient(ip, loadKey(ip), {
      onKey: (k) => saveKey(ip, k),
      onState: (s, m) => {
        if (clientRef.current !== client) return;
        setState(s);
        setMsg(m ?? "");
        // connection dropped after being up -> try again shortly
        if (s === "error" && aliveRef.current) {
          retryRef.current = setTimeout(connect, 3000);
        }
      },
    });
    clientRef.current = client;
    try {
      await client.connect();
    } catch {
      /* state already reported through onState; schedule a retry */
      if (aliveRef.current && clientRef.current === client) {
        retryRef.current = setTimeout(connect, 4000);
      }
    }
  }, [ip]);

  useEffect(() => {
    aliveRef.current = true;
    if (ip) connect();
    else setState("idle");

    const onVis = () => {
      if (document.visibilityState === "visible" && !clientRef.current?.isConnected) connect();
    };
    document.addEventListener("visibilitychange", onVis);
    return () => {
      aliveRef.current = false;
      document.removeEventListener("visibilitychange", onVis);
      if (retryRef.current) clearTimeout(retryRef.current);
      clientRef.current?.close(true);
      clientRef.current = null;
    };
  }, [ip, connect]);

  // Stable command object. Fire-and-forget: remote commands should never throw into the UI.
  const tv = useMemo<Tv>(() => {
    const c = () => clientRef.current;
    const quiet = (p?: Promise<unknown>) => void p?.catch(() => {});
    return {
      button: (n) => quiet(c()?.button(n)),
      move: (x, y) => quiet(c()?.move(x, y)),
      click: () => quiet(c()?.click()),
      scroll: (x, y) => quiet(c()?.scroll(x, y)),
      insertText: (t) => quiet(c()?.insertText(t)),
      deleteChars: (n = 1) => quiet(c()?.deleteChars(n)),
      enter: () => quiet(c()?.enter()),
      powerOff: () => quiet(c()?.powerOff()),
      launchApp: (id) => quiet(c()?.launchApp(id)),
      listApps: () => c()?.listApps() ?? Promise.reject(new Error("Not connected")),
    };
  }, []);

  return { tv, state, msg, reconnect: connect };
}
