import { describe, it, expect } from "vitest";
import https from "node:https";
import fs from "node:fs";
import { execSync } from "node:child_process";
import { WebSocketServer, WebSocket as NodeWS } from "ws";
import { runDiagnostics } from "../src/diagnostics";

const base = { origin: "http://localhost", userAgent: "Mozilla/5.0 (Linux; Android 17) Chrome/159.0.0.0 Mobile" };
const okFetch = (async () => ({ type: "opaque" })) as unknown as typeof fetch;
const badFetch = (async () => { throw new TypeError("Failed to fetch"); }) as unknown as typeof fetch;

/** Node's ws client with certificate checks off, like the native socket does for the TV. */
class InsecureWS extends NodeWS {
  constructor(url: string) {
    super(url, { rejectUnauthorized: false });
  }
}

async function plainServer() {
  const wss = new WebSocketServer({ port: 0, host: "127.0.0.1" });
  await new Promise<void>((r) => wss.on("listening", () => r()));
  return { wss, port: (wss.address() as any).port as number };
}
async function tlsServer() {
  execSync("openssl req -x509 -newkey rsa:2048 -nodes -keyout /tmp/dk.pem -out /tmp/dc.pem -days 1 -subj /CN=tv 2>/dev/null");
  const srv = https.createServer({ key: fs.readFileSync("/tmp/dk.pem"), cert: fs.readFileSync("/tmp/dc.pem") });
  const wss = new WebSocketServer({ server: srv });
  await new Promise<void>((r) => srv.listen(0, "127.0.0.1", () => r()));
  return { srv, wss, port: (srv.address() as any).port as number };
}

describe("runDiagnostics", () => {
  it("reports success when the secure socket opens", async () => {
    const p = await plainServer();
    const t = await tlsServer();
    const out = await runDiagnostics("127.0.0.1", { ...base, WS: InsecureWS as any, via: "native (Android)", fetchFn: okFetch, plainPort: p.port, securePort: t.port, timeoutMs: 3000 });
    p.wss.close(); t.wss.close(); t.srv.close();
    const txt = out.join("\n");
    expect(txt).toMatch(/Sockets via: native \(Android\)/);
    expect(txt).toMatch(/1\. HTTP to TV: OK/);
    expect(txt).toMatch(/2\. Plain socket.*OPENED/);
    expect(txt).toMatch(/3\. Secure socket.*OPENED/);
    expect(out.at(-1)).toMatch(/secure connection works/);
    expect(txt).toMatch(/Android 17, Chrome\/159/);
  });

  it("warns when only the plain port opens", async () => {
    const p = await plainServer();
    const out = await runDiagnostics("127.0.0.1", { ...base, WS: InsecureWS as any, fetchFn: okFetch, plainPort: p.port, securePort: 1, timeoutMs: 2000 });
    p.wss.close();
    expect(out.join("\n")).toMatch(/2\. Plain socket.*OPENED/);
    expect(out.join("\n")).toMatch(/3\. Secure socket.*FAILED/);
    expect(out.at(-1)).toMatch(/only the plain port opens/);
  });

  it("reports when nothing opens", async () => {
    const out = await runDiagnostics("127.0.0.1", { ...base, WS: InsecureWS as any, fetchFn: badFetch, plainPort: 1, securePort: 2, timeoutMs: 2000 });
    expect(out.join("\n")).toMatch(/1\. HTTP to TV: FAILED/);
    expect(out.at(-1)).toMatch(/neither port opened/);
  });
});
