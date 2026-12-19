import type { CapacitorConfig } from "@capacitor/cli";

const config: CapacitorConfig = {
  appId: "com.shadow.lgremote",
  appName: "LG Remote",
  webDir: "dist",
  backgroundColor: "#0f1115",
  server: {
    // Serve the app from http://localhost instead of https://localhost. A secure page is not
    // allowed to open ws:// sockets (mixed content), and the TV only speaks plain ws on :3000.
    androidScheme: "http",
    cleartext: true,
  },
};

export default config;
