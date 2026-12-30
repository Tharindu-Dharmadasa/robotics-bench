import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import {
  checkAssets,
  checkModelUrl,
  parseAssetsMd,
  readGlbStats,
  type AssetIssue,
} from "@/test/assetCheck";

const tempDirs: string[] = [];

function makeTempRoot(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "assets-"));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir && fs.existsSync(dir)) {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }
});

function makePngBytes(width: number, height: number): Uint8Array {
  // Minimal PNG signature + IHDR chunk (8 + 4 + 4 + 13 + 4 = 33 bytes)
  const buf = new Uint8Array(33);
  const sig = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
  sig.forEach((b, i) => {
    buf[i] = b;
  });
  const view = new DataView(buf.buffer);
  view.setUint32(8, 13, false); // IHDR length
  buf[12] = 0x49; // I
  buf[13] = 0x48; // H
  buf[14] = 0x44; // D
  buf[15] = 0x52; // R
  view.setUint32(16, width, false);
  view.setUint32(20, height, false);
  buf[24] = 8; // bit depth
  buf[25] = 6; // color type RGBA
  return buf;
}

interface SyntheticGlbOptions {
  meshes?: Array<{
    primitives: Array<{
      mode?: number;
      indicesCount?: number;
      positionCount?: number;
    }>;
  }>;
  images?: Array<{
    mimeType: string;
    bytes: Uint8Array;
  }>;
}

function buildSyntheticGlb(opts: SyntheticGlbOptions): Uint8Array {
  const bufferViews: Array<{ buffer: number; byteOffset: number; byteLength: number }> = [];
  const accessors: Array<{
    bufferView: number;
    componentType: number;
    count: number;
    type: string;
  }> = [];
  const binChunks: Uint8Array[] = [];
  let binOffset = 0;

  const appendBytes = (data: Uint8Array): number => {
    const paddedLen = Math.ceil(data.byteLength / 4) * 4;
    const padded = new Uint8Array(paddedLen);
    padded.set(data);
    const bvIndex = bufferViews.length;
    bufferViews.push({
      buffer: 0,
      byteOffset: binOffset,
      byteLength: data.byteLength,
    });
    binChunks.push(padded);
    binOffset += paddedLen;
    return bvIndex;
  };

  // Reserve a dummy 4-byte bufferView for accessors so bufferView indices stay valid
  const dummyBv = appendBytes(new Uint8Array(4));

  const gltfMeshes = (opts.meshes ?? []).map((mesh) => ({
    primitives: mesh.primitives.map((prim) => {
      const attrs: Record<string, number> = {};
      if (prim.positionCount !== undefined) {
        const accIdx = accessors.length;
        accessors.push({
          bufferView: dummyBv,
          componentType: 5126,
          count: prim.positionCount,
          type: "VEC3",
        });
        attrs.POSITION = accIdx;
      }
      let indicesAcc: number | undefined;
      if (prim.indicesCount !== undefined) {
        indicesAcc = accessors.length;
        accessors.push({
          bufferView: dummyBv,
          componentType: 5123,
          count: prim.indicesCount,
          type: "SCALAR",
        });
      }
      const p: Record<string, unknown> = { attributes: attrs };
      if (indicesAcc !== undefined) {
        p.indices = indicesAcc;
      }
      if (prim.mode !== undefined) {
        p.mode = prim.mode;
      }
      return p;
    }),
  }));

  const gltfImages = (opts.images ?? []).map((img) => {
    const bv = appendBytes(img.bytes);
    return {
      bufferView: bv,
      mimeType: img.mimeType,
    };
  });

  const gltfJson: Record<string, unknown> = {
    asset: { version: "2.0" },
    buffers: [{ byteLength: binOffset }],
    bufferViews,
    accessors,
    meshes: gltfMeshes,
  };
  if (gltfImages.length > 0) {
    gltfJson.images = gltfImages;
  }

  const jsonRaw = new TextEncoder().encode(JSON.stringify(gltfJson));
  const jsonPaddedLen = Math.ceil(jsonRaw.byteLength / 4) * 4;
  const jsonChunk = new Uint8Array(jsonPaddedLen);
  jsonChunk.fill(0x20); // space padding for JSON chunk
  jsonChunk.set(jsonRaw);

  const totalLength = 12 + 8 + jsonPaddedLen + 8 + binOffset;
  const out = new Uint8Array(totalLength);
  const view = new DataView(out.buffer);

  // Header
  view.setUint32(0, 0x46546c67, true); // "glTF"
  view.setUint32(4, 2, true); // version 2
  view.setUint32(8, totalLength, true);

  // JSON chunk
  view.setUint32(12, jsonPaddedLen, true);
  view.setUint32(16, 0x4e4f534a, true); // "JSON"
  out.set(jsonChunk, 20);

  // BIN chunk
  const binHeaderOffset = 20 + jsonPaddedLen;
  view.setUint32(binHeaderOffset, binOffset, true);
  view.setUint32(binHeaderOffset + 4, 0x004e4942, true); // "BIN\0"
  let cursor = binHeaderOffset + 8;
  for (const chunk of binChunks) {
    out.set(chunk, cursor);
    cursor += chunk.byteLength;
  }

  return out;
}

function writeAssetsMd(rootDir: string, content: string): void {
  const modelsDir = path.join(rootDir, "public", "models");
  fs.mkdirSync(modelsDir, { recursive: true });
  fs.writeFileSync(path.join(modelsDir, "ASSETS.md"), content, "utf8");
}

function writeGlbFile(rootDir: string, fileName: string, bytes: Uint8Array): void {
  const modelsDir = path.join(rootDir, "public", "models");
  fs.mkdirSync(modelsDir, { recursive: true });
  fs.writeFileSync(path.join(modelsDir, fileName), bytes);
}

function buildValidAssetsMd(
  rowOverrides: Partial<{
    defId: string;
    file: string;
    status: string;
    license: string;
    attribution: string;
    source: string;
    triangles: string;
    bytes: string;
    texturePx: string;
    budgetBytes: string;
    budgetTriangles: string;
    budgetTexturePx: string;
    notes: string;
  }> = {}
): string {
  const r = {
    defId: "test_mod",
    file: "test_mod.glb",
    status: "present",
    license: "CC-BY-4.0",
    attribution: "Author Name",
    source: "https://example.com/model",
    triangles: "2",
    bytes: "0",
    texturePx: "16",
    budgetBytes: "100000",
    budgetTriangles: "100",
    budgetTexturePx: "64",
    notes: "ok",
    ...rowOverrides,
  };
  return [
    "# Assets",
    "",
    "| defId | file | status | license | attribution | source | triangles | bytes | texturePx | budgetBytes | budgetTriangles | budgetTexturePx | notes |",
    "| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |",
    `| ${r.defId} | ${r.file} | ${r.status} | ${r.license} | ${r.attribution} | ${r.source} | ${r.triangles} | ${r.bytes} | ${r.texturePx} | ${r.budgetBytes} | ${r.budgetTriangles} | ${r.budgetTexturePx} | ${r.notes} |`,
    "",
  ].join("\n");
}

function issueCodes(issues: AssetIssue[]): string[] {
  return issues.map((i) => i.code);
}

describe("assetCheck", () => {
  it("p1 parseAssetsMd maps columns by header name and ignores separator and prose", () => {
    const md = [
      "# Intro prose",
      "",
      "Some text before the table.",
      "",
      "| notes | file | defId | status | budgetTexturePx | budgetTriangles | budgetBytes | texturePx | bytes | triangles | source | attribution | license |",
      "| :--- | --- | --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | --- | --- | --- |",
      "| hello | fig-01.glb | arduino_uno | present | 2048 | 12000 | 5242880 | 2048 | 4491236 | 8136 | https://example.com | kakaeka | CC-BY-4.0 |",
      "",
      "Prose after table",
      "",
      "| ignored | second_table |",
      "| --- | --- |",
      "| a | b |",
    ].join("\n");

    const result = parseAssetsMd(md);
    expect(result.issues).toEqual([]);
    expect(result.rows).toHaveLength(1);
    expect(result.rows[0]).toMatchObject({
      defId: "arduino_uno",
      file: "fig-01.glb",
      status: "present",
      license: "CC-BY-4.0",
      attribution: "kakaeka",
      source: "https://example.com",
      triangles: 8136,
      bytes: 4491236,
      texturePx: 2048,
      budgetBytes: 5242880,
      budgetTriangles: 12000,
      budgetTexturePx: 2048,
      notes: "hello",
    });
  });

  it("p2 missing required header yields BAD_TABLE", () => {
    const md = [
      "| defId | file | status | license | attribution | source | triangles | bytes | texturePx | budgetBytes | budgetTriangles | notes |",
      "| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |",
      "| a | a.glb | planned | | | | | | | | | |",
    ].join("\n");
    const result = parseAssetsMd(md);
    expect(issueCodes(result.issues)).toContain("BAD_TABLE");
  });

  it("p3 duplicate defId yields DUPLICATE_ROW", () => {
    const md = [
      "| defId | file | status | license | attribution | source | triangles | bytes | texturePx | budgetBytes | budgetTriangles | budgetTexturePx | notes |",
      "| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |",
      "| dup | a.glb | planned | | | | | | | | | | |",
      "| dup | b.glb | planned | | | | | | | | | | |",
    ].join("\n");
    const result = parseAssetsMd(md);
    expect(issueCodes(result.issues)).toContain("DUPLICATE_ROW");
  });

  it("p4 parses the same table identically with CRLF and LF line endings", () => {
    const lf = [
      "| defId | file | status | license | attribution | source | triangles | bytes | texturePx | budgetBytes | budgetTriangles | budgetTexturePx | notes |",
      "| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |",
      "| arduino_uno | fig-01.glb | present | CC-BY-4.0 | kakaeka | https://example.com | 8136 | 4491236 | 2048 | 5242880 | 12000 | 2048 | ok |",
    ].join("\n");
    const crlf = lf.replace(/\n/g, "\r\n");
    const lfResult = parseAssetsMd(lf);
    const crlfResult = parseAssetsMd(crlf);
    expect(lfResult.issues).toEqual([]);
    expect(lfResult.rows).toHaveLength(1);
    expect(crlfResult.issues).toEqual([]);
    expect(crlfResult.rows).toHaveLength(1);
    for (const row of [lfResult.rows[0], crlfResult.rows[0]]) {
      expect(row).toMatchObject({
        defId: "arduino_uno",
        file: "fig-01.glb",
        triangles: 8136,
        bytes: 4491236,
      });
    }
  });

  it.each([
    ["no table at all", "Just prose with no markdown table.\n"],
    [
      "header only",
      "| defId | file | status | license | attribution | source | triangles | bytes | texturePx | budgetBytes | budgetTriangles | budgetTexturePx | notes |",
    ],
    [
      "invalid separator row",
      [
        "| defId | file | status | license | attribution | source | triangles | bytes | texturePx | budgetBytes | budgetTriangles | budgetTexturePx | notes |",
        "| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | nope |",
      ].join("\n"),
    ],
    [
      "data row with wrong cell count",
      [
        "| defId | file | status | license | attribution | source | triangles | bytes | texturePx | budgetBytes | budgetTriangles | budgetTexturePx | notes |",
        "| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |",
        "| only | three | cells |",
      ].join("\n"),
    ],
  ])("p5 BAD_TABLE for %s with exact issue list", (_label, md) => {
    expect(issueCodes(parseAssetsMd(md).issues)).toEqual(["BAD_TABLE"]);
    const root = makeTempRoot();
    writeAssetsMd(root, md);
    expect(issueCodes(checkAssets(root))).toEqual(["BAD_TABLE"]);
  });

  it("g1 synthetic GLB counts indexed, non-indexed, and mode-1 primitives accurately", () => {
    const glb = buildSyntheticGlb({
      meshes: [
        { primitives: [{ indicesCount: 12 }] }, // 4 tris
        { primitives: [{ positionCount: 9 }, { mode: 1, indicesCount: 4 }] }, // 3 tris + 0 tris
      ],
    });
    const stats = readGlbStats(glb);
    expect(stats.ok).toBe(true);
    if (stats.ok) {
      expect(stats.triangles).toBe(7);
      expect(stats.issues).toEqual([]);
    }
  });

  it("g2 PNG headers 64x32 and 8x8 yield maxTexturePx 64 and imageCount 2", () => {
    const glb = buildSyntheticGlb({
      meshes: [{ primitives: [{ indicesCount: 3 }] }],
      images: [
        { mimeType: "image/png", bytes: makePngBytes(64, 32) },
        { mimeType: "image/png", bytes: makePngBytes(8, 8) },
      ],
    });
    const stats = readGlbStats(glb);
    expect(stats.ok).toBe(true);
    if (stats.ok) {
      expect(stats.maxTexturePx).toBe(64);
      expect(stats.imageCount).toBe(2);
      expect(stats.issues).toEqual([]);
    }
  });

  it("g3 bad magic bytes yield BAD_GLB", () => {
    const bad = new Uint8Array([0x00, 0x01, 0x02, 0x03, 2, 0, 0, 0, 12, 0, 0, 0]);
    const stats = readGlbStats(bad);
    expect(stats.ok).toBe(false);
    expect(issueCodes(stats.issues)).toContain("BAD_GLB");
  });

  it("g4 image mimeType image/webp yields UNSUPPORTED_IMAGE", () => {
    const glb = buildSyntheticGlb({
      meshes: [{ primitives: [{ indicesCount: 3 }] }],
      images: [{ mimeType: "image/webp", bytes: new Uint8Array([0x52, 0x49, 0x46, 0x46]) }],
    });
    const stats = readGlbStats(glb);
    expect(issueCodes(stats.issues)).toContain("UNSUPPORTED_IMAGE");
  });

  it.each([
    [
      "wrong magic",
      (() => {
        const control = buildSyntheticGlb({
          meshes: [{ primitives: [{ indicesCount: 3 }] }],
        });
        const bad = control.slice();
        bad[0] = 0x00;
        return { bad, control };
      })(),
    ],
    [
      "version 1",
      (() => {
        const control = buildSyntheticGlb({
          meshes: [{ primitives: [{ indicesCount: 3 }] }],
        });
        const bad = control.slice();
        new DataView(bad.buffer, bad.byteOffset, bad.byteLength).setUint32(4, 1, true);
        return { bad, control };
      })(),
    ],
    [
      "malformed JSON chunk",
      (() => {
        const control = buildSyntheticGlb({
          meshes: [{ primitives: [{ indicesCount: 3 }] }],
        });
        const bad = control.slice();
        bad[20] = 0x7b;
        bad[21] = 0x62;
        bad[22] = 0x61;
        bad[23] = 0x64;
        return { bad, control };
      })(),
    ],
  ])("g5 readGlbStats BAD_GLB for %s", (_label, { bad, control }) => {
    expect(readGlbStats(control).ok).toBe(true);
    const stats = readGlbStats(bad);
    expect(stats.ok).toBe(false);
    expect(issueCodes(stats.issues)).toEqual(["BAD_GLB"]);
  });

  it.each([
    [5, 5, 3],
    [6, 5, 3],
    [5, 2, 0],
    [5, 1, 0],
  ])(
    "g6 mode %i with %i indices counts %i triangles",
    (mode, indicesCount, expected) => {
      const glb = buildSyntheticGlb({
        meshes: [{ primitives: [{ mode, indicesCount }] }],
      });
      const stats = readGlbStats(glb);
      expect(stats.ok).toBe(true);
      if (stats.ok) {
        expect(stats.triangles).toBe(expected);
        expect(stats.issues).toEqual([]);
      }
    }
  );

  it("g7 indices count wins over POSITION count when both are present", () => {
    const glb = buildSyntheticGlb({
      meshes: [{ primitives: [{ indicesCount: 6, positionCount: 30 }] }],
    });
    const stats = readGlbStats(glb);
    expect(stats.ok).toBe(true);
    if (stats.ok) {
      expect(stats.triangles).toBe(2);
      expect(stats.issues).toEqual([]);
    }
  });

  it.each([
    [
      "wrong PNG signature",
      (() => {
        const control = makePngBytes(16, 16);
        const bad = control.slice();
        bad[0] = 0x00;
        return { bad, control };
      })(),
    ],
    [
      "wrong IHDR chunk type",
      (() => {
        const control = makePngBytes(16, 16);
        const bad = control.slice();
        bad[12] = 0x49;
        bad[13] = 0x44;
        bad[14] = 0x41;
        bad[15] = 0x54;
        return { bad, control };
      })(),
    ],
  ])("g8 image with %s yields UNSUPPORTED_IMAGE", (_label, { bad, control }) => {
    const controlGlb = buildSyntheticGlb({
      meshes: [{ primitives: [{ indicesCount: 3 }] }],
      images: [{ mimeType: "image/png", bytes: control }],
    });
    const controlStats = readGlbStats(controlGlb);
    expect(controlStats.ok).toBe(true);
    expect(issueCodes(controlStats.issues)).toEqual([]);
    const glb = buildSyntheticGlb({
      meshes: [{ primitives: [{ indicesCount: 3 }] }],
      images: [{ mimeType: "image/png", bytes: bad }],
    });
    const stats = readGlbStats(glb);
    expect(issueCodes(stats.issues)).toEqual(["UNSUPPORTED_IMAGE"]);
  });

  it("c1 one valid row + matching file returns []", () => {
    const root = makeTempRoot();
    const glb = buildSyntheticGlb({
      meshes: [{ primitives: [{ indicesCount: 6 }] }],
      images: [{ mimeType: "image/png", bytes: makePngBytes(16, 16) }],
    });
    writeGlbFile(root, "test_mod.glb", glb);
    writeAssetsMd(
      root,
      buildValidAssetsMd({
        triangles: "2",
        bytes: String(glb.byteLength),
        texturePx: "16",
      })
    );
    expect(checkAssets(root)).toEqual([]);
  });

  it("c2 a .glb with no row yields NO_ROW", () => {
    const root = makeTempRoot();
    const glb = buildSyntheticGlb({ meshes: [{ primitives: [{ indicesCount: 3 }] }] });
    writeGlbFile(root, "orphan.glb", glb);
    writeAssetsMd(
      root,
      [
        "| defId | file | status | license | attribution | source | triangles | bytes | texturePx | budgetBytes | budgetTriangles | budgetTexturePx | notes |",
        "| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |",
        "| planned_one | planned_one.glb | planned | | | | | | | | | | |",
      ].join("\n")
    );
    expect(issueCodes(checkAssets(root))).toContain("NO_ROW");
  });

  it("c3 present row with empty license yields BAD_LICENSE", () => {
    const root = makeTempRoot();
    const glb = buildSyntheticGlb({
      meshes: [{ primitives: [{ indicesCount: 6 }] }],
      images: [{ mimeType: "image/png", bytes: makePngBytes(16, 16) }],
    });
    writeGlbFile(root, "test_mod.glb", glb);
    writeAssetsMd(
      root,
      buildValidAssetsMd({
        license: "",
        triangles: "2",
        bytes: String(glb.byteLength),
        texturePx: "16",
      })
    );
    expect(issueCodes(checkAssets(root))).toContain("BAD_LICENSE");
  });

  it.each([
    "CC-BY-NC-4.0",
    "CC-BY-ND-4.0",
    "CC-BY-SA-4.0",
    "royalty free",
    "unknown",
  ])("c4 rejects disallowed license %s with BAD_LICENSE", (badLicense) => {
    const root = makeTempRoot();
    const glb = buildSyntheticGlb({
      meshes: [{ primitives: [{ indicesCount: 6 }] }],
      images: [{ mimeType: "image/png", bytes: makePngBytes(16, 16) }],
    });
    writeGlbFile(root, "test_mod.glb", glb);
    writeAssetsMd(
      root,
      buildValidAssetsMd({
        license: badLicense,
        triangles: "2",
        bytes: String(glb.byteLength),
        texturePx: "16",
      })
    );
    expect(issueCodes(checkAssets(root))).toContain("BAD_LICENSE");
  });

  it("c5 checks attribution and https source for CC-BY-* vs CC0/project-owned", () => {
    const root = makeTempRoot();
    const glb = buildSyntheticGlb({
      meshes: [{ primitives: [{ indicesCount: 6 }] }],
      images: [{ mimeType: "image/png", bytes: makePngBytes(16, 16) }],
    });
    writeGlbFile(root, "test_mod.glb", glb);

    writeAssetsMd(
      root,
      buildValidAssetsMd({
        license: "CC-BY-4.0",
        attribution: "",
        triangles: "2",
        bytes: String(glb.byteLength),
        texturePx: "16",
      })
    );
    expect(issueCodes(checkAssets(root))).toContain("NO_ATTRIBUTION");

    writeAssetsMd(
      root,
      buildValidAssetsMd({
        license: "CC-BY-4.0",
        source: "http://example.com/model",
        triangles: "2",
        bytes: String(glb.byteLength),
        texturePx: "16",
      })
    );
    expect(issueCodes(checkAssets(root))).toContain("NO_ATTRIBUTION");

    writeAssetsMd(
      root,
      buildValidAssetsMd({
        license: "CC0-1.0",
        attribution: "",
        source: "none",
        triangles: "2",
        bytes: String(glb.byteLength),
        texturePx: "16",
      })
    );
    expect(checkAssets(root)).toEqual([]);

    writeAssetsMd(
      root,
      buildValidAssetsMd({
        license: "project-owned",
        attribution: "",
        source: "internal",
        triangles: "2",
        bytes: String(glb.byteLength),
        texturePx: "16",
      })
    );
    expect(checkAssets(root)).toEqual([]);
  });

  it("c6 bytes == budgetBytes passes; budgetBytes = bytes - 1 yields SIZE_OVER_BUDGET", () => {
    const root = makeTempRoot();
    const glb = buildSyntheticGlb({
      meshes: [{ primitives: [{ indicesCount: 6 }] }],
      images: [{ mimeType: "image/png", bytes: makePngBytes(16, 16) }],
    });
    writeGlbFile(root, "test_mod.glb", glb);

    writeAssetsMd(
      root,
      buildValidAssetsMd({
        triangles: "2",
        bytes: String(glb.byteLength),
        texturePx: "16",
        budgetBytes: String(glb.byteLength),
      })
    );
    expect(checkAssets(root)).toEqual([]);

    writeAssetsMd(
      root,
      buildValidAssetsMd({
        triangles: "2",
        bytes: String(glb.byteLength),
        texturePx: "16",
        budgetBytes: String(glb.byteLength - 1),
      })
    );
    expect(issueCodes(checkAssets(root))).toContain("SIZE_OVER_BUDGET");
  });

  it("c7 triangles == budget passes; budget = triangles - 1 yields TRIANGLES_OVER_BUDGET", () => {
    const root = makeTempRoot();
    const glb = buildSyntheticGlb({
      meshes: [{ primitives: [{ indicesCount: 6 }] }],
      images: [{ mimeType: "image/png", bytes: makePngBytes(16, 16) }],
    });
    writeGlbFile(root, "test_mod.glb", glb);

    writeAssetsMd(
      root,
      buildValidAssetsMd({
        triangles: "2",
        bytes: String(glb.byteLength),
        texturePx: "16",
        budgetTriangles: "2",
      })
    );
    expect(checkAssets(root)).toEqual([]);

    writeAssetsMd(
      root,
      buildValidAssetsMd({
        triangles: "2",
        bytes: String(glb.byteLength),
        texturePx: "16",
        budgetTriangles: "1",
      })
    );
    expect(issueCodes(checkAssets(root))).toContain("TRIANGLES_OVER_BUDGET");
  });

  it("c8 texturePx == budget passes; lower budget yields TEXTURE_OVER_BUDGET", () => {
    const root = makeTempRoot();
    const glb = buildSyntheticGlb({
      meshes: [{ primitives: [{ indicesCount: 6 }] }],
      images: [{ mimeType: "image/png", bytes: makePngBytes(16, 16) }],
    });
    writeGlbFile(root, "test_mod.glb", glb);

    writeAssetsMd(
      root,
      buildValidAssetsMd({
        triangles: "2",
        bytes: String(glb.byteLength),
        texturePx: "16",
        budgetTexturePx: "16",
      })
    );
    expect(checkAssets(root)).toEqual([]);

    writeAssetsMd(
      root,
      buildValidAssetsMd({
        triangles: "2",
        bytes: String(glb.byteLength),
        texturePx: "16",
        budgetTexturePx: "8",
      })
    );
    expect(issueCodes(checkAssets(root))).toContain("TEXTURE_OVER_BUDGET");
  });

  it("c9 doc mismatch on triangles, bytes, or texturePx yields DOC_MISMATCH", () => {
    const root = makeTempRoot();
    const glb = buildSyntheticGlb({
      meshes: [{ primitives: [{ indicesCount: 6 }] }],
      images: [{ mimeType: "image/png", bytes: makePngBytes(16, 16) }],
    });
    writeGlbFile(root, "test_mod.glb", glb);

    writeAssetsMd(
      root,
      buildValidAssetsMd({
        triangles: "3",
        bytes: String(glb.byteLength),
        texturePx: "16",
      })
    );
    expect(issueCodes(checkAssets(root))).toContain("DOC_MISMATCH");

    writeAssetsMd(
      root,
      buildValidAssetsMd({
        triangles: "2",
        bytes: String(glb.byteLength + 1),
        texturePx: "16",
      })
    );
    expect(issueCodes(checkAssets(root))).toContain("DOC_MISMATCH");

    writeAssetsMd(
      root,
      buildValidAssetsMd({
        triangles: "2",
        bytes: String(glb.byteLength),
        texturePx: "32",
      })
    );
    expect(issueCodes(checkAssets(root))).toContain("DOC_MISMATCH");
  });

  it("c10 planned vs present file status rules", () => {
    const root = makeTempRoot();
    writeAssetsMd(
      root,
      [
        "| defId | file | status | license | attribution | source | triangles | bytes | texturePx | budgetBytes | budgetTriangles | budgetTexturePx | notes |",
        "| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |",
        "| mod_planned | mod_planned.glb | planned | | | | | | | | | | |",
      ].join("\n")
    );
    expect(checkAssets(root)).toEqual([]);

    const glb = buildSyntheticGlb({ meshes: [{ primitives: [{ indicesCount: 3 }] }] });
    writeGlbFile(root, "mod_planned.glb", glb);
    expect(issueCodes(checkAssets(root))).toContain("STATUS_MISMATCH");

    fs.rmSync(path.join(root, "public", "models", "mod_planned.glb"));
    writeAssetsMd(
      root,
      buildValidAssetsMd({
        defId: "mod_present",
        file: "mod_present.glb",
        status: "present",
        triangles: "1",
        bytes: String(glb.byteLength),
        texturePx: "0",
      })
    );
    expect(issueCodes(checkAssets(root))).toContain("MISSING_FILE");
  });

  it("c11 total bytes over maxTotalBytes yields TOTAL_OVER_BUDGET; exact sum passes", () => {
    const root = makeTempRoot();
    const glb1 = buildSyntheticGlb({ meshes: [{ primitives: [{ indicesCount: 3 }] }] });
    const glb2 = buildSyntheticGlb({ meshes: [{ primitives: [{ indicesCount: 6 }] }] });
    writeGlbFile(root, "m1.glb", glb1);
    writeGlbFile(root, "m2.glb", glb2);

    const md = [
      "| defId | file | status | license | attribution | source | triangles | bytes | texturePx | budgetBytes | budgetTriangles | budgetTexturePx | notes |",
      "| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |",
      `| m1 | m1.glb | present | CC0-1.0 | | | 1 | ${glb1.byteLength} | 0 | 100000 | 100 | 64 | |`,
      `| m2 | m2.glb | present | CC0-1.0 | | | 2 | ${glb2.byteLength} | 0 | 100000 | 100 | 64 | |`,
    ].join("\n");
    writeAssetsMd(root, md);

    const sum = glb1.byteLength + glb2.byteLength;
    expect(checkAssets(root, { maxTotalBytes: sum })).toEqual([]);
    expect(issueCodes(checkAssets(root, { maxTotalBytes: sum - 1 }))).toContain(
      "TOTAL_OVER_BUDGET"
    );
  });

  it("c12 invalid file cells yield BAD_FILE_NAME", () => {
    const root = makeTempRoot();
    writeAssetsMd(
      root,
      [
        "| defId | file | status | license | attribution | source | triangles | bytes | texturePx | budgetBytes | budgetTriangles | budgetTexturePx | notes |",
        "| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |",
        "| m1 | ../x.glb | planned | | | | | | | | | | |",
        "| m2 | a b.glb | planned | | | | | | | | | | |",
      ].join("\n")
    );
    const codes = issueCodes(checkAssets(root));
    expect(codes.filter((c) => c === "BAD_FILE_NAME")).toHaveLength(2);
  });

  it.each(["bad:id", "a b"])("d1 invalid defId %s yields BAD_FILE_NAME", (badDefId) => {
    const md = [
      "| defId | file | status | license | attribution | source | triangles | bytes | texturePx | budgetBytes | budgetTriangles | budgetTexturePx | notes |",
      "| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |",
      `| ${badDefId} | ok.glb | planned | | | | | | | | | | |`,
    ].join("\n");
    expect(issueCodes(parseAssetsMd(md).issues)).toEqual(["BAD_FILE_NAME"]);
  });

  it("c13 missing ASSETS.md yields NO_ASSETS_MD", () => {
    const root = makeTempRoot();
    expect(issueCodes(checkAssets(root))).toContain("NO_ASSETS_MD");
  });

  it("c14 CC-BY-3.0 with attribution and https source returns []", () => {
    const root = makeTempRoot();
    const glb = buildSyntheticGlb({
      meshes: [{ primitives: [{ indicesCount: 6 }] }],
      images: [{ mimeType: "image/png", bytes: makePngBytes(16, 16) }],
    });
    writeGlbFile(root, "test_mod.glb", glb);
    writeAssetsMd(
      root,
      buildValidAssetsMd({
        license: "CC-BY-3.0",
        attribution: "Author Name",
        source: "https://example.com/model",
        triangles: "2",
        bytes: String(glb.byteLength),
        texturePx: "16",
      })
    );
    expect(checkAssets(root)).toEqual([]);
  });

  it("c15 default cap 8*1024*1024 passes at exact size and TOTAL_OVER_BUDGET at +1", () => {
    const root = makeTempRoot();
    const cap = 8 * 1024 * 1024;
    const md = [
      "| defId | file | status | license | attribution | source | triangles | bytes | texturePx | budgetBytes | budgetTriangles | budgetTexturePx | notes |",
      "| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |",
    ].join("\n");
    writeAssetsMd(root, md);
    const bigPath = path.join(root, "public", "models", "big.glb");
    fs.writeFileSync(bigPath, new Uint8Array(0));
    fs.truncateSync(bigPath, cap);
    const atCap = issueCodes(checkAssets(root));
    expect(atCap).not.toContain("TOTAL_OVER_BUDGET");
    expect(atCap).toEqual(["NO_ROW"]);
    fs.truncateSync(bigPath, cap + 1);
    const overCap = issueCodes(checkAssets(root));
    expect(overCap).toContain("TOTAL_OVER_BUDGET");
    expect(overCap).toEqual(["NO_ROW", "TOTAL_OVER_BUDGET"]);
  });

  it("c16 present row with status weird yields STATUS_MISMATCH; empty budgetBytes yields SIZE_OVER_BUDGET", () => {
    const glb = buildSyntheticGlb({
      meshes: [{ primitives: [{ indicesCount: 6 }] }],
      images: [{ mimeType: "image/png", bytes: makePngBytes(16, 16) }],
    });

    const root1 = makeTempRoot();
    writeGlbFile(root1, "test_mod.glb", glb);
    writeAssetsMd(
      root1,
      buildValidAssetsMd({
        status: "weird",
        triangles: "2",
        bytes: String(glb.byteLength),
        texturePx: "16",
      })
    );
    expect(issueCodes(checkAssets(root1))).toEqual(["STATUS_MISMATCH"]);

    const root2 = makeTempRoot();
    writeGlbFile(root2, "test_mod.glb", glb);
    writeAssetsMd(
      root2,
      buildValidAssetsMd({
        budgetBytes: "",
        triangles: "2",
        bytes: String(glb.byteLength),
        texturePx: "16",
      })
    );
    expect(issueCodes(checkAssets(root2))).toEqual(["SIZE_OVER_BUDGET"]);
  });

  it("c17 uppercase .GLB file with no row yields NO_ROW", () => {
    const root = makeTempRoot();
    const glb = buildSyntheticGlb({ meshes: [{ primitives: [{ indicesCount: 3 }] }] });
    writeGlbFile(root, "X.GLB", glb);
    writeAssetsMd(
      root,
      [
        "| defId | file | status | license | attribution | source | triangles | bytes | texturePx | budgetBytes | budgetTriangles | budgetTexturePx | notes |",
        "| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |",
      ].join("\n")
    );
    expect(issueCodes(checkAssets(root))).toEqual(["NO_ROW"]);
  });

  it("c18 uppercase .GLB counts toward TOTAL_OVER_BUDGET with a small cap", () => {
    const root = makeTempRoot();
    const n = 128;
    const md = [
      "| defId | file | status | license | attribution | source | triangles | bytes | texturePx | budgetBytes | budgetTriangles | budgetTexturePx | notes |",
      "| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |",
    ].join("\n");
    writeAssetsMd(root, md);
    fs.writeFileSync(path.join(root, "public", "models", "X.GLB"), new Uint8Array(n));
    expect(issueCodes(checkAssets(root, { maxTotalBytes: n }))).toEqual(["NO_ROW"]);
    expect(issueCodes(checkAssets(root, { maxTotalBytes: n - 1 }))).toEqual([
      "NO_ROW",
      "TOTAL_OVER_BUDGET",
    ]);
  });

  it("u1 checkModelUrl valid url with present row and file returns []", () => {
    const root = makeTempRoot();
    const glb = buildSyntheticGlb({ meshes: [{ primitives: [{ indicesCount: 3 }] }] });
    writeGlbFile(root, "test_mod.glb", glb);
    writeAssetsMd(
      root,
      buildValidAssetsMd({
        triangles: "1",
        bytes: String(glb.byteLength),
        texturePx: "0",
      })
    );
    expect(checkModelUrl(root, "/models/test_mod.glb")).toEqual([]);
  });

  it.each([
    "/other/x.glb",
    "/models/../x.glb",
    "/models/x.glb?v=1",
    "/models/x.gltf",
  ])("u2 invalid modelUrl %s yields BAD_MODEL_URL", (url) => {
    const root = makeTempRoot();
    expect(issueCodes(checkModelUrl(root, url))).toContain("BAD_MODEL_URL");
  });

  it("u3a file exists on disk with no present row yields MODEL_URL_UNRESOLVED", () => {
    const root = makeTempRoot();
    const glb = buildSyntheticGlb({ meshes: [{ primitives: [{ indicesCount: 3 }] }] });
    writeGlbFile(root, "orphan.glb", glb);
    writeAssetsMd(
      root,
      [
        "| defId | file | status | license | attribution | source | triangles | bytes | texturePx | budgetBytes | budgetTriangles | budgetTexturePx | notes |",
        "| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |",
        "| orphan | orphan.glb | planned | | | | | | | | | | |",
      ].join("\n")
    );
    expect(issueCodes(checkModelUrl(root, "/models/orphan.glb"))).toContain(
      "MODEL_URL_UNRESOLVED"
    );
  });

  it("u3b nothing exists yields MODEL_URL_UNRESOLVED", () => {
    const root = makeTempRoot();
    expect(issueCodes(checkModelUrl(root, "/models/missing.glb"))).toContain(
      "MODEL_URL_UNRESOLVED"
    );
  });

  it("u4 present row with missing file on disk yields MODEL_URL_UNRESOLVED", () => {
    const root = makeTempRoot();
    writeAssetsMd(root, buildValidAssetsMd());
    expect(issueCodes(checkModelUrl(root, "/models/test_mod.glb"))).toEqual([
      "MODEL_URL_UNRESOLVED",
    ]);
  });

  it("r1 checkAssets(repoRoot) on the real repo returns []", () => {
    const repoRoot = fileURLToPath(new URL("../../", import.meta.url));
    expect(fs.existsSync(path.join(repoRoot, "public", "models", "ASSETS.md"))).toBe(
      true
    );
    expect(checkAssets(repoRoot)).toEqual([]);
  });

  it("r2 real ASSETS.md parses legacy_fig_01 row with expected measured values", () => {
    const repoRoot = fileURLToPath(new URL("../../", import.meta.url));
    const mdText = fs.readFileSync(
      path.join(repoRoot, "public", "models", "ASSETS.md"),
      "utf8"
    );
    const parsed = parseAssetsMd(mdText);
    expect(parsed.issues).toEqual([]);
    const uno = parsed.rows.find((r) => r.defId === "legacy_fig_01");
    expect(uno).toBeDefined();
    expect(uno).toMatchObject({
      defId: "legacy_fig_01",
      file: "fig-01.glb",
      status: "present",
      triangles: 8136,
      bytes: 4491236,
      texturePx: 2048,
      license: "CC-BY-4.0",
    });
  });

  it("r3 real ASSETS.md parses arduino_uno row as CC-BY-4.0 cartoon model", () => {
    const repoRoot = fileURLToPath(new URL("../../", import.meta.url));
    const mdText = fs.readFileSync(
      path.join(repoRoot, "public", "models", "ASSETS.md"),
      "utf8"
    );
    const parsed = parseAssetsMd(mdText);
    expect(parsed.issues).toEqual([]);
    const uno = parsed.rows.find((r) => r.defId === "arduino_uno");
    expect(uno).toBeDefined();
    expect(uno).toMatchObject({
      defId: "arduino_uno",
      file: "uno_cartoon.glb",
      status: "present",
      license: "CC-BY-4.0",
      triangles: 77734,
      bytes: 3276524,
      texturePx: 1024,
    });
  });

  it("r4 real ASSETS.md parses arduino_uno_generated row as project-owned generated model", () => {
    const repoRoot = fileURLToPath(new URL("../../", import.meta.url));
    const mdText = fs.readFileSync(
      path.join(repoRoot, "public", "models", "ASSETS.md"),
      "utf8"
    );
    const parsed = parseAssetsMd(mdText);
    expect(parsed.issues).toEqual([]);
    const uno = parsed.rows.find((r) => r.defId === "arduino_uno_generated");
    expect(uno).toBeDefined();
    expect(uno).toMatchObject({
      defId: "arduino_uno_generated",
      file: "arduino_uno.glb",
      status: "present",
      license: "project-owned",
      texturePx: 0,
    });
  });
});
