/**
 * A tiny WebSocket look-alike backed by the native TvSocket plugin (TvWebSocket.java).
 *
 * Why: newer LG firmware only pairs over wss://tv:3001 with a self-signed certificate, which an
 * Android WebView cannot be made to trust. The native side connects with its own TLS settings and
 * forwards events here. WebOsClient only needs onopen / onmessage / onerror / onclose / send / close
 * / readyState, so this class is a drop-in for the browser WebSocket.
 */
import { registerPlugin, type PluginListenerHandle } from "@capacitor/core";

interface WsEvent {
  id: number;
  type: "open" | "message" | "close" | "error";
  data?: string;
  code?: number;
  message?: string;
}

export interface TvSocketPlugin {
  connect(o: { id: number; url: string }): Promise<void>;
  send(o: { id: number; text: string }): Promise<void>;
  disconnect(o: { id: number }): Promise<void>;
  addListener(event: "ws", cb: (e: WsEvent) => void): Promise<PluginListenerHandle>;
}

let plugin: TvSocketPlugin = registerPlugin<TvSocketPlugin>("TvSocket");
const sockets = new Map<number, NativeWebSocket>();
let nextId = 1;
let listening: Promise<unknown> | null = null;

/** Test hook: swap in a fake plugin. */
export function __setPluginForTests(p: TvSocketPlugin) {
  plugin = p;
  listening = null;
  sockets.clear();
}

function ensureListener() {
  if (!listening) listening = plugin.addListener("ws", (e) => sockets.get(e.id)?.handle(e));
  return listening;
}

export class NativeWebSocket {
  readyState = 0; // 0 connecting, 1 open, 2 closing, 3 closed
  onopen: ((ev: any) => void) | null = null;
  onmessage: ((ev: { data: string }) => void) | null = null;
  onerror: ((ev: any) => void) | null = null;
  onclose: ((ev: { code: number }) => void) | null = null;
  private id = nextId++;

  constructor(public url: string) {
    sockets.set(this.id, this);
    ensureListener()
      .then(() => plugin.connect({ id: this.id, url }))
      .catch((e) => {
        this.handle({ id: this.id, type: "error", message: String(e?.message ?? e) });
        this.handle({ id: this.id, type: "close", code: 1006 });
      });
  }

  /** Called by the plugin event router. */
  handle(e: WsEvent) {
    switch (e.type) {
      case "open":
        this.readyState = 1;
        this.onopen?.({});
        break;
      case "message":
        this.onmessage?.({ data: e.data ?? "" });
        break;
      case "error":
        this.onerror?.({ message: e.message });
        break;
      case "close":
        this.readyState = 3;
        sockets.delete(this.id);
        this.onclose?.({ code: e.code ?? 1006 });
        break;
    }
  }

  send(text: string) {
    if (this.readyState !== 1) throw new Error("Socket is not open");
    plugin.send({ id: this.id, text }).catch(() => {});
  }

  close() {
    if (this.readyState >= 2) return;
    this.readyState = 2;
    plugin.disconnect({ id: this.id }).catch(() => {});
  }
}
