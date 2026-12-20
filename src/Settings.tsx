import { useState } from "react";
import { forgetKey, forgetMode, isValidIp, isValidMac, type Settings } from "./storage";
import { isNative } from "./tv/useTv";
import { NativeWebSocket } from "./native/nativeSocket";
import { runDiagnostics } from "./diagnostics";

interface Props {
  initial: Settings;
  firstRun: boolean;
  onSave: (s: Settings) => void;
  onCancel: () => void;
}

export function SettingsScreen({ initial, firstRun, onSave, onCancel }: Props) {
  const [ip, setIp] = useState(initial.ip);
  const [mac, setMac] = useState(initial.mac);
  const [sens, setSens] = useState(initial.sens);
  const [forgot, setForgot] = useState(false);
  const [diag, setDiag] = useState<string[] | null>(null);
  const [testing, setTesting] = useState(false);

  const ipOk = isValidIp(ip);
  const macOk = mac.trim() === "" || isValidMac(mac);

  return (
    <div className="settings">
      <h2>{firstRun ? "Connect to your LG TV" : "Settings"}</h2>
      <p className="hint">
        Phone and TV must be on the same WiFi. On the TV: <b>Settings › Network</b> shows the IP address,{" "}
        <b>Settings › General › About This TV</b> shows the MAC address. Also turn on{" "}
        <b>LG Connect Apps</b> in the network settings.
      </p>

      <label>
        TV IP address
        <input value={ip} onChange={(e) => setIp(e.target.value)} inputMode="decimal" placeholder="192.168.1.66" autoCapitalize="none" />
      </label>
      {ip && !ipOk && <div className="err">That does not look like an IPv4 address.</div>}

      <label>
        TV MAC address (only needed for "Power on")
        <input value={mac} onChange={(e) => setMac(e.target.value)} placeholder="A8:23:FE:12:34:56" autoCapitalize="characters" />
      </label>
      {!macOk && <div className="err">Use the format AA:BB:CC:DD:EE:FF.</div>}

      <label>
        Trackpad speed: {sens.toFixed(1)}
        <input type="range" min="0.8" max="4" step="0.1" value={sens} onChange={(e) => setSens(Number(e.target.value))} />
      </label>

      <div className="row c2" style={{ marginTop: 16 }}>
        {!firstRun && (
          <button className="k" onClick={onCancel}>
            Cancel
          </button>
        )}
        <button
          className="k red"
          disabled={!ipOk || !macOk}
          style={{ gridColumn: firstRun ? "1 / -1" : undefined, opacity: ipOk && macOk ? 1 : 0.4 }}
          onClick={() => onSave({ ip: ip.trim(), mac: mac.trim(), sens })}
        >
          {firstRun ? "Connect" : "Save"}
        </button>
      </div>

      <button
        className="k"
        style={{ width: "100%", marginTop: 12, opacity: ipOk ? 1 : 0.4 }}
        disabled={!ipOk || testing}
        onClick={async () => {
          setTesting(true);
          setDiag(["Testing…"]);
          const native = isNative();
          setDiag(
            await runDiagnostics(ip.trim(), {
              WS: native ? (NativeWebSocket as unknown as typeof WebSocket) : WebSocket,
              via: native ? "native (Android)" : "browser",
            }),
          );
          setTesting(false);
        }}
      >
        {testing ? "Testing…" : "Test connection"}
      </button>
      {diag && <pre className="diag">{diag.join("\n")}</pre>}

      {!firstRun && initial.ip && (
        <button
          className="k"
          style={{ width: "100%", marginTop: 12 }}
          onClick={() => {
            forgetKey(initial.ip);
            forgetMode(initial.ip);
            setForgot(true);
          }}
        >
          {forgot ? "Pairing forgotten. Save to pair again" : "Forget pairing with this TV"}
        </button>
      )}
      <p className="hint" style={{ marginTop: 20 }}>
        Build 4 · native secure sockets
      </p>
    </div>
  );
}
