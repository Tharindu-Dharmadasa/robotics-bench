import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { exportUnoGlb } from "../src/tools/uno/exportUno.ts";

const repoRoot = fileURLToPath(new URL("../", import.meta.url));
const outPath = path.join(repoRoot, "public", "models", "arduino_uno.glb");

const bytes = await exportUnoGlb();
fs.mkdirSync(path.dirname(outPath), { recursive: true });
fs.writeFileSync(outPath, bytes);
console.log(`Wrote ${bytes.byteLength} bytes to ${outPath}`);
