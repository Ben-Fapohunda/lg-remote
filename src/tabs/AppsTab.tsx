import { useEffect, useState } from "react";
import { buzz } from "../components";
import type { Tv } from "../tv/useTv";
import type { AppInfo } from "../tv/webos";

export function AppsTab({ tv, connected }: { tv: Tv; connected: boolean }) {
  const [apps, setApps] = useState<AppInfo[] | null>(null);
  const [err, setErr] = useState("");

  useEffect(() => {
    if (!connected) return;
    let live = true;
    setErr("");
    tv.listApps()
      .then((a) => live && setApps(a))
      .catch((e) => live && setErr(e.message));
    return () => {
      live = false;
    };
  }, [tv, connected]);

  if (!connected) return <p className="hint">Waiting for the TV…</p>;
  if (err) return <p className="hint">Could not load apps: {err}</p>;
  if (!apps) return <p className="hint">Loading apps…</p>;

  return (
    <div className="row c3">
      {apps.map((a) => (
        <button
          key={a.id}
          className="k app"
          onClick={() => {
            buzz();
            tv.launchApp(a.id);
          }}
        >
          {a.title}
        </button>
      ))}
    </div>
  );
}
