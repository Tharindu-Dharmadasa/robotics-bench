import { GLTFExporter } from "three/examples/jsm/exporters/GLTFExporter.js";
import { buildUnoScene } from "./buildUno.ts";

function ensureNodeFileReader(): void {
  if (typeof globalThis.FileReader !== "undefined") {
    return;
  }

  class NodeFileReaderPolyfill {
    result: ArrayBuffer | null = null;
    onloadend: (() => void) | null = null;

    readAsArrayBuffer(blob: Blob): void {
      void blob.arrayBuffer().then((buffer) => {
        this.result = buffer;
        this.onloadend?.();
      });
    }
  }

  (globalThis as unknown as { FileReader: typeof NodeFileReaderPolyfill }).FileReader =
    NodeFileReaderPolyfill;
}

export async function exportUnoGlb(): Promise<Uint8Array> {
  ensureNodeFileReader();
  const scene = buildUnoScene();
  const exporter = new GLTFExporter();

  const arrayBuffer = await new Promise<ArrayBuffer>((resolve, reject) => {
    exporter.parse(
      scene,
      (result) => {
        if (result instanceof ArrayBuffer) {
          resolve(result);
        } else {
          reject(new Error("Expected binary ArrayBuffer from GLTFExporter."));
        }
      },
      (error) => {
        reject(error instanceof Error ? error : new Error(String(error)));
      },
      { binary: true }
    );
  });

  return new Uint8Array(arrayBuffer);
}
