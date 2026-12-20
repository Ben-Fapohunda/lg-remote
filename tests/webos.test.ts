import { describe, it, expect, afterEach } from "vitest";
import { WebSocketServer, WebSocket as NodeWS } from "ws";
import { WebOsClient } from "../src/tv/webos";

/** A fake webOS TV: pairs, answers SSAP requests, exposes a pointer socket. */
async function fakeTv(opts: { requireKey?: string; socketHost?: string; hangUpOnRegister?: boolean } = {}) {
  const seen: string[] = [];
  const pointerFrames: string[] = [];
  const wss = new WebSocketServer({ port: 0, host: "127.0.0.1" });
  const port = () => (wss.address() as any).port as number;
  wss.on("connection", (ws, req) => {
    if (req.url === "/pointer") {
      ws.on("message", (m) => pointerFrames.push(String(m)));
      return;
    }
    ws.on("message", (raw) => {
      const m = JSON.parse(String(raw));
      if (m.type === "register") {
        if (opts.hangUpOnRegister) { ws.close(1008, "nope"); return; }
        if (opts.requireKey && m.payload["client-key"] !== opts.requireKey) {
          ws.send(JSON.stringify({ type: "response", id: m.id, payload: { pairingType: "PROMPT", returnValue: true } }));
          setTimeout(() => ws.send(JSON.stringify({ type: "registered", id: m.id, payload: { "client-key": opts.requireKey } })), 30);
        } else {
          ws.send(JSON.stringify({ type: "registered", id: m.id, payload: { "client-key": opts.requireKey ?? "K" } }));
        }
        lastRegister.m = m;
        return;
      }
      seen.push(`${m.uri} ${JSON.stringify(m.payload ?? null)}`);
      if (m.uri.endsWith("getPointerInputSocket")) {
        const host = opts.socketHost ?? "127.0.0.1";
        ws.send(JSON.stringify({ type: "response", id: m.id, payload: { returnValue: true, socketPath: `wss://${host}:3001/pointer` } }));
        return;
      }
      if (m.uri.endsWith("listLaunchPoints")) {
        ws.send(JSON.stringify({ type: "response", id: m.id, payload: { returnValue: true, launchPoints: [{ id: "youtube.leanback.v4", title: "YouTube" }, { id: "netflix", title: "Netflix" }] } }));
        return;
      }
      if (m.uri.endsWith("failme")) {
        ws.send(JSON.stringify({ type: "error", id: m.id, error: "404 no such service or method" }));
        return;
      }
      ws.send(JSON.stringify({ type: "response", id: m.id, payload: { returnValue: true } }));
    });
  });
  await new Promise<void>((r) => wss.on("listening", () => r()));
  return { wss, port, seen, pointerFrames };
}

const lastRegister: { m?: any } = {};
const opened: Array<{ wss: WebSocketServer }> = [];
afterEach(() => opened.splice(0).forEach((t) => t.wss.close()));

// pointer path normaliser rewrites wss:3001 -> ws:<ip>:<port>; in tests the "TV" listens on a random port,
// so we point the client's port at it and rewrite the fake socketPath host/port accordingly.
function mk(tv: Awaited<ReturnType<typeof fakeTv>>, key: string | null = null, states: any[] = []) {
  opened.push(tv);
  const keys: string[] = [];
  const c = new WebOsClient("127.0.0.1", key, {
    WebSocketImpl: NodeWS as unknown as typeof WebSocket,
    port: tv.port(),
    onKey: (k) => keys.push(k),
    onState: (s) => states.push(s),
    pairTimeoutMs: 3000,
  });
  return { c, keys, states };
}

describe("WebOsClient", () => {
  it("pairs with a prompt and reports the key", async () => {
    const tv = await fakeTv({ requireKey: "SECRET" });
    const states: string[] = [];
    const { c, keys } = mk(tv, null, states);
    await c.connect();
    expect(keys).toEqual(["SECRET"]);
    expect(states).toContain("pairing");
    expect(states.at(-1)).toBe("connected");
    c.close();
  });

  it("reconnects silently with a stored key (no pairing prompt)", async () => {
    const tv = await fakeTv({ requireKey: "SECRET" });
    const states: string[] = [];
    const { c } = mk(tv, "SECRET", states);
    await c.connect();
    expect(states).not.toContain("pairing");
    c.close();
  });

  it("sends the signed manifest and client-key in the register message", async () => {
    const tv = await fakeTv({ requireKey: "SECRET" });
    const { c } = mk(tv, "SECRET");
    await c.connect();
    const reg = lastRegister.m;
    expect(reg.payload["client-key"]).toBe("SECRET");
    expect(reg.payload.manifest.signatures[0].signature.length).toBeGreaterThan(100);
    expect(reg.payload.manifest.permissions).toContain("CONTROL_INPUT_TEXT");
    c.close();
  });

  it("rejects on an unreachable TV", async () => {
    const c = new WebOsClient("127.0.0.1", null, {
      WebSocketImpl: NodeWS as unknown as typeof WebSocket,
      port: 1,
      pairTimeoutMs: 2000,
    });
    await expect(c.connect()).rejects.toThrow(/Cannot reach|Timed out/);
  });

  it("keyboard, power and app requests use the right URIs and payloads", async () => {
    const tv = await fakeTv();
    const { c } = mk(tv);
    await c.connect();
    await c.insertText("abc");
    await c.deleteChars(2);
    await c.enter();
    await c.launchApp("netflix");
    await c.powerOff();
    expect(tv.seen).toEqual([
      'ssap://com.webos.service.ime/insertText {"text":"abc","replace":false}',
      'ssap://com.webos.service.ime/deleteCharacters {"count":2}',
      "ssap://com.webos.service.ime/sendEnterKey null",
      'ssap://system.launcher/launch {"id":"netflix"}',
      "ssap://system/turnOff null",
    ]);
    c.close();
  });

  it("lists apps sorted by title", async () => {
    const tv = await fakeTv();
    const { c } = mk(tv);
    await c.connect();
    expect((await c.listApps()).map((a) => a.title)).toEqual(["Netflix", "YouTube"]);
    c.close();
  });

  it("surfaces TV errors as rejections", async () => {
    const tv = await fakeTv();
    const { c } = mk(tv);
    await c.connect();
    await expect(c.request("failme")).rejects.toThrow(/404/);
    c.close();
  });

  it("normalises the pointer socket path to plain ws", () => {
    expect(WebOsClient.normalizeSocketPath("wss://192.168.1.66:3001/resources/abc/netinput.pointer.sock", "192.168.1.66"))
      .toBe("ws://192.168.1.66:3000/resources/abc/netinput.pointer.sock");
    expect(WebOsClient.normalizeSocketPath("ws://lgwebostv:3000/x", "192.168.1.66"))
      .toBe("ws://192.168.1.66:3000/x");
  });

  it("sends trackpad and button frames over the pointer socket", async () => {
    const tv = await fakeTv();
    const { c } = mk(tv);
    await c.connect();
    await c.button("HOME");
    await c.move(5.4, -3.6);
    await c.click();
    await c.scroll(0, 7);
    await new Promise((r) => setTimeout(r, 100));
    expect(tv.pointerFrames).toEqual([
      "type:button\nname:HOME\n\n",
      "type:move\ndx:5\ndy:-4\ndown:0\n\n",
      "type:click\n\n",
      "type:scroll\ndx:0\ndy:7\n\n",
    ]);
    // only one pointer socket request despite four commands
    expect(tv.seen.filter((x) => x.includes("getPointerInputSocket")).length).toBe(1);
    c.close();
  });

  it("recovers when the TV drops the pointer socket", async () => {
    const tv = await fakeTv();
    const { c } = mk(tv);
    await c.connect();
    await c.button("HOME");
    // kill every pointer connection server-side
    (c as any).pointer.close();
    await new Promise((r) => setTimeout(r, 50));
    await c.button("BACK");
    await new Promise((r) => setTimeout(r, 100));
    expect(tv.pointerFrames.at(-1)).toBe("type:button\nname:BACK\n\n");
    expect(tv.seen.filter((x) => x.includes("getPointerInputSocket")).length).toBe(2);
    c.close();
  });

  it("explains when the TV hangs up right after opening", async () => {
    const tv = await fakeTv({ hangUpOnRegister: true });
    const { c } = mk(tv);
    await expect(c.connect()).rejects.toThrow(/TV closed the connection before pairing \(code 1008\)/);
  });

  it("explains when the socket never opens and names the URL", async () => {
    const c = new WebOsClient("127.0.0.1", null, {
      WebSocketImpl: NodeWS as unknown as typeof WebSocket,
      port: 1,
      pairTimeoutMs: 2000,
    });
    await expect(c.connect()).rejects.toThrow(/Cannot reach TV \(ws:\/\/127\.0\.0\.1:1\)/);
  });
});
