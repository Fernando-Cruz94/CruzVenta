import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App.tsx";
import type { Platform } from "./platform.ts";
import "./tokens.css";
import "./app.css";

export type { Files, Platform, SharedFile } from "./platform.ts";

export function start(platform: Platform): void {
  createRoot(document.getElementById("root")!).render(<StrictMode><App platform={platform} /></StrictMode>);
}
