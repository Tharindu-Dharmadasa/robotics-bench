// Pure pin calibration & export helpers (no react or three imports).
import type { PinDefinition } from "@/types/circuit";

export type Vec3 = readonly [number, number, number];

const POSITION_ROUND_SCALE = 1e6;

function roundPositionComponent(value: number): number {
  const rounded = Math.round(value * POSITION_ROUND_SCALE) / POSITION_ROUND_SCALE;
  return rounded === 0 ? 0 : rounded;
}

export function snapToNearestVertex(
  point: Vec3,
  vertices: readonly Vec3[],
): [number, number, number] {
  if (vertices.length === 0) {
    throw new Error("Cannot snap to an empty vertex list.");
  }

  let bestIndex = 0;
  let bestDistSq = Number.POSITIVE_INFINITY;

  for (let i = 0; i < vertices.length; i++) {
    const v = vertices[i];
    const dx = v[0] - point[0];
    const dy = v[1] - point[1];
    const dz = v[2] - point[2];
    const distSq = dx * dx + dy * dy + dz * dz;
    if (distSq < bestDistSq) {
      bestDistSq = distSq;
      bestIndex = i;
    }
  }

  const nearest = vertices[bestIndex];
  return [nearest[0], nearest[1], nearest[2]];
}

export function nudge(
  position: Vec3,
  delta: Vec3,
): [number, number, number] {
  return [
    position[0] + delta[0],
    position[1] + delta[1],
    position[2] + delta[2],
  ];
}

export function normalizeNormal(v: Vec3): [number, number, number] {
  if (
    !Number.isFinite(v[0]) ||
    !Number.isFinite(v[1]) ||
    !Number.isFinite(v[2])
  ) {
    throw new Error("Normal vector contains non-finite values.");
  }

  const len = Math.sqrt(v[0] * v[0] + v[1] * v[1] + v[2] * v[2]);
  if (len === 0) {
    throw new Error("Cannot normalize a zero-length vector.");
  }

  return [v[0] / len, v[1] / len, v[2] / len];
}

export function toLocalPosition(
  vertex: Vec3,
  modelScale: number,
): [number, number, number] {
  if (!Number.isFinite(modelScale) || modelScale <= 0) {
    throw new Error(
      `modelScale must be a finite number greater than 0, got ${String(modelScale)}.`,
    );
  }

  return [
    vertex[0] * modelScale,
    vertex[1] * modelScale,
    vertex[2] * modelScale,
  ];
}

function getOrderedPinEntries(pin: PinDefinition): Array<[string, unknown]> {
  const priority = ["id", "label", "type", "localPosition", "normal"];
  const record = pin as unknown as Record<string, unknown>;
  const extraKeys = Object.keys(record)
    .filter((key) => !priority.includes(key) && record[key] !== undefined)
    .sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));

  const entries: Array<[string, unknown]> = [];
  for (const key of [...priority, ...extraKeys]) {
    const value = record[key];
    if (value === undefined) continue;
    if (key === "localPosition") {
      const pos = value as Vec3;
      entries.push([
        key,
        [
          roundPositionComponent(pos[0]),
          roundPositionComponent(pos[1]),
          roundPositionComponent(pos[2]),
        ],
      ]);
    } else if (key === "normal") {
      const norm = value as Vec3;
      entries.push([key, [norm[0], norm[1], norm[2]]]);
    } else if (Array.isArray(value)) {
      entries.push([key, [...value]]);
    } else {
      entries.push([key, value]);
    }
  }
  return entries;
}

function normalizePin(pin: PinDefinition): Record<string, unknown> {
  const result: Record<string, unknown> = {};
  for (const [key, value] of getOrderedPinEntries(pin)) {
    result[key] = value;
  }
  return result;
}

function formatTsValue(value: unknown): string {
  if (Array.isArray(value)) {
    return `[${value.map((item) => JSON.stringify(item)).join(", ")}]`;
  }
  return JSON.stringify(value);
}

export function exportPinsJson(pins: readonly PinDefinition[]): string {
  return JSON.stringify(pins.map(normalizePin), null, 2);
}

export function exportPinsTs(pins: readonly PinDefinition[]): string {
  const header = [
    'import type { PinDefinition } from "@/types/circuit";',
    "",
  ];

  if (pins.length === 0) {
    return [...header, "export const PINS: PinDefinition[] = [];", ""].join(
      "\n",
    );
  }

  const body = pins.map((pin) => {
    const props = getOrderedPinEntries(pin).map(
      ([key, value]) => `    ${key}: ${formatTsValue(value)},`,
    );
    return ["  {", ...props, "  },"].join("\n");
  });

  return [
    ...header,
    "export const PINS: PinDefinition[] = [",
    ...body,
    "];",
    "",
  ].join("\n");
}
