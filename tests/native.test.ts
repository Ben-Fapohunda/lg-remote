import { describe, it, expect, beforeEach } from "vitest";
import { WebSocketServer, WebSocket as NodeWS } from "ws";
import { NativeWebSocket, __setPluginForTests, type TvSocketPlugin } from "../src/native/nativeSocket";
import { WebOsClient } from "../src/tv/webos";
import { modeOrder } from "../src/tv/useTv";

/** A fake native plugin that really opens sockets with Node's ws, the way TvWebSocket.java does. */
function bridgePlugin() {
  let cb: ((e: any) => void) | null = null;
  const socks = new Map<number, NodeWS>();
  const plugin: TvSocketPlugin = {
    addListener: async (_e, c) => { cb = c; return { remove: async () => {} } as any; },
    connect: async ({ id, url }) => {
      const ws = new NodeWS(url, { rejectUnauthorized: false });
      socks.set(id, ws);
      ws.on("open", () => cb?.({ id, type: "open" }));
      ws.on("message", (d) => cb?.({ id, type: "message", data: String(d) }));
      ws.on("error", (e) => cb?.({ id, type: "error", message: e.message }));
      ws.on("close", (code) => cb?.({ id, type: "close", code }));
    },
    send: async ({ id, text }) => { socks.get(id)!.send(text); },
    disconnect: async ({ id }) => { socks.get(id)?.close(); },
  };
  return plugin;
}

/** Fake TV: refuses pairing on plain sockets (like newer firmware, code 1008), pairs on the "secure" one. */
async function fakeTv(acceptPairing: boolean) {
  const frames: string[] = [];
  const wss = new WebSocketServer({ port: 0, host: "127.0.0.1" });
  wss.on("connection", (ws, req) => {
    if (req.url === "/pointer") { ws.on("message", (m) => frames.push(String(m))); return; }
    ws.on("message", (raw) => {
      const m = JSON.parse(String(raw));
      if (m.type === "register") {
        if (!acceptPairing) { ws.close(1008, "policy"); return; }
        ws.send(JSON.stringify({ type: "registered", id: m.id, payload: { "client-key": "NATIVEKEY" } }));
      } else if (m.uri.endsWith("getPointerInputSocket")) {
        ws.send(JSON.stringify({ type: "response", id: m.id, payload: { returnValue: true, socketPath: "wss://127.0.0.1:3001/pointer" } }));
      } else ws.send(JSON.stringify({ type: "response", id: m.id, payload: { returnValue: true } }));
    });
  });
  await new Promise<void>((r) => wss.on("listening", () => r()));
  return { wss, frames, port: (wss.address() as any).port as number };
}

beforeEach(() => __setPluginForTests(bridgePlugin()));

describe("NativeWebSocket", () => {
  it("opens, receives, sends and closes through the plugin events", async () => {
    const tv = await fakeTv(true);
    const ws = new NativeWebSocket(`ws://127.0.0.1:${tv.port}/`);
    const log: string[] = [];
    ws.onopen = () => { log.push("open"); ws.send(JSON.stringify({ type: "request", id: "r1", uri: "ssap://x" })); };
    ws.onmessage = (e) => log.push("msg:" + JSON.parse(e.data).type);
    const closed = new Promise<number>((r) => (ws.onclose = (e) => r(e.code)));
    await new Promise((r) => setTimeout(r, 200));
    expect(ws.readyState).toBe(1);
    ws.close();
    expect(await closed).toBe(1005);
    expect(log).toEqual(["open", "msg:response"]);
    expect(ws.readyState).toBe(3);
    tv.wss.close();
  });

  it("reports error then close when the host is unreachable", async () => {
    const ws = new NativeWebSocket("ws://127.0.0.1:1/");
    const events: string[] = [];
    ws.onerror = () => events.push("error");
    const code = await new Promise<number>((r) => (ws.onclose = (e) => { events.push("close"); r(e.code); }));
    expect(events).toEqual(["error", "close"]);
    expect(code).toBe(1006);
  });

  it("send() before the socket is open throws", () => {
    const ws = new NativeWebSocket("ws://127.0.0.1:1/");
    expect(() => ws.send("x")).toThrow();
  });
});

describe("WebOsClient over the native wrapper", () => {
  it("pairs and drives the pointer socket end to end", async () => {
    const tv = await fakeTv(true);
    const keys: string[] = [];
    const c = new WebOsClient("127.0.0.1", null, {
      WebSocketImpl: NativeWebSocket as unknown as typeof WebSocket,
      port: tv.port, onKey: (k) => keys.push(k), pairTimeoutMs: 3000,
    });
    await c.connect();
    expect(keys).toEqual(["NATIVEKEY"]);
    await c.button("HOME");
    await new Promise((r) => setTimeout(r, 200));
    expect(tv.frames).toEqual(["type:button\nname:HOME\n\n"]);
    c.close(); tv.wss.close();
  });

  it("surfaces the 1008 refusal that newer firmware gives on the plain port", async () => {
    const tv = await fakeTv(false);
    const c = new WebOsClient("127.0.0.1", null, {
      WebSocketImpl: NativeWebSocket as unknown as typeof WebSocket, port: tv.port, pairTimeoutMs: 3000,
    });
    await expect(c.connect()).rejects.toThrow(/closed the connection before pairing \(code 1008\)/);
    tv.wss.close();
  });
});

describe("secure-mode helpers", () => {
  it("keeps the pointer socket on wss://ip:3001 in secure mode", () => {
    expect(WebOsClient.normalizeSocketPath("wss://192.168.1.66:3001/resources/a/netinput.pointer.sock", "192.168.1.66", 3001, true))
      .toBe("wss://192.168.1.66:3001/resources/a/netinput.pointer.sock");
    expect(WebOsClient.normalizeSocketPath("ws://lgwebostv:3000/x", "192.168.1.66", 3001, true)).toBe("wss://192.168.1.66:3001/x");
  });
  it("tries the secure port first, but starts with what worked last time", () => {
    expect(modeOrder(null, true)).toEqual(["wss", "ws"]);
    expect(modeOrder("ws", true)).toEqual(["ws", "wss"]);
    expect(modeOrder("wss", true)).toEqual(["wss", "ws"]);
    expect(modeOrder("wss", false)).toEqual(["ws"]); // browsers can only do plain ws
  });
});
