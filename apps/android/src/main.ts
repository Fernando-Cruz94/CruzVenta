import { App } from "@capacitor/app";
import { SystemBars, SystemBarsStyle } from "@capacitor/core";
import { start } from "@cruzventa/ui";
import { backups, openDatabase } from "./driver.ts";
import { files } from "./files.ts";

declare const __VERSION__: string;

start({
  version: __VERSION__,
  canTakePhoto: true,
  openDatabase,
  openTries: 4,
  backups,
  files,
  onTheme: (dark) => void SystemBars.setStyle({ style: dark ? SystemBarsStyle.Dark : SystemBarsStyle.Light }),
  onBack: (handler) => {
    void App.addListener("backButton", () => { if (!handler()) void App.minimizeApp(); });
  },
});
