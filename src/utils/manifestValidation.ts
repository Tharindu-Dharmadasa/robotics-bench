// ---------------------------------------------------------------------------
// src/utils/manifestValidation.ts -- Component Manifest Validation
// Plain ASCII only in all comments and strings.
//
// Pure module: no React, Three.js, store, DOM, Math.random, or Date.
// Checks ComponentDef structural, geometric, and electrical validity.
// ---------------------------------------------------------------------------

import type {
  ComponentDef,
  ComponentElectricalModel,
  SafeId,
} from "@/types/circuit";
import { SAFE_ID_REGEX } from "@/types/persistence";

// ---------------------------------------------------------------------------
// Named Constants
// ---------------------------------------------------------------------------

/** Tolerance for normal vector length: | |n| - 1 | <= NORMAL_UNIT_TOLERANCE. */
export const NORMAL_UNIT_TOLERANCE = 1e-6;

/** Maximum allowable distance a pin position may sit outside half-extents. */
export const BOUNDS_EPSILON_M = 1e-6;

// ---------------------------------------------------------------------------
// Public Types
// ---------------------------------------------------------------------------

export type ManifestIssueCode =
  | "BAD_ID"
  | "DUPLICATE_PIN_ID"
  | "BAD_VECTOR"
  | "BAD_NORMAL"
  | "PIN_OUT_OF_BOUNDS"
  | "MISSING_PIN_REF"
  | "BAD_RESISTANCE"
  | "BAD_GRID"
  | "BAD_SCALAR";

export interface ManifestIssue {
  code: ManifestIssueCode;
  path: string;
  message: string;
}

export interface ManifestValidationOptions {
  uncalibrated?: boolean;
}

// ---------------------------------------------------------------------------
// Validation Implementation
// ---------------------------------------------------------------------------

/**
 * Validates a component definition.
 * Never throws and returns [] when completely valid.
 * Issue order is deterministic: checks 1 through 9, then pin/field array index.
 */
export function validateManifest(
  def: ComponentDef,
  options?: ManifestValidationOptions
): ManifestIssue[] {
  const issues: ManifestIssue[] = [];
  const seenIssues = new Set<string>();

  function addIssue(code: ManifestIssueCode, path: string, message: string): void {
    const key = `${code}:${path}`;
    if (!seenIssues.has(key)) {
      seenIssues.add(key);
      issues.push({ code, path, message });
    }
  }

  // 1. BAD_ID: def.id, pin.id, pin.internalNetGroup, supportedProgramIds
  if (typeof def.id !== "string" || !SAFE_ID_REGEX.test(def.id)) {
    addIssue("BAD_ID", "id", `Invalid component id: "${String(def.id)}"`);
  }

  if (Array.isArray(def.pins)) {
    for (let i = 0; i < def.pins.length; i++) {
      const pin = def.pins[i];
      if (typeof pin.id !== "string" || !SAFE_ID_REGEX.test(pin.id)) {
        addIssue(
          "BAD_ID",
          `pins[${i}].id`,
          `Invalid pin id at index ${i}: "${String(pin.id)}"`
        );
      }
      if (
        pin.internalNetGroup !== undefined &&
        (typeof pin.internalNetGroup !== "string" ||
          !SAFE_ID_REGEX.test(pin.internalNetGroup))
      ) {
        addIssue(
          "BAD_ID",
          `pins[${i}].internalNetGroup`,
          `Invalid internalNetGroup at index ${i}: "${String(pin.internalNetGroup)}"`
        );
      }
    }
  }

  if (Array.isArray(def.supportedProgramIds)) {
    for (let i = 0; i < def.supportedProgramIds.length; i++) {
      const progId = def.supportedProgramIds[i];
      if (typeof progId !== "string" || !SAFE_ID_REGEX.test(progId)) {
        addIssue(
          "BAD_ID",
          `supportedProgramIds[${i}]`,
          `Invalid supportedProgramId: "${String(progId)}"`
        );
      }
    }
  }

  // 2. DUPLICATE_PIN_ID: pin ids unique (report each repeat after first)
  const seenPinIds = new Set<SafeId>();
  if (Array.isArray(def.pins)) {
    for (let i = 0; i < def.pins.length; i++) {
      const pin = def.pins[i];
      if (typeof pin.id === "string") {
        if (seenPinIds.has(pin.id)) {
          addIssue(
            "DUPLICATE_PIN_ID",
            `pins[${i}].id`,
            `Duplicate pin id: "${pin.id}"`
          );
        } else {
          seenPinIds.add(pin.id);
        }
      }
    }
  }

  // 3. BAD_SCALAR: modelScale finite and > 0; each boundingBox entry finite and > 0
  if (
    typeof def.modelScale !== "number" ||
    !Number.isFinite(def.modelScale) ||
    def.modelScale <= 0
  ) {
    addIssue(
      "BAD_SCALAR",
      "modelScale",
      `modelScale must be a positive finite number, got ${def.modelScale}`
    );
  }

  const box = def.boundingBox;
  if (!Array.isArray(box) || box.length !== 3) {
    addIssue(
      "BAD_SCALAR",
      "boundingBox",
      "boundingBox must be an array of 3 positive finite numbers"
    );
  } else {
    for (let i = 0; i < 3; i++) {
      const val = box[i];
      if (typeof val !== "number" || !Number.isFinite(val) || val <= 0) {
        addIssue(
          "BAD_SCALAR",
          `boundingBox[${i}]`,
          `boundingBox[${i}] must be a positive finite number, got ${val}`
        );
      }
    }
  }

  // 4. BAD_VECTOR: localPosition and normal each have 3 finite numbers
  // 5. BAD_NORMAL: |normal| within NORMAL_UNIT_TOLERANCE of 1 (skip if BAD_VECTOR for that pin)
  const hasBadPos = new Set<number>();
  const hasBadNorm = new Set<number>();

  if (Array.isArray(def.pins)) {
    for (let i = 0; i < def.pins.length; i++) {
      const pin = def.pins[i];
      const pos = pin.localPosition;
      if (
        !Array.isArray(pos) ||
        pos.length !== 3 ||
        !Number.isFinite(pos[0]) ||
        !Number.isFinite(pos[1]) ||
        !Number.isFinite(pos[2])
      ) {
        hasBadPos.add(i);
        addIssue(
          "BAD_VECTOR",
          `pins[${i}].localPosition`,
          `Pin localPosition must contain 3 finite numbers`
        );
      }

      const norm = pin.normal;
      if (
        !Array.isArray(norm) ||
        norm.length !== 3 ||
        !Number.isFinite(norm[0]) ||
        !Number.isFinite(norm[1]) ||
        !Number.isFinite(norm[2])
      ) {
        hasBadNorm.add(i);
        addIssue(
          "BAD_VECTOR",
          `pins[${i}].normal`,
          `Pin normal must contain 3 finite numbers`
        );
      } else {
        const lenSq = norm[0] * norm[0] + norm[1] * norm[1] + norm[2] * norm[2];
        const len = Math.sqrt(lenSq);
        if (Math.abs(len - 1) > NORMAL_UNIT_TOLERANCE) {
          addIssue(
            "BAD_NORMAL",
            `pins[${i}].normal`,
            `Pin normal length must be within ${NORMAL_UNIT_TOLERANCE} of 1, got ${len}`
          );
        }
      }
    }
  }

  // 6. PIN_OUT_OF_BOUNDS: |x|<=w/2+eps, |y|<=h/2+eps, |z|<=d/2+eps
  // SKIPPED entirely when options.uncalibrated === true.
  if (
    options?.uncalibrated !== true &&
    Array.isArray(def.pins) &&
    Array.isArray(box) &&
    box.length === 3 &&
    Number.isFinite(box[0]) &&
    box[0] > 0 &&
    Number.isFinite(box[1]) &&
    box[1] > 0 &&
    Number.isFinite(box[2]) &&
    box[2] > 0
  ) {
    const halfX = box[0] / 2 + BOUNDS_EPSILON_M;
    const halfY = box[1] / 2 + BOUNDS_EPSILON_M;
    const halfZ = box[2] / 2 + BOUNDS_EPSILON_M;

    for (let i = 0; i < def.pins.length; i++) {
      if (hasBadPos.has(i)) continue;
      const pos = def.pins[i].localPosition;
      if (
        Math.abs(pos[0]) > halfX ||
        Math.abs(pos[1]) > halfY ||
        Math.abs(pos[2]) > halfZ
      ) {
        addIssue(
          "PIN_OUT_OF_BOUNDS",
          `pins[${i}].localPosition`,
          `Pin position [${pos[0]}, ${pos[1]}, ${pos[2]}] is outside boundingBox half-extents`
        );
      }
    }
  }

  // 7. MISSING_PIN_REF: every SafeId field in def.model that names a pin must exist in def.pins
  const pinIdSet = new Set<string>();
  if (Array.isArray(def.pins)) {
    for (const p of def.pins) {
      if (typeof p.id === "string") {
        pinIdSet.add(p.id);
      }
    }
  }

  function checkPinRef(pinId: SafeId | undefined, path: string): void {
    if (pinId !== undefined) {
      if (typeof pinId !== "string" || !pinIdSet.has(pinId)) {
        addIssue(
          "MISSING_PIN_REF",
          path,
          `Referenced pin id "${String(pinId)}" does not exist in component pins`
        );
      }
    }
  }

  const model = def.model;
  if (model && typeof model === "object") {
    switch (model.kind) {
      case "RESISTOR":
        checkPinRef(model.pinA, "model.pinA");
        checkPinRef(model.pinB, "model.pinB");
        break;
      case "LED":
        checkPinRef(model.anodePinId, "model.anodePinId");
        checkPinRef(model.cathodePinId, "model.cathodePinId");
        break;
      case "SWITCH":
        checkPinRef(model.pinA, "model.pinA");
        checkPinRef(model.pinB, "model.pinB");
        break;
      case "POTENTIOMETER":
        checkPinRef(model.pinA, "model.pinA");
        checkPinRef(model.wiperPinId, "model.wiperPinId");
        checkPinRef(model.pinB, "model.pinB");
        break;
      case "SOURCE":
        checkPinRef(model.posPinId, "model.posPinId");
        checkPinRef(model.negPinId, "model.negPinId");
        break;
      case "MCU":
        checkPinRef(model.supply5vPinId, "model.supply5vPinId");
        checkPinRef(model.supply3v3PinId, "model.supply3v3PinId");
        if (Array.isArray(model.gndPinIds)) {
          for (let i = 0; i < model.gndPinIds.length; i++) {
            checkPinRef(model.gndPinIds[i], `model.gndPinIds[${i}]`);
          }
        }
        break;
      case "ACTUATOR_SERVO":
        checkPinRef(model.signalPinId, "model.signalPinId");
        checkPinRef(model.vccPinId, "model.vccPinId");
        checkPinRef(model.gndPinId, "model.gndPinId");
        break;
      case "ACTUATOR_DC_MOTOR":
        checkPinRef(model.pinA, "model.pinA");
        checkPinRef(model.pinB, "model.pinB");
        break;
      case "ACTUATOR_MOTOR_DRIVER":
        checkPinRef(model.in1PinId, "model.in1PinId");
        checkPinRef(model.in2PinId, "model.in2PinId");
        checkPinRef(model.enaPinId, "model.enaPinId");
        checkPinRef(model.in3PinId, "model.in3PinId");
        checkPinRef(model.in4PinId, "model.in4PinId");
        checkPinRef(model.enbPinId, "model.enbPinId");
        checkPinRef(model.out1APinId, "model.out1APinId");
        checkPinRef(model.out1BPinId, "model.out1BPinId");
        checkPinRef(model.out2APinId, "model.out2APinId");
        checkPinRef(model.out2BPinId, "model.out2BPinId");
        checkPinRef(model.supplyPinId, "model.supplyPinId");
        checkPinRef(model.logicSupplyPinId, "model.logicSupplyPinId");
        checkPinRef(model.gndPinId, "model.gndPinId");
        break;
      case "SENSOR_ULTRASONIC":
        checkPinRef(model.trigPinId, "model.trigPinId");
        checkPinRef(model.echoPinId, "model.echoPinId");
        checkPinRef(model.vccPinId, "model.vccPinId");
        checkPinRef(model.gndPinId, "model.gndPinId");
        break;
      case "BREADBOARD":
        // Breadboard has no pin references
        break;
      case "GENERIC_PASSIVE":
        checkPinRef(model.pinA, "model.pinA");
        checkPinRef(model.pinB, "model.pinB");
        break;
      default: {
        const _exhaustive: never = model;
        throw new Error(`Unhandled model kind: ${String((_exhaustive as ComponentElectricalModel).kind)}`);
      }
    }
  }

  // 8. BAD_RESISTANCE:
  // Primary resistance fields: RESISTOR.ohms, GENERIC_PASSIVE.ohms, POTENTIOMETER.totalOhms, SWITCH.contactOhm (finite and > 0)
  // Extra non-negative/finite guards: pin/model internalOhm, LED rdOhm, loadOhm, inputOhm, pullupOhm (finite and >= 0)
  function checkPositiveResistance(val: unknown, path: string): void {
    if (typeof val !== "number" || !Number.isFinite(val) || val <= 0) {
      addIssue(
        "BAD_RESISTANCE",
        path,
        `Resistance at ${path} must be a positive finite number, got ${String(val)}`
      );
    }
  }

  function checkNonNegativeResistance(val: unknown, path: string): void {
    if (val !== undefined) {
      if (typeof val !== "number" || !Number.isFinite(val) || val < 0) {
        addIssue(
          "BAD_RESISTANCE",
          path,
          `Resistance at ${path} must be a non-negative finite number, got ${String(val)}`
        );
      }
    }
  }

  if (model && typeof model === "object") {
    switch (model.kind) {
      case "RESISTOR":
        checkPositiveResistance(model.ohms, "model.ohms");
        break;
      case "GENERIC_PASSIVE":
        checkPositiveResistance(model.ohms, "model.ohms");
        break;
      case "POTENTIOMETER":
        checkPositiveResistance(model.totalOhms, "model.totalOhms");
        break;
      case "SWITCH":
        checkPositiveResistance(model.contactOhm, "model.contactOhm");
        break;
      case "LED":
        checkNonNegativeResistance(model.rdOhm, "model.rdOhm");
        break;
      case "SOURCE":
        checkNonNegativeResistance(model.internalOhm, "model.internalOhm");
        break;
      case "ACTUATOR_SERVO":
        checkNonNegativeResistance(model.loadOhm, "model.loadOhm");
        break;
      case "ACTUATOR_DC_MOTOR":
        checkNonNegativeResistance(model.loadOhm, "model.loadOhm");
        break;
      case "ACTUATOR_MOTOR_DRIVER":
        checkNonNegativeResistance(model.loadOhm, "model.loadOhm");
        break;
      case "SENSOR_ULTRASONIC":
        checkNonNegativeResistance(model.loadOhm, "model.loadOhm");
        break;
      case "MCU":
      case "BREADBOARD":
        break;
    }
  }

  // Pin resistance checks
  if (Array.isArray(def.pins)) {
    for (let i = 0; i < def.pins.length; i++) {
      const pin = def.pins[i];
      if ("internalOhm" in pin) {
        checkNonNegativeResistance(pin.internalOhm, `pins[${i}].internalOhm`);
      }
      if ("pullupOhm" in pin) {
        checkNonNegativeResistance(pin.pullupOhm, `pins[${i}].pullupOhm`);
      }
      if ("inputOhm" in pin) {
        checkNonNegativeResistance(pin.inputOhm, `pins[${i}].inputOhm`);
      }
    }
  }

  // 9. BAD_GRID (model.kind === "BREADBOARD" only)
  // cols, rowsPerSide positive safe integers; pitchMeters finite > 0;
  // when hasPowerRails, railCols is positive safe integer;
  // if railSegments is present, each entry is positive safe integer and sum equals railCols.
  if (model && typeof model === "object" && model.kind === "BREADBOARD") {
    const grid = model.grid;
    if (!grid || typeof grid !== "object") {
      addIssue("BAD_GRID", "model.grid", "model.grid is missing or invalid");
    } else {
      if (
        typeof grid.cols !== "number" ||
        !Number.isSafeInteger(grid.cols) ||
        grid.cols <= 0
      ) {
        addIssue(
          "BAD_GRID",
          "model.grid.cols",
          `cols must be a positive integer, got ${String(grid.cols)}`
        );
      }
      if (
        typeof grid.rowsPerSide !== "number" ||
        !Number.isSafeInteger(grid.rowsPerSide) ||
        grid.rowsPerSide <= 0
      ) {
        addIssue(
          "BAD_GRID",
          "model.grid.rowsPerSide",
          `rowsPerSide must be a positive integer, got ${String(grid.rowsPerSide)}`
        );
      }
      if (
        typeof grid.pitchMeters !== "number" ||
        !Number.isFinite(grid.pitchMeters) ||
        grid.pitchMeters <= 0
      ) {
        addIssue(
          "BAD_GRID",
          "model.grid.pitchMeters",
          `pitchMeters must be a positive finite number, got ${String(grid.pitchMeters)}`
        );
      }

      if (grid.hasPowerRails) {
        if (
          typeof grid.railCols !== "number" ||
          !Number.isSafeInteger(grid.railCols) ||
          grid.railCols <= 0
        ) {
          addIssue(
            "BAD_GRID",
            "model.grid.railCols",
            `railCols must be a positive integer when hasPowerRails is true, got ${String(grid.railCols)}`
          );
        } else if (grid.railSegments !== undefined) {
          if (!Array.isArray(grid.railSegments)) {
            addIssue(
              "BAD_GRID",
              "model.grid.railSegments",
              "railSegments must be an array of positive integers"
            );
          } else {
            let sum = 0;
            let invalidEntry = false;
            for (let i = 0; i < grid.railSegments.length; i++) {
              const seg = grid.railSegments[i];
              if (
                typeof seg !== "number" ||
                !Number.isSafeInteger(seg) ||
                seg <= 0
              ) {
                invalidEntry = true;
                addIssue(
                  "BAD_GRID",
                  `model.grid.railSegments[${i}]`,
                  `railSegments[${i}] must be a positive integer, got ${String(seg)}`
                );
              } else {
                sum += seg;
              }
            }
            if (!invalidEntry && sum !== grid.railCols) {
              addIssue(
                "BAD_GRID",
                "model.grid.railSegments",
                `railSegments sum (${sum}) does not equal railCols (${grid.railCols})`
              );
            }
          }
        }
      }
    }
  }

  return issues;
}

/**
 * Returns true if and only if the component definition has zero validation issues.
 */
export function isManifestValid(
  def: ComponentDef,
  options?: ManifestValidationOptions
): boolean {
  return validateManifest(def, options).length === 0;
}
