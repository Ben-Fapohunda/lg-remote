/**
 * Minimal LG webOS (SSAP) client for the browser/WebView.
 *
 * Protocol summary (reverse-engineered by the community, see README):
 *  - Main socket  ws://<tv>:3000  : JSON requests  {type:"request", id, uri:"ssap://...", payload}
 *  - Pairing      first message {type:"register", payload:{manifest,...}}; the TV shows an
 *                 "allow" prompt and answers with a `client-key` we store and reuse.
 *  - Pointer sock a second socket (URL from getPointerInputSocket) taking text frames like
 *                 "type:move\ndx:4\ndy:-2\ndown:0\n\n" for trackpad and remote buttons.
 */
import manifest from "./manifest.json";

export type ConnState = "idle" | "connecting" | "pairing" | "connected" | "error";

type Pending = {
  resolve: (p: any) => void;
  reject: (e: Error) => void;
  timer: ReturnType<typeof setTimeout>;
};

export interface AppInfo {
  id: string;
  title: string;
}

export interface ClientOptions {
  /** Called when the TV hands us a (new) client key to persist. */
  onKey?: (key: string) => void;
  /** Called on connection life-cycle changes. */
  onState?: (s: ConnState, msg?: string) => void;
  /** Override for tests. Defaults to the global WebSocket. */
  WebSocketImpl?: typeof WebSocket;
  /** Use wss:// on port 3001 (newer firmware requires this for pairing). Default: plain ws on 3000. */
  secure?: boolean;
  port?: number;
  requestTimeoutMs?: number;
  pairTimeoutMs?: number;
}

export class WebOsClient {
  private ws: WebSocket | null = null;
  private pointer: WebSocket | null = null;
  private pointerOpening: Promise<WebSocket> | null = null;
  private pending = new Map<string, Pending>();
  private seq = 0;
  private closedByUs = false;

  constructor(
    private ip: string,
    private clientKey: string | null,
    private opts: ClientOptions = {},
  ) {}

  private get WS(): typeof WebSocket {
    return this.opts.WebSocketImpl ?? WebSocket;
  }
  private get port() {
    return this.opts.port ?? (this.opts.secure ? 3001 : 3000);
  }
  private get url() {
    return `${this.opts.secure ? "wss" : "ws"}://${this.ip}:${this.port}`;
  }

  get isConnected() {
    return this.ws?.readyState === 1;
  }

  // ------------------------------------------------------------------ connect
  connect(): Promise<void> {
    this.close(false);
    this.closedByUs = false;
    this.opts.onState?.("connecting", `Connecting to ${this.ip}…`);

    return new Promise<void>((resolve, reject) => {
      let settled = false;
      let opened = false;
      const url = this.url;
      const done = (err?: Error) => {
        if (settled) return;
        settled = true;
        clearTimeout(pairTimer);
        if (err) {
          this.opts.onState?.("error", err.message);
          reject(err);
        } else {
          this.opts.onState?.("connected");
          resolve();
        }
      };

      const ws = new this.WS(url);
      this.ws = ws;

      const pairTimer = setTimeout(
        () => {
          done(new Error("Timed out. Is the TV on, and did you press Allow?"));
          try {
            ws.close();
          } catch {}
        },
        this.opts.pairTimeoutMs ?? 60_000,
      );

      ws.onopen = () => {
        opened = true;
        const payload: Record<string, unknown> = {
          forcePairing: false,
          pairingType: "PROMPT",
          manifest,
        };
        if (this.clientKey) payload["client-key"] = this.clientKey;
        ws.send(JSON.stringify({ type: "register", id: "register_0", payload }));
      };

      ws.onmessage = (ev) => {
        let msg: any;
        try {
          msg = JSON.parse(String(ev.data));
        } catch {
          return;
        }
        if (msg.id === "register_0") {
          if (msg.type === "response" && msg.payload?.pairingType) {
            this.opts.onState?.("pairing", "Press Allow on your TV…");
          } else if (msg.type === "registered") {
            const key = msg.payload?.["client-key"];
            if (key) {
              this.clientKey = key;
              this.opts.onKey?.(key);
            }
            done();
          } else if (msg.type === "error") {
            done(new Error(msg.error ?? "TV refused to pair"));
          }
          return;
        }
        const p = this.pending.get(msg.id);
        if (!p) return;
        this.pending.delete(msg.id);
        clearTimeout(p.timer);
        if (msg.type === "error") p.reject(new Error(msg.error ?? "TV error"));
        else if (msg.payload && msg.payload.returnValue === false)
          p.reject(new Error(msg.payload.errorText ?? "Request failed"));
        else p.resolve(msg.payload ?? {});
      };

      // Browsers hide the reason for a failed WebSocket, but we can still tell the
      // two main cases apart: it never opened (network/blocked) vs the TV hung up.
      const unreachable = () =>
        new Error(`Cannot reach TV (${url}). Network or app is blocked from opening it`);
      ws.onerror = () => {
        if (!opened) done(unreachable());
      };
      ws.onclose = (ev) => {
        this.failPending(new Error("Connection closed"));
        this.closePointer();
        if (!settled) {
          done(
            opened
              ? new Error(`TV closed the connection before pairing (code ${ev?.code ?? "?"})`)
              : unreachable(),
          );
        } else if (!this.closedByUs) this.opts.onState?.("error", "Disconnected");
      };
    });
  }

  close(byUs = true) {
    this.closedByUs = byUs;
    const ws = this.ws;
    this.ws = null;
    if (ws) {
      ws.onclose = null;
      ws.onerror = null;
      try {
        ws.close();
      } catch {}
    }
    this.failPending(new Error("Connection closed"));
    this.closePointer();
    if (byUs) this.opts.onState?.("idle");
  }

  private failPending(err: Error) {
    for (const [, p] of this.pending) {
      clearTimeout(p.timer);
      p.reject(err);
    }
    this.pending.clear();
  }

  // ------------------------------------------------------------------ requests
  request<T = any>(uri: string, payload?: unknown): Promise<T> {
    return new Promise<T>((resolve, reject) => {
      if (!this.ws || this.ws.readyState !== 1) {
        reject(new Error("Not connected"));
        return;
      }
      const id = `r${++this.seq}`;
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error("TV did not respond"));
      }, this.opts.requestTimeoutMs ?? 8000);
      this.pending.set(id, { resolve, reject, timer });
      const msg: Record<string, unknown> = { type: "request", id, uri: `ssap://${uri}` };
      if (payload !== undefined) msg.payload = payload;
      this.ws.send(JSON.stringify(msg));
    });
  }

  // ------------------------------------------------------------------ pointer socket
  private closePointer() {
    const p = this.pointer;
    this.pointer = null;
    this.pointerOpening = null;
    if (p) {
      p.onclose = null;
      try {
        p.close();
      } catch {}
    }
  }

  /** Make the pointer-socket URL the TV returned match how we are connected. Plain mode (WebView):
   *  rewrite wss://…:3001 to ws://ip:3000. Secure mode (native sockets): keep it wss://ip:3001. */
  static normalizeSocketPath(path: string, ip: string, port = 3000, secure = false): string {
    if (secure) {
      return path
        .replace(/^ws:/, "wss:")
        .replace(/:3000(?=\/)/, `:${port}`)
        .replace(/^wss:\/\/[^/:]+/, `wss://${ip}`);
    }
    return path.replace(/^wss:/, "ws:").replace(/:3001(?=\/)/, `:${port}`).replace(/^ws:\/\/[^/:]+/, `ws://${ip}`);
  }

  private async ensurePointer(): Promise<WebSocket> {
    if (this.pointer && this.pointer.readyState === 1) return this.pointer;
    if (this.pointerOpening) return this.pointerOpening;

    this.pointerOpening = (async () => {
      const res = await this.request<{ socketPath: string }>(
        "com.webos.service.networkinput/getPointerInputSocket",
      );
      const url = WebOsClient.normalizeSocketPath(res.socketPath, this.ip, this.port, !!this.opts.secure);
      return await new Promise<WebSocket>((resolve, reject) => {
        const s = new this.WS(url);
        const t = setTimeout(() => {
          reject(new Error("Pointer socket timed out"));
          try {
            s.close();
          } catch {}
        }, 5000);
        s.onopen = () => {
          clearTimeout(t);
          this.pointer = s;
          resolve(s);
        };
        s.onerror = () => {
          clearTimeout(t);
          reject(new Error("Pointer socket failed"));
        };
        s.onclose = () => {
          if (this.pointer === s) this.pointer = null;
        };
      });
    })();

    try {
      return await this.pointerOpening;
    } finally {
      this.pointerOpening = null;
    }
  }

  private async sendPointer(text: string) {
    try {
      const s = await this.ensurePointer();
      s.send(text);
    } catch (e) {
      // one retry with a fresh socket (TV may have dropped an idle one)
      this.closePointer();
      const s = await this.ensurePointer();
      s.send(text);
    }
  }

  // ------------------------------------------------------------------ high level API
  button(name: string) {
    return this.sendPointer(`type:button\nname:${name}\n\n`);
  }
  move(dx: number, dy: number) {
    return this.sendPointer(`type:move\ndx:${Math.round(dx)}\ndy:${Math.round(dy)}\ndown:0\n\n`);
  }
  click() {
    return this.sendPointer(`type:click\n\n`);
  }
  scroll(dx: number, dy: number) {
    return this.sendPointer(`type:scroll\ndx:${Math.round(dx)}\ndy:${Math.round(dy)}\n\n`);
  }

  insertText(text: string) {
    return this.request("com.webos.service.ime/insertText", { text, replace: false });
  }
  deleteChars(count = 1) {
    return this.request("com.webos.service.ime/deleteCharacters", { count });
  }
  enter() {
    return this.request("com.webos.service.ime/sendEnterKey");
  }

  powerOff() {
    return this.request("system/turnOff");
  }
  launchApp(id: string) {
    return this.request("system.launcher/launch", { id });
  }
  async listApps(): Promise<AppInfo[]> {
    const res = await this.request<{ launchPoints?: any[] }>(
      "com.webos.applicationManager/listLaunchPoints",
    );
    return (res.launchPoints ?? [])
      .map((a) => ({ id: String(a.id), title: String(a.title ?? a.id) }))
      .sort((a, b) => a.title.localeCompare(b.title));
  }
}
