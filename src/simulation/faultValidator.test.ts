// ---------------------------------------------------------------------------
// src/simulation/faultValidator.test.ts -- Tests for Task 1.5a Fault Validator
// Plain ASCII only in all comments and strings.
// ---------------------------------------------------------------------------

import { describe, expect, it } from "vitest";
import {
  FIXTURE,
  FIXTURE_PITCH_M,
  makeLed,
  makePushbutton4Leg,
  makeResistor,
  makeSupply5V,
  makeUnoLike,
} from "../test/fixtures";
import type {
  CircuitTopologySnapshot,
  ComponentDef,
  GndPinDef,
  JumperWire,
  NetLogicLevel,
  PinAddress,
  PinRef,
  PlacedComponent,
  PowerInPinDef,
  PowerOutPinDef,
  SafeId,
  SignalPinDef,
} from "../types/circuit";
import { formatPinAddress } from "../utils/breadboardGrid";
import { solveDcNetwork } from "./dcNodalSolver";
import { buildNets } from "./unionFindNetlist";
import {
  deriveSolveMasks,
  pinI2tLimitA2s,
  validate,
  type ValidateResult,
} from "./faultValidator";

// ---------------------------------------------------------------------------
// Test helpers
// ---------------------------------------------------------------------------

const DT = 1 / 60;

function deskComp(instanceId: SafeId, defId: SafeId): PlacedComponent {
  return {
    instanceId,
    defId,
    calibratedModelVersion: 1,
    placement: {
      kind: "DESK",
      position: [0, 0, 0],
      yawRad: 0,
    },
  };
}

function wire(
  id: SafeId,
  fromInst: SafeId,
  fromPin: SafeId,
  toInst: SafeId,
  toPin: SafeId
): JumperWire {
  const from: PinRef = { kind: "PIN", instanceId: fromInst, pinId: fromPin };
  const to: PinRef = { kind: "PIN", instanceId: toInst, pinId: toPin };
  return { id, from, to, color: "#ff0000" };
}

function makeRegistry(defs: ComponentDef[]): (defId: SafeId) => ComponentDef | undefined {
  const map = new Map<SafeId, ComponentDef>();
  for (const def of defs) {
    map.set(def.id, def);
  }
  return (defId) => map.get(defId);
}

function emptyState(): {
  burntInstanceIds: Set<SafeId>;
  latchedOverloadIds: Set<SafeId>;
  damagedPinAddresses: Set<PinAddress>;
  i2tAccumulatorsA2s: Map<string, number>;
  flashTimersSec: Map<SafeId, number>;
} {
  return {
    burntInstanceIds: new Set(),
    latchedOverloadIds: new Set(),
    damagedPinAddresses: new Set(),
    i2tAccumulatorsA2s: new Map(),
    flashTimersSec: new Map(),
  };
}

function makeCustomSupply(opts: {
  id: SafeId;
  volts: number;
  internalOhm: number;
  sourceMaxMa: number;
  posMaxCurrentMa: number;
  negMaxCurrentMa: number;
}): ComponentDef {
  const p = FIXTURE_PITCH_M;
  const pinPos: PowerOutPinDef = {
    id: "POS",
    label: "+V",
    type: "POWER_OUT",
    nominalVoltage: opts.volts,
    maxCurrentMa: opts.posMaxCurrentMa,
    internalOhm: opts.internalOhm,
    localPosition: [p, 0, 0],
    normal: [0, 1, 0],
  };
  const pinNeg: GndPinDef = {
    id: "NEG",
    label: "GND",
    type: "GND",
    maxCurrentMa: opts.negMaxCurrentMa,
    internalOhm: opts.internalOhm,
    localPosition: [-p, 0, 0],
    normal: [0, 1, 0],
  };
  return {
    id: opts.id,
    modelVersion: 1,
    modelScale: 1,
    name: opts.id,
    category: "POWER",
    modelUrl: "/models/test.glb",
    mountStyle: "DESK_FREE",
    boundingBox: [4 * p, 2 * p, 2 * p],
    pins: [pinPos, pinNeg],
    model: {
      kind: "SOURCE",
      posPinId: "POS",
      negPinId: "NEG",
      volts: opts.volts,
      maxMa: opts.sourceMaxMa,
      internalOhm: opts.internalOhm,
    },
  };
}

function makeSensorDevice(id: SafeId): ComponentDef {
  const p = FIXTURE_PITCH_M;
  const vcc: PowerInPinDef = {
    id: "VCC",
    label: "VCC",
    type: "POWER_IN",
    nominalVoltage: 5,
    maxVoltage: 5.5,
    polarized: true,
    maxCurrentMa: 200,
    localPosition: [-p, 0, 0],
    normal: [0, 1, 0],
  };
  const gnd: GndPinDef = {
    id: "GND",
    label: "GND",
    type: "GND",
    maxCurrentMa: 200,
    internalOhm: 0.1,
    localPosition: [0, 0, 0],
    normal: [0, 1, 0],
  };
  const sigIn: SignalPinDef = {
    id: "SIG_IN",
    label: "SIG_IN",
    type: "SIGNAL_IN",
    nominalVoltage: 5,
    maxVoltage: 5.5,
    inputOhm: 100000,
    requiredDriven: false,
    localPosition: [p, 0, 0],
    normal: [0, 1, 0],
  };
  return {
    id,
    modelVersion: 1,
    modelScale: 1,
    name: id,
    category: "SENSOR",
    modelUrl: "/models/test.glb",
    mountStyle: "DESK_FREE",
    boundingBox: [4 * p, 2 * p, 2 * p],
    pins: [vcc, gnd, sigIn],
    model: {
      kind: "GENERIC_PASSIVE",
      pinA: "VCC",
      pinB: "GND",
      ohms: 1000,
    },
  };
}

function openSetFromState(
  state: Pick<ValidateResult, "burntInstanceIds" | "latchedOverloadIds">,
  getDef: (defId: SafeId) => ComponentDef | undefined,
  snapshot: CircuitTopologySnapshot
): Set<SafeId> {
  const open = new Set<SafeId>(state.burntInstanceIds);
  for (const comp of snapshot.components) {
    if (!state.latchedOverloadIds.has(comp.instanceId)) continue;
    const def = getDef(comp.defId);
    if (def && (def.model.kind === "SOURCE" || def.model.kind === "MCU")) {
      open.add(comp.instanceId);
    }
  }
  return open;
}

// ---------------------------------------------------------------------------
// Test suite
// ---------------------------------------------------------------------------

describe("faultValidator (Task 1.5a)", () => {
  it("(a) POS wired to NEG emits DEAD_SHORT via DSU pre-check, latches source, and stays identical on re-solve/re-validate", () => {
    const supply = makeSupply5V();
    const getDef = makeRegistry([supply]);
    const snapshot: CircuitTopologySnapshot = {
      components: [deskComp("sup1", supply.id)],
      wires: [wire("w1", "sup1", "POS", "sup1", "NEG")],
    };

    const netBuild = buildNets(snapshot, getDef, 1);
    const solve1 = solveDcNetwork({
      netBuild,
      snapshot,
      getDef,
      powerEnabled: true,
      inputStates: new Map(),
    });

    const s0 = emptyState();
    const val1 = validate({
      solveResult: solve1,
      netBuild,
      snapshot,
      getDef,
      powerEnabled: true,
      dtSec: DT,
      ...s0,
    });

    expect(val1.faults.map((f) => f.kind)).toEqual(["DEAD_SHORT"]);
    expect(val1.latchedOverloadIds.has("sup1")).toBe(true);
    expect(val1.instanceStates.get("sup1")).toBe("OVERLOADED");

    // Re-solve with openInstanceIds = burntInstanceIds U latched SOURCE ids
    const openIds = openSetFromState(val1, getDef, snapshot);
    const solve2 = solveDcNetwork({
      netBuild,
      snapshot,
      getDef,
      powerEnabled: true,
      inputStates: new Map(),
      openInstanceIds: openIds,
    });
    const val2 = validate({
      solveResult: solve2,
      netBuild,
      snapshot,
      getDef,
      powerEnabled: true,
      dtSec: DT,
      burntInstanceIds: val1.burntInstanceIds,
      latchedOverloadIds: val1.latchedOverloadIds,
      damagedPinAddresses: val1.damagedPinAddresses,
      i2tAccumulatorsA2s: val1.i2tAccumulatorsA2s,
      flashTimersSec: val1.flashTimersSec,
    });

    expect(val2.faults).toEqual(val1.faults);
    expect(val2.latchedOverloadIds.has("sup1")).toBe(true);
  });

  // (b) GPIO HIGH -> LED -> GND:
  //   I = (5 - 2.0) / (25 + 20) = 3 / 45 = 66.667 mA
  //   LED: imax = 20 mA (0.02 A), limit = 1.2 * 0.02^2 = 0.00048 A^2s
  //   rate = (1/15)^2 - 0.02^2 = 0.0040444 A^2/s -> t = 0.1187 s -> FLASHING at step 8
  //   Flash 0.2 s (12 steps at dt=1/60) -> BURNT at step 20 or 21.
  it("(b) GPIO HIGH -> LED -> GND orders LED_OVERCURRENT then PIN_OVERCURRENT, flashes LED at step 8, burns at step 20-21, and clears after BURNT", () => {
    const uno = makeUnoLike();
    const led = makeLed();
    const getDef = makeRegistry([uno, led]);

    const snapshot: CircuitTopologySnapshot = {
      components: [deskComp("uno1", uno.id), deskComp("led1", led.id)],
      wires: [
        wire("w1", "uno1", "D2", "led1", "A"),
        wire("w2", "led1", "K", "uno1", "GND1"),
      ],
    };

    const netBuild = buildNets(snapshot, getDef, 1);
    const pinDriveStates = new Map<PinAddress, NetLogicLevel>([
      [formatPinAddress("uno1", "D2"), "HIGH"],
    ]);

    let state = emptyState();
    let flashingStep = -1;
    let burntStep = -1;
    let gpioAccAtBurnt = 0;

    for (let step = 1; step <= 25; step++) {
      const openIds = openSetFromState(state, getDef, snapshot);
      const solveResult = solveDcNetwork({
        netBuild,
        snapshot,
        getDef,
        powerEnabled: true,
        inputStates: new Map(),
        pinDriveStates,
        openInstanceIds: openIds,
      });

      if (step === 1) {
        expect(solveResult.branchCurrentsMa.get("led1:A->K")).toBeCloseTo(3000 / 45, 2);
      }

      const res = validate({
        solveResult,
        netBuild,
        snapshot,
        getDef,
        powerEnabled: true,
        dtSec: DT,
        pinDriveStates,
        ...state,
      });

      if (step === 1) {
        expect(res.faults.map((f) => f.kind)).toEqual([
          "LED_OVERCURRENT",
          "PIN_OVERCURRENT",
        ]);
      }

      if (flashingStep === -1 && res.instanceStates.get("led1") === "FLASHING") {
        flashingStep = step;
      }
      if (burntStep === -1 && res.burntInstanceIds.has("led1")) {
        burntStep = step;
        gpioAccAtBurnt = res.i2tAccumulatorsA2s.get(formatPinAddress("uno1", "D2")) ?? 0;
      }

      state = {
        burntInstanceIds: res.burntInstanceIds,
        latchedOverloadIds: res.latchedOverloadIds,
        damagedPinAddresses: res.damagedPinAddresses,
        i2tAccumulatorsA2s: res.i2tAccumulatorsA2s,
        flashTimersSec: res.flashTimersSec,
      };
    }

    expect(flashingStep).toBe(8);
    expect(burntStep).toBeGreaterThanOrEqual(20);
    expect(burntStep).toBeLessThanOrEqual(21);

    // One more step after BURNT: openInstanceIds opens LED, LED fault clears, no PIN_OVERCURRENT, GPIO accumulator does not grow
    const openAfter = openSetFromState(state, getDef, snapshot);
    const solveAfter = solveDcNetwork({
      netBuild,
      snapshot,
      getDef,
      powerEnabled: true,
      inputStates: new Map(),
      pinDriveStates,
      openInstanceIds: openAfter,
    });
    const resAfter = validate({
      solveResult: solveAfter,
      netBuild,
      snapshot,
      getDef,
      powerEnabled: true,
      dtSec: DT,
      pinDriveStates,
      ...state,
    });

    expect(resAfter.faults).toEqual([]);
    const gpioAccAfter = resAfter.i2tAccumulatorsA2s.get(formatPinAddress("uno1", "D2")) ?? 0;
    expect(gpioAccAfter).toBeLessThanOrEqual(gpioAccAtBurnt);
  });

  // (c) GPIO HIGH -> GND:
  //   uno:D2 (5 V, 25 ohm, maxCurrentMa 40) -> uno:GND1 (maxCurrentMa 500)
  //   I = 5 / 25 = 200 mA (<= 500 mA on GND1, > 40 mA on D2)
  //   limit = 1.2 * 0.04^2 = 0.00192 A^2s, rate = 0.2^2 - 0.04^2 = 0.0384 A^2/s
  //   t = 0.00192 / 0.0384 = 0.05 s -> damaged at step 3 or 4 (dt = 1/60)
  it("(c) GPIO HIGH -> GND emits PIN_OVERCURRENT on D2 (200 mA) and adds D2 to damagedPinAddresses at step 3-4 without burning MCU", () => {
    const uno = makeUnoLike();
    const getDef = makeRegistry([uno]);
    const snapshot: CircuitTopologySnapshot = {
      components: [deskComp("uno1", uno.id)],
      wires: [wire("w1", "uno1", "D2", "uno1", "GND1")],
    };

    const netBuild = buildNets(snapshot, getDef, 1);
    const d2Addr = formatPinAddress("uno1", "D2");
    const pinDriveStates = new Map<PinAddress, NetLogicLevel>([[d2Addr, "HIGH"]]);

    let state = emptyState();
    let damagedStep = -1;

    for (let step = 1; step <= 6; step++) {
      const solveResult = solveDcNetwork({
        netBuild,
        snapshot,
        getDef,
        powerEnabled: true,
        inputStates: new Map(),
        pinDriveStates,
      });

      const res = validate({
        solveResult,
        netBuild,
        snapshot,
        getDef,
        powerEnabled: true,
        dtSec: DT,
        pinDriveStates,
        ...state,
      });

      if (step === 1) {
        expect(res.faults.map((f) => f.kind)).toEqual(["PIN_OVERCURRENT"]);
        expect(res.faults[0].affectedPinAddresses).toEqual([d2Addr]);
      }

      if (damagedStep === -1 && res.damagedPinAddresses.has(d2Addr)) {
        damagedStep = step;
        expect(res.instanceStates.get("uno1")).toBe("OVERLOADED");
        expect(res.burntInstanceIds.has("uno1")).toBe(false);
      }

      state = {
        burntInstanceIds: res.burntInstanceIds,
        latchedOverloadIds: res.latchedOverloadIds,
        damagedPinAddresses: res.damagedPinAddresses,
        i2tAccumulatorsA2s: res.i2tAccumulatorsA2s,
        flashTimersSec: res.flashTimersSec,
      };
    }

    expect(damagedStep).toBeGreaterThanOrEqual(3);
    expect(damagedStep).toBeLessThanOrEqual(4);
  });

  // (d) 5V tied to 3.3V:
  //   V_node = (5/0.1 + 3.3/0.1) / (1/0.1 + 1/0.1) = 4.15 V
  //   I = (5 - 4.15) / 0.1 = 8.5 A, rEq = 4.15 / 8.5 = 0.4882 ohm <= SHORT_OHM
  //   Decision 1: ONLY RAIL_CONTENTION; masked PIN_OVERCURRENT does not accumulate I2t or latch
  it("(d) 5V tied to 3.3V reports ONLY RAIL_CONTENTION and masked faults do not accumulate I2t or latch over 60 steps", () => {
    const uno = makeUnoLike();
    const getDef = makeRegistry([uno]);
    const snapshot: CircuitTopologySnapshot = {
      components: [deskComp("uno1", uno.id)],
      wires: [wire("w1", "uno1", "5V", "uno1", "3V3")],
    };

    const netBuild = buildNets(snapshot, getDef, 1);
    const net5v = netBuild.netIndexByAddress.get(formatPinAddress("uno1", "5V"))!;

    let state = emptyState();
    for (let step = 1; step <= 60; step++) {
      const solveResult = solveDcNetwork({
        netBuild,
        snapshot,
        getDef,
        powerEnabled: true,
        inputStates: new Map(),
      });
      if (step === 1) {
        expect(solveResult.netVoltages[net5v]).toBeCloseTo(4.15, 2);
        expect(solveResult.pinInjectionsMa.get(formatPinAddress("uno1", "5V"))).toBeCloseTo(8500, 0);
      }

      const res = validate({
        solveResult,
        netBuild,
        snapshot,
        getDef,
        powerEnabled: true,
        dtSec: DT,
        ...state,
      });

      expect(res.faults.map((f) => f.kind)).toEqual(["RAIL_CONTENTION"]);
      expect(res.i2tAccumulatorsA2s.size).toBe(0);
      expect(res.burntInstanceIds.size).toBe(0);

      state = {
        burntInstanceIds: res.burntInstanceIds,
        latchedOverloadIds: res.latchedOverloadIds,
        damagedPinAddresses: res.damagedPinAddresses,
        i2tAccumulatorsA2s: res.i2tAccumulatorsA2s,
        flashTimersSec: res.flashTimersSec,
      };
    }
  });

  // (e) GPIO HIGH tied to GPIO LOW:
  //   V_node = 2.5 V, I = 2.5 / 25 = 100 mA -> GPIO_CONTENTION masks PIN_OVERCURRENT
  it("(e) GPIO HIGH tied to GPIO LOW reports ONLY GPIO_CONTENTION (node 2.5 V, 100 mA)", () => {
    const uno = makeUnoLike();
    const getDef = makeRegistry([uno]);
    const snapshot: CircuitTopologySnapshot = {
      components: [deskComp("uno1", uno.id)],
      wires: [wire("w1", "uno1", "D2", "uno1", "D3")],
    };

    const netBuild = buildNets(snapshot, getDef, 1);
    const d2Addr = formatPinAddress("uno1", "D2");
    const d3Addr = formatPinAddress("uno1", "D3");
    const pinDriveStates = new Map<PinAddress, NetLogicLevel>([
      [d2Addr, "HIGH"],
      [d3Addr, "LOW"],
    ]);

    const solveResult = solveDcNetwork({
      netBuild,
      snapshot,
      getDef,
      powerEnabled: true,
      inputStates: new Map(),
      pinDriveStates,
    });
    const d2Net = netBuild.netIndexByAddress.get(d2Addr)!;
    expect(solveResult.netVoltages[d2Net]).toBeCloseTo(2.5, 2);
    expect(solveResult.pinInjectionsMa.get(d2Addr)).toBeCloseTo(100, 1);

    const res = validate({
      solveResult,
      netBuild,
      snapshot,
      getDef,
      powerEnabled: true,
      dtSec: DT,
      pinDriveStates,
      ...emptyState(),
    });

    expect(res.faults.map((f) => f.kind)).toEqual(["GPIO_CONTENTION"]);
  });

  it("(f) source above 5.5 V on GPIO emits OVER_VOLTAGE and burns MCU immediately with no flash", () => {
    const sup65 = makeCustomSupply({
      id: "sup_6v5",
      volts: 6.5,
      internalOhm: 0.1,
      sourceMaxMa: 1000,
      posMaxCurrentMa: 1000,
      negMaxCurrentMa: 1000,
    });
    const uno = makeUnoLike();
    const getDef = makeRegistry([sup65, uno]);
    const snapshot: CircuitTopologySnapshot = {
      components: [deskComp("sup1", sup65.id), deskComp("uno1", uno.id)],
      wires: [
        wire("w1", "sup1", "POS", "uno1", "D2"),
        wire("w2", "sup1", "NEG", "uno1", "GND1"),
      ],
    };

    const netBuild = buildNets(snapshot, getDef, 1);
    const solveResult = solveDcNetwork({
      netBuild,
      snapshot,
      getDef,
      powerEnabled: true,
      inputStates: new Map(),
    });

    const res = validate({
      solveResult,
      netBuild,
      snapshot,
      getDef,
      powerEnabled: true,
      dtSec: DT,
      ...emptyState(),
    });

    expect(res.faults.map((f) => f.kind)).toEqual(["OVER_VOLTAGE"]);
    expect(res.burntInstanceIds.has("uno1")).toBe(true);
    expect(res.instanceStates.get("uno1")).toBe("BURNT");
    expect(res.flashTimersSec.has("uno1")).toBe(false);
  });

  it("(g) undriven INPUT pin referenced by active program emits FLOATING_PIN", () => {
    const uno = makeUnoLike();
    const getDef = makeRegistry([uno]);
    const snapshot: CircuitTopologySnapshot = {
      components: [deskComp("uno1", uno.id)],
      wires: [],
    };

    const netBuild = buildNets(snapshot, getDef, 1);
    const d2Addr = formatPinAddress("uno1", "D2");
    const solveResult = solveDcNetwork({
      netBuild,
      snapshot,
      getDef,
      powerEnabled: true,
      inputStates: new Map(),
    });

    const res = validate({
      solveResult,
      netBuild,
      snapshot,
      getDef,
      powerEnabled: true,
      dtSec: DT,
      activeProgramPinAddresses: new Set([d2Addr]),
      ...emptyState(),
    });

    expect(res.faults.map((f) => f.kind)).toEqual(["FLOATING_PIN"]);
    expect(res.faults[0].severity).toBe("WARN");
    expect(res.faults[0].affectedPinAddresses).toEqual([d2Addr]);
  });

  it("(i) DEAD_SHORT suppresses PIN_OVERCURRENT on supply POS/NEG and stays emitted while latched", () => {
    const supply = makeSupply5V();
    const button = makePushbutton4Leg();
    const getDef = makeRegistry([supply, button]);
    const snapshot: CircuitTopologySnapshot = {
      components: [deskComp("sup1", supply.id), deskComp("sw1", button.id)],
      wires: [
        wire("w1", "sup1", "POS", "sw1", "P1A"),
        wire("w2", "sw1", "P2A", "sup1", "NEG"),
      ],
    };

    const netBuild = buildNets(snapshot, getDef, 1);
    const inputStates = new Map([["sw1", new Map([["pressed", true]])]]);
    const solve1 = solveDcNetwork({
      netBuild,
      snapshot,
      getDef,
      powerEnabled: true,
      inputStates,
    });

    const val1 = validate({
      solveResult: solve1,
      netBuild,
      snapshot,
      getDef,
      powerEnabled: true,
      dtSec: DT,
      ...emptyState(),
    });

    // PIN_OVERCURRENT on sup1:POS / sup1:NEG is masked by DEAD_SHORT
    expect(val1.faults.map((f) => f.kind)).toEqual(["DEAD_SHORT"]);
    expect(val1.latchedOverloadIds.has("sup1")).toBe(true);

    // Re-solve with sup1 open: post-solve check no longer sees current, but validate() still emits DEAD_SHORT
    const openIds = openSetFromState(val1, getDef, snapshot);
    const solve2 = solveDcNetwork({
      netBuild,
      snapshot,
      getDef,
      powerEnabled: true,
      inputStates,
      openInstanceIds: openIds,
    });
    const val2 = validate({
      solveResult: solve2,
      netBuild,
      snapshot,
      getDef,
      powerEnabled: true,
      dtSec: DT,
      burntInstanceIds: val1.burntInstanceIds,
      latchedOverloadIds: val1.latchedOverloadIds,
      damagedPinAddresses: val1.damagedPinAddresses,
      i2tAccumulatorsA2s: val1.i2tAccumulatorsA2s,
      flashTimersSec: val1.flashTimersSec,
    });

    expect(val2.faults.map((f) => f.kind)).toEqual(["DEAD_SHORT"]);
  });

  it("(j) NO_COMMON_GROUND emits WARN and puts device input pin in noCommonGroundPinAddresses (reads Z)", () => {
    const uno = makeUnoLike();
    const sensor = makeSensorDevice("sensor_dev");
    const getDef = makeRegistry([uno, sensor]);
    const snapshot: CircuitTopologySnapshot = {
      components: [deskComp("uno1", uno.id), deskComp("sen1", sensor.id)],
      wires: [wire("w1", "uno1", "D2", "sen1", "SIG_IN")],
    };

    const netBuild = buildNets(snapshot, getDef, 1);
    const pinDriveStates = new Map<PinAddress, NetLogicLevel>([
      [formatPinAddress("uno1", "D2"), "HIGH"],
    ]);
    const solveResult = solveDcNetwork({
      netBuild,
      snapshot,
      getDef,
      powerEnabled: true,
      inputStates: new Map(),
      pinDriveStates,
    });

    const res = validate({
      solveResult,
      netBuild,
      snapshot,
      getDef,
      powerEnabled: true,
      dtSec: DT,
      pinDriveStates,
      ...emptyState(),
    });

    expect(res.faults.map((f) => f.kind)).toEqual(["NO_COMMON_GROUND"]);
    expect(res.faults[0].severity).toBe("WARN");
    expect(res.noCommonGroundPinAddresses.has(formatPinAddress("sen1", "SIG_IN"))).toBe(true);
  });

  // (l) 1 A through 500 mA pin:
  //   Test-only SOURCE: POWER_OUT maxCurrentMa=500, SOURCE.maxMa=2000, NEG GND maxCurrentMa=2000, 5V, 0.1 ohm
  //   Series with 4.9 ohm resistor to GND -> I = 5 / (0.1 + 4.9) = 1.0 A = 1000 mA
  //   limit = 1.2 * 0.5^2 = 0.3 A^2s, rate = 1^2 - 0.5^2 = 0.75 A^2/s
  //   t_limit = 0.3 / 0.75 = 0.4 s (step 24..25); flash 0.2 s starts on crossing step -> BURNT at step 36..37 (~0.6 s)
  it("(l) 1 A through 500 mA POWER_OUT pin flashes at ~0.4 s (step 24-25) and burns at ~0.6 s (step 36-37)", () => {
    const supply = makeCustomSupply({
      id: "sup_500ma_pin",
      volts: 5,
      internalOhm: 0.1,
      sourceMaxMa: 2000,
      posMaxCurrentMa: 500,
      negMaxCurrentMa: 2000,
    });
    const r49 = makeResistor({ id: "res_4_9", ohms: 4.9 });
    const getDef = makeRegistry([supply, r49]);
    const snapshot: CircuitTopologySnapshot = {
      components: [deskComp("sup1", supply.id), deskComp("r1", r49.id)],
      wires: [
        wire("w1", "sup1", "POS", "r1", "A"),
        wire("w2", "r1", "B", "sup1", "NEG"),
      ],
    };

    const netBuild = buildNets(snapshot, getDef, 1);
    let state = emptyState();
    let flashingStep = -1;
    let burntStep = -1;

    for (let step = 1; step <= 45; step++) {
      const openIds = openSetFromState(state, getDef, snapshot);
      const solveResult = solveDcNetwork({
        netBuild,
        snapshot,
        getDef,
        powerEnabled: true,
        inputStates: new Map(),
        openInstanceIds: openIds,
      });

      const res = validate({
        solveResult,
        netBuild,
        snapshot,
        getDef,
        powerEnabled: true,
        dtSec: DT,
        ...state,
      });

      if (step === 1) {
        expect(res.faults.map((f) => f.kind)).toEqual(["PIN_OVERCURRENT"]);
      }
      if (flashingStep === -1 && res.instanceStates.get("sup1") === "FLASHING") {
        flashingStep = step;
      }
      if (burntStep === -1 && res.burntInstanceIds.has("sup1")) {
        burntStep = step;
      }

      state = {
        burntInstanceIds: res.burntInstanceIds,
        latchedOverloadIds: res.latchedOverloadIds,
        damagedPinAddresses: res.damagedPinAddresses,
        i2tAccumulatorsA2s: res.i2tAccumulatorsA2s,
        flashTimersSec: res.flashTimersSec,
      };
    }

    expect(flashingStep).toBeGreaterThanOrEqual(24);
    expect(flashingStep).toBeLessThanOrEqual(25);
    expect(burntStep).toBeGreaterThanOrEqual(36);
    expect(burntStep).toBeLessThanOrEqual(37);
  });

  it("(x1) reversed polarized POWER_IN emits REVERSE_POLARITY", () => {
    const supply = makeSupply5V();
    const sensor = makeSensorDevice("sensor_rev");
    const getDef = makeRegistry([supply, sensor]);
    const snapshot: CircuitTopologySnapshot = {
      components: [deskComp("sup1", supply.id), deskComp("sen1", sensor.id)],
      wires: [
        wire("w1", "sup1", "POS", "sen1", "GND"),
        wire("w2", "sup1", "NEG", "sen1", "VCC"),
      ],
    };

    const netBuild = buildNets(snapshot, getDef, 1);
    const solveResult = solveDcNetwork({
      netBuild,
      snapshot,
      getDef,
      powerEnabled: true,
      inputStates: new Map(),
    });

    const res = validate({
      solveResult,
      netBuild,
      snapshot,
      getDef,
      powerEnabled: true,
      dtSec: DT,
      ...emptyState(),
    });

    expect(res.faults.map((f) => f.kind)).toEqual(["REVERSE_POLARITY"]);
  });

  // (x2) MCU 5V rail -> closed pushbutton (0.1 ohm) -> MCU GND:
  //   I = 5 / (0.1 + 0.1) = 25 A, V_term = 2.5 V, rEq = 2.5 / 25 = 0.1 ohm <= SHORT_OHM
  it("(x2) MCU 5V rail -> closed pushbutton -> MCU GND emits DEAD_SHORT via post-solve check, latches MCU, and stays emitted while latched", () => {
    const uno = makeUnoLike();
    const button = makePushbutton4Leg();
    const getDef = makeRegistry([uno, button]);
    const snapshot: CircuitTopologySnapshot = {
      components: [deskComp("uno1", uno.id), deskComp("sw1", button.id)],
      wires: [
        wire("w1", "uno1", "5V", "sw1", "P1A"),
        wire("w2", "sw1", "P2A", "uno1", "GND1"),
      ],
    };

    const netBuild = buildNets(snapshot, getDef, 1);
    const inputStates = new Map([["sw1", new Map([["pressed", true]])]]);
    const solve1 = solveDcNetwork({
      netBuild,
      snapshot,
      getDef,
      powerEnabled: true,
      inputStates,
    });

    const val1 = validate({
      solveResult: solve1,
      netBuild,
      snapshot,
      getDef,
      powerEnabled: true,
      dtSec: DT,
      ...emptyState(),
    });

    expect(val1.faults.map((f) => f.kind)).toEqual(["DEAD_SHORT"]);
    expect(val1.latchedOverloadIds.has("uno1")).toBe(true);

    const openIds = openSetFromState(val1, getDef, snapshot);
    const solve2 = solveDcNetwork({
      netBuild,
      snapshot,
      getDef,
      powerEnabled: true,
      inputStates,
      openInstanceIds: openIds,
    });
    const val2 = validate({
      solveResult: solve2,
      netBuild,
      snapshot,
      getDef,
      powerEnabled: true,
      dtSec: DT,
      burntInstanceIds: val1.burntInstanceIds,
      latchedOverloadIds: val1.latchedOverloadIds,
      damagedPinAddresses: val1.damagedPinAddresses,
      i2tAccumulatorsA2s: val1.i2tAccumulatorsA2s,
      flashTimersSec: val1.flashTimersSec,
    });

    expect(val2.faults.map((f) => f.kind)).toEqual(["DEAD_SHORT"]);
  });

  it("(x3) I2t accumulator recovers (decays) when current drops to <= Imax", () => {
    const uno = makeUnoLike();
    const led = makeLed();
    const getDef = makeRegistry([uno, led]);
    const snapshot: CircuitTopologySnapshot = {
      components: [deskComp("uno1", uno.id), deskComp("led1", led.id)],
      wires: [
        wire("w1", "uno1", "D2", "led1", "A"),
        wire("w2", "led1", "K", "uno1", "GND1"),
      ],
    };

    const netBuild = buildNets(snapshot, getDef, 1);
    const d2Addr = formatPinAddress("uno1", "D2");
    const highDrive = new Map<PinAddress, NetLogicLevel>([[d2Addr, "HIGH"]]);
    const lowDrive = new Map<PinAddress, NetLogicLevel>([[d2Addr, "LOW"]]);

    const solveHigh = solveDcNetwork({
      netBuild,
      snapshot,
      getDef,
      powerEnabled: true,
      inputStates: new Map(),
      pinDriveStates: highDrive,
    });
    const res1 = validate({
      solveResult: solveHigh,
      netBuild,
      snapshot,
      getDef,
      powerEnabled: true,
      dtSec: DT,
      pinDriveStates: highDrive,
      ...emptyState(),
    });
    const accPeak = res1.i2tAccumulatorsA2s.get("led1") ?? 0;
    expect(accPeak).toBeGreaterThan(0);

    const solveLow = solveDcNetwork({
      netBuild,
      snapshot,
      getDef,
      powerEnabled: true,
      inputStates: new Map(),
      pinDriveStates: lowDrive,
    });
    const res2 = validate({
      solveResult: solveLow,
      netBuild,
      snapshot,
      getDef,
      powerEnabled: true,
      dtSec: DT,
      pinDriveStates: lowDrive,
      burntInstanceIds: res1.burntInstanceIds,
      latchedOverloadIds: res1.latchedOverloadIds,
      damagedPinAddresses: res1.damagedPinAddresses,
      i2tAccumulatorsA2s: res1.i2tAccumulatorsA2s,
      flashTimersSec: res1.flashTimersSec,
    });

    const accAfter = res2.i2tAccumulatorsA2s.get("led1") ?? 0;
    const expectedAfter = Math.max(0, accPeak - (FIXTURE.LED_IMAX_MA / 1000) ** 2 * DT);
    expect(accAfter).toBeCloseTo(expectedAfter, 8);
    expect(accAfter).toBeLessThan(accPeak);
  });

  it("(x4) powerEnabled = false accumulates nothing and preserves existing latches", () => {
    const supply = makeSupply5V();
    const getDef = makeRegistry([supply]);
    const snapshot: CircuitTopologySnapshot = {
      components: [deskComp("sup1", supply.id)],
      wires: [wire("w1", "sup1", "POS", "sup1", "NEG")],
    };

    const netBuild = buildNets(snapshot, getDef, 1);
    const solveOff = solveDcNetwork({
      netBuild,
      snapshot,
      getDef,
      powerEnabled: false,
      inputStates: new Map(),
    });

    const res = validate({
      solveResult: solveOff,
      netBuild,
      snapshot,
      getDef,
      powerEnabled: false,
      dtSec: DT,
      burntInstanceIds: new Set(["sup1"]),
      latchedOverloadIds: new Set(["sup1"]),
      damagedPinAddresses: new Set(["uno1:D2"]),
      i2tAccumulatorsA2s: new Map([["led1", 0.0001]]),
      flashTimersSec: new Map([["led1", 0.1]]),
    });

    expect(res.faults).toEqual([]);
    expect(res.burntInstanceIds.has("sup1")).toBe(true);
    expect(res.latchedOverloadIds.has("sup1")).toBe(true);
    expect(res.damagedPinAddresses.has("uno1:D2")).toBe(true);
    expect(res.i2tAccumulatorsA2s.get("led1")).toBe(0.0001);
    expect(res.flashTimersSec.get("led1")).toBe(0.1);
  });

  it("(y2) deriveSolveMasks separates burnt, latched SOURCE, latched MCU, and damaged pins without mutating inputs", () => {
    const led = makeLed();
    const supply = makeSupply5V();
    const uno = makeUnoLike();
    const getDef = makeRegistry([led, supply, uno]);

    const snapshot: CircuitTopologySnapshot = {
      components: [
        deskComp("led1", led.id),
        deskComp("sup1", supply.id),
        deskComp("uno1", uno.id),
      ],
      wires: [],
    };

    const d2Addr = formatPinAddress("uno1", "D2");
    const d3Addr = formatPinAddress("uno1", "D3");
    const inputDriveStates = new Map<PinAddress, NetLogicLevel>([
      [d2Addr, "HIGH"],
      [d3Addr, "LOW"],
    ]);

    const masks = deriveSolveMasks({
      snapshot,
      getDef,
      burntInstanceIds: new Set(["led1"]),
      latchedOverloadIds: new Set(["sup1", "uno1"]),
      damagedPinAddresses: new Set([d2Addr]),
      pinDriveStates: inputDriveStates,
    });

    expect(masks.openInstanceIds).toEqual(new Set(["led1", "sup1"]));
    expect(masks.railsOffInstanceIds).toEqual(new Set(["uno1"]));
    expect(masks.pinDriveStates.get(d2Addr)).toBe("Z");
    expect(masks.pinDriveStates.get(d3Addr)).toBe("LOW");
    expect(inputDriveStates.get(d2Addr)).toBe("HIGH");
    expect(inputDriveStates.get(d3Addr)).toBe("LOW");
  });

  it("(y3) latched MCU with D2 HIGH -> GND emits both PIN_OVERCURRENT and latched DEAD_SHORT and damages D2 at step 3-4", () => {
    const uno = makeUnoLike();
    const getDef = makeRegistry([uno]);
    const snapshot: CircuitTopologySnapshot = {
      components: [deskComp("uno1", uno.id)],
      wires: [wire("w1", "uno1", "D2", "uno1", "GND1")],
    };

    const netBuild = buildNets(snapshot, getDef, 1);
    const d2Addr = formatPinAddress("uno1", "D2");
    const baseDriveStates = new Map<PinAddress, NetLogicLevel>([[d2Addr, "HIGH"]]);

    let state = emptyState();
    state.latchedOverloadIds.add("uno1");

    let damagedStep = -1;
    let firstFaultKinds: string[] = [];

    for (let step = 1; step <= 6; step++) {
      const masks = deriveSolveMasks({
        snapshot,
        getDef,
        burntInstanceIds: state.burntInstanceIds,
        latchedOverloadIds: state.latchedOverloadIds,
        damagedPinAddresses: state.damagedPinAddresses,
        pinDriveStates: baseDriveStates,
      });

      const solveResult = solveDcNetwork({
        netBuild,
        snapshot,
        getDef,
        powerEnabled: true,
        inputStates: new Map(),
        pinDriveStates: masks.pinDriveStates,
        openInstanceIds: masks.openInstanceIds,
        railsOffInstanceIds: masks.railsOffInstanceIds,
      });

      const res = validate({
        solveResult,
        netBuild,
        snapshot,
        getDef,
        powerEnabled: true,
        dtSec: DT,
        pinDriveStates: masks.pinDriveStates,
        burntInstanceIds: state.burntInstanceIds,
        latchedOverloadIds: state.latchedOverloadIds,
        damagedPinAddresses: state.damagedPinAddresses,
        i2tAccumulatorsA2s: state.i2tAccumulatorsA2s,
        flashTimersSec: state.flashTimersSec,
      });

      if (step === 1) {
        firstFaultKinds = res.faults.map((f) => f.kind);
      }
      if (damagedStep === -1 && res.damagedPinAddresses.has(d2Addr)) {
        damagedStep = step;
      }

      state = {
        burntInstanceIds: res.burntInstanceIds,
        latchedOverloadIds: res.latchedOverloadIds,
        damagedPinAddresses: res.damagedPinAddresses,
        i2tAccumulatorsA2s: res.i2tAccumulatorsA2s,
        flashTimersSec: res.flashTimersSec,
      };
    }

    expect(firstFaultKinds).toContain("DEAD_SHORT");
    expect(firstFaultKinds).toContain("PIN_OVERCURRENT");
    expect(damagedStep).toBeGreaterThanOrEqual(3);
    expect(damagedStep).toBeLessThanOrEqual(4);
    expect(state.burntInstanceIds.has("uno1")).toBe(false);
  });

  it("(y4) latched MCU with D2 HIGH tied to D3 LOW emits GPIO_CONTENTION at 2.5 V and 100 mA", () => {
    const uno = makeUnoLike();
    const getDef = makeRegistry([uno]);
    const snapshot: CircuitTopologySnapshot = {
      components: [deskComp("uno1", uno.id)],
      wires: [wire("w1", "uno1", "D2", "uno1", "D3")],
    };

    const netBuild = buildNets(snapshot, getDef, 1);
    const d2Addr = formatPinAddress("uno1", "D2");
    const d3Addr = formatPinAddress("uno1", "D3");
    const baseDriveStates = new Map<PinAddress, NetLogicLevel>([
      [d2Addr, "HIGH"],
      [d3Addr, "LOW"],
    ]);

    const state = emptyState();
    state.latchedOverloadIds.add("uno1");

    const masks = deriveSolveMasks({
      snapshot,
      getDef,
      burntInstanceIds: state.burntInstanceIds,
      latchedOverloadIds: state.latchedOverloadIds,
      damagedPinAddresses: state.damagedPinAddresses,
      pinDriveStates: baseDriveStates,
    });

    const solveResult = solveDcNetwork({
      netBuild,
      snapshot,
      getDef,
      powerEnabled: true,
      inputStates: new Map(),
      pinDriveStates: masks.pinDriveStates,
      openInstanceIds: masks.openInstanceIds,
      railsOffInstanceIds: masks.railsOffInstanceIds,
    });

    const sharedNet = netBuild.netIndexByAddress.get(d2Addr)!;
    expect(solveResult.netVoltages[sharedNet]).toBeCloseTo(2.5, 4);
    expect(solveResult.pinInjectionsMa.get(d2Addr) ?? 0).toBeCloseTo(100, 2);

    const res = validate({
      solveResult,
      netBuild,
      snapshot,
      getDef,
      powerEnabled: true,
      dtSec: DT,
      pinDriveStates: masks.pinDriveStates,
      burntInstanceIds: state.burntInstanceIds,
      latchedOverloadIds: state.latchedOverloadIds,
      damagedPinAddresses: state.damagedPinAddresses,
      i2tAccumulatorsA2s: state.i2tAccumulatorsA2s,
      flashTimersSec: state.flashTimersSec,
    });

    const kinds = res.faults.map((f) => f.kind);
    expect(kinds).toContain("GPIO_CONTENTION");
    expect(kinds).toContain("DEAD_SHORT");
  });

  // Hand numbers:
  //   makeUnoLike() 5V rail: internalOhm = 0.1, maxCurrentMa = 500; res_4_9: ohms = 4.9.
  //   I = 5 / (0.1 + 4.9) = 1.0 A = 2x 500 mA rating; excess = 1^2 - 0.5^2 = 0.75 A^2.
  //   Per step at 1/60 s = 0.0125 A^2s; limit = 1.2 * 0.5^2 = 0.3 A^2s.
  //   FLASHING at step 24 (allow +1 -> 24..25), BURNT 12 steps later = step 36 (allow +1 -> 36..37).
  it("(l2) MCU 5V rail into 4.9 ohm resistor flashes at step 24-25 and burns at step 36-37", () => {
    const uno = makeUnoLike();
    const r49 = makeResistor({ id: "res_4_9", ohms: 4.9 });
    const getDef = makeRegistry([uno, r49]);
    const snapshot: CircuitTopologySnapshot = {
      components: [deskComp("mcu1", uno.id), deskComp("r1", r49.id)],
      wires: [
        wire("w1", "mcu1", "5V", "r1", "A"),
        wire("w2", "r1", "B", "mcu1", "GND1"),
      ],
    };

    const netBuild = buildNets(snapshot, getDef, 1);
    let state = emptyState();
    let flashingStep = -1;
    let burntStep = -1;

    for (let step = 1; step <= 45; step++) {
      const masks = deriveSolveMasks({
        snapshot,
        getDef,
        burntInstanceIds: state.burntInstanceIds,
        latchedOverloadIds: state.latchedOverloadIds,
        damagedPinAddresses: state.damagedPinAddresses,
      });

      const solveResult = solveDcNetwork({
        netBuild,
        snapshot,
        getDef,
        powerEnabled: true,
        inputStates: new Map(),
        pinDriveStates: masks.pinDriveStates,
        openInstanceIds: masks.openInstanceIds,
        railsOffInstanceIds: masks.railsOffInstanceIds,
      });

      const res = validate({
        solveResult,
        netBuild,
        snapshot,
        getDef,
        powerEnabled: true,
        dtSec: DT,
        pinDriveStates: masks.pinDriveStates,
        ...state,
      });

      if (flashingStep === -1 && res.instanceStates.get("mcu1") === "FLASHING") {
        flashingStep = step;
      }
      if (burntStep === -1 && res.instanceStates.get("mcu1") === "BURNT") {
        burntStep = step;
      }

      state = {
        burntInstanceIds: res.burntInstanceIds,
        latchedOverloadIds: res.latchedOverloadIds,
        damagedPinAddresses: res.damagedPinAddresses,
        i2tAccumulatorsA2s: res.i2tAccumulatorsA2s,
        flashTimersSec: res.flashTimersSec,
      };
    }

    expect(flashingStep).toBeGreaterThanOrEqual(24);
    expect(flashingStep).toBeLessThanOrEqual(25);
    expect(burntStep).toBeGreaterThanOrEqual(36);
    expect(burntStep).toBeLessThanOrEqual(37);
    expect(state.burntInstanceIds.has("mcu1")).toBe(true);
    expect(state.latchedOverloadIds.has("mcu1")).toBe(false);
  });

  it("i2t-1 fallback: pinI2tLimitA2s computes DEFAULT_I2T_FACTOR_S * (Imax/1000)^2 when explicit limit is omitted", () => {
    expect(pinI2tLimitA2s(20)).toBeCloseTo(0.00048, 10);
    expect(pinI2tLimitA2s(40, undefined)).toBeCloseTo(0.00192, 10);
  });

  it("i2t-2 explicit wins: pinI2tLimitA2s returns explicitLimit regardless of maxCurrentMa", () => {
    expect(pinI2tLimitA2s(20, 0.001)).toBe(0.001);
    expect(pinI2tLimitA2s(undefined, 0.001)).toBe(0.001);
  });
});
