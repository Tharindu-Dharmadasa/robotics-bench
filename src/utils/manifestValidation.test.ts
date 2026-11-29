// ---------------------------------------------------------------------------
// src/utils/manifestValidation.test.ts -- Tests for manifestValidation.ts
// Plain ASCII only in all comments and strings.
// ---------------------------------------------------------------------------

import { describe, expect, it } from "vitest";
import fc from "fast-check";
import type { ComponentDef, PinDefinition } from "@/types/circuit";
import {
  BOUNDS_EPSILON_M,
  isManifestValid,
  NORMAL_UNIT_TOLERANCE,
  validateManifest,
} from "@/utils/manifestValidation";

describe("manifestValidation", () => {
  // Helper to make a minimal valid pin
  function makePin(
    id: string,
    x = 0,
    y = 0,
    z = 0,
    overrides?: Partial<PinDefinition>
  ): PinDefinition {
    const base = {
      id,
      label: id,
      type: "PASSIVE" as const,
      localPosition: [x, y, z] as [number, number, number],
      normal: [0, 1, 0] as [number, number, number],
    };
    return { ...base, ...overrides } as PinDefinition;
  }

  // Minimal valid resistor def
  function makeValidResistor(overrides?: Partial<ComponentDef>): ComponentDef {
    return {
      id: "res_test",
      modelVersion: 1,
      modelScale: 1,
      name: "Test Resistor",
      category: "PASSIVE",
      modelUrl: "/models/resistor.glb",
      mountStyle: "BREADBOARD_SNAP",
      boundingBox: [0.01, 0.005, 0.005],
      pins: [
        makePin("pinA", -0.004, 0, 0),
        makePin("pinB", 0.004, 0, 0),
      ],
      model: {
        kind: "RESISTOR",
        pinA: "pinA",
        pinB: "pinB",
        ohms: 220,
      },
      ...overrides,
    };
  }

  // -------------------------------------------------------------------------
  // 1. Valid baseline per all 13 model kinds
  // -------------------------------------------------------------------------
  describe("valid baseline per model kind", () => {
    it("validates RESISTOR", () => {
      const def = makeValidResistor();
      expect(validateManifest(def)).toEqual([]);
      expect(isManifestValid(def)).toBe(true);
    });

    it("validates LED", () => {
      const def: ComponentDef = {
        id: "led_test",
        modelVersion: 1,
        modelScale: 1,
        name: "Test LED",
        category: "PASSIVE",
        modelUrl: "/models/led.glb",
        mountStyle: "BREADBOARD_SNAP",
        boundingBox: [0.005, 0.005, 0.005],
        pins: [
          makePin("anode", -0.001, 0, 0),
          makePin("cathode", 0.001, 0, 0),
        ],
        model: {
          kind: "LED",
          anodePinId: "anode",
          cathodePinId: "cathode",
          vf: 2.0,
          imaxMa: 20,
          rdOhm: 20,
        },
      };
      expect(validateManifest(def)).toEqual([]);
      expect(isManifestValid(def)).toBe(true);
    });

    it("validates SWITCH", () => {
      const def: ComponentDef = {
        id: "sw_test",
        modelVersion: 1,
        modelScale: 1,
        name: "Test Switch",
        category: "PASSIVE",
        modelUrl: "/models/sw.glb",
        mountStyle: "BREADBOARD_SNAP",
        boundingBox: [0.01, 0.005, 0.01],
        pins: [
          makePin("pin1", -0.002, 0, 0),
          makePin("pin2", 0.002, 0, 0),
        ],
        model: {
          kind: "SWITCH",
          pinA: "pin1",
          pinB: "pin2",
          contactOhm: 0.1,
          normallyClosed: false,
        },
      };
      expect(validateManifest(def)).toEqual([]);
      expect(isManifestValid(def)).toBe(true);
    });

    it("validates POTENTIOMETER", () => {
      const def: ComponentDef = {
        id: "pot_test",
        modelVersion: 1,
        modelScale: 1,
        name: "Test Pot",
        category: "PASSIVE",
        modelUrl: "/models/pot.glb",
        mountStyle: "BREADBOARD_SNAP",
        boundingBox: [0.01, 0.01, 0.01],
        pins: [
          makePin("A", -0.002, 0, 0),
          makePin("W", 0, 0, 0),
          makePin("B", 0.002, 0, 0),
        ],
        model: {
          kind: "POTENTIOMETER",
          pinA: "A",
          wiperPinId: "W",
          pinB: "B",
          totalOhms: 10000,
        },
      };
      expect(validateManifest(def)).toEqual([]);
      expect(isManifestValid(def)).toBe(true);
    });

    it("validates SOURCE", () => {
      const def: ComponentDef = {
        id: "src_test",
        modelVersion: 1,
        modelScale: 1,
        name: "Test Source",
        category: "POWER",
        modelUrl: "/models/src.glb",
        mountStyle: "DESK_FREE",
        boundingBox: [0.05, 0.02, 0.05],
        pins: [
          makePin("POS", 0.01, 0, 0, {
            type: "POWER_OUT",
            nominalVoltage: 5,
            maxCurrentMa: 1000,
            internalOhm: 0.1,
          }),
          makePin("NEG", -0.01, 0, 0, {
            type: "GND",
            maxCurrentMa: 1000,
            internalOhm: 0.1,
          }),
        ],
        model: {
          kind: "SOURCE",
          posPinId: "POS",
          negPinId: "NEG",
          volts: 5,
          maxMa: 1000,
          internalOhm: 0.1,
        },
      };
      expect(validateManifest(def)).toEqual([]);
      expect(isManifestValid(def)).toBe(true);
    });

    it("validates MCU (both with optional rails and without)", () => {
      const def: ComponentDef = {
        id: "mcu_test",
        modelVersion: 1,
        modelScale: 1,
        name: "Test MCU",
        category: "MCU",
        modelUrl: "/models/mcu.glb",
        mountStyle: "DESK_FREE",
        boundingBox: [0.07, 0.02, 0.05],
        pins: [
          makePin("5V", 0.01, 0, 0, {
            type: "POWER_OUT",
            nominalVoltage: 5,
            maxCurrentMa: 500,
            internalOhm: 0.1,
          }),
          makePin("3V3", 0.015, 0, 0, {
            type: "POWER_OUT",
            nominalVoltage: 3.3,
            maxCurrentMa: 150,
            internalOhm: 0.1,
          }),
          makePin("GND1", -0.01, 0, 0, {
            type: "GND",
            maxCurrentMa: 500,
            internalOhm: 0.1,
            internalNetGroup: "gnd",
          }),
          makePin("GND2", -0.015, 0, 0, {
            type: "GND",
            maxCurrentMa: 500,
            internalOhm: 0.1,
            internalNetGroup: "gnd",
          }),
        ],
        model: {
          kind: "MCU",
          architecture: "BEHAVIORAL",
          logicHighV: 5,
          supply5vPinId: "5V",
          supply3v3PinId: "3V3",
          gndPinIds: ["GND1", "GND2"],
        },
        supportedProgramIds: ["prog_blink"],
      };
      expect(validateManifest(def)).toEqual([]);
      expect(isManifestValid(def)).toBe(true);

      // Without optional supply rails
      const defNoRails: ComponentDef = {
        ...def,
        model: {
          kind: "MCU",
          architecture: "AVR_SIM",
          logicHighV: 5,
          gndPinIds: ["GND1"],
        },
      };
      expect(validateManifest(defNoRails)).toEqual([]);
    });

    it("validates ACTUATOR_SERVO", () => {
      const def: ComponentDef = {
        id: "servo_test",
        modelVersion: 1,
        modelScale: 1,
        name: "Test Servo",
        category: "ACTUATOR",
        modelUrl: "/models/servo.glb",
        mountStyle: "DESK_FREE",
        boundingBox: [0.04, 0.04, 0.02],
        pins: [
          makePin("sig", 0, 0, 0, {
            type: "SIGNAL_IN",
            nominalVoltage: 5,
            maxVoltage: 5.5,
            inputOhm: 100000,
          }),
          makePin("vcc", 0.005, 0, 0, {
            type: "POWER_IN",
            nominalVoltage: 5,
            maxVoltage: 6,
            maxCurrentMa: 500,
          }),
          makePin("gnd", -0.005, 0, 0, {
            type: "GND",
            maxCurrentMa: 500,
            internalOhm: 0.1,
          }),
        ],
        model: {
          kind: "ACTUATOR_SERVO",
          minAngleDeg: 0,
          maxAngleDeg: 180,
          signalPinId: "sig",
          vccPinId: "vcc",
          gndPinId: "gnd",
          nominalV: 5,
          loadOhm: 100,
          maxMa: 500,
        },
      };
      expect(validateManifest(def)).toEqual([]);
    });

    it("validates ACTUATOR_DC_MOTOR", () => {
      const def: ComponentDef = {
        id: "motor_test",
        modelVersion: 1,
        modelScale: 1,
        name: "Test Motor",
        category: "ACTUATOR",
        modelUrl: "/models/motor.glb",
        mountStyle: "DESK_FREE",
        boundingBox: [0.03, 0.03, 0.05],
        pins: [
          makePin("pA", -0.005, 0, 0),
          makePin("pB", 0.005, 0, 0),
        ],
        model: {
          kind: "ACTUATOR_DC_MOTOR",
          pinA: "pA",
          pinB: "pB",
          nominalV: 6,
          loadOhm: 12,
          maxMa: 600,
        },
      };
      expect(validateManifest(def)).toEqual([]);
    });

    it("validates ACTUATOR_MOTOR_DRIVER", () => {
      const def: ComponentDef = {
        id: "driver_test",
        modelVersion: 1,
        modelScale: 1,
        name: "Test Driver",
        category: "DRIVER",
        modelUrl: "/models/driver.glb",
        mountStyle: "DESK_FREE",
        boundingBox: [0.04, 0.02, 0.04],
        pins: [
          makePin("in1", -0.01, 0, 0),
          makePin("in2", -0.008, 0, 0),
          makePin("out1a", 0.01, 0, 0),
          makePin("out1b", 0.008, 0, 0),
          makePin("vcc", 0, 0, 0.01),
          makePin("gnd", 0, 0, -0.01),
        ],
        model: {
          kind: "ACTUATOR_MOTOR_DRIVER",
          in1PinId: "in1",
          in2PinId: "in2",
          out1APinId: "out1a",
          out1BPinId: "out1b",
          supplyPinId: "vcc",
          gndPinId: "gnd",
          maxSupplyV: 12,
          dropoutV: 1.5,
          maxChannelMa: 800,
          loadOhm: 10,
        },
      };
      expect(validateManifest(def)).toEqual([]);
    });

    it("validates SENSOR_ULTRASONIC", () => {
      const def: ComponentDef = {
        id: "sonar_test",
        modelVersion: 1,
        modelScale: 1,
        name: "Test Sonar",
        category: "SENSOR",
        modelUrl: "/models/sonar.glb",
        mountStyle: "DESK_FREE",
        boundingBox: [0.04, 0.02, 0.02],
        pins: [
          makePin("trig", -0.005, 0, 0),
          makePin("echo", -0.002, 0, 0),
          makePin("vcc", 0.002, 0, 0),
          makePin("gnd", 0.005, 0, 0),
        ],
        model: {
          kind: "SENSOR_ULTRASONIC",
          trigPinId: "trig",
          echoPinId: "echo",
          vccPinId: "vcc",
          gndPinId: "gnd",
          nominalV: 5,
          loadOhm: 300,
          maxMa: 15,
          minRangeCm: 2,
          maxRangeCm: 400,
          defaultDistanceCm: 100,
        },
      };
      expect(validateManifest(def)).toEqual([]);
    });

    it("validates BREADBOARD", () => {
      const def: ComponentDef = {
        id: "bb_test",
        modelVersion: 1,
        modelScale: 1,
        name: "Test Breadboard",
        category: "PROTOTYPING",
        modelUrl: "/models/bb.glb",
        mountStyle: "DESK_FREE",
        boundingBox: [0.2, 0.02, 0.07],
        pins: [],
        model: {
          kind: "BREADBOARD",
          grid: {
            cols: 63,
            rowsPerSide: 5,
            pitchMeters: 0.00254,
            hasCenterGap: true,
            hasPowerRails: true,
            railCols: 50,
            railSegments: [25, 25],
          },
        },
      };
      expect(validateManifest(def)).toEqual([]);
    });

    it("validates GENERIC_PASSIVE", () => {
      const def: ComponentDef = {
        id: "cap_test",
        modelVersion: 1,
        modelScale: 1,
        name: "Test Cap",
        category: "PASSIVE",
        modelUrl: "/models/cap.glb",
        mountStyle: "BREADBOARD_SNAP",
        boundingBox: [0.01, 0.01, 0.01],
        pins: [
          makePin("pA", -0.002, 0, 0),
          makePin("pB", 0.002, 0, 0),
        ],
        model: {
          kind: "GENERIC_PASSIVE",
          pinA: "pA",
          pinB: "pB",
          ohms: 100,
        },
      };
      expect(validateManifest(def)).toEqual([]);
    });
  });

  // -------------------------------------------------------------------------
  // 2. test.each over ALL 13 model kinds: missing pin references
  // -------------------------------------------------------------------------
  describe("MISSING_PIN_REF for all 13 model kinds", () => {
    const kindsUnderTest: Array<{
      kind: string;
      createDefWithMissingPin: () => { def: ComponentDef; expectedPath: string };
    }> = [
      {
        kind: "RESISTOR",
        createDefWithMissingPin: () => ({
          def: makeValidResistor({
            model: { kind: "RESISTOR", pinA: "missingPinA", pinB: "pinB", ohms: 220 },
          }),
          expectedPath: "model.pinA",
        }),
      },
      {
        kind: "LED",
        createDefWithMissingPin: () => ({
          def: {
            ...makeValidResistor(),
            pins: [makePin("anode"), makePin("cathode")],
            model: {
              kind: "LED",
              anodePinId: "anode",
              cathodePinId: "missingCathode",
              vf: 2.0,
              imaxMa: 20,
              rdOhm: 20,
            },
          },
          expectedPath: "model.cathodePinId",
        }),
      },
      {
        kind: "SWITCH",
        createDefWithMissingPin: () => ({
          def: {
            ...makeValidResistor(),
            pins: [makePin("pinA")],
            model: {
              kind: "SWITCH",
              pinA: "pinA",
              pinB: "missingPinB",
              contactOhm: 0.1,
            },
          },
          expectedPath: "model.pinB",
        }),
      },
      {
        kind: "POTENTIOMETER",
        createDefWithMissingPin: () => ({
          def: {
            ...makeValidResistor(),
            pins: [makePin("A"), makePin("B")],
            model: {
              kind: "POTENTIOMETER",
              pinA: "A",
              wiperPinId: "missingWiper",
              pinB: "B",
              totalOhms: 10000,
            },
          },
          expectedPath: "model.wiperPinId",
        }),
      },
      {
        kind: "SOURCE",
        createDefWithMissingPin: () => ({
          def: {
            ...makeValidResistor(),
            pins: [makePin("POS")],
            model: {
              kind: "SOURCE",
              posPinId: "POS",
              negPinId: "missingNEG",
              volts: 5,
              maxMa: 1000,
              internalOhm: 0.1,
            },
          },
          expectedPath: "model.negPinId",
        }),
      },
      {
        kind: "MCU",
        createDefWithMissingPin: () => ({
          def: {
            ...makeValidResistor(),
            pins: [makePin("5V"), makePin("GND1")],
            model: {
              kind: "MCU",
              architecture: "BEHAVIORAL",
              logicHighV: 5,
              supply5vPinId: "5V",
              supply3v3PinId: "missing3V3",
              gndPinIds: ["GND1", "missingGND2"],
            },
          },
          expectedPath: "model.supply3v3PinId",
        }),
      },
      {
        kind: "ACTUATOR_SERVO",
        createDefWithMissingPin: () => ({
          def: {
            ...makeValidResistor(),
            pins: [makePin("sig"), makePin("gnd")],
            model: {
              kind: "ACTUATOR_SERVO",
              minAngleDeg: 0,
              maxAngleDeg: 180,
              signalPinId: "sig",
              vccPinId: "missingVcc",
              gndPinId: "gnd",
              nominalV: 5,
              loadOhm: 100,
              maxMa: 500,
            },
          },
          expectedPath: "model.vccPinId",
        }),
      },
      {
        kind: "ACTUATOR_DC_MOTOR",
        createDefWithMissingPin: () => ({
          def: {
            ...makeValidResistor(),
            pins: [makePin("pinA")],
            model: {
              kind: "ACTUATOR_DC_MOTOR",
              pinA: "pinA",
              pinB: "missingMotorB",
              nominalV: 6,
              loadOhm: 12,
              maxMa: 600,
            },
          },
          expectedPath: "model.pinB",
        }),
      },
      {
        kind: "ACTUATOR_MOTOR_DRIVER",
        createDefWithMissingPin: () => ({
          def: {
            ...makeValidResistor(),
            pins: [
              makePin("in1"),
              makePin("in2"),
              makePin("out1a"),
              makePin("out1b"),
              makePin("vcc"),
              makePin("gnd"),
            ],
            model: {
              kind: "ACTUATOR_MOTOR_DRIVER",
              in1PinId: "in1",
              in2PinId: "in2",
              enaPinId: "missingEna",
              out1APinId: "out1a",
              out1BPinId: "out1b",
              supplyPinId: "vcc",
              gndPinId: "gnd",
              maxSupplyV: 12,
              dropoutV: 1.5,
              maxChannelMa: 800,
              loadOhm: 10,
            },
          },
          expectedPath: "model.enaPinId",
        }),
      },
      {
        kind: "SENSOR_ULTRASONIC",
        createDefWithMissingPin: () => ({
          def: {
            ...makeValidResistor(),
            pins: [makePin("trig"), makePin("vcc"), makePin("gnd")],
            model: {
              kind: "SENSOR_ULTRASONIC",
              trigPinId: "trig",
              echoPinId: "missingEcho",
              vccPinId: "vcc",
              gndPinId: "gnd",
              nominalV: 5,
              loadOhm: 300,
              maxMa: 15,
              minRangeCm: 2,
              maxRangeCm: 400,
              defaultDistanceCm: 100,
            },
          },
          expectedPath: "model.echoPinId",
        }),
      },
      {
        kind: "GENERIC_PASSIVE",
        createDefWithMissingPin: () => ({
          def: {
            ...makeValidResistor(),
            pins: [makePin("pinA")],
            model: {
              kind: "GENERIC_PASSIVE",
              pinA: "pinA",
              pinB: "missingPinB",
              ohms: 100,
            },
          },
          expectedPath: "model.pinB",
        }),
      },
    ];

    it.each(kindsUnderTest)(
      "detects MISSING_PIN_REF for kind $kind",
      (entry) => {
        const { def, expectedPath } = entry.createDefWithMissingPin();
        const issues = validateManifest(def);
        const missing = issues.filter((i) => i.code === "MISSING_PIN_REF");
        expect(missing.length).toBeGreaterThanOrEqual(1);
        expect(missing.some((i) => i.path === expectedPath)).toBe(true);
      }
    );

    it("reports model.gndPinIds[index] for missing mcu gnd pin", () => {
      const def: ComponentDef = {
        ...makeValidResistor(),
        pins: [makePin("5V"), makePin("GND1")],
        model: {
          kind: "MCU",
          architecture: "BEHAVIORAL",
          logicHighV: 5,
          supply5vPinId: "5V",
          gndPinIds: ["GND1", "missingGND2"],
        },
      };
      const issues = validateManifest(def);
      expect(
        issues.some(
          (i) => i.code === "MISSING_PIN_REF" && i.path === "model.gndPinIds[1]"
        )
      ).toBe(true);
    });

    it("BREADBOARD has no pins and reports no MISSING_PIN_REF", () => {
      const def: ComponentDef = {
        ...makeValidResistor(),
        pins: [],
        model: {
          kind: "BREADBOARD",
          grid: {
            cols: 10,
            rowsPerSide: 5,
            pitchMeters: 0.00254,
            hasCenterGap: false,
            hasPowerRails: false,
          },
        },
      };
      const issues = validateManifest(def);
      expect(issues.filter((i) => i.code === "MISSING_PIN_REF")).toEqual([]);
    });
  });

  // -------------------------------------------------------------------------
  // 3. Boundary cases
  // -------------------------------------------------------------------------
  describe("boundary cases", () => {
    it("normal vector length boundaries: 1 passes, 1+1e-6 passes, 1+1e-5 fails, zero fails", () => {
      // 1 passes
      const def1 = makeValidResistor({
        pins: [
          makePin("pinA", -0.002, 0, 0, { normal: [0, 1, 0] }),
          makePin("pinB", 0.002, 0, 0, { normal: [0, 1, 0] }),
        ],
      });
      expect(validateManifest(def1)).toEqual([]);

      // 1 + 1e-6 passes (| |n| - 1 | <= 1e-6)
      const defTolPass = makeValidResistor({
        pins: [
          makePin("pinA", -0.002, 0, 0, { normal: [0, 1 + NORMAL_UNIT_TOLERANCE, 0] }),
          makePin("pinB", 0.002, 0, 0, { normal: [0, 1, 0] }),
        ],
      });
      expect(validateManifest(defTolPass)).toEqual([]);

      // 1 + 1e-5 fails
      const defTolFail = makeValidResistor({
        pins: [
          makePin("pinA", -0.002, 0, 0, { normal: [0, 1 + 1e-5, 0] }),
          makePin("pinB", 0.002, 0, 0, { normal: [0, 1, 0] }),
        ],
      });
      const issuesFail = validateManifest(defTolFail);
      expect(issuesFail.some((i) => i.code === "BAD_NORMAL" && i.path === "pins[0].normal")).toBe(true);

      // zero vector fails
      const defZero = makeValidResistor({
        pins: [
          makePin("pinA", -0.002, 0, 0, { normal: [0, 0, 0] }),
          makePin("pinB", 0.002, 0, 0, { normal: [0, 1, 0] }),
        ],
      });
      expect(validateManifest(defZero).some((i) => i.code === "BAD_NORMAL")).toBe(true);
    });

    it("PIN_OUT_OF_BOUNDS boundaries: pin exactly on half-extent passes, 2*BOUNDS_EPSILON_M outside fails", () => {
      // boundingBox: [0.01, 0.005, 0.005] -> half extents: [0.005, 0.0025, 0.0025]
      const halfX = 0.005;
      const defExact = makeValidResistor({
        boundingBox: [0.01, 0.005, 0.005],
        pins: [
          makePin("pinA", -halfX, 0, 0),
          makePin("pinB", halfX, 0, 0),
        ],
      });
      expect(validateManifest(defExact)).toEqual([]);

      // pin + eps passes
      const defEpsPass = makeValidResistor({
        boundingBox: [0.01, 0.005, 0.005],
        pins: [
          makePin("pinA", -(halfX + BOUNDS_EPSILON_M), 0, 0),
          makePin("pinB", halfX, 0, 0),
        ],
      });
      expect(validateManifest(defEpsPass)).toEqual([]);

      // pin + 2*eps fails
      const defEpsFail = makeValidResistor({
        boundingBox: [0.01, 0.005, 0.005],
        pins: [
          makePin("pinA", -(halfX + 2 * BOUNDS_EPSILON_M), 0, 0),
          makePin("pinB", halfX, 0, 0),
        ],
      });
      const issues = validateManifest(defEpsFail);
      expect(
        issues.some(
          (i) => i.code === "PIN_OUT_OF_BOUNDS" && i.path === "pins[0].localPosition"
        )
      ).toBe(true);
    });

    it("BAD_RESISTANCE boundaries: ohms = 1e-3 (MIN_OHM) passes; 0, -1, NaN, Infinity, -Infinity fail", () => {
      const defMinOhm = makeValidResistor({
        model: { kind: "RESISTOR", pinA: "pinA", pinB: "pinB", ohms: 1e-3 },
      });
      expect(validateManifest(defMinOhm)).toEqual([]);

      for (const badOhms of [0, -1, NaN, Infinity, -Infinity]) {
        const defBad = makeValidResistor({
          model: { kind: "RESISTOR", pinA: "pinA", pinB: "pinB", ohms: badOhms },
        });
        const issues = validateManifest(defBad);
        expect(
          issues.some(
            (i) => i.code === "BAD_RESISTANCE" && i.path === "model.ohms"
          )
        ).toBe(true);
      }
    });

    it("BAD_GRID: railSegments sum off by one fails; missing railSegments is accepted", () => {
      // Missing railSegments with hasPowerRails=true is accepted (matches breadboardGrid.ts treating it as 1 segment)
      const defMissingSegs: ComponentDef = {
        ...makeValidResistor(),
        pins: [],
        model: {
          kind: "BREADBOARD",
          grid: {
            cols: 63,
            rowsPerSide: 5,
            pitchMeters: 0.00254,
            hasCenterGap: true,
            hasPowerRails: true,
            railCols: 50,
          },
        },
      };
      expect(validateManifest(defMissingSegs)).toEqual([]);

      // railSegments sum off by one fails
      const defBadSum: ComponentDef = {
        ...defMissingSegs,
        model: {
          kind: "BREADBOARD",
          grid: {
            cols: 63,
            rowsPerSide: 5,
            pitchMeters: 0.00254,
            hasCenterGap: true,
            hasPowerRails: true,
            railCols: 50,
            railSegments: [25, 26], // sums to 51, not 50
          },
        },
      };
      const issues = validateManifest(defBadSum);
      expect(
        issues.some(
          (i) => i.code === "BAD_GRID" && i.path === "model.grid.railSegments"
        )
      ).toBe(true);
    });

    it("BAD_ID: colon in id fails, invalid pin id fails, invalid netGroup fails", () => {
      const defBadId = makeValidResistor({ id: "res:bad" });
      expect(validateManifest(defBadId).some((i) => i.code === "BAD_ID" && i.path === "id")).toBe(true);

      const defBadPinId = makeValidResistor({
        pins: [makePin("pin:A"), makePin("pinB")],
        model: { kind: "RESISTOR", pinA: "pin:A", pinB: "pinB", ohms: 220 },
      });
      expect(validateManifest(defBadPinId).some((i) => i.code === "BAD_ID" && i.path === "pins[0].id")).toBe(true);

      const defBadNetGroup = makeValidResistor({
        pins: [makePin("pinA", 0, 0, 0, { internalNetGroup: "net:group" }), makePin("pinB")],
      });
      expect(validateManifest(defBadNetGroup).some((i) => i.code === "BAD_ID" && i.path === "pins[0].internalNetGroup")).toBe(true);
    });

    it("DUPLICATE_PIN_ID: reports repeated pin ids", () => {
      const defDup = makeValidResistor({
        pins: [makePin("pinA"), makePin("pinA"), makePin("pinB")],
      });
      const issues = validateManifest(defDup);
      expect(
        issues.some(
          (i) => i.code === "DUPLICATE_PIN_ID" && i.path === "pins[1].id"
        )
      ).toBe(true);
    });

    it("BAD_SCALAR: non-finite or <= 0 modelScale or boundingBox fails", () => {
      const defBadScale = makeValidResistor({ modelScale: 0 });
      expect(validateManifest(defBadScale).some((i) => i.code === "BAD_SCALAR" && i.path === "modelScale")).toBe(true);

      const defBadBox = makeValidResistor({ boundingBox: [0.01, -0.005, 0.005] });
      expect(validateManifest(defBadBox).some((i) => i.code === "BAD_SCALAR" && i.path === "boundingBox[1]")).toBe(true);
    });

    it("BAD_VECTOR: non-finite coordinates in localPosition or normal", () => {
      const defBadPos = makeValidResistor({
        pins: [makePin("pinA", NaN, 0, 0), makePin("pinB")],
      });
      expect(validateManifest(defBadPos).some((i) => i.code === "BAD_VECTOR" && i.path === "pins[0].localPosition")).toBe(true);

      const defBadNorm = makeValidResistor({
        pins: [makePin("pinA", 0, 0, 0, { normal: [0, Infinity, 0] }), makePin("pinB")],
      });
      const issues = validateManifest(defBadNorm);
      expect(issues.some((i) => i.code === "BAD_VECTOR" && i.path === "pins[0].normal")).toBe(true);
      // BAD_NORMAL should be skipped when BAD_VECTOR is reported for that pin
      expect(issues.some((i) => i.code === "BAD_NORMAL" && i.path === "pins[0].normal")).toBe(false);
    });
  });

  // -------------------------------------------------------------------------
  // 4. uncalibrated: true suppresses ONLY PIN_OUT_OF_BOUNDS
  // -------------------------------------------------------------------------
  describe("options.uncalibrated", () => {
    it("suppresses ONLY PIN_OUT_OF_BOUNDS", () => {
      // Def with both out-of-bounds pin AND bad id
      const def = makeValidResistor({
        id: "bad:id",
        boundingBox: [0.01, 0.005, 0.005],
        pins: [
          makePin("pinA", 0.05, 0, 0), // far outside 0.005
          makePin("pinB", 0, 0, 0),
        ],
      });

      const calibratedIssues = validateManifest(def);
      expect(calibratedIssues.some((i) => i.code === "BAD_ID")).toBe(true);
      expect(calibratedIssues.some((i) => i.code === "PIN_OUT_OF_BOUNDS")).toBe(true);

      const uncalibratedIssues = validateManifest(def, { uncalibrated: true });
      expect(uncalibratedIssues.some((i) => i.code === "BAD_ID")).toBe(true);
      expect(uncalibratedIssues.some((i) => i.code === "PIN_OUT_OF_BOUNDS")).toBe(false);
    });
  });

  // -------------------------------------------------------------------------
  // 5. Robustness & Deduplication
  // -------------------------------------------------------------------------
  describe("robustness and deduplication", () => {
    it("never throws on garbage-shaped but type-correct input (NaN everywhere) and never returns duplicate (code,path) pairs", () => {
      const garbageDef: ComponentDef = {
        id: "garbage",
        modelVersion: NaN,
        modelScale: NaN,
        name: "Garbage",
        category: "PASSIVE",
        modelUrl: "/garbage.glb",
        mountStyle: "BREADBOARD_SNAP",
        boundingBox: [NaN, NaN, NaN],
        pins: [
          makePin("pinA", NaN, NaN, NaN, { normal: [NaN, NaN, NaN] }),
          makePin("pinA", NaN, NaN, NaN, { normal: [NaN, NaN, NaN] }),
        ],
        model: {
          kind: "RESISTOR",
          pinA: "pinA",
          pinB: "nonexistent",
          ohms: NaN,
        },
      };

      expect(() => validateManifest(garbageDef)).not.toThrow();
      const issues = validateManifest(garbageDef);
      expect(issues.length).toBeGreaterThan(0);

      // Check no duplicate (code, path) pairs
      const seen = new Set<string>();
      for (const issue of issues) {
        const key = `${issue.code}:${issue.path}`;
        expect(seen.has(key)).toBe(false);
        seen.add(key);
      }
    });
  });

  // -------------------------------------------------------------------------
  // 6. fast-check property
  // -------------------------------------------------------------------------
  describe("fast-check properties", () => {
    it("random positive finite ohms on valid def validates clean; replacing with non-finite or <=0 yields exactly one BAD_RESISTANCE", () => {
      const validOhmsArb = fc.double({
        min: 1e-3,
        max: 1e6,
        noNaN: true,
        noDefaultInfinity: true,
      });

      const invalidOhmsArb = fc.oneof(
        fc.constant(0),
        fc.constant(-1),
        fc.constant(NaN),
        fc.constant(Infinity),
        fc.constant(-Infinity),
        fc.double({ max: -1e-6, noNaN: true, noDefaultInfinity: true })
      );

      // Clean check
      fc.assert(
        fc.property(validOhmsArb, (ohms) => {
          const def = makeValidResistor({
            model: { kind: "RESISTOR", pinA: "pinA", pinB: "pinB", ohms },
          });
          expect(validateManifest(def)).toEqual([]);
        }),
        { numRuns: 100 }
      );

      // Invalid check
      fc.assert(
        fc.property(invalidOhmsArb, (badOhms) => {
          const def = makeValidResistor({
            model: { kind: "RESISTOR", pinA: "pinA", pinB: "pinB", ohms: badOhms },
          });
          const issues = validateManifest(def);
          const resistanceIssues = issues.filter((i) => i.code === "BAD_RESISTANCE");
          expect(resistanceIssues).toHaveLength(1);
          expect(resistanceIssues[0].path).toBe("model.ohms");
        }),
        { numRuns: 100 }
      );
    });
  });
});
