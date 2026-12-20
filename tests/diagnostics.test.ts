import { describe, it, expect } from "vitest";
import { WebSocketServer, WebSocket as NodeWS } from "ws";
import { runDiagnostics } from "../src/diagnostics";

const base = { origin: "http://localhost", userAgent: "Mozilla/5.0 (Linux; Android 14) Chrome/130.0.0.0 Mobile" };
const okFetch = (async () => ({ type: "opaque" })) as unknown as typeof fetch;
const badFetch = (async () => { throw new TypeError("Failed to fetch"); }) as unknown as typeof fetch;

describe("runDiagnostics", () => {
  it("reports success when HTTP and WebSocket both work", async () => {
    const wss = new WebSocketServer({ port: 0, host: "127.0.0.1" });
    await new Promise<void>((r) => wss.on("listening", () => r()));
    const out = await runDiagnostics("127.0.0.1", { ...base, WS: NodeWS as any, fetchFn: okFetch, port: (wss.address() as any).port, timeoutMs: 2000 });
    wss.close();
    expect(out.join("\n")).toMatch(/1\. HTTP to TV.*OK/);
    expect(out.join("\n")).toMatch(/2\. WebSocket.*OPENED/);
    expect(out.at(-1)).toMatch(/can reach the TV/);
    expect(out.join("\n")).toMatch(/Android 14, Chrome\/130/);
  });

  it("blames Android/network when plain HTTP is blocked", async () => {
    const out = await runDiagnostics("127.0.0.1", { ...base, WS: NodeWS as any, fetchFn: badFetch, port: 1, timeoutMs: 1500 });
    expect(out.join("\n")).toMatch(/1\. HTTP to TV.*FAILED/);
    expect(out.at(-1)).toMatch(/cannot make plain connections/);
  });

  it("blames the TV when HTTP works but WebSocket does not open", async () => {
    const out = await runDiagnostics("127.0.0.1", { ...base, WS: NodeWS as any, fetchFn: okFetch, port: 1, timeoutMs: 1500 });
    expect(out.join("\n")).toMatch(/2\. WebSocket.*(ERROR|never opened)/);
    expect(out.at(-1)).toMatch(/refuses WebSocket/);
  });
});
