import { useCallback, useState } from "react";
import { loadSettings, saveSettings, type Settings } from "./storage";
import { useTv } from "./tv/useTv";
import { RemoteTab } from "./tabs/RemoteTab";
import { PadTab } from "./tabs/PadTab";
import { KeysTab } from "./tabs/KeysTab";
import { AppsTab } from "./tabs/AppsTab";
import { SettingsScreen } from "./Settings";
import { Wol } from "./native/wol";
import { isValidMac } from "./storage";

type Tab = "remote" | "pad" | "keys" | "apps";
const TABS: [Tab, string][] = [
  ["remote", "Remote"],
  ["pad", "Pad"],
  ["keys", "Keys"],
  ["apps", "Apps"],
];

export function App() {
  const [settings, setSettings] = useState<Settings>(loadSettings);
  const [editing, setEditing] = useState(false);
  const [tab, setTab] = useState<Tab>("remote");
  const [toast, setToast] = useState("");

  const { tv, state, msg, reconnect } = useTv(settings.ip || null);

  const notify = useCallback((m: string) => {
    setToast(m);
    setTimeout(() => setToast(""), 2500);
  }, []);

  const powerOn = useCallback(async () => {
    if (!isValidMac(settings.mac)) {
      notify("Add the TV's MAC address in Settings first");
      return;
    }
    try {
      await Wol.send({ mac: settings.mac, ip: settings.ip });
      notify("Wake signal sent. The TV can take ~10 s");
    } catch {
      notify("Wake-on-LAN is only available in the installed app");
    }
  }, [settings]);

  if (!settings.ip || editing) {
    return (
      <SettingsScreen
        initial={settings}
        firstRun={!settings.ip}
        onCancel={() => setEditing(false)}
        onSave={(s) => {
          saveSettings(s);
          setSettings(s);
          setEditing(false);
        }}
      />
    );
  }

  const label =
    state === "connected" ? "connected" : state === "pairing" ? msg || "Press Allow on your TV…" : state === "error" ? msg || "Disconnected" : msg || "connecting…";

  return (
    <div id="app">
      <header>
        <strong>LG Remote</strong>
        <span className="right">
          <button className={`status ${state}`} onClick={reconnect} title="Tap to reconnect">
            {label}
          </button>
          <button className="gear" onClick={() => setEditing(true)} aria-label="Settings">
            ⚙
          </button>
        </span>
      </header>

      <nav>
        {TABS.map(([id, name]) => (
          <button key={id} className={tab === id ? "on" : ""} onClick={() => setTab(id)}>
            {name}
          </button>
        ))}
      </nav>

      <main>
        {tab === "remote" && <RemoteTab tv={tv} onPowerOn={powerOn} />}
        {tab === "pad" && <PadTab tv={tv} sens={settings.sens} />}
        {tab === "keys" && <KeysTab tv={tv} />}
        {tab === "apps" && <AppsTab tv={tv} connected={state === "connected"} />}
      </main>

      {toast && <div className="toast">{toast}</div>}
    </div>
  );
}
