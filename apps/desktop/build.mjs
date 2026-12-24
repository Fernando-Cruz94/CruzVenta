import { build } from "esbuild";

const options = { bundle: true, platform: "node", target: "node24", format: "cjs", external: ["electron", "node:sqlite"], absWorkingDir: import.meta.dirname };
await Promise.all([
  build({ ...options, entryPoints: ["src/main.ts"], outfile: "dist/main.cjs" }),
  build({ ...options, entryPoints: ["src/preload.ts"], outfile: "dist/preload.cjs" }),
  build({ ...options, entryPoints: ["../../packages/db/src/backup-worker.ts"], outfile: "dist/backup-worker.cjs" }),
]);
