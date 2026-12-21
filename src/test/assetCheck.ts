import fs from "node:fs";
import path from "node:path";

export type AssetIssueCode =
  | "NO_ASSETS_MD"
  | "BAD_TABLE"
  | "DUPLICATE_ROW"
  | "BAD_FILE_NAME"
  | "NO_ROW"
  | "MISSING_FILE"
  | "STATUS_MISMATCH"
  | "BAD_GLB"
  | "UNSUPPORTED_IMAGE"
  | "BAD_LICENSE"
  | "NO_ATTRIBUTION"
  | "DOC_MISMATCH"
  | "SIZE_OVER_BUDGET"
  | "TRIANGLES_OVER_BUDGET"
  | "TEXTURE_OVER_BUDGET"
  | "TOTAL_OVER_BUDGET"
  | "BAD_MODEL_URL"
  | "MODEL_URL_UNRESOLVED";

export type AssetIssue = {
  code: AssetIssueCode;
  subject: string;
  message: string;
};

interface AssetRow {
  defId: string;
  file: string;
  status: string;
  license: string;
  attribution: string;
  source: string;
  triangles: number | null;
  bytes: number | null;
  texturePx: number | null;
  budgetBytes: number | null;
  budgetTriangles: number | null;
  budgetTexturePx: number | null;
  notes: string;
}

const REQUIRED_HEADERS = [
  "defId",
  "file",
  "status",
  "license",
  "attribution",
  "source",
  "triangles",
  "bytes",
  "texturePx",
  "budgetBytes",
  "budgetTriangles",
  "budgetTexturePx",
  "notes",
] as const;

const DEF_ID_REGEX = /^[a-zA-Z0-9_-]+$/;
const FILE_NAME_REGEX = /^[a-zA-Z0-9_.-]+\.glb$/;
const LICENSE_REGEX = /^(CC0-1\.0|CC-BY-3\.0|CC-BY-4\.0|project-owned)$/;
const MODEL_URL_REGEX = /^\/models\/[a-zA-Z0-9_.-]+\.glb$/;
const DEFAULT_MAX_TOTAL_BYTES = 8 * 1024 * 1024;
const PNG_SIG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

function splitMarkdownRow(line: string): string[] {
  let trimmed = line.trim();
  if (trimmed.startsWith("|")) {
    trimmed = trimmed.slice(1);
  }
  if (trimmed.endsWith("|")) {
    trimmed = trimmed.slice(0, -1);
  }
  return trimmed.split("|").map((cell) => cell.trim());
}

function isSeparatorRow(cells: string[]): boolean {
  return (
    cells.length > 0 &&
    cells.every((c) => /^:?-{3,}:?$/.test(c))
  );
}

function parseOptionalInt(raw: string): number | null {
  if (raw === "") return null;
  if (!/^\d+$/.test(raw)) return null;
  const n = Number(raw);
  return Number.isSafeInteger(n) ? n : null;
}

export function parseAssetsMd(text: string): { rows: AssetRow[]; issues: AssetIssue[] } {
  const issues: AssetIssue[] = [];
  const rows: AssetRow[] = [];
  const lines = text.split(/\r?\n/);

  // Find the first markdown table block
  let startIdx = -1;
  for (let i = 0; i < lines.length; i++) {
    const trimmed = lines[i].trim();
    if (trimmed.startsWith("|") && trimmed.includes("|", 1)) {
      startIdx = i;
      break;
    }
  }

  if (startIdx === -1) {
    issues.push({
      code: "BAD_TABLE",
      subject: "ASSETS.md",
      message: "No markdown table found in ASSETS.md.",
    });
    return { rows, issues };
  }

  const tableLines: string[] = [];
  for (let i = startIdx; i < lines.length; i++) {
    const trimmed = lines[i].trim();
    if (!trimmed.startsWith("|")) break;
    tableLines.push(trimmed);
  }

  if (tableLines.length < 2) {
    issues.push({
      code: "BAD_TABLE",
      subject: "ASSETS.md",
      message: "Markdown table must include header and separator rows.",
    });
    return { rows, issues };
  }

  const headers = splitMarkdownRow(tableLines[0]);
  const separatorCells = splitMarkdownRow(tableLines[1]);
  if (!isSeparatorRow(separatorCells)) {
    issues.push({
      code: "BAD_TABLE",
      subject: "ASSETS.md",
      message: "Second row of markdown table must be a separator row.",
    });
    return { rows, issues };
  }

  const headerIndex = new Map<string, number>();
  headers.forEach((h, idx) => {
    if (!headerIndex.has(h)) {
      headerIndex.set(h, idx);
    }
  });

  for (const req of REQUIRED_HEADERS) {
    if (!headerIndex.has(req)) {
      issues.push({
        code: "BAD_TABLE",
        subject: req,
        message: `Missing required column header "${req}".`,
      });
    }
  }

  if (issues.length > 0) {
    return { rows, issues };
  }

  const seenDefIds = new Set<string>();
  const getCell = (cells: string[], col: string): string => {
    const idx = headerIndex.get(col);
    if (idx === undefined || idx >= cells.length) return "";
    return cells[idx] ?? "";
  };

  for (let i = 2; i < tableLines.length; i++) {
    const cells = splitMarkdownRow(tableLines[i]);
    if (cells.length !== headers.length) {
      issues.push({
        code: "BAD_TABLE",
        subject: `row:${i + 1}`,
        message: `Row ${i + 1} has ${cells.length} cells; expected ${headers.length}.`,
      });
      continue;
    }

    const defId = getCell(cells, "defId");
    const file = getCell(cells, "file");
    const status = getCell(cells, "status");

    if (!DEF_ID_REGEX.test(defId)) {
      issues.push({
        code: "BAD_FILE_NAME",
        subject: defId || `row:${i + 1}`,
        message: `Invalid defId "${defId}".`,
      });
    }

    if (!FILE_NAME_REGEX.test(file) || file.includes("..")) {
      issues.push({
        code: "BAD_FILE_NAME",
        subject: file || defId,
        message: `Invalid file name "${file}".`,
      });
    }

    if (defId && seenDefIds.has(defId)) {
      issues.push({
        code: "DUPLICATE_ROW",
        subject: defId,
        message: `Duplicate defId "${defId}" in ASSETS.md.`,
      });
    }
    if (defId) {
      seenDefIds.add(defId);
    }

    rows.push({
      defId,
      file,
      status,
      license: getCell(cells, "license"),
      attribution: getCell(cells, "attribution"),
      source: getCell(cells, "source"),
      triangles: parseOptionalInt(getCell(cells, "triangles")),
      bytes: parseOptionalInt(getCell(cells, "bytes")),
      texturePx: parseOptionalInt(getCell(cells, "texturePx")),
      budgetBytes: parseOptionalInt(getCell(cells, "budgetBytes")),
      budgetTriangles: parseOptionalInt(getCell(cells, "budgetTriangles")),
      budgetTexturePx: parseOptionalInt(getCell(cells, "budgetTexturePx")),
      notes: getCell(cells, "notes"),
    });
  }

  return { rows, issues };
}

interface GltfJson {
  meshes?: Array<{
    primitives?: Array<{
      mode?: number;
      indices?: number;
      attributes?: Record<string, number>;
    }>;
  }>;
  accessors?: Array<{
    count?: number;
  }>;
  images?: Array<{
    mimeType?: string;
    bufferView?: number;
  }>;
  bufferViews?: Array<{
    byteOffset?: number;
    byteLength?: number;
  }>;
}

export function readGlbStats(
  bytes: Uint8Array
):
  | { ok: true; triangles: number; maxTexturePx: number; imageCount: number; issues: AssetIssue[] }
  | { ok: false; issues: AssetIssue[] } {
  const issues: AssetIssue[] = [];

  if (bytes.byteLength < 20) {
    return {
      ok: false,
      issues: [{ code: "BAD_GLB", subject: "glb", message: "GLB buffer too short." }],
    };
  }

  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const magic = view.getUint32(0, true);
  const version = view.getUint32(4, true);
  const totalLength = view.getUint32(8, true);

  if (magic !== 0x46546c67 || version !== 2 || totalLength > bytes.byteLength || totalLength < 20) {
    return {
      ok: false,
      issues: [{ code: "BAD_GLB", subject: "glb", message: "Invalid GLB v2 header." }],
    };
  }

  let offset = 12;
  let jsonChunkBytes: Uint8Array | null = null;
  let binChunkBytes: Uint8Array | null = null;

  while (offset + 8 <= totalLength) {
    const chunkLength = view.getUint32(offset, true);
    const chunkType = view.getUint32(offset + 4, true);
    const dataStart = offset + 8;
    const dataEnd = dataStart + chunkLength;
    if (dataEnd > totalLength) {
      return {
        ok: false,
        issues: [{ code: "BAD_GLB", subject: "glb", message: "GLB chunk exceeds total length." }],
      };
    }

    if (chunkType === 0x4e4f534a && jsonChunkBytes === null) {
      jsonChunkBytes = bytes.subarray(dataStart, dataEnd);
    } else if (chunkType === 0x004e4942 && binChunkBytes === null) {
      binChunkBytes = bytes.subarray(dataStart, dataEnd);
    }

    offset = dataEnd;
  }

  if (!jsonChunkBytes) {
    return {
      ok: false,
      issues: [{ code: "BAD_GLB", subject: "glb", message: "Missing JSON chunk in GLB." }],
    };
  }

  let gltf: GltfJson;
  try {
    const jsonText = new TextDecoder().decode(jsonChunkBytes);
    gltf = JSON.parse(jsonText) as GltfJson;
  } catch {
    return {
      ok: false,
      issues: [{ code: "BAD_GLB", subject: "glb", message: "Malformed JSON chunk in GLB." }],
    };
  }

  const accessors = Array.isArray(gltf.accessors) ? gltf.accessors : [];
  const meshes = Array.isArray(gltf.meshes) ? gltf.meshes : [];
  let triangles = 0;

  for (const mesh of meshes) {
    const primitives = Array.isArray(mesh.primitives) ? mesh.primitives : [];
    for (const prim of primitives) {
      const mode = typeof prim.mode === "number" ? prim.mode : 4;
      let n = 0;
      if (typeof prim.indices === "number") {
        n = accessors[prim.indices]?.count ?? 0;
      } else if (prim.attributes && typeof prim.attributes.POSITION === "number") {
        n = accessors[prim.attributes.POSITION]?.count ?? 0;
      }

      if (mode === 4) {
        triangles += Math.floor(n / 3);
      } else if (mode === 5 || mode === 6) {
        triangles += Math.max(n - 2, 0);
      }
      // modes 0-3 count 0
    }
  }

  const images = Array.isArray(gltf.images) ? gltf.images : [];
  const bufferViews = Array.isArray(gltf.bufferViews) ? gltf.bufferViews : [];
  let maxTexturePx = 0;
  let imageCount = 0;

  for (let i = 0; i < images.length; i++) {
    const img = images[i];
    if (img.mimeType !== "image/png" || typeof img.bufferView !== "number") {
      issues.push({
        code: "UNSUPPORTED_IMAGE",
        subject: `image:${i}`,
        message: `Image ${i} must be bufferView-based image/png (got ${String(img.mimeType)}).`,
      });
      continue;
    }

    const bv = bufferViews[img.bufferView];
    if (!bv || !binChunkBytes) {
      issues.push({
        code: "UNSUPPORTED_IMAGE",
        subject: `image:${i}`,
        message: `Image ${i} bufferView ${img.bufferView} is missing or out of bounds.`,
      });
      continue;
    }

    const bvOffset = bv.byteOffset ?? 0;
    const bvLength = bv.byteLength ?? 0;
    if (bvOffset < 0 || bvLength < 24 || bvOffset + bvLength > binChunkBytes.byteLength) {
      issues.push({
        code: "UNSUPPORTED_IMAGE",
        subject: `image:${i}`,
        message: `Image ${i} byte range is invalid or too short for PNG IHDR.`,
      });
      continue;
    }

    const imgBytes = binChunkBytes.subarray(bvOffset, bvOffset + bvLength);
    const hasSig = PNG_SIG.every((b, idx) => imgBytes[idx] === b);
    const isIhdr =
      imgBytes[12] === 0x49 &&
      imgBytes[13] === 0x48 &&
      imgBytes[14] === 0x44 &&
      imgBytes[15] === 0x52;

    if (!hasSig || !isIhdr) {
      issues.push({
        code: "UNSUPPORTED_IMAGE",
        subject: `image:${i}`,
        message: `Image ${i} does not have a valid PNG signature and IHDR chunk.`,
      });
      continue;
    }

    const imgView = new DataView(imgBytes.buffer, imgBytes.byteOffset, imgBytes.byteLength);
    const width = imgView.getUint32(16, false);
    const height = imgView.getUint32(20, false);
    maxTexturePx = Math.max(maxTexturePx, width, height);
    imageCount += 1;
  }

  return {
    ok: true,
    triangles,
    maxTexturePx,
    imageCount,
    issues,
  };
}

export function checkAssets(
  rootDir: string,
  options?: { maxTotalBytes?: number }
): AssetIssue[] {
  const maxTotalBytes = options?.maxTotalBytes ?? DEFAULT_MAX_TOTAL_BYTES;
  const modelsDir = path.join(rootDir, "public", "models");
  const assetsMdPath = path.join(modelsDir, "ASSETS.md");

  if (!fs.existsSync(assetsMdPath)) {
    return [
      {
        code: "NO_ASSETS_MD",
        subject: "public/models/ASSETS.md",
        message: "Missing public/models/ASSETS.md.",
      },
    ];
  }

  const mdText = fs.readFileSync(assetsMdPath, "utf8");
  const parsed = parseAssetsMd(mdText);
  const issues: AssetIssue[] = [...parsed.issues];

  const diskGlbFiles = new Set<string>();
  let totalBytes = 0;

  if (fs.existsSync(modelsDir)) {
    for (const entry of fs.readdirSync(modelsDir, { withFileTypes: true })) {
      if (entry.isFile() && entry.name.toLowerCase().endsWith(".glb")) {
        diskGlbFiles.add(entry.name);
        const stat = fs.statSync(path.join(modelsDir, entry.name));
        totalBytes += stat.size;
      }
    }
  }

  const rowFiles = new Set(parsed.rows.map((r) => r.file));
  for (const fileName of diskGlbFiles) {
    if (!rowFiles.has(fileName)) {
      issues.push({
        code: "NO_ROW",
        subject: fileName,
        message: `GLB file "${fileName}" in public/models/ has no row in ASSETS.md.`,
      });
    }
  }

  if (totalBytes > maxTotalBytes) {
    issues.push({
      code: "TOTAL_OVER_BUDGET",
      subject: "public/models",
      message: `Total GLB bytes (${totalBytes}) exceeds maxTotalBytes (${maxTotalBytes}).`,
    });
  }

  for (const row of parsed.rows) {
    if (!FILE_NAME_REGEX.test(row.file) || row.file.includes("..")) {
      continue;
    }

    const filePath = path.join(modelsDir, row.file);
    const fileExists = fs.existsSync(filePath);

    if (row.status === "planned") {
      if (fileExists) {
        issues.push({
          code: "STATUS_MISMATCH",
          subject: row.defId,
          message: `Planned row "${row.defId}" already has file "${row.file}" on disk.`,
        });
      }
      continue;
    }

    if (row.status !== "present") {
      issues.push({
        code: "STATUS_MISMATCH",
        subject: row.defId,
        message: `Row "${row.defId}" has invalid status "${row.status}".`,
      });
      continue;
    }

    if (!fileExists) {
      issues.push({
        code: "MISSING_FILE",
        subject: row.defId,
        message: `Present row "${row.defId}" is missing file "${row.file}".`,
      });
      continue;
    }

    if (!LICENSE_REGEX.test(row.license)) {
      issues.push({
        code: "BAD_LICENSE",
        subject: row.defId,
        message: `Row "${row.defId}" has disallowed license "${row.license}".`,
      });
    } else if (row.license.startsWith("CC-BY-")) {
      if (row.attribution.trim() === "" || !row.source.startsWith("https://")) {
        issues.push({
          code: "NO_ATTRIBUTION",
          subject: row.defId,
          message: `CC-BY row "${row.defId}" requires non-empty attribution and https:// source.`,
        });
      }
    }

    const fileBytes = fs.readFileSync(filePath);
    const glbStats = readGlbStats(fileBytes);
    issues.push(...glbStats.issues);

    if (!glbStats.ok) {
      continue;
    }

    if (
      row.triangles !== glbStats.triangles ||
      row.bytes !== fileBytes.byteLength ||
      row.texturePx !== glbStats.maxTexturePx
    ) {
      issues.push({
        code: "DOC_MISMATCH",
        subject: row.defId,
        message: `ASSETS.md stats for "${row.defId}" do not match measured GLB values.`,
      });
    }

    if (row.budgetBytes === null || fileBytes.byteLength > row.budgetBytes) {
      issues.push({
        code: "SIZE_OVER_BUDGET",
        subject: row.defId,
        message: `File "${row.file}" (${fileBytes.byteLength} B) exceeds budgetBytes (${row.budgetBytes}).`,
      });
    }

    if (row.budgetTriangles === null || glbStats.triangles > row.budgetTriangles) {
      issues.push({
        code: "TRIANGLES_OVER_BUDGET",
        subject: row.defId,
        message: `Model "${row.file}" (${glbStats.triangles} tris) exceeds budgetTriangles (${row.budgetTriangles}).`,
      });
    }

    if (row.budgetTexturePx === null || glbStats.maxTexturePx > row.budgetTexturePx) {
      issues.push({
        code: "TEXTURE_OVER_BUDGET",
        subject: row.defId,
        message: `Model "${row.file}" (${glbStats.maxTexturePx} px) exceeds budgetTexturePx (${row.budgetTexturePx}).`,
      });
    }
  }

  return issues;
}

export function checkModelUrl(rootDir: string, modelUrl: string): AssetIssue[] {
  if (!MODEL_URL_REGEX.test(modelUrl) || modelUrl.includes("..")) {
    return [
      {
        code: "BAD_MODEL_URL",
        subject: modelUrl,
        message: `Invalid modelUrl "${modelUrl}".`,
      },
    ];
  }

  const fileName = modelUrl.slice("/models/".length);
  const modelsDir = path.join(rootDir, "public", "models");
  const assetsMdPath = path.join(modelsDir, "ASSETS.md");
  const filePath = path.join(modelsDir, fileName);

  if (!fs.existsSync(assetsMdPath) || !fs.existsSync(filePath)) {
    return [
      {
        code: "MODEL_URL_UNRESOLVED",
        subject: modelUrl,
        message: `modelUrl "${modelUrl}" cannot be resolved against ASSETS.md and disk.`,
      },
    ];
  }

  const parsed = parseAssetsMd(fs.readFileSync(assetsMdPath, "utf8"));
  const matchingPresent = parsed.rows.some(
    (r) => r.file === fileName && r.status === "present"
  );

  if (!matchingPresent) {
    return [
      {
        code: "MODEL_URL_UNRESOLVED",
        subject: modelUrl,
        message: `modelUrl "${modelUrl}" has no present row in ASSETS.md.`,
      },
    ];
  }

  return [];
}
