/**
 * In-app connection tester (Settings > "Test connection"). It tries the same kinds of connection
 * the app uses and reports what happened to each, so a failure can be pinned to a specific layer.
 */
export interface DiagDeps {
  /** Socket implementation under test: the native one in the installed app, the browser's otherwise. */
  WS?: typeof WebSocket;
  via?: string;
  fetchFn?: typeof fetch;
  timeoutMs?: number;
  plainPort?: number;
  securePort?: number;
  origin?: string;
  userAgent?: string;
}

function probeSocket(WS: typeof WebSocket, url: string, timeoutMs: number): Promise<string> {
  return new Promise((resolve) => {
    let ws: WebSocket;
    let opened = false;
    let detail = "";
    let done = false;
    const finish = (s: string) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      resolve(s);
    };
    const timer = setTimeout(() => {
      try {
        ws?.close();
      } catch {}
      finish(`TIMED OUT after ${timeoutMs / 1000}s`);
    }, timeoutMs);
    try {
      ws = new WS(url);
    } catch (e: any) {
      finish(`could not start (${e?.name}: ${e?.message})`);
      return;
    }
    ws.onopen = () => {
      opened = true;
      finish("OPENED");
      try {
        ws.close();
      } catch {}
    };
    ws.onerror = (ev: any) => {
      if (!opened) detail = ev?.message ? ` (${ev.message})` : "";
    };
    ws.onclose = (ev: any) => {
      if (!opened) finish(`FAILED, never opened${detail} [code ${ev?.code}]`);
    };
  });
}

export async function runDiagnostics(ip: string, deps: DiagDeps = {}): Promise<string[]> {
  const WS = deps.WS ?? WebSocket;
  const fetchFn = deps.fetchFn ?? fetch.bind(globalThis);
  const timeoutMs = deps.timeoutMs ?? 6000;
  const plainPort = deps.plainPort ?? 3000;
  const securePort = deps.securePort ?? 3001;
  const out: string[] = [];

  out.push(`App origin: ${deps.origin ?? (typeof location !== "undefined" ? location.origin : "?")}`);
  const ua = deps.userAgent ?? (typeof navigator !== "undefined" ? navigator.userAgent : "");
  const m = ua.match(/Android [\d.]+|Chrome\/[\d.]+/g);
  out.push(`WebView: ${m ? m.join(", ") : ua.slice(0, 60)}`);
  out.push(`Sockets via: ${deps.via ?? "browser"}`);

  try {
    const ctl = new AbortController();
    const t = setTimeout(() => ctl.abort(), timeoutMs);
    const r = await fetchFn(`http://${ip}:${plainPort}/`, { mode: "no-cors", signal: ctl.signal });
    clearTimeout(t);
    out.push(`1. HTTP to TV: OK (${r.type})`);
  } catch (e: any) {
    out.push(`1. HTTP to TV: FAILED (${e?.name ?? "Error"}: ${e?.message ?? e})`);
  }

  const plain = await probeSocket(WS, `ws://${ip}:${plainPort}`, timeoutMs);
  out.push(`2. Plain socket (port ${plainPort}): ${plain}`);
  const secure = await probeSocket(WS, `wss://${ip}:${securePort}`, timeoutMs);
  out.push(`3. Secure socket (port ${securePort}): ${secure}`);

  if (secure === "OPENED") out.push("Verdict: secure connection works. The app will use it.");
  else if (plain === "OPENED") out.push("Verdict: only the plain port opens. Newer TVs refuse to pair on it, so this may not be enough.");
  else out.push("Verdict: neither port opened. Check the TV is on, on the same WiFi, and LG Connect Apps is enabled.");
  return out;
}
