import type { CapacitorConfig } from "@capacitor/cli";

const serverUrl = process.env.CAPACITOR_SERVER_URL?.trim();

const config: CapacitorConfig = {
  appId: "com.family.smashfam",
  appName: "SmashClub",
  webDir: "capacitor-web",
  backgroundColor: "#090f1a",
  android: {
    allowMixedContent: true,
    backgroundColor: "#090f1a",
  },
  server: {
    ...(serverUrl ? { url: serverUrl } : {}),
    cleartext: true,
    allowNavigation: ["*"],
    errorPath: "index.html",
  },
};

export default config;
