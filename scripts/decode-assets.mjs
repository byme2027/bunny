#!/usr/bin/env node
/**
 * GitHub receives images as ASCII. This restores them under public/ before Vite
 * copies static files, so a clone builds the same menu portrait and icons.
 */
import { mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const encoded = join(root, "encoded");

async function walk(dir) {
  let entries;
  try {
    entries = await readdir(dir, { withFileTypes: true });
  } catch {
    return [];
  }
  const out = [];
  for (const entry of entries) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) out.push(...(await walk(path)));
    else if (entry.name.endsWith(".b64")) out.push(path);
  }
  return out;
}

const files = await walk(encoded);
if (files.length === 0) {
  console.log("[assets] no encoded files");
  process.exit(0);
}

for (const file of files) {
  const rel = relative(encoded, file).replace(/\.b64$/, "");
  const dest = join(root, "public", rel);
  await mkdir(dirname(dest), { recursive: true });
  const b64 = (await readFile(file, "utf8")).replace(/\s+/g, "");
  await writeFile(dest, Buffer.from(b64, "base64"));
  console.log("[assets] decoded", rel);
}
