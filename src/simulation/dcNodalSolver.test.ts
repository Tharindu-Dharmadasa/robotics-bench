// ---------------------------------------------------------------------------
// src/simulation/dcNodalSolver.test.ts -- Tests for Task 1.4a DC Nodal Solver
// Plain ASCII only in all comments and strings.
// ---------------------------------------------------------------------------

import { describe, expect, it } from "vitest";
import fc from "fast-check";
import {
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
