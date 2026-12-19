import { registerPlugin } from "@capacitor/core";

interface WolPlugin {
  send(opts: { mac: string; ip?: string }): Promise<void>;
}

/** Native Wake-on-LAN (UDP broadcast) - a WebView cannot send UDP itself. */
export const Wol = registerPlugin<WolPlugin>("Wol");
