import { registerPlugin } from "@capacitor/core";
import type { Files, SharedFile } from "@cruzventa/ui";

/** The part written in Java. `put` keeps the file in the app's own folder, so the other calls carry only its name. */
interface SharedFiles {
  put(options: { name: string; data: string }): Promise<void>;
  share(options: { name: string; type: string }): Promise<void>;
  save(options: { name: string; type: string }): Promise<{ done: boolean }>;
}
const plugin = registerPlugin<SharedFiles>("SharedFiles");

function toBase64(data: Uint8Array): string {
  let text = "";
  // In pieces, because a function cannot take that many arguments at once.
  for (let at = 0; at < data.length; at += 8192) text += String.fromCharCode(...data.subarray(at, at + 8192));
  return btoa(text);
}
async function put({ name, type, data }: SharedFile) {
  await plugin.put({ name, data: toBase64(data) });
  return { name, type };
}

export const files: Files = {
  share: async (file) => plugin.share(await put(file)),
  save: async (file) => (await plugin.save(await put(file))).done,
};
