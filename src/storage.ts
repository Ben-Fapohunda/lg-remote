/** Tiny wrapper over localStorage (persists in the Android WebView). */
const get = (k: string) => {
  try {
    return localStorage.getItem(k);
  } catch {
    return null;
  }
};
const set = (k: string, v: string) => {
  try {
    localStorage.setItem(k, v);
  } catch {}
};
const del = (k: string) => {
  try {
    localStorage.removeItem(k);
  } catch {}
};

export interface Settings {
  ip: string;
  mac: string;
  sens: number;
}

export const loadSettings = (): Settings => ({
  ip: get("lg.ip") ?? "",
  mac: get("lg.mac") ?? "",
  sens: Number(get("lg.sens") ?? 1.8) || 1.8,
});

export const saveSettings = (s: Settings) => {
  set("lg.ip", s.ip.trim());
  set("lg.mac", s.mac.trim());
  set("lg.sens", String(s.sens));
};

export const loadKey = (ip: string) => get(`lg.key.${ip}`);
export const saveKey = (ip: string, key: string) => set(`lg.key.${ip}`, key);
export const forgetKey = (ip: string) => del(`lg.key.${ip}`);

export type Mode = "wss" | "ws";
export const loadMode = (ip: string): Mode | null => {
  const m = get(`lg.mode.${ip}`);
  return m === "wss" || m === "ws" ? m : null;
};
export const saveMode = (ip: string, m: Mode) => set(`lg.mode.${ip}`, m);
export const forgetMode = (ip: string) => del(`lg.mode.${ip}`);

export const isValidIp = (s: string) =>
  /^(25[0-5]|2[0-4]\d|1?\d?\d)(\.(25[0-5]|2[0-4]\d|1?\d?\d)){3}$/.test(s.trim());
export const isValidMac = (s: string) => /^([0-9a-f]{2}[:-]){5}[0-9a-f]{2}$/i.test(s.trim());
