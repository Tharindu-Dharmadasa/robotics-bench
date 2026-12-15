// ---------------------------------------------------------------------------
// src/simulation/dcNodalSolver.test.ts -- Tests for Task 1.4a DC Nodal Solver
// Plain ASCII only in all comments and strings.
// ---------------------------------------------------------------------------

import { describe, expect, it } from "vitest";
import fc from "fast-check";
import {
  makeBreadboard,
  makeLed,
  makePotentiometer,
  makePushbutton4Leg,
  makeResistor,
  makeSupply5V,
  makeUnoLike,
  FIXTURE,
} from "../test/fixtures";
import type {
  CircuitTopologySnapshot,
  ComponentDef,
  JumperWire,
  NetLogicLevel,
  PinAddress,
  PinRef,
  PlacedComponent,
  SafeId,
} from "../types/circuit";
import { formatPinAddress } from "../utils/breadboardGrid";
import { buildNets } from "./unionFindNetlist";
import { solveDcNetwork } from "./dcNodalSolver";

// ---------------------------------------------------------------------------
// Test helpers
// ---------------------------------------------------------------------------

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

// ---------------------------------------------------------------------------
// Test suite
// ---------------------------------------------------------------------------

describe("dcNodalSolver (Task 1.4a)", () => {
  // (a) 5V -> 220 ohm -> LED -> GND
  // Arithmetic (locked fixtures):
  //   Supply = 5.0 V, internalOhm = 0.1 ohm
  //   Resistor = 220 ohm
  //   LED vf = 2.0 V, rdOhm = 20 ohm
  //   R_total = 0.1 + 220 + 20 = 240.1 ohm
  //   I = (5.0 - 2.0) / 240.1 = 0.0124947938359 A = 12.4947938 mA
  //   V(anode) = 2.0 + 0.0124947938359 * 20 = 2.24989588 V
  //   V(supply_pos) = 5.0 - 0.0124947938359 * 0.1 = 4.99875052 V
  it("(a) 5V -> 220 ohm -> LED -> GND produces expected forward current and node voltages", () => {
    const supply = makeSupply5V();
    const resistor = makeResistor();
    const led = makeLed();
    const getDef = makeRegistry([supply, resistor, led]);

    const snapshot: CircuitTopologySnapshot = {
      components: [
        deskComp("sup1", supply.id),
        deskComp("r1", resistor.id),
        deskComp("led1", led.id),
      ],
      wires: [
        wire("w1", "sup1", "POS", "r1", "A"),
        wire("w2", "r1", "B", "led1", "A"),
        wire("w3", "led1", "K", "sup1", "NEG"),
      ],
    };

    const netBuild = buildNets(snapshot, getDef, 1);
    const result = solveDcNetwork({
      netBuild,
      snapshot,
      getDef,
      powerEnabled: true,
      inputStates: new Map(),
    });

    expect(result.converged).toBe(true);
    expect(result.ledStates.get("led1")).toBe(true);

    const expectedCurrentMa = ((5.0 - 2.0) / 240.1) * 1000;
    const ledCurrentMa = result.branchCurrentsMa.get("led1:A->K");
    const rCurrentMa = result.branchCurrentsMa.get("r1:A->B");
    expect(ledCurrentMa).toBeCloseTo(expectedCurrentMa, 3);
    expect(rCurrentMa).toBeCloseTo(expectedCurrentMa, 3);

    const anodeNet = netBuild.netIndexByAddress.get(formatPinAddress("led1", "A"))!;
    const posNet = netBuild.netIndexByAddress.get(formatPinAddress("sup1", "POS"))!;
    const gndNet = netBuild.netIndexByAddress.get(formatPinAddress("sup1", "NEG"))!;

    expect(result.netVoltages[gndNet]).toBeCloseTo(0, 6);
    expect(result.netVoltages[anodeNet]).toBeCloseTo(2.0 + (expectedCurrentMa / 1000) * 20, 4);
    expect(result.netVoltages[posNet]).toBeCloseTo(5.0 - (expectedCurrentMa / 1000) * 0.1, 4);
    expect(result.netFloatingMask[anodeNet]).toBe(0);
  });

  // (b) Reversed LED blocks forward conduction
  it("(b) reversed LED blocks conduction and stays off", () => {
    const supply = makeSupply5V();
    const resistor = makeResistor();
    const led = makeLed();
    const getDef = makeRegistry([supply, resistor, led]);

    const snapshot: CircuitTopologySnapshot = {
      components: [
        deskComp("sup1", supply.id),
        deskComp("r1", resistor.id),
        deskComp("led1", led.id),
      ],
      wires: [
        wire("w1", "sup1", "POS", "r1", "A"),
        // Reversed: cathode connected to resistor, anode connected to GND
        wire("w2", "r1", "B", "led1", "K"),
        wire("w3", "led1", "A", "sup1", "NEG"),
      ],
    };

    const netBuild = buildNets(snapshot, getDef, 1);
    const result = solveDcNetwork({
      netBuild,
      snapshot,
      getDef,
      powerEnabled: true,
      inputStates: new Map(),
    });

    expect(result.converged).toBe(true);
    expect(result.ledStates.get("led1")).toBe(false);

    const ledCurrentMa = result.branchCurrentsMa.get("led1:A->K") ?? 0;
    expect(Math.abs(ledCurrentMa)).toBeLessThan(1e-5);
  });

  // (c) Parallel LEDs with different Vf
  // Circuit: 5V -> 220 ohm -> N_mid; LED1 (vf=2.0, rd=20) N_mid -> GND; LED2 (vf=3.0, rd=20) N_mid -> GND
  // Arithmetic:
  //   Iteration 1: both off -> V(N_mid) = 5V -> both turn on
  //   Iteration 2: both on -> LED1 clamps N_mid below 3.0 V -> LED2 current <= 0 -> LED2 turns off
  //   Iteration 3: LED1 on, LED2 off -> I1 = (5.0 - 2.0) / 240.1 = 12.4947938 mA,
  //                V(N_mid) = 2.24989588 V (< 3.0 V) -> stable, converged = true
  it("(c) parallel LEDs with different Vf: lower Vf clamps node and turns off higher Vf LED", () => {
    const supply = makeSupply5V();
    const resistor = makeResistor();
    const ledLow = makeLed({ id: "led_low" });
    const ledHighBase = makeLed({ id: "led_high" });
    const ledHigh: ComponentDef = {
      ...ledHighBase,
      model: {
        kind: "LED",
        anodePinId: "A",
        cathodePinId: "K",
        vf: 3.0,
        imaxMa: FIXTURE.LED_IMAX_MA,
        rdOhm: FIXTURE.LED_RD_OHM,
      },
    };
    const getDef = makeRegistry([supply, resistor, ledLow, ledHigh]);

    const snapshot: CircuitTopologySnapshot = {
      components: [
        deskComp("sup1", supply.id),
        deskComp("r1", resistor.id),
        deskComp("led1", ledLow.id),
        deskComp("led2", ledHigh.id),
      ],
      wires: [
        wire("w1", "sup1", "POS", "r1", "A"),
        wire("w2", "r1", "B", "led1", "A"),
        wire("w3", "led1", "A", "led2", "A"),
        wire("w4", "led1", "K", "sup1", "NEG"),
        wire("w5", "led2", "K", "sup1", "NEG"),
      ],
    };

    const netBuild = buildNets(snapshot, getDef, 1);
    const result = solveDcNetwork({
      netBuild,
      snapshot,
      getDef,
      powerEnabled: true,
      inputStates: new Map(),
    });

    expect(result.converged).toBe(true);
    expect(result.ledStates.get("led1")).toBe(true);
    expect(result.ledStates.get("led2")).toBe(false);

    const expectedI1Ma = ((5.0 - 2.0) / 240.1) * 1000;
    expect(result.branchCurrentsMa.get("led1:A->K")).toBeCloseTo(expectedI1Ma, 3);
    expect(Math.abs(result.branchCurrentsMa.get("led2:A->K") ?? 0)).toBeLessThan(1e-5);
  });

  // (d) Two series resistors dividing voltage
  // Arithmetic:
  //   5V (0.1 ohm) -> R1 (220 ohm) -> N_mid -> R2 (220 ohm) -> GND
  //   R_total = 0.1 + 220 + 220 = 440.1 ohm
  //   I = 5.0 / 440.1 = 0.0113610543 A = 11.361054 mA
  //   V(N_mid) = I * 220 = 2.49943195 V
  it("(d) two series resistors divide voltage accurately", () => {
    const supply = makeSupply5V();
    const resistor = makeResistor();
    const getDef = makeRegistry([supply, resistor]);

    const snapshot: CircuitTopologySnapshot = {
      components: [
        deskComp("sup1", supply.id),
        deskComp("r1", resistor.id),
        deskComp("r2", resistor.id),
      ],
      wires: [
        wire("w1", "sup1", "POS", "r1", "A"),
        wire("w2", "r1", "B", "r2", "A"),
        wire("w3", "r2", "B", "sup1", "NEG"),
      ],
    };

    const netBuild = buildNets(snapshot, getDef, 1);
    const result = solveDcNetwork({
      netBuild,
      snapshot,
      getDef,
      powerEnabled: true,
      inputStates: new Map(),
    });

    expect(result.converged).toBe(true);
    const expectedIMa = (5.0 / 440.1) * 1000;
    const midNet = netBuild.netIndexByAddress.get(formatPinAddress("r1", "B"))!;

    expect(result.branchCurrentsMa.get("r1:A->B")).toBeCloseTo(expectedIMa, 3);
    expect(result.branchCurrentsMa.get("r2:A->B")).toBeCloseTo(expectedIMa, 3);
    expect(result.netVoltages[midNet]).toBeCloseTo((expectedIMa / 1000) * 220, 4);
  });

  // (e) Floating island => null, no NaN
  it("(e) floating island with no ground reference sets voltage to null and netFloatingMask to 1 with no NaN", () => {
    const resistor = makeResistor();
    const getDef = makeRegistry([resistor]);

    const snapshot: CircuitTopologySnapshot = {
      components: [deskComp("r1", resistor.id), deskComp("r2", resistor.id)],
      wires: [
        wire("w1", "r1", "B", "r2", "A"),
        wire("w2", "r2", "B", "r1", "A"),
      ],
    };

    const netBuild = buildNets(snapshot, getDef, 1);
    const result = solveDcNetwork({
      netBuild,
      snapshot,
      getDef,
      powerEnabled: true,
      inputStates: new Map(),
    });

    expect(result.converged).toBe(true);
    expect(result.netVoltages.length).toBe(netBuild.nets.length);
    for (let i = 0; i < netBuild.nets.length; i++) {
      expect(result.netVoltages[i]).toBeNull();
      expect(result.netFloatingMask[i]).toBe(1);
    }
    for (const current of result.branchCurrentsMa.values()) {
      expect(Number.isNaN(current)).toBe(false);
    }
  });

  // (f) Closed vs open pushbutton changes current without rebuilding DSU
  // Arithmetic:
  //   5V (0.1 ohm) -> pushbutton (0.1 ohm) -> 220 ohm -> GND
  //   Open: I = 0 mA, V(r1:A) = 0 V, V(sup1:POS) = 5.0 V (two separate islands)
  //   Closed: R_total = 0.1 + 0.1 + 220 = 220.2 ohm, I = 5.0 / 220.2 = 22.70663 mA,
  //           V(r1:A) = 0.02270663 * 220 = 4.995459 V
  it("(f) closed vs open pushbutton changes current without rebuilding DSU", () => {
    const supply = makeSupply5V();
    const pb = makePushbutton4Leg();
    const resistor = makeResistor();
    const getDef = makeRegistry([supply, pb, resistor]);

    const snapshot: CircuitTopologySnapshot = {
      components: [
        deskComp("sup1", supply.id),
        deskComp("pb1", pb.id),
        deskComp("r1", resistor.id),
      ],
      wires: [
        wire("w1", "sup1", "POS", "pb1", "P1A"),
        wire("w2", "pb1", "P2A", "r1", "A"),
        wire("w3", "r1", "B", "sup1", "NEG"),
      ],
    };

    // Build DSU once
    const netBuild = buildNets(snapshot, getDef, 1);

    const openInputs = new Map<SafeId, ReadonlyMap<SafeId, number | boolean>>([
      ["pb1", new Map([["pressed", false]])],
    ]);
    const openResult = solveDcNetwork({
      netBuild,
      snapshot,
      getDef,
      powerEnabled: true,
      inputStates: openInputs,
    });

    const rTopNet = netBuild.netIndexByAddress.get(formatPinAddress("r1", "A"))!;
    const posNet = netBuild.netIndexByAddress.get(formatPinAddress("sup1", "POS"))!;

    expect(openResult.converged).toBe(true);
    expect(Math.abs(openResult.branchCurrentsMa.get("pb1:P1A->P2A") ?? 0)).toBeLessThan(1e-5);
    // open switch leaks via GMIN (1e-9 S): about 1.1 uV across 220 ohm, §5.6.4
    expect(openResult.netVoltages[rTopNet]).toBeCloseTo(0, 5);
    expect(openResult.netVoltages[posNet]).toBeCloseTo(5.0, 4);

    // Close pushbutton with the SAME netBuild
    const closedInputs = new Map<SafeId, ReadonlyMap<SafeId, number | boolean>>([
      ["pb1", new Map([["pressed", true]])],
    ]);
    const closedResult = solveDcNetwork({
      netBuild,
      snapshot,
      getDef,
      powerEnabled: true,
      inputStates: closedInputs,
    });

    const expectedClosedMa = (5.0 / 220.2) * 1000;
    expect(closedResult.converged).toBe(true);
    expect(closedResult.branchCurrentsMa.get("pb1:P1A->P2A")).toBeCloseTo(expectedClosedMa, 3);
    expect(closedResult.netVoltages[rTopNet]).toBeCloseTo((expectedClosedMa / 1000) * 220, 4);
  });

  // (i) Potentiometer at 0% and 100% produces finite voltages with no NaN
  // Convention: f = fraction of totalOhms between pinA and wiper (0% => at A, 100% => at B),
  //             clamped to [0.001, 0.999].
  // Arithmetic (5V -> A, GND -> B, totalOhms = 10000, R_supply = 0.1):
  //   At 0% (f = 0.001): R_AW = 10 ohm, R_WB = 9990 ohm, R_total = 10000.1 ohm
  //     I = 5.0 / 10000.1 = 0.499995 mA
  //     V(W) = I * 9990 = 4.994950 V
  //   At 100% (f = 0.999): R_AW = 9990 ohm, R_WB = 10 ohm, R_total = 10000.1 ohm
  //     I = 5.0 / 10000.1 = 0.499995 mA
  //     V(W) = I * 10 = 0.00499995 V
  it("(i) potentiometer at 0% and 100% produces finite voltages with no NaN", () => {
    const supply = makeSupply5V();
    const pot = makePotentiometer();
    const getDef = makeRegistry([supply, pot]);

    const snapshot: CircuitTopologySnapshot = {
      components: [deskComp("sup1", supply.id), deskComp("pot1", pot.id)],
      wires: [
        wire("w1", "sup1", "POS", "pot1", "A"),
        wire("w2", "pot1", "B", "sup1", "NEG"),
      ],
    };

    const netBuild = buildNets(snapshot, getDef, 1);
    const wiperNet = netBuild.netIndexByAddress.get(formatPinAddress("pot1", "W"))!;

    const inputs0 = new Map<SafeId, ReadonlyMap<SafeId, number | boolean>>([
      ["pot1", new Map([["wiper", 0]])],
    ]);
    const res0 = solveDcNetwork({
      netBuild,
      snapshot,
      getDef,
      powerEnabled: true,
      inputStates: inputs0,
    });
    expect(res0.converged).toBe(true);
    expect(res0.netVoltages[wiperNet]).not.toBeNull();
    expect(Number.isFinite(res0.netVoltages[wiperNet])).toBe(true);
    expect(res0.netVoltages[wiperNet]).toBeCloseTo((5.0 / 10000.1) * 9990, 4);

    const inputs100 = new Map<SafeId, ReadonlyMap<SafeId, number | boolean>>([
      ["pot1", new Map([["wiper", 1]])],
    ]);
    const res100 = solveDcNetwork({
      netBuild,
      snapshot,
      getDef,
      powerEnabled: true,
      inputStates: inputs100,
    });
    expect(res100.converged).toBe(true);
    expect(res100.netVoltages[wiperNet]).not.toBeNull();
    expect(Number.isFinite(res100.netVoltages[wiperNet])).toBe(true);
    expect(res100.netVoltages[wiperNet]).toBeCloseTo((5.0 / 10000.1) * 10, 4);
  });

  // (j) GPIO HIGH -> 220 ohm -> GND
  // Arithmetic (locked fixtures):
  //   Uno-like D13: logicHighV = 5.0 V, internalOhm = 25 ohm
  //   Resistor: 220 ohm
  //   R_total = 25 + 220 = 245 ohm
  //   I = 5.0 / 245 = 0.0204081633 A = 20.408163 mA
  //   V(D13) = 5.0 - I * 25 = I * 220 = 4.4897959 V
  it("(j) GPIO HIGH -> 220 ohm -> GND drives expected current and pin voltage", () => {
    const uno = makeUnoLike();
    const resistor = makeResistor();
    const getDef = makeRegistry([uno, resistor]);

    const snapshot: CircuitTopologySnapshot = {
      components: [deskComp("uno1", uno.id), deskComp("r1", resistor.id)],
      wires: [
        wire("w1", "uno1", "D13", "r1", "A"),
        wire("w2", "r1", "B", "uno1", "GND1"),
      ],
    };

    const netBuild = buildNets(snapshot, getDef, 1);
    const pinDriveStates = new Map<PinAddress, NetLogicLevel>([
      [formatPinAddress("uno1", "D13"), "HIGH"],
    ]);

    const result = solveDcNetwork({
      netBuild,
      snapshot,
      getDef,
      powerEnabled: true,
      inputStates: new Map(),
      pinDriveStates,
    });

    const expectedIMa = (5.0 / 245) * 1000;
    const d13Net = netBuild.netIndexByAddress.get(formatPinAddress("uno1", "D13"))!;

    expect(result.converged).toBe(true);
    expect(result.branchCurrentsMa.get("r1:A->B")).toBeCloseTo(expectedIMa, 3);
    expect(result.netVoltages[d13Net]).toBeCloseTo((expectedIMa / 1000) * 220, 4);
  });

  // Power-off behavior (Decision 1: §5.6.7 zeroes net states and outputs)
  it("powerEnabled = false zeroes all netVoltages, netFloatingMask, branchCurrentsMa, and ledStates", () => {
    const supply = makeSupply5V();
    const resistor = makeResistor();
    const led = makeLed();
    const getDef = makeRegistry([supply, resistor, led]);

    const snapshot: CircuitTopologySnapshot = {
      components: [
        deskComp("sup1", supply.id),
        deskComp("r1", resistor.id),
        deskComp("led1", led.id),
      ],
      wires: [
        wire("w1", "sup1", "POS", "r1", "A"),
        wire("w2", "r1", "B", "led1", "A"),
        wire("w3", "led1", "K", "sup1", "NEG"),
      ],
    };

    const netBuild = buildNets(snapshot, getDef, 1);
    const result = solveDcNetwork({
      netBuild,
      snapshot,
      getDef,
      powerEnabled: false,
      inputStates: new Map(),
    });

    expect(result.converged).toBe(true);
    for (let i = 0; i < netBuild.nets.length; i++) {
      expect(result.netVoltages[i]).toBe(0);
      expect(result.netFloatingMask[i]).toBe(0);
    }
    for (const current of result.branchCurrentsMa.values()) {
      expect(current).toBe(0);
    }
    expect(result.ledStates.get("led1")).toBe(false);
  });

  // fast-check property: random resistor networks never produce NaN or Infinity
  it("fast-check: random resistor networks never produce NaN or Infinity in outputs", () => {
    fc.assert(
      fc.property(
        fc.array(fc.double({ min: 0.001, max: 1e6, noNaN: true }), {
          minLength: 1,
          maxLength: 6,
        }),
        fc.boolean(),
        fc.boolean(),
        (ohmsList, hasSource, powerEnabled) => {
          const supply = makeSupply5V();
          const resistors = ohmsList.map((ohms, idx) =>
            makeResistor({ id: `res_${idx}`, ohms })
          );
          const getDef = makeRegistry([supply, ...resistors]);

          const components: PlacedComponent[] = resistors.map((r, idx) =>
            deskComp(`r${idx}`, r.id)
          );
          const wires: JumperWire[] = [];

          for (let i = 0; i < resistors.length - 1; i++) {
            wires.push(wire(`w_chain_${i}`, `r${i}`, "B", `r${i + 1}`, "A"));
          }
          if (hasSource) {
            components.push(deskComp("sup1", supply.id));
            wires.push(wire("w_sup_pos", "sup1", "POS", "r0", "A"));
            wires.push(
              wire("w_sup_neg", `r${resistors.length - 1}`, "B", "sup1", "NEG")
            );
          }

          const snapshot: CircuitTopologySnapshot = { components, wires };
          const netBuild = buildNets(snapshot, getDef, 1);
          const result = solveDcNetwork({
            netBuild,
            snapshot,
            getDef,
            powerEnabled,
            inputStates: new Map(),
          });

          for (const v of result.netVoltages) {
            if (v !== null) {
              expect(Number.isFinite(v)).toBe(true);
            }
          }
          for (const current of result.branchCurrentsMa.values()) {
            expect(Number.isFinite(current)).toBe(true);
          }
        }
      ),
      { numRuns: 50 }
    );
  });
});

// ---------------------------------------------------------------------------
// Task 1.4b tests (conductor flow, KCL, short classification)
// ---------------------------------------------------------------------------

function makeTestPoint(id = "test_point_1"): ComponentDef {
  return {
    id,
    name: "Test Point",
    category: "PASSIVE",
    modelVersion: 1,
    modelUrl: "/models/test_point.glb",
    modelScale: 1,
    mountStyle: "DESK_FREE",
    boundingBox: [0.01, 0.01, 0.01],
    pins: [
      {
        id: "P",
        label: "P",
        type: "PASSIVE",
        localPosition: [0, 0, 0],
        normal: [0, 1, 0],
        maxVoltage: 12,
      },
    ],
    model: { kind: "GENERIC_PASSIVE", pinA: "P", pinB: "P_UNUSED", ohms: 1e6 },
  };
}

describe("dcNodalSolver (Task 1.4b)", () => {
  // (g-1) 3-pin net with two wires: sup1:POS --(w1)--> mid1:P --(w2)--> r1:A
  //   mid1 is a test-only 1-pin GENERIC_PASSIVE defined in this file; it adds no branch on mid1:P
  //   and does not modify locked fixture numbers.
  //   Circuit: 5V (0.1 ohm) -> 220 ohm -> LED (vf=2.0, rd=20 ohm) -> GND
  //   Arithmetic:
  //     R_total = 0.1 + 220 + 20 = 240.1 ohm
  //     I = (5.0 - 2.0) / 240.1 = 0.0124947938359 A = 12.4947938 mA
  //   KCL convention at each address:
  //     Sum of signed segment currents leaving the address (wire/strip segments where fromAddress===addr
  //     minus wire/strip segments where toAddress===addr), minus pinInjectionsMa(addr) == 0 within 1e-4 mA
  //     (equivalently: sum(leaving conductor currents) - pinInjectionsMa(addr) == 0, because
  //     pinInjectionsMa(addr) is current injected INTO the net/conductor at addr).
  it("(g-1) 3-pin net with two wires satisfies KCL at every address and carries signed +12.495 mA", () => {
    const supply = makeSupply5V();
    const tp = makeTestPoint();
    const resistor = makeResistor();
    const led = makeLed();
    const getDef = makeRegistry([supply, tp, resistor, led]);

    const snapshot: CircuitTopologySnapshot = {
      components: [
        deskComp("sup1", supply.id),
        deskComp("mid1", tp.id),
        deskComp("r1", resistor.id),
        deskComp("led1", led.id),
      ],
      wires: [
        wire("w1", "sup1", "POS", "mid1", "P"),
        wire("w2", "mid1", "P", "r1", "A"),
        wire("w3", "r1", "B", "led1", "A"),
        wire("w4", "led1", "K", "sup1", "NEG"),
      ],
    };

    const netBuild = buildNets(snapshot, getDef, 1);
    const result = solveDcNetwork({
      netBuild,
      snapshot,
      getDef,
      powerEnabled: true,
      inputStates: new Map(),
    });

    const expectedIMa = ((5.0 - 2.0) / 240.1) * 1000;
    const segW1 = result.flowSegments.find((s) => s.segmentId === "w1");
    const segW2 = result.flowSegments.find((s) => s.segmentId === "w2");
    expect(segW1).toBeDefined();
    expect(segW2).toBeDefined();
    expect(segW1!.currentMa).toBeCloseTo(expectedIMa, 3);
    expect(segW2!.currentMa).toBeCloseTo(expectedIMa, 3);

    // KCL at every address in the 3-pin net (sup1:POS, mid1:P, r1:A)
    const threePinAddrs = [
      formatPinAddress("sup1", "POS"),
      formatPinAddress("mid1", "P"),
      formatPinAddress("r1", "A"),
    ];
    const conductorIds = new Set(netBuild.conductorEdges.map((e) => e.edgeId));
    for (const addr of threePinAddrs) {
      let leavingConductorMa = 0;
      for (const seg of result.flowSegments) {
        if (!conductorIds.has(seg.segmentId)) continue;
        if (seg.fromAddress === addr) leavingConductorMa += seg.currentMa;
        if (seg.toAddress === addr) leavingConductorMa -= seg.currentMa;
      }
      const injectionMa = result.pinInjectionsMa.get(addr) ?? 0;
      // Current injected into the conductor at addr must equal current leaving addr on conductors
      expect(Math.abs(leavingConductorMa - injectionMa)).toBeLessThan(1e-4);
    }
  });

  // (g-2) Looped 3-pin net: add w_loop from sup1:POS -> r1:A
  //   Code-unit order of addresses: "mid1:P" < "r1:A" < "sup1:POS".
  //   Deterministic BFS starts at root = "mid1:P", visits incident edges sorted by wireId:
  //     w1 (mid1:P <-> sup1:POS) discovers sup1:POS,
  //     w2 (mid1:P <-> r1:A) discovers r1:A.
  //   Then at sup1:POS, w_loop (sup1:POS <-> r1:A) sees r1:A already visited -> non-tree edge = 0 mA.
  //   Tree edges w1 and w2 carry +12.49479 mA.
  it("(g-2) looped 3-pin net carries 0 mA on the deterministic BFS non-tree edge and +12.495 mA on tree edges", () => {
    const supply = makeSupply5V();
    const tp = makeTestPoint();
    const resistor = makeResistor();
    const led = makeLed();
    const getDef = makeRegistry([supply, tp, resistor, led]);

    const snapshot: CircuitTopologySnapshot = {
      components: [
        deskComp("sup1", supply.id),
        deskComp("mid1", tp.id),
        deskComp("r1", resistor.id),
        deskComp("led1", led.id),
      ],
      wires: [
        wire("w1", "sup1", "POS", "mid1", "P"),
        wire("w2", "mid1", "P", "r1", "A"),
        wire("w_loop", "sup1", "POS", "r1", "A"),
        wire("w3", "r1", "B", "led1", "A"),
        wire("w4", "led1", "K", "sup1", "NEG"),
      ],
    };

    const netBuild = buildNets(snapshot, getDef, 1);
    const result = solveDcNetwork({
      netBuild,
      snapshot,
      getDef,
      powerEnabled: true,
      inputStates: new Map(),
    });

    const expectedIMa = ((5.0 - 2.0) / 240.1) * 1000;
    const segW1 = result.flowSegments.find((s) => s.segmentId === "w1");
    const segW2 = result.flowSegments.find((s) => s.segmentId === "w2");
    const segLoop = result.flowSegments.find((s) => s.segmentId === "w_loop");
    expect(segW1!.currentMa).toBeCloseTo(expectedIMa, 3);
    expect(segW2!.currentMa).toBeCloseTo(expectedIMa, 3);
    expect(segLoop!.currentMa).toBe(0);
    expect(segLoop!.direction).toBe(0);
  });

  // (h) 5V -> closed pushbutton -> GND is classified as a short
  //   Fixture wiring: sup1:POS -> sw1:P1A, sw1:P2A -> sup1:NEG (pressed = true)
  //   Arithmetic (locked fixtures):
  //     Supply: 5.0 V, internalOhm = 0.1 ohm, maxMa = 1000 mA
  //     Pushbutton: contactOhm = 0.1 ohm (pressed = true => closed)
  //     GND-pin internalOhm: 0 (sup1:NEG is reference net)
  //     R_loop = 0.1 + 0.1 = 0.2 ohm
  //     I_source = 5.0 / 0.2 = 25 A = 25000 mA (> 1000 mA)
  //     V_terminal = 5.0 - 25 * 0.1 = 2.5 V
  //     rEq = V_terminal / I_source = 2.5 / 25 = 0.1 ohm (<= SHORT_OHM = 1)
  it("(h) 5V -> closed pushbutton -> GND is classified as a short (rEq <= 1 ohm and I > maxMa)", () => {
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
    const inputStates = new Map<SafeId, Map<SafeId, number | boolean>>([
      ["sw1", new Map([["pressed", true]])],
    ]);

    const result = solveDcNetwork({
      netBuild,
      snapshot,
      getDef,
      powerEnabled: true,
      inputStates,
    });

    const posNet = netBuild.netIndexByAddress.get(formatPinAddress("sup1", "POS"))!;
    const negNet = netBuild.netIndexByAddress.get(formatPinAddress("sup1", "NEG"))!;
    const iSourceMa = -(result.branchCurrentsMa.get("sup1:POS->NEG") ?? 0);
    const vTerminal = result.netVoltages[posNet]! - result.netVoltages[negNet]!;
    const rEqOhm = vTerminal / (iSourceMa / 1000);

    expect(iSourceMa).toBeCloseTo(25000, 1);
    expect(rEqOhm).toBeCloseTo(0.1, 4);
    expect(result.shortedSourceIds.has("sup1")).toBe(true);
  });

  // (a-flow) 5V -> 220 ohm -> LED -> GND flowSegments
  //   Arithmetic (locked fixtures):
  //     I = (5.0 - 2.0) / (0.1 + 220 + 20) = 12.4947938 mA
  //     normalizedSpeed = log10(1 + 12.4947938 / 0.05) / log10(1 + 1000 / 0.05) = 0.558057
  it("(a-flow) 5V -> 220 ohm -> LED -> GND flowSegments carry expected current, direction, normalizedSpeed, POWER role, and component segmentId", () => {
    const supply = makeSupply5V();
    const resistor = makeResistor();
    const led = makeLed();
    const getDef = makeRegistry([supply, resistor, led]);

    const snapshot: CircuitTopologySnapshot = {
      components: [
        deskComp("sup1", supply.id),
        deskComp("r1", resistor.id),
        deskComp("led1", led.id),
      ],
      wires: [
        wire("w1", "sup1", "POS", "r1", "A"),
        wire("w2", "r1", "B", "led1", "A"),
        wire("w3", "led1", "K", "sup1", "NEG"),
      ],
    };

    const netBuild = buildNets(snapshot, getDef, 1);
    const result = solveDcNetwork({
      netBuild,
      snapshot,
      getDef,
      powerEnabled: true,
      inputStates: new Map(),
    });

    const expectedIMa = ((5.0 - 2.0) / 240.1) * 1000;
    const expectedSpeed =
      Math.log10(1 + expectedIMa / 0.05) / Math.log10(1 + 1000 / 0.05);

    expect(result.flowSegments.length).toBeGreaterThanOrEqual(6);

    // Component segmentId matches edge.edgeId ("<instanceId>:<pinA>-><pinB>")
    for (const edge of netBuild.edges) {
      const compSeg = result.flowSegments.find((s) => s.segmentId === edge.edgeId);
      expect(compSeg).toBeDefined();
      expect(compSeg!.role).toBe("POWER");
    }

    const rSeg = result.flowSegments.find((s) => s.segmentId === "r1:A->B")!;
    expect(rSeg.currentMa).toBeCloseTo(expectedIMa, 3);
    expect(rSeg.direction).toBe(1);
    expect(rSeg.normalizedSpeed).toBeCloseTo(expectedSpeed, 3);
    expect(rSeg.role).toBe("POWER");

    const w1Seg = result.flowSegments.find((s) => s.segmentId === "w1")!;
    expect(w1Seg.currentMa).toBeCloseTo(expectedIMa, 3);
    expect(w1Seg.direction).toBe(1);
    expect(w1Seg.normalizedSpeed).toBeCloseTo(expectedSpeed, 3);
    expect(w1Seg.role).toBe("POWER");

    // Every active cross-net segment follows higher-to-lower potential (excluding SOURCE which pumps low->high)
    for (const seg of result.flowSegments) {
      if (seg.direction === 0 || seg.segmentId === "sup1:POS->NEG") continue;
      const fromNet = netBuild.netIndexByAddress.get(seg.fromAddress)!;
      const toNet = netBuild.netIndexByAddress.get(seg.toAddress)!;
      if (fromNet === toNet) continue;
      const vFrom = result.netVoltages[fromNet]!;
      const vTo = result.netVoltages[toNet]!;
      expect(Math.sign(seg.currentMa)).toBe(Math.sign(vFrom - vTo));
    }
  });

  it("powerEnabled = false zeroes flowSegments, pinInjectionsMa, and shortedSourceIds", () => {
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
    const result = solveDcNetwork({
      netBuild,
      snapshot,
      getDef,
      powerEnabled: false,
      inputStates: new Map([["sw1", new Map([["pressed", true]])]]),
    });

    expect(result.shortedSourceIds.size).toBe(0);
    for (const inj of result.pinInjectionsMa.values()) {
      expect(inj).toBe(0);
    }
    for (const seg of result.flowSegments) {
      expect(seg.currentMa).toBe(0);
      expect(seg.direction).toBe(0);
      expect(seg.normalizedSpeed).toBe(0);
    }
  });

  it("fast-check: random resistor networks never produce NaN or Infinity in pinInjectionsMa, flowSegments, or shortedSourceIds", () => {
    fc.assert(
      fc.property(
        fc.array(fc.double({ min: 0.001, max: 1e6, noNaN: true }), {
          minLength: 1,
          maxLength: 6,
        }),
        fc.boolean(),
        fc.boolean(),
        (ohmsList, hasSource, powerEnabled) => {
          const supply = makeSupply5V();
          const resistors = ohmsList.map((ohms, idx) =>
            makeResistor({ id: `res_${idx}`, ohms })
          );
          const getDef = makeRegistry([supply, ...resistors]);

          const components: PlacedComponent[] = resistors.map((r, idx) =>
            deskComp(`r${idx}`, r.id)
          );
          const wires: JumperWire[] = [];

          for (let i = 0; i < resistors.length - 1; i++) {
            wires.push(wire(`w_chain_${i}`, `r${i}`, "B", `r${i + 1}`, "A"));
          }
          if (hasSource) {
            components.push(deskComp("sup1", supply.id));
            wires.push(wire("w_sup_pos", "sup1", "POS", "r0", "A"));
            wires.push(
              wire("w_sup_neg", `r${resistors.length - 1}`, "B", "sup1", "NEG")
            );
          }

          const snapshot: CircuitTopologySnapshot = { components, wires };
          const netBuild = buildNets(snapshot, getDef, 1);
          const result = solveDcNetwork({
            netBuild,
            snapshot,
            getDef,
            powerEnabled,
            inputStates: new Map(),
          });

          for (const inj of result.pinInjectionsMa.values()) {
            expect(Number.isFinite(inj)).toBe(true);
          }
          for (const seg of result.flowSegments) {
            expect(Number.isFinite(seg.currentMa)).toBe(true);
            expect(Number.isFinite(seg.normalizedSpeed)).toBe(true);
          }
          expect(result.shortedSourceIds).toBeInstanceOf(Set);
        }
      ),
      { numRuns: 50 }
    );
  });
});

describe("dcNodalSolver Step 0: openInstanceIds", () => {
  it("open RESISTOR and LED in 5V -> 220 ohm -> LED -> GND drop currents < 1e-4 mA and ledStates is false", () => {
    const supply = makeSupply5V();
    const resistor = makeResistor();
    const led = makeLed();
    const getDef = makeRegistry([supply, resistor, led]);

    const snapshot: CircuitTopologySnapshot = {
      components: [
        deskComp("sup1", supply.id),
        deskComp("r1", resistor.id),
        deskComp("led1", led.id),
      ],
      wires: [
        wire("w1", "sup1", "POS", "r1", "A"),
        wire("w2", "r1", "B", "led1", "A"),
        wire("w3", "led1", "K", "sup1", "NEG"),
      ],
    };

    const netBuild = buildNets(snapshot, getDef, 1);
    const result = solveDcNetwork({
      netBuild,
      snapshot,
      getDef,
      powerEnabled: true,
      inputStates: new Map(),
      openInstanceIds: new Set(["r1", "led1"]),
    });

    expect(result.ledStates.get("led1")).toBe(false);
    expect(Math.abs(result.branchCurrentsMa.get("r1:A->B") ?? 0)).toBeLessThan(1e-4);
    expect(Math.abs(result.branchCurrentsMa.get("led1:A->K") ?? 0)).toBeLessThan(1e-4);
    expect(Math.abs(result.branchCurrentsMa.get("sup1:POS->NEG") ?? 0)).toBeLessThan(1e-4);
  });

  it("open SOURCE in 5V -> 220 ohm -> LED -> GND leaves POS/anode floating (null, mask=1), NEG at 0 V, and branch currents < 1e-4 mA", () => {
    const supply = makeSupply5V();
    const resistor = makeResistor();
    const led = makeLed();
    const getDef = makeRegistry([supply, resistor, led]);

    const snapshot: CircuitTopologySnapshot = {
      components: [
        deskComp("sup1", supply.id),
        deskComp("r1", resistor.id),
        deskComp("led1", led.id),
      ],
      wires: [
        wire("w1", "sup1", "POS", "r1", "A"),
        wire("w2", "r1", "B", "led1", "A"),
        wire("w3", "led1", "K", "sup1", "NEG"),
      ],
    };

    const netBuild = buildNets(snapshot, getDef, 1);
    const result = solveDcNetwork({
      netBuild,
      snapshot,
      getDef,
      powerEnabled: true,
      inputStates: new Map(),
      openInstanceIds: new Set(["sup1"]),
    });

    const posNet = netBuild.netIndexByAddress.get(formatPinAddress("sup1", "POS"))!;
    const anodeNet = netBuild.netIndexByAddress.get(formatPinAddress("led1", "A"))!;
    const negNet = netBuild.netIndexByAddress.get(formatPinAddress("sup1", "NEG"))!;

    expect(result.netVoltages[posNet]).toBeNull();
    expect(result.netFloatingMask[posNet]).toBe(1);
    expect(result.netVoltages[anodeNet]).toBeNull();
    expect(result.netFloatingMask[anodeNet]).toBe(1);
    expect(result.netVoltages[negNet]).toBeCloseTo(0, 6);
    expect(result.netFloatingMask[negNet]).toBe(0);
    expect(result.ledStates.get("led1")).toBe(false);
    for (const currentMa of result.branchCurrentsMa.values()) {
      expect(Math.abs(currentMa)).toBeLessThan(1e-4);
    }
  });

  it("open MCU turns off 5V/3V3 rails and forces all GPIOs to Z (< 1e-4 mA)", () => {
    const uno = makeUnoLike();
    const r5v = makeResistor({ id: "res_100", ohms: 100 });
    const rGpio = makeResistor({ id: "res_220", ohms: 220 });
    const getDef = makeRegistry([uno, r5v, rGpio]);

    const snapshot: CircuitTopologySnapshot = {
      components: [
        deskComp("uno1", uno.id),
        deskComp("r1", r5v.id),
        deskComp("r2", rGpio.id),
      ],
      wires: [
        wire("w1", "uno1", "5V", "r1", "A"),
        wire("w2", "r1", "B", "uno1", "GND1"),
        wire("w3", "uno1", "D2", "r2", "A"),
        wire("w4", "r2", "B", "uno1", "GND1"),
      ],
    };

    const netBuild = buildNets(snapshot, getDef, 1);
    const pinDriveStates = new Map<PinAddress, NetLogicLevel>([
      [formatPinAddress("uno1", "D2"), "HIGH"],
    ]);
    const result = solveDcNetwork({
      netBuild,
      snapshot,
      getDef,
      powerEnabled: true,
      inputStates: new Map(),
      pinDriveStates,
      openInstanceIds: new Set(["uno1"]),
    });

    expect(Math.abs(result.branchCurrentsMa.get("r1:A->B") ?? 0)).toBeLessThan(1e-4);
    expect(Math.abs(result.branchCurrentsMa.get("r2:A->B") ?? 0)).toBeLessThan(1e-4);
    expect(Math.abs(result.pinInjectionsMa.get(formatPinAddress("uno1", "5V")) ?? 0)).toBeLessThan(1e-4);
    expect(Math.abs(result.pinInjectionsMa.get(formatPinAddress("uno1", "D2")) ?? 0)).toBeLessThan(1e-4);
  });

  it("BREADBOARD in openInstanceIds never opens and circuit conducts normally", () => {
    const bb = makeBreadboard();
    const supply = makeSupply5V();
    const resistor = makeResistor();
    const led = makeLed();
    const getDef = makeRegistry([bb, supply, resistor, led]);

    const snapshot: CircuitTopologySnapshot = {
      components: [
        deskComp("bb1", bb.id),
        deskComp("sup1", supply.id),
        deskComp("r1", resistor.id),
        deskComp("led1", led.id),
      ],
      wires: [
        wire("w1", "sup1", "POS", "r1", "A"),
        wire("w2", "r1", "B", "led1", "A"),
        wire("w3", "led1", "K", "sup1", "NEG"),
      ],
    };

    const netBuild = buildNets(snapshot, getDef, 1);
    const result = solveDcNetwork({
      netBuild,
      snapshot,
      getDef,
      powerEnabled: true,
      inputStates: new Map(),
      openInstanceIds: new Set(["bb1"]),
    });

    const expectedCurrentMa = ((5.0 - 2.0) / 240.1) * 1000;
    expect(result.ledStates.get("led1")).toBe(true);
    expect(result.branchCurrentsMa.get("led1:A->K")).toBeCloseTo(expectedCurrentMa, 3);
  });

  it("(y1) railsOffInstanceIds opens MCU 5V/3.3V rails while keeping GPIO active", () => {
    const uno = makeUnoLike();
    const r5v = makeResistor({ id: "res_220_5v", ohms: 220 });
    const rGpio = makeResistor({ id: "res_220_gpio", ohms: 220 });
    const getDef = makeRegistry([uno, r5v, rGpio]);

    const snapshot: CircuitTopologySnapshot = {
      components: [
        deskComp("uno1", uno.id),
        deskComp("r1", r5v.id),
        deskComp("r2", rGpio.id),
      ],
      wires: [
        wire("w1", "uno1", "5V", "r1", "A"),
        wire("w2", "r1", "B", "uno1", "GND1"),
        wire("w3", "uno1", "D2", "r2", "A"),
        wire("w4", "r2", "B", "uno1", "GND1"),
      ],
    };

    const netBuild = buildNets(snapshot, getDef, 1);
    const pinDriveStates = new Map<PinAddress, NetLogicLevel>([
      [formatPinAddress("uno1", "D2"), "HIGH"],
    ]);

    const result = solveDcNetwork({
      netBuild,
      snapshot,
      getDef,
      powerEnabled: true,
      inputStates: new Map(),
      pinDriveStates,
      railsOffInstanceIds: new Set(["uno1"]),
    });

    const expectedD2Ma = (5 / (25 + 220)) * 1000; // 20.40816 mA
    expect(result.pinInjectionsMa.get(formatPinAddress("uno1", "D2")) ?? 0).toBeCloseTo(
      expectedD2Ma,
      2
    );
    expect(Math.abs(result.pinInjectionsMa.get(formatPinAddress("uno1", "5V")) ?? 0)).toBeLessThan(
      1e-4
    );
  });
});
