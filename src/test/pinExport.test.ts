import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import ts from "typescript";
import { describe, expect, it } from "vitest";
import type { PinDefinition } from "@/types/circuit";
import {
  exportPinsJson,
  exportPinsTs,
  normalizeNormal,
  nudge,
  snapToNearestVertex,
  toLocalPosition,
  type Vec3,
} from "@/components/devtools/pinExport";

const REPO_ROOT = resolve(process.cwd());

function typeCheckSource(source: string): string[] {
  const dir = mkdtempSync(join(tmpdir(), "pin-export-"));
  const filePath = join(dir, "samplePins.ts");
  try {
    writeFileSync(filePath, source, "utf8");
    const options: ts.CompilerOptions = {
      target: ts.ScriptTarget.ES2020,
      module: ts.ModuleKind.ESNext,
      moduleResolution: ts.ModuleResolutionKind.Bundler,
      strict: true,
      noEmit: true,
      skipLibCheck: true,
      baseUrl: REPO_ROOT,
      paths: {
        "@/*": ["src/*"],
      },
    };
    const program = ts.createProgram([filePath], options);
    const diagnostics = ts.getPreEmitDiagnostics(program);
    return diagnostics.map((d) =>
      ts.flattenDiagnosticMessageText(d.messageText, "\n"),
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

// Test data only — covers all 7 PinDefinition interfaces (both SIGNAL_IN and SIGNAL_OUT)
// with every optional field populated on at least one pin.
function makeAllPinTypes(): PinDefinition[] {
  return [
    {
      id: "test_pwr_out",
      label: "Test Power Out",
      type: "POWER_OUT",
      localPosition: [0.0012344, -0.0000004, 0.0123456],
      normal: [0, 0.7071067811865476, 0.7071067811865476],
      internalNetGroup: "test_grp_a",
      nominalVoltage: 5,
      maxCurrentMa: 500,
      internalOhm: 0.1,
      i2tLimitA2s: 0.3,
    },
    {
      id: "test_pwr_in",
      label: "Test Power In",
      type: "POWER_IN",
      localPosition: [0.002, 0.003, 0.004],
      normal: [0, 1, 0],
      nominalVoltage: 5,
      maxVoltage: 6,
      polarized: false,
      maxCurrentMa: 400,
      i2tLimitA2s: 0.25,
    },
    {
      id: "test_gnd",
      label: "Test Ground",
      type: "GND",
      localPosition: [0.005, 0, -0.0015],
      normal: [0, -1, 0],
      internalNetGroup: "test_grp_gnd",
      maxCurrentMa: 1000,
      internalOhm: 0.05,
      i2tLimitA2s: 1.2,
    },
    {
      id: "test_gpio",
      label: "Test GPIO",
      type: "GPIO",
      localPosition: [0.00762, 0.001, 0.00254],
      normal: [0.5773502691896258, 0.5773502691896258, 0.5773502691896258],
      logicHighV: 5,
      maxVoltage: 5.5,
      maxCurrentMa: 40,
      internalOhm: 25,
      allowedModes: ["INPUT", "INPUT_PULLUP", "OUTPUT_DIGITAL", "OUTPUT_PWM"],
      defaultMode: "INPUT",
      pullupOhm: 35000,
      i2tLimitA2s: 0.002,
    },
    {
      id: "test_analog_in",
      label: "Test Analog In",
      type: "ANALOG_IN",
      localPosition: [-0.00254, 0.001, 0],
      normal: [1, 0, 0],
      maxVoltage: 5.5,
    },
    {
      id: "test_passive",
      label: "Test Passive",
      type: "PASSIVE",
      localPosition: [-0.00508, 0.001, 0],
      normal: [-1, 0, 0],
      maxVoltage: 12,
    },
    {
      id: "test_sig_in",
      label: "Test Signal In",
      type: "SIGNAL_IN",
      localPosition: [0, 0.002, 0.00508],
      normal: [0, 0, 1],
      nominalVoltage: 5,
      maxVoltage: 5.5,
      inputOhm: 100000,
      requiredDriven: true,
    },
    {
      id: "test_sig_out",
      label: "Test Signal Out",
      type: "SIGNAL_OUT",
      localPosition: [0, 0.002, -0.00508],
      normal: [0, 0, -1],
      nominalVoltage: 5,
      maxVoltage: 5.5,
    },
  ];
}

const EXPECTED_ROUNDED_PINS: PinDefinition[] = [
  {
    id: "test_pwr_out",
    label: "Test Power Out",
    type: "POWER_OUT",
    localPosition: [0.001234, 0, 0.012346],
    normal: [0, 0.7071067811865476, 0.7071067811865476],
    internalNetGroup: "test_grp_a",
    nominalVoltage: 5,
    maxCurrentMa: 500,
    internalOhm: 0.1,
    i2tLimitA2s: 0.3,
  },
  {
    id: "test_pwr_in",
    label: "Test Power In",
    type: "POWER_IN",
    localPosition: [0.002, 0.003, 0.004],
    normal: [0, 1, 0],
    nominalVoltage: 5,
    maxVoltage: 6,
    polarized: false,
    maxCurrentMa: 400,
    i2tLimitA2s: 0.25,
  },
  {
    id: "test_gnd",
    label: "Test Ground",
    type: "GND",
    localPosition: [0.005, 0, -0.0015],
    normal: [0, -1, 0],
    internalNetGroup: "test_grp_gnd",
    maxCurrentMa: 1000,
    internalOhm: 0.05,
    i2tLimitA2s: 1.2,
  },
  {
    id: "test_gpio",
    label: "Test GPIO",
    type: "GPIO",
    localPosition: [0.00762, 0.001, 0.00254],
    normal: [0.5773502691896258, 0.5773502691896258, 0.5773502691896258],
    logicHighV: 5,
    maxVoltage: 5.5,
    maxCurrentMa: 40,
    internalOhm: 25,
    allowedModes: ["INPUT", "INPUT_PULLUP", "OUTPUT_DIGITAL", "OUTPUT_PWM"],
    defaultMode: "INPUT",
    pullupOhm: 35000,
    i2tLimitA2s: 0.002,
  },
  {
    id: "test_analog_in",
    label: "Test Analog In",
    type: "ANALOG_IN",
    localPosition: [-0.00254, 0.001, 0],
    normal: [1, 0, 0],
    maxVoltage: 5.5,
  },
  {
    id: "test_passive",
    label: "Test Passive",
    type: "PASSIVE",
    localPosition: [-0.00508, 0.001, 0],
    normal: [-1, 0, 0],
    maxVoltage: 12,
  },
  {
    id: "test_sig_in",
    label: "Test Signal In",
    type: "SIGNAL_IN",
    localPosition: [0, 0.002, 0.00508],
    normal: [0, 0, 1],
    nominalVoltage: 5,
    maxVoltage: 5.5,
    inputOhm: 100000,
    requiredDriven: true,
  },
  {
    id: "test_sig_out",
    label: "Test Signal Out",
    type: "SIGNAL_OUT",
    localPosition: [0, 0.002, -0.00508],
    normal: [0, 0, -1],
    nominalVoltage: 5,
    maxVoltage: 5.5,
  },
];

describe("pinExport", () => {
  describe("snapToNearestVertex", () => {
    it("returns the nearest vertex as a new tuple", () => {
      const vertices: Vec3[] = [
        [1, 0, 0],
        [0.1, 0.2, 0.3],
        [0, 5, 0],
      ];
      const result = snapToNearestVertex([0.12, 0.19, 0.31], vertices);
      expect(result).toEqual([0.1, 0.2, 0.3]);
      expect(result).not.toBe(vertices[1]);
    });

    it("breaks ties by picking the lowest index", () => {
      const vertices: Vec3[] = [
        [1, 0, 0],
        [-1, 0, 0],
        [0, 1, 0],
      ];
      expect(snapToNearestVertex([0, 0, 0], vertices)).toEqual([1, 0, 0]);
    });

    it("throws on an empty vertex list", () => {
      expect(() => snapToNearestVertex([0, 0, 0], [])).toThrow(/empty/i);
    });
  });

  describe("nudge", () => {
    it("returns a new nudged tuple without mutating inputs", () => {
      const pos: [number, number, number] = [1, 2, 3];
      const delta: [number, number, number] = [-0.5, 0.25, 1.5];
      const result = nudge(pos, delta);
      expect(result).toEqual([0.5, 2.25, 4.5]);
      expect(result).not.toBe(pos);
      expect(result).not.toBe(delta);
      expect(pos).toEqual([1, 2, 3]);
      expect(delta).toEqual([-0.5, 0.25, 1.5]);
    });
  });

  describe("normalizeNormal", () => {
    it("normalizes an axis-aligned vector", () => {
      expect(normalizeNormal([0, 5, 0])).toEqual([0, 1, 0]);
    });

    it("normalizes a diagonal vector to unit length", () => {
      const result = normalizeNormal([3, 4, 0]);
      expect(result[0]).toBeCloseTo(0.6, 12);
      expect(result[1]).toBeCloseTo(0.8, 12);
      expect(result[2]).toBe(0);
    });

    it("throws on zero-length vector", () => {
      expect(() => normalizeNormal([0, 0, 0])).toThrow(/zero/i);
    });

    it("throws on non-finite input", () => {
      expect(() => normalizeNormal([Number.NaN, 1, 0])).toThrow(/non-finite/i);
      expect(() => normalizeNormal([Number.POSITIVE_INFINITY, 0, 0])).toThrow(
        /non-finite/i,
      );
      expect(() => normalizeNormal([0, Number.NEGATIVE_INFINITY, 0])).toThrow(
        /non-finite/i,
      );
    });
  });

  describe("toLocalPosition", () => {
    it("scales vertex coordinates by modelScale", () => {
      expect(toLocalPosition([10, -20, 30], 0.001)).toEqual([
        0.01, -0.02, 0.03,
      ]);
      expect(toLocalPosition([1, 2, 3], 1)).toEqual([1, 2, 3]);
    });

    it("throws when modelScale is zero, negative, or non-finite", () => {
      expect(() => toLocalPosition([1, 2, 3], 0)).toThrow(/modelScale/);
      expect(() => toLocalPosition([1, 2, 3], -0.001)).toThrow(/modelScale/);
      expect(() => toLocalPosition([1, 2, 3], Number.NaN)).toThrow(/modelScale/);
      expect(() => toLocalPosition([1, 2, 3], Number.POSITIVE_INFINITY)).toThrow(
        /modelScale/,
      );
    });
  });

  describe("exportPinsJson", () => {
    it("is deterministic, preserves pin order and all 7 pin types (incl. SIGNAL_IN and SIGNAL_OUT), rounds localPosition to 6 decimals, leaves normal unrounded, and does not mutate input", () => {
      const pins = makeAllPinTypes();
      const snapshot = makeAllPinTypes();

      const first = exportPinsJson(pins);
      const second = exportPinsJson(pins);

      expect(first).toBe(second);
      expect(pins).toEqual(snapshot);

      const parsed = JSON.parse(first) as PinDefinition[];
      expect(parsed).toEqual(EXPECTED_ROUNDED_PINS);
      expect(Object.is(parsed[0].localPosition[1], 0)).toBe(true);
    });
  });

  describe("exportPinsTs", () => {
    it("is deterministic, preserves rounded localPosition and unrounded normal, and does not mutate input", () => {
      const pins = makeAllPinTypes();
      const snapshot = makeAllPinTypes();

      const first = exportPinsTs(pins);
      const second = exportPinsTs(pins);

      expect(first).toBe(second);
      expect(pins).toEqual(snapshot);

      const js = ts.transpileModule(first, {
        compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
      }).outputText;
      const mod: { PINS?: PinDefinition[] } = {};
      new Function("exports", js)(mod);
      expect(mod.PINS).toEqual(EXPECTED_ROUNDED_PINS);

      expect(first).toContain("0.001234, 0, 0.012346");
      expect(first).toContain("0.7071067811865476");
      expect(first).toContain("0.5773502691896258");
      expect(first).toContain("test_pwr_out");
      expect(first).toContain("test_pwr_in");
      expect(first).toContain("test_gnd");
      expect(first).toContain("test_gpio");
      expect(first).toContain("test_analog_in");
      expect(first).toContain("test_passive");
      expect(first).toContain("test_sig_in");
      expect(first).toContain("test_sig_out");
    });

    it(
      "type-checks exported TS against src/types/circuit.ts",
      () => {
        const tsSource = exportPinsTs(makeAllPinTypes());
        const errors = typeCheckSource(tsSource);
        expect(errors).toEqual([]);
      },
      30_000,
    );

    it(
      "control: reports a type error for a GPIO pin missing logicHighV",
      () => {
        const brokenSource = [
          'import type { PinDefinition } from "@/types/circuit";',
          "",
          "export const PINS: PinDefinition[] = [",
          "  {",
          '    id: "broken_gpio",',
          '    label: "Broken GPIO",',
          '    type: "GPIO",',
          "    localPosition: [0, 0, 0],",
          "    normal: [0, 1, 0],",
          "    maxVoltage: 5.5,",
          "    maxCurrentMa: 40,",
          "    internalOhm: 25,",
          '    allowedModes: ["INPUT"],',
          '    defaultMode: "INPUT",',
          "  },",
          "];",
          "",
        ].join("\n");

        const errors = typeCheckSource(brokenSource);
        expect(errors.length).toBeGreaterThan(0);
        expect(errors.join("\n")).toMatch(/logicHighV/);
      },
      30_000,
    );
  });
});
