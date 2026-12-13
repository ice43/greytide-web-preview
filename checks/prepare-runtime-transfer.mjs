import { createHash } from "node:crypto";
import { mkdir, open, readdir, writeFile } from "node:fs/promises";
import path from "node:path";

const [build, output, version] = process.argv.slice(2);
if (!build || !output || !/^preview-[0-9a-f]{12}$/.test(version ?? "")) {
  throw new Error("Expected the Unity Build directory, output directory, and runtime version.");
}
const suffixes = ["data.unityweb", "framework.js.unityweb", "wasm.unityweb"];
const loaders = (await readdir(build)).filter(name => /^[a-z0-9_-]+\.loader\.js$/.test(name));
if (loaders.length !== 1) throw new Error("Expected one Unity loader.");
const stem = loaders[0].slice(0, -".loader.js".length);
const chunkBytes = 8 * 1024 * 1024;
const files = [];
const partRoot = path.join(output, "parts");
await mkdir(partRoot, { recursive: true });

for (const suffix of suffixes) {
  const name = stem + "." + suffix;
  const input = await open(path.join(build, name), "r");
  try {
    const { size } = await input.stat();
    if (!size) throw new Error("Empty Unity runtime file: " + name);
    const hash = createHash("sha256");
    const parts = [];
    const buffer = Buffer.allocUnsafe(Math.min(size, chunkBytes));
    for (let offset = 0; offset < size; offset += chunkBytes) {
      const length = Math.min(chunkBytes, size - offset);
      let count = 0;
      while (count < length) {
        const { bytesRead } = await input.read(buffer, count, length - count, offset + count);
        if (!bytesRead) throw new Error("Unity runtime changed while splitting " + name);
        count += bytesRead;
      }
      const chunk = buffer.subarray(0, length);
      const part = name + "." + String(parts.length).padStart(3, "0") + ".bin";
      hash.update(chunk);
      parts.push({ name: part, offset, bytes: length, sha256: createHash("sha256").update(chunk).digest("hex") });
      await writeFile(path.join(partRoot, part), chunk, { flag: "wx" });
    }
    files.push({ name, bytes: size, sha256: hash.digest("hex"), parts });
  } finally {
    await input.close();
  }
}
await writeFile(path.join(output, "transfer.json"), JSON.stringify({ version, files }, null, 2) + "\n", { flag: "wx" });
console.log(JSON.stringify({ version, files: files.length, parts: files.reduce((sum, file) => sum + file.parts.length, 0) }));
