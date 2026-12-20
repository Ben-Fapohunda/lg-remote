import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Capacitor } from "@capacitor/core";
import { WebOsClient, type AppInfo, type ConnState } from "./webos";
import { NativeWebSocket } from "../native/nativeSocket";
import { loadKey, saveKey, loadMode, saveMode, type Mode } from "../storage";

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

/** In the installed app we use native sockets, which can do TLS to the TV. In a browser we can only do plain ws. */
export const isNative = () => Capacitor.isNativePlatform();

/** Newer webOS requires the secure port, so try it first, but start with whatever worked last time. */
export function modeOrder(remembered: Mode | null, native: boolean): Mode[] {
  if (!native) return ["ws"];
  return remembered === "ws" ? ["ws", "wss"] : ["wss", "ws"];
}

/** Owns the TV connection: connects, auto-retries, reconnects when the app returns to the foreground. */
export function useTv(ip: string | null) {
  const [state, setState] = useState<ConnState>("idle");
  const [msg, setMsg] = useState("");
  const clientRef = useRef<WebOsClient | null>(null);
  const retryRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const aliveRef = useRef(false);
  const genRef = useRef(0);

  const connect = useCallback(async () => {
    if (!ip) return;
    const gen = ++genRef.current;
    if (retryRef.current) clearTimeout(retryRef.current);
    clientRef.current?.close(false);
    clientRef.current = null;

    const native = isNative();
    const errors: string[] = [];
    setState("connecting");
    setMsg(`Connecting to ${ip}…`);

    for (const mode of modeOrder(loadMode(ip), native)) {
      if (genRef.current !== gen) return; // a newer connect() took over
      let up = false;
      const client = new WebOsClient(ip, loadKey(ip), {
        secure: mode === "wss",
        WebSocketImpl: native ? (NativeWebSocket as unknown as typeof WebSocket) : undefined,
        onKey: (k) => saveKey(ip, k),
        onState: (s, m) => {
          if (clientRef.current !== client || genRef.current !== gen) return;
          if (s === "connected") up = true;
          if (s === "error" && !up) return; // the loop below reports failed attempts
          setState(s);
          setMsg(m ?? "");
          if (s === "error" && up && aliveRef.current) {
            retryRef.current = setTimeout(connect, 3000); // dropped after being up
          }
        },
      });
      clientRef.current = client;
      try {
        await client.connect();
        if (genRef.current === gen) saveMode(ip, mode);
        return;
      } catch (e: any) {
        const m = String(e?.message ?? e);
        errors.push(`${mode === "wss" ? "secure" : "plain"}: ${m}`);
        client.close(false);
        if (clientRef.current === client) clientRef.current = null;
        if (m.includes("Timed out")) break; // you did not press Allow; do not prompt again on another port
      }
    }

    if (genRef.current !== gen) return;
    setState("error");
    setMsg(errors.join(" | "));
    if (aliveRef.current) retryRef.current = setTimeout(connect, 5000);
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
      genRef.current++;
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
