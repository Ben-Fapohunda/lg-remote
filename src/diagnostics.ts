/**
 * In-app connection tester. Runs the same kinds of connection the app uses, from inside the
 * app's own WebView, and reports what happened to each. Used from Settings > "Test connection".
 */
export interface DiagDeps {
  WS?: typeof WebSocket;
  fetchFn?: typeof fetch;
  timeoutMs?: number;
  port?: number;
  origin?: string;
  userAgent?: string;
}

export async function runDiagnostics(ip: string, deps: DiagDeps = {}): Promise<string[]> {
  const WS = deps.WS ?? WebSocket;
  const fetchFn = deps.fetchFn ?? fetch.bind(globalThis);
  const timeoutMs = deps.timeoutMs ?? 5000;
  const port = deps.port ?? 3000;
  const out: string[] = [];

  out.push(`App origin: ${deps.origin ?? (typeof location !== "undefined" ? location.origin : "?")}`);
  const ua = deps.userAgent ?? (typeof navigator !== "undefined" ? navigator.userAgent : "");
  const m = ua.match(/Android [\d.]+|Chrome\/[\d.]+/g);
  out.push(`WebView: ${m ? m.join(", ") : ua.slice(0, 60)}`);

  // 1. Plain HTTP request to the TV. If this fails, Android is blocking cleartext traffic.
  try {
    const ctl = new AbortController();
    const t = setTimeout(() => ctl.abort(), timeoutMs);
    const r = await fetchFn(`http://${ip}:${port}/`, { mode: "no-cors", signal: ctl.signal });
    clearTimeout(t);
    out.push(`1. HTTP to TV (port ${port}): OK (${r.type})`);
  } catch (e: any) {
    out.push(`1. HTTP to TV (port ${port}): FAILED (${e?.name ?? "Error"}: ${e?.message ?? e})`);
  }

  // 2. WebSocket to the TV. If 1 works but this does not, the WebSocket itself is refused.
  await new Promise<void>((resolve) => {
    let opened = false;
    let finished = false;
    const finish = () => {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      resolve();
    };
    let ws: WebSocket;
    const timer = setTimeout(() => {
      out.push(`2. WebSocket (port ${port}): TIMED OUT after ${timeoutMs / 1000}s`);
      try {
        ws?.close();
      } catch {}
      finish();
    }, timeoutMs);
    try {
      ws = new WS(`ws://${ip}:${port}`);
    } catch (e: any) {
      out.push(`2. WebSocket (port ${port}): could not start (${e?.name}: ${e?.message})`);
      finish();
      return;
    }
    ws.onopen = () => {
      opened = true;
      out.push(`2. WebSocket (port ${port}): OPENED`);
      try {
        ws.close();
      } catch {}
    };
    ws.onerror = () => {
      if (!opened) out.push(`2. WebSocket (port ${port}): ERROR before it opened`);
    };
    ws.onclose = (ev) => {
      if (!opened && !out.some((l) => l.startsWith("2."))) {
        out.push(`2. WebSocket (port ${port}): closed, never opened (code ${ev?.code})`);
      }
      finish();
    };
  });

  const http = out.find((l) => l.startsWith("1."))!;
  const ws = out.find((l) => l.startsWith("2."))!;
  if (http.includes("OK") && ws.includes("OPENED")) out.push("Verdict: the app can reach the TV. Pairing is the next step.");
  else if (http.includes("FAILED") && ws.includes("OPENED")) out.push("Verdict: WebSocket works (plain HTTP check was blocked, which is harmless).");
  else if (http.includes("FAILED")) out.push("Verdict: the app cannot make plain connections on your network (blocked by Android or the WiFi).");
  else out.push("Verdict: the TV is reachable but refuses WebSocket connections from this app.");
  return out;
}
