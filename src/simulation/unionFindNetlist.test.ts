// ---------------------------------------------------------------------------
// src/simulation/unionFindNetlist.test.ts -- Tests for unionFindNetlist.ts (1.3b)
// Plain ASCII only in all comments and strings.
// ---------------------------------------------------------------------------

import { describe, expect, it } from "vitest";
import fc from "fast-check";
import type {
  CircuitTopologySnapshot,
  ComponentDef,
  JumperWire,
  PlacedComponent,
  SafeId,
} from "../types/circuit";
import {
  FIXTURE,
  FIXTURE_PITCH_M,
  makeBreadboard,
  makeLed,
  makePotentiometer,
  makePushbutton4Leg,
  makeResistor,
  makeSupply5V,
  makeUnoLike,
} from "../test/fixtures";
import { isManifestValid } from "../utils/manifestValidation";
import { formatHoleAddress, formatPinAddress, getStripId } from "../utils/breadboardGrid";
import { buildNets } from "./unionFindNetlist";

// ---------------------------------------------------------------------------
// Helpers & inline fixtures
// ---------------------------------------------------------------------------

function makeRegistry(defs: readonly ComponentDef[]): (defId: SafeId) => ComponentDef | undefined {
  const map = new Map<SafeId, ComponentDef>();
  for (const def of defs) {
    map.set(def.id, def);
  }
  return (defId: SafeId) => map.get(defId);
}

function makeDeskPart(instanceId: SafeId, defId: SafeId, x = 0, z = 0): PlacedComponent {
  return {
    instanceId,
    defId,
    calibratedModelVersion: 1,
    placement: {
      kind: "DESK",
      position: [x, 0, z],
      yawRad: 0,
    },
  };
}

function makeBoardMountedPart(
  instanceId: SafeId,
  defId: SafeId,
  boardId: SafeId,
  region: "MAIN" | "TOP_POS" | "TOP_NEG" | "BOT_POS" | "BOT_NEG",
  col: number,
  row: number,
  quarterTurns: 0 | 1 | 2 | 3 = 0
): PlacedComponent {
  return {
    instanceId,
    defId,
    calibratedModelVersion: 1,
    placement: {
      kind: "BREADBOARD",
      boardId,
      anchorHole: { region, col, row },
      quarterTurns,
    },
  };
}

function makeServoDef(): ComponentDef {
  const p = FIXTURE_PITCH_M;
  const def: ComponentDef = {
    id: "servo_sg90",
    modelVersion: 1,
    modelScale: 1,
    name: "SG90 Servo",
    category: "ACTUATOR",
    modelUrl: "/models/test.glb",
    mountStyle: "DESK_FREE",
    boundingBox: [4 * p, 2 * p, 2 * p],
    pins: [
      {
        id: "VCC",
        label: "VCC",
        type: "POWER_IN",
        nominalVoltage: 5,
        maxVoltage: 6,
        maxCurrentMa: 500,
        localPosition: [-p, 0, 0],
        normal: [0, 1, 0],
      },
      {
        id: "GND",
        label: "GND",
        type: "GND",
        maxCurrentMa: 500,
        internalOhm: 0.1,
        localPosition: [0, 0, 0],
        normal: [0, 1, 0],
      },
      {
        id: "SIG",
        label: "SIG",
        type: "SIGNAL_IN",
        nominalVoltage: 5,
        maxVoltage: 5.5,
        localPosition: [p, 0, 0],
        normal: [0, 1, 0],
      },
    ],
    model: {
      kind: "ACTUATOR_SERVO",
      minAngleDeg: 0,
      maxAngleDeg: 180,
      signalPinId: "SIG",
      vccPinId: "VCC",
      gndPinId: "GND",
      nominalV: 5,
      loadOhm: 20,
      maxMa: 500,
    },
  };
  expect(isManifestValid(def)).toBe(true);
  return def;
}

function makeUltrasonicDef(): ComponentDef {
  const p = FIXTURE_PITCH_M;
  const def: ComponentDef = {
    id: "hcsr04",
    modelVersion: 1,
    modelScale: 1,
    name: "HC-SR04 Ultrasonic",
    category: "SENSOR",
    modelUrl: "/models/test.glb",
    mountStyle: "DESK_FREE",
    boundingBox: [5 * p, 2 * p, 2 * p],
    pins: [
      {
        id: "VCC",
        label: "VCC",
        type: "POWER_IN",
        nominalVoltage: 5,
        maxVoltage: 5.5,
        maxCurrentMa: 50,
        localPosition: [-1.5 * p, 0, 0],
        normal: [0, 1, 0],
      },
      {
        id: "TRIG",
        label: "TRIG",
        type: "SIGNAL_IN",
        nominalVoltage: 5,
        maxVoltage: 5.5,
        localPosition: [-0.5 * p, 0, 0],
        normal: [0, 1, 0],
      },
      {
        id: "ECHO",
        label: "ECHO",
        type: "SIGNAL_OUT",
        nominalVoltage: 5,
        maxVoltage: 5.5,
        localPosition: [0.5 * p, 0, 0],
        normal: [0, 1, 0],
      },
      {
        id: "GND",
        label: "GND",
        type: "GND",
        maxCurrentMa: 50,
        internalOhm: 0.1,
        localPosition: [1.5 * p, 0, 0],
        normal: [0, 1, 0],
      },
    ],
    model: {
      kind: "SENSOR_ULTRASONIC",
      trigPinId: "TRIG",
      echoPinId: "ECHO",
      vccPinId: "VCC",
      gndPinId: "GND",
      nominalV: 5,
      loadOhm: 333,
      maxMa: 20,
      minRangeCm: 2,
      maxRangeCm: 400,
      defaultDistanceCm: 100,
    },
  };
  expect(isManifestValid(def)).toBe(true);
  return def;
}

function makeDcMotorDef(): ComponentDef {
  const p = FIXTURE_PITCH_M;
  const def: ComponentDef = {
    id: "dc_motor",
    modelVersion: 1,
    modelScale: 1,
    name: "DC Motor",
    category: "ACTUATOR",
    modelUrl: "/models/test.glb",
    mountStyle: "DESK_FREE",
    boundingBox: [4 * p, 2 * p, 2 * p],
    pins: [
      {
        id: "A",
        label: "A",
        type: "PASSIVE",
        localPosition: [-p, 0, 0],
        normal: [0, 1, 0],
      },
      {
        id: "B",
        label: "B",
        type: "PASSIVE",
        localPosition: [p, 0, 0],
        normal: [0, 1, 0],
      },
    ],
    model: {
      kind: "ACTUATOR_DC_MOTOR",
      pinA: "A",
      pinB: "B",
      nominalV: 5,
      loadOhm: 10,
      maxMa: 500,
    },
  };
  expect(isManifestValid(def)).toBe(true);
  return def;
}

function makeGenericPassiveDef(): ComponentDef {
  const p = FIXTURE_PITCH_M;
  const def: ComponentDef = {
    id: "gen_passive",
    modelVersion: 1,
    modelScale: 1,
    name: "Generic Passive",
    category: "PASSIVE",
    modelUrl: "/models/test.glb",
    mountStyle: "DESK_FREE",
    boundingBox: [4 * p, 2 * p, 2 * p],
    pins: [
      {
        id: "P1",
        label: "P1",
        type: "PASSIVE",
        localPosition: [-p, 0, 0],
        normal: [0, 1, 0],
      },
      {
        id: "P2",
        label: "P2",
        type: "PASSIVE",
        localPosition: [p, 0, 0],
        normal: [0, 1, 0],
      },
    ],
    model: {
      kind: "GENERIC_PASSIVE",
      pinA: "P1",
      pinB: "P2",
      ohms: 100,
    },
  };
  expect(isManifestValid(def)).toBe(true);
  return def;
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe("unionFindNetlist buildNets (1.3b)", () => {
  it("(1) empty snapshot produces no nets, no edges, and no issues", () => {
    const res = buildNets({ components: [], wires: [] }, makeRegistry([]), 7);
    expect(res.nets).toEqual([]);
    expect(res.netIndexByAddress.size).toBe(0);
    expect(res.edges).toEqual([]);
    expect(res.issues).toEqual([]);
  });

  it("(2) one desk resistor: 2 singleton nets, 1 TWO_TERMINAL edge with netA != netB", () => {
    const rDef = makeResistor();
    const snapshot: CircuitTopologySnapshot = {
      components: [makeDeskPart("r1", rDef.id)],
      wires: [],
    };
    const res = buildNets(snapshot, makeRegistry([rDef]), 1);
    expect(res.issues).toEqual([]);
    expect(res.nets).toHaveLength(2);
    expect(res.nets[0].pinAddresses).toEqual(["r1:A"]);
    expect(res.nets[1].pinAddresses).toEqual(["r1:B"]);
    expect(res.edges).toHaveLength(1);
    const edge = res.edges[0];
    expect(edge.edgeId).toBe("r1:A->B");
    expect(edge.role).toBe("TWO_TERMINAL");
    expect(edge.kind).toBe("RESISTOR");
    expect(edge.netA).not.toBe(edge.netB);
    expect(edge.netA).toBe(res.netIndexByAddress.get("r1:A"));
    expect(edge.netB).toBe(res.netIndexByAddress.get("r1:B"));
  });

  it("(3) wires merge two pins, 3-pin net via two wires, and wire loop does not break anything", () => {
    const rDef = makeResistor();
    const gDef = makeGenericPassiveDef();
    const snapshot: CircuitTopologySnapshot = {
      components: [
        makeDeskPart("r1", rDef.id, 0, 0),
        makeDeskPart("r2", rDef.id, 0.1, 0),
        makeDeskPart("g1", gDef.id, 0.2, 0),
      ],
      wires: [
        {
          id: "w1",
          from: { kind: "PIN", instanceId: "r1", pinId: "B" },
          to: { kind: "PIN", instanceId: "r2", pinId: "A" },
          color: "#ff0000",
        },
        {
          id: "w2",
          from: { kind: "PIN", instanceId: "r2", pinId: "A" },
          to: { kind: "PIN", instanceId: "g1", pinId: "P1" },
          color: "#00ff00",
        },
        // Wire loop closing the triangle
        {
          id: "w3",
          from: { kind: "PIN", instanceId: "g1", pinId: "P1" },
          to: { kind: "PIN", instanceId: "r1", pinId: "B" },
          color: "#0000ff",
        },
      ],
    };

    const res = buildNets(snapshot, makeRegistry([rDef, gDef]), 2);
    expect(res.issues).toEqual([]);
    const netR1B = res.netIndexByAddress.get("r1:B");
    expect(netR1B).toBeDefined();
    expect(res.netIndexByAddress.get("r2:A")).toBe(netR1B);
    expect(res.netIndexByAddress.get("g1:P1")).toBe(netR1B);
    expect(res.nets[netR1B!].pinAddresses).toEqual(["g1:P1", "r1:B", "r2:A"]);
    // Also verify GENERIC_PASSIVE edge
    const gEdge = res.edges.find((e) => e.instanceId === "g1");
    expect(gEdge?.role).toBe("TWO_TERMINAL");
    expect(gEdge?.edgeId).toBe("g1:P1->P2");
  });

  it("(4) resistor mounted on breadboard: pin and hole addresses share a net; two parts in same strip share a net", () => {
    const bbDef = makeBreadboard();
    const rDef = makeResistor();
    const ledDef = makeLed();

    // Resistor pins are at x=-2p, +2p. Anchored at MAIN col 10 row 0 (k=0):
    // A lands at col 10 row 0, B lands at col 14 row 0.
    // LED pins are at x=-0.5p, +0.5p -> span 1p. Anchored at MAIN col 14 row 2 (k=0):
    // A lands at col 14 row 2 (same strip col 14 side A!), K lands at col 15 row 2.
    const snapshot: CircuitTopologySnapshot = {
      components: [
        makeDeskPart("bb1", bbDef.id),
        makeBoardMountedPart("r1", rDef.id, "bb1", "MAIN", 10, 0, 0),
        makeBoardMountedPart("led1", ledDef.id, "bb1", "MAIN", 14, 2, 0),
      ],
      wires: [],
    };

    const res = buildNets(snapshot, makeRegistry([bbDef, rDef, ledDef]), 3);
    expect(res.issues).toEqual([]);

    const netR1A = res.netIndexByAddress.get("r1:A");
    expect(netR1A).toBe(res.netIndexByAddress.get("bb1:MAIN:10:0"));

    const netMiddle = res.netIndexByAddress.get("r1:B");
    expect(netMiddle).toBe(res.netIndexByAddress.get("bb1:MAIN:14:0"));
    expect(netMiddle).toBe(res.netIndexByAddress.get("led1:A"));
    expect(netMiddle).toBe(res.netIndexByAddress.get("bb1:MAIN:14:2"));

    const netLedK = res.netIndexByAddress.get("led1:K");
    expect(netLedK).toBe(res.netIndexByAddress.get("bb1:MAIN:15:2"));
    expect(netMiddle).not.toBe(netR1A);
    expect(netMiddle).not.toBe(netLedK);
  });

  it("(5) strips: same col/side join, across gap do not, rails [25,25] col 24 vs 25 do not join, only OCCUPIED holes appear", () => {
    const bbDef = makeBreadboard();
    const rDef = makeResistor();
    const snapshot: CircuitTopologySnapshot = {
      components: [
        makeDeskPart("bb1", bbDef.id),
        makeDeskPart("r1", rDef.id),
      ],
      wires: [
        // Same col (5), same side A (rows 0 and 4)
        {
          id: "w_main_a0",
          from: { kind: "PIN", instanceId: "r1", pinId: "A" },
          to: { kind: "HOLE", boardId: "bb1", hole: { region: "MAIN", col: 5, row: 0 } },
          color: "#111111",
        },
        {
          id: "w_main_a4",
          from: { kind: "PIN", instanceId: "r1", pinId: "B" },
          to: { kind: "HOLE", boardId: "bb1", hole: { region: "MAIN", col: 5, row: 4 } },
          color: "#222222",
        },
        // Same col (5), across center gap (row 5)
        {
          id: "w_main_b5",
          from: { kind: "HOLE", boardId: "bb1", hole: { region: "MAIN", col: 5, row: 5 } },
          to: { kind: "HOLE", boardId: "bb1", hole: { region: "MAIN", col: 5, row: 7 } },
          color: "#333333",
        },
        // Rail TOP_POS segment 0: col 0 and col 24 join
        {
          id: "w_rail_0_24",
          from: { kind: "HOLE", boardId: "bb1", hole: { region: "TOP_POS", col: 0, row: 0 } },
          to: { kind: "HOLE", boardId: "bb1", hole: { region: "TOP_POS", col: 2, row: 0 } },
          color: "#444444",
        },
        // Touch col 24 and col 25 separately via wires to themselves/another hole?
        // Just connect col 24 to TOP_NEG:0, and col 25 to TOP_NEG:10
        {
          id: "w_rail_24",
          from: { kind: "HOLE", boardId: "bb1", hole: { region: "TOP_POS", col: 24, row: 0 } },
          to: { kind: "HOLE", boardId: "bb1", hole: { region: "TOP_NEG", col: 0, row: 0 } },
          color: "#555555",
        },
        {
          id: "w_rail_25",
          from: { kind: "HOLE", boardId: "bb1", hole: { region: "TOP_POS", col: 25, row: 0 } },
          to: { kind: "HOLE", boardId: "bb1", hole: { region: "TOP_NEG", col: 30, row: 0 } },
          color: "#666666",
        },
      ],
    };

    const res = buildNets(snapshot, makeRegistry([bbDef, rDef]), 4);
    expect(res.issues).toEqual([]);

    // Same col/side A joined, so r1:A and r1:B are in the same net (self-loop edge kept!)
    expect(res.netIndexByAddress.get("r1:A")).toBe(res.netIndexByAddress.get("r1:B"));
    expect(res.edges).toHaveLength(1);
    expect(res.edges[0].netA).toBe(res.edges[0].netB);

    // Across gap does NOT join
    expect(res.netIndexByAddress.get("bb1:MAIN:5:0")).not.toBe(
      res.netIndexByAddress.get("bb1:MAIN:5:5")
    );

    // Rail segment 0 (cols 0, 2, 24) joined; col 25 (segment 1) is NOT joined
    expect(res.netIndexByAddress.get("bb1:TOP_POS:0:0")).toBe(
      res.netIndexByAddress.get("bb1:TOP_POS:24:0")
    );
    expect(res.netIndexByAddress.get("bb1:TOP_POS:24:0")).not.toBe(
      res.netIndexByAddress.get("bb1:TOP_POS:25:0")
    );

    // Unoccupied holes do NOT appear in pinAddresses
    expect(res.netIndexByAddress.has("bb1:MAIN:5:1")).toBe(false);
    expect(res.netIndexByAddress.has("bb1:TOP_POS:1:0")).toBe(false);
  });

  it("(6) series and parallel edges: LED+resistor share middle net; two parallel LEDs have identical (netA, netB)", () => {
    const rDef = makeResistor();
    const ledDef = makeLed();
    const snapshot: CircuitTopologySnapshot = {
      components: [
        makeDeskPart("r1", rDef.id, 0, 0),
        makeDeskPart("led1", ledDef.id, 0.05, 0),
        makeDeskPart("led2", ledDef.id, 0.1, 0),
      ],
      wires: [
        // r1:B -> led1:A -> led2:A
        {
          id: "w1",
          from: { kind: "PIN", instanceId: "r1", pinId: "B" },
          to: { kind: "PIN", instanceId: "led1", pinId: "A" },
          color: "#111111",
        },
        {
          id: "w2",
          from: { kind: "PIN", instanceId: "led1", pinId: "A" },
          to: { kind: "PIN", instanceId: "led2", pinId: "A" },
          color: "#222222",
        },
        // led1:K -> led2:K
        {
          id: "w3",
          from: { kind: "PIN", instanceId: "led1", pinId: "K" },
          to: { kind: "PIN", instanceId: "led2", pinId: "K" },
          color: "#333333",
        },
      ],
    };

    const res = buildNets(snapshot, makeRegistry([rDef, ledDef]), 5);
    expect(res.issues).toEqual([]);
    const rEdge = res.edges.find((e) => e.instanceId === "r1")!;
    const l1Edge = res.edges.find((e) => e.instanceId === "led1")!;
    const l2Edge = res.edges.find((e) => e.instanceId === "led2")!;

    expect(rEdge.netB).toBe(l1Edge.netA);
    expect(l1Edge.role).toBe("LED_FORWARD");
    expect(l1Edge.netA).toBe(l2Edge.netA);
    expect(l1Edge.netB).toBe(l2Edge.netB);
  });

  it("(7) switch: terminals never merge, SWITCH_CONTACT edge exists, 4-leg group merges P1A+P1B and P2A+P2B; pot: 3 pins, 2 halves, no merge", () => {
    const pbDef = makePushbutton4Leg();
    const potDef = makePotentiometer();
    const snapshot: CircuitTopologySnapshot = {
      components: [
        makeDeskPart("pb1", pbDef.id, 0, 0),
        makeDeskPart("pot1", potDef.id, 0.1, 0),
      ],
      wires: [],
    };
    const getDef = makeRegistry([pbDef, potDef]);
    const res1 = buildNets(snapshot, getDef, 10);
    const res2 = buildNets(snapshot, getDef, 10);
    expect(res1).toEqual(res2);
    expect(res1.issues).toEqual([]);

    // 4-leg internalNetGroup merges P1A+P1B and P2A+P2B, but NOT side1 to side2
    const netP1 = res1.netIndexByAddress.get("pb1:P1A");
    expect(netP1).toBe(res1.netIndexByAddress.get("pb1:P1B"));
    const netP2 = res1.netIndexByAddress.get("pb1:P2A");
    expect(netP2).toBe(res1.netIndexByAddress.get("pb1:P2B"));
    expect(netP1).not.toBe(netP2);

    const swEdge = res1.edges.find((e) => e.instanceId === "pb1")!;
    expect(swEdge.role).toBe("SWITCH_CONTACT");
    expect(swEdge.edgeId).toBe("pb1:P1A->P2A");

    // Potentiometer: 3 distinct nets, 2 edges
    const netPotA = res1.netIndexByAddress.get("pot1:A");
    const netPotW = res1.netIndexByAddress.get("pot1:W");
    const netPotB = res1.netIndexByAddress.get("pot1:B");
    expect(new Set([netPotA, netPotW, netPotB]).size).toBe(3);

    const potEdges = res1.edges.filter((e) => e.instanceId === "pot1");
    expect(potEdges).toHaveLength(2);
    expect(potEdges.map((e) => [e.edgeId, e.role])).toEqual([
      ["pot1:A->W", "POT_A_WIPER"],
      ["pot1:W->B", "POT_WIPER_B"],
    ]);
  });

  it("(8) source pos->neg; MCU GND1+GND2 merged via internalNetGroup, 5V/3V3 separate, no MCU edges; servo/ultrasonic/dc_motor edges", () => {
    const supplyDef = makeSupply5V();
    const unoDef = makeUnoLike();
    const servoDef = makeServoDef();
    const usDef = makeUltrasonicDef();
    const motorDef = makeDcMotorDef();

    const snapshot: CircuitTopologySnapshot = {
      components: [
        makeDeskPart("sup1", supplyDef.id, 0, 0),
        makeDeskPart("uno1", unoDef.id, 0.1, 0),
        makeDeskPart("srv1", servoDef.id, 0.2, 0),
        makeDeskPart("us1", usDef.id, 0.3, 0),
        makeDeskPart("mot1", motorDef.id, 0.4, 0),
      ],
      wires: [],
    };

    const res = buildNets(
      snapshot,
      makeRegistry([supplyDef, unoDef, servoDef, usDef, motorDef]),
      1
    );
    expect(res.issues).toEqual([]);

    // MCU GND1 and GND2 share a net via internalNetGroup, 5V and 3V3 are separate
    expect(res.netIndexByAddress.get("uno1:GND1")).toBe(
      res.netIndexByAddress.get("uno1:GND2")
    );
    expect(res.netIndexByAddress.get("uno1:5V")).not.toBe(
      res.netIndexByAddress.get("uno1:3V3")
    );
    expect(res.netIndexByAddress.get("uno1:5V")).not.toBe(
      res.netIndexByAddress.get("uno1:GND1")
    );

    // No MCU edges
    expect(res.edges.filter((e) => e.instanceId === "uno1")).toEqual([]);

    // Source, Servo, Ultrasonic, Motor edges
    const supEdge = res.edges.find((e) => e.instanceId === "sup1")!;
    expect(supEdge.role).toBe("SOURCE");
    expect(supEdge.edgeId).toBe("sup1:POS->NEG");

    const srvEdge = res.edges.find((e) => e.instanceId === "srv1")!;
    expect(srvEdge.role).toBe("LOAD_VCC_GND");
    expect(srvEdge.edgeId).toBe("srv1:VCC->GND");

    const usEdge = res.edges.find((e) => e.instanceId === "us1")!;
    expect(usEdge.role).toBe("LOAD_VCC_GND");
    expect(usEdge.edgeId).toBe("us1:VCC->GND");

    const motEdge = res.edges.find((e) => e.instanceId === "mot1")!;
    expect(motEdge.role).toBe("MOTOR");
    expect(motEdge.edgeId).toBe("mot1:A->B");
  });

  it("(9) issues: reports all error codes without throwing and still builds the valid rest of the circuit", () => {
    const bbDef = makeBreadboard();
    const rDef = makeResistor();
    const snapshot: CircuitTopologySnapshot = {
      components: [
        makeDeskPart("bb1", bbDef.id, 0, 0),
        makeDeskPart("r_ok", rDef.id, 0.1, 0),
        // Duplicate instanceId
        makeDeskPart("r_ok", rDef.id, 0.2, 0),
        // Unknown defId
        makeDeskPart("r_unk_def", "non_existent_def", 0.3, 0),
        // Unknown boardId
        makeBoardMountedPart("r_unk_board", rDef.id, "missing_bb", "MAIN", 5, 0),
        // Mount failed (PIN_OFF_GRID: col 62 + 4 pitches goes past col 62)
        makeBoardMountedPart("r_off_grid", rDef.id, "bb1", "MAIN", 62, 0),
        // Breadboard placed on a breadboard => UNKNOWN_BOARD
        makeBoardMountedPart("bb_on_bb", bbDef.id, "bb1", "MAIN", 10, 0),
        // Bad instanceId
        makeDeskPart("bad:id", rDef.id, 0.4, 0),
      ],
      wires: [
        // Valid wire on r_ok
        {
          id: "w_ok",
          from: { kind: "PIN", instanceId: "r_ok", pinId: "A" },
          to: { kind: "HOLE", boardId: "bb1", hole: { region: "MAIN", col: 0, row: 0 } },
          color: "#111111",
        },
        // Duplicate wire id
        {
          id: "w_ok",
          from: { kind: "PIN", instanceId: "r_ok", pinId: "B" },
          to: { kind: "HOLE", boardId: "bb1", hole: { region: "MAIN", col: 1, row: 0 } },
          color: "#222222",
        },
        // Wire to missing pin
        {
          id: "w_missing_pin",
          from: { kind: "PIN", instanceId: "r_ok", pinId: "NO_SUCH_PIN" },
          to: { kind: "PIN", instanceId: "r_ok", pinId: "B" },
          color: "#333333",
        },
        // Wire hole out of bounds
        {
          id: "w_oob",
          from: { kind: "PIN", instanceId: "r_ok", pinId: "B" },
          to: { kind: "HOLE", boardId: "bb1", hole: { region: "MAIN", col: 999, row: 0 } },
          color: "#444444",
        },
        // Wire hole on a non-breadboard
        {
          id: "w_non_bb",
          from: { kind: "PIN", instanceId: "r_ok", pinId: "B" },
          to: { kind: "HOLE", boardId: "r_ok", hole: { region: "MAIN", col: 0, row: 0 } },
          color: "#555555",
        },
        // Wire with bad id
        {
          id: "bad:wire",
          from: { kind: "PIN", instanceId: "r_ok", pinId: "A" },
          to: { kind: "PIN", instanceId: "r_ok", pinId: "B" },
          color: "#666666",
        },
      ],
    };

    const res = buildNets(snapshot, makeRegistry([bbDef, rDef]), 99);
    const codes = res.issues.map((i) => i.code);
    expect(codes).toContain("DUPLICATE_INSTANCE");
    expect(codes).toContain("UNKNOWN_DEF");
    expect(codes).toContain("UNKNOWN_BOARD");
    expect(codes).toContain("MOUNT_FAILED");
    expect(codes).toContain("BAD_ID");
    expect(codes).toContain("DUPLICATE_WIRE");
    expect(codes).toContain("UNKNOWN_PIN");
    expect(codes).toContain("HOLE_OUT_OF_BOUNDS");

    const mountIssue = res.issues.find((i) => i.code === "MOUNT_FAILED");
    expect(mountIssue?.reason).toBe("PIN_OFF_GRID");

    // Rest of circuit still builds: r_ok:A is connected to bb1:MAIN:0:0
    expect(res.netIndexByAddress.get("r_ok:A")).toBe(
      res.netIndexByAddress.get("bb1:MAIN:0:0")
    );
    // Skipped unknown def and bad id produce no edges; r_ok produces 1 edge
    expect(res.edges.some((e) => e.instanceId === "r_ok")).toBe(true);
    expect(res.edges.some((e) => e.instanceId === "r_unk_def")).toBe(false);
    expect(res.edges.some((e) => e.instanceId === "bad:id")).toBe(false);
  });

  it("(10) determinism: shuffled components and wires give deep-equal results, contiguous netIndex, sorted nets/edges, copied epoch", () => {
    const bbDef = makeBreadboard();
    const rDef = makeResistor();
    const ledDef = makeLed();
    const supDef = makeSupply5V();

    const comps: PlacedComponent[] = [
      makeDeskPart("bb1", bbDef.id),
      makeDeskPart("sup1", supDef.id, -0.1, 0),
      makeBoardMountedPart("r1", rDef.id, "bb1", "MAIN", 10, 0),
      makeBoardMountedPart("led1", ledDef.id, "bb1", "MAIN", 14, 2),
      makeDeskPart("r2", rDef.id, 0.2, 0),
    ];
    const wires: JumperWire[] = [
      {
        id: "w_pos",
        from: { kind: "PIN", instanceId: "sup1", pinId: "POS" },
        to: { kind: "HOLE", boardId: "bb1", hole: { region: "MAIN", col: 10, row: 1 } },
        color: "#ff0000",
      },
      {
        id: "w_neg",
        from: { kind: "PIN", instanceId: "led1", pinId: "K" },
        to: { kind: "PIN", instanceId: "sup1", pinId: "NEG" },
        color: "#000000",
      },
      {
        id: "w_r2",
        from: { kind: "PIN", instanceId: "r2", pinId: "A" },
        to: { kind: "PIN", instanceId: "sup1", pinId: "POS" },
        color: "#00ff00",
      },
    ];

    const getDef = makeRegistry([bbDef, rDef, ledDef, supDef]);
    const baseline = buildNets({ components: comps, wires }, getDef, 42);

    // Check invariants on baseline
    for (let i = 0; i < baseline.nets.length; i++) {
      expect(baseline.nets[i].netIndex).toBe(i);
      expect(baseline.nets[i].netId).toBe(`net_${i}`);
      expect(baseline.nets[i].topologyEpoch).toBe(42);
      if (i > 0) {
        expect(baseline.nets[i - 1].pinAddresses[0] < baseline.nets[i].pinAddresses[0]).toBe(
          true
        );
      }
    }
    for (let i = 1; i < baseline.edges.length; i++) {
      expect(baseline.edges[i - 1].edgeId < baseline.edges[i].edgeId).toBe(true);
    }

    fc.assert(
      fc.property(fc.shuffledSubarray(comps, { minLength: comps.length, maxLength: comps.length }), fc.shuffledSubarray(wires, { minLength: wires.length, maxLength: wires.length }), (sComps, sWires) => {
        const res = buildNets({ components: sComps, wires: sWires }, getDef, 42);
        expect(res).toEqual(baseline);
      }),
      { seed: 1234, numRuns: 50 }
    );
  });

  it("(11) fast-check partition property over random desk topologies", () => {
    const rDef = makeResistor();
    const ledDef = makeLed();
    const getDef = makeRegistry([rDef, ledDef]);

    const partIds = ["r1", "r2", "r3", "l1", "l2"] as const;
    const allPinRefs: { instanceId: string; pinId: string }[] = [
      { instanceId: "r1", pinId: "A" },
      { instanceId: "r1", pinId: "B" },
      { instanceId: "r2", pinId: "A" },
      { instanceId: "r2", pinId: "B" },
      { instanceId: "r3", pinId: "A" },
      { instanceId: "r3", pinId: "B" },
      { instanceId: "l1", pinId: "A" },
      { instanceId: "l1", pinId: "K" },
      { instanceId: "l2", pinId: "A" },
      { instanceId: "l2", pinId: "K" },
    ];

    const wirePairArb = fc.array(
      fc.tuple(
        fc.integer({ min: 0, max: allPinRefs.length - 1 }),
        fc.integer({ min: 0, max: allPinRefs.length - 1 })
      ),
      { minLength: 0, maxLength: 10 }
    );

    const components: PlacedComponent[] = partIds.map((id, idx) =>
      makeDeskPart(id, id.startsWith("r") ? rDef.id : ledDef.id, idx * 0.05, 0)
    );

    fc.assert(
      fc.property(wirePairArb, (pairs) => {
        const wires: JumperWire[] = pairs.map(([a, b], idx) => ({
          id: `w_${idx}`,
          from: { kind: "PIN", ...allPinRefs[a] },
          to: { kind: "PIN", ...allPinRefs[b] },
          color: "#ff0000",
        }));

        const res = buildNets({ components, wires }, getDef, 1);
        expect(res.issues).toEqual([]);

        // Every address is in exactly one net, no empty nets, netIndexByAddress agrees
        const seen = new Set<string>();
        for (const net of res.nets) {
          expect(net.pinAddresses.length).toBeGreaterThan(0);
          for (const addr of net.pinAddresses) {
            expect(seen.has(addr)).toBe(false);
            seen.add(addr);
            expect(res.netIndexByAddress.get(addr)).toBe(net.netIndex);
          }
        }
        expect(seen.size).toBe(allPinRefs.length);
        expect(res.netIndexByAddress.size).toBe(allPinRefs.length);

        // Each wire's endpoints share a net
        for (const w of wires) {
          const fromRef = w.from as { kind: "PIN"; instanceId: string; pinId: string };
          const toRef = w.to as { kind: "PIN"; instanceId: string; pinId: string };
          const addrA = formatPinAddress(fromRef.instanceId, fromRef.pinId);
          const addrB = formatPinAddress(toRef.instanceId, toRef.pinId);
          expect(res.netIndexByAddress.get(addrA)).toBe(res.netIndexByAddress.get(addrB));
        }

        // Adding one more wire never increases the net count
        const extraWire: JumperWire = {
          id: "w_extra",
          from: { kind: "PIN", ...allPinRefs[0] },
          to: { kind: "PIN", ...allPinRefs[allPinRefs.length - 1] },
          color: "#00ff00",
        };
        const resPlus = buildNets(
          { components, wires: [...wires, extraWire] },
          getDef,
          1
        );
        expect(resPlus.nets.length).toBeLessThanOrEqual(res.nets.length);
      }),
      { seed: 777, numRuns: 100 }
    );
  });

  it("(12) integration on 830 breadboard with FIXTURE parts: 5V -> 220 ohm -> LED -> GND (Task 1.4 test (a) topology)", () => {
    const bbDef = makeBreadboard();
    const supDef = makeSupply5V();
    const rDef = makeResistor();
    const ledDef = makeLed();

    // Resistor mounted at MAIN col 10 row 0 (k=0): A -> col 10 row 0, B -> col 14 row 0
    // LED mounted at MAIN col 14 row 2 (k=0): A -> col 14 row 2 (shares strip with r1:B), K -> col 15 row 2
    // Wire 1: sup1:POS -> bb1:MAIN:10:4 (shares strip with r1:A)
    // Wire 2: bb1:MAIN:15:4 (shares strip with led1:K) -> sup1:NEG
    const snapshot: CircuitTopologySnapshot = {
      components: [
        makeDeskPart("bb1", FIXTURE.DEFAULT_ID_BREADBOARD, 0, 0),
        makeDeskPart("sup1", FIXTURE.DEFAULT_ID_SUPPLY, -0.2, 0),
        makeBoardMountedPart("r1", FIXTURE.DEFAULT_ID_RESISTOR, "bb1", "MAIN", 10, 0, 0),
        makeBoardMountedPart("led1", FIXTURE.DEFAULT_ID_LED, "bb1", "MAIN", 14, 2, 0),
      ],
      wires: [
        {
          id: "w_pos",
          from: { kind: "PIN", instanceId: "sup1", pinId: "POS" },
          to: { kind: "HOLE", boardId: "bb1", hole: { region: "MAIN", col: 10, row: 4 } },
          color: "#ff0000",
        },
        {
          id: "w_neg",
          from: { kind: "HOLE", boardId: "bb1", hole: { region: "MAIN", col: 15, row: 4 } },
          to: { kind: "PIN", instanceId: "sup1", pinId: "NEG" },
          color: "#000000",
        },
      ],
    };

    const res = buildNets(snapshot, makeRegistry([bbDef, supDef, rDef, ledDef]), 1);
    expect(res.issues).toEqual([]);
    expect(res.nets).toHaveLength(3);

    const netPos = res.netIndexByAddress.get("sup1:POS")!;
    const netMid = res.netIndexByAddress.get("r1:B")!;
    const netNeg = res.netIndexByAddress.get("sup1:NEG")!;

    expect(new Set([netPos, netMid, netNeg]).size).toBe(3);

    expect(res.nets[netPos].pinAddresses).toEqual([
      formatHoleAddress("bb1", { region: "MAIN", col: 10, row: 0 }),
      formatHoleAddress("bb1", { region: "MAIN", col: 10, row: 4 }),
      "r1:A",
      "sup1:POS",
    ]);
    expect(res.nets[netMid].pinAddresses).toEqual([
      formatHoleAddress("bb1", { region: "MAIN", col: 14, row: 0 }),
      formatHoleAddress("bb1", { region: "MAIN", col: 14, row: 2 }),
      "led1:A",
      "r1:B",
    ]);
    expect(res.nets[netNeg].pinAddresses).toEqual([
      formatHoleAddress("bb1", { region: "MAIN", col: 15, row: 2 }),
      formatHoleAddress("bb1", { region: "MAIN", col: 15, row: 4 }),
      "led1:K",
      "sup1:NEG",
    ]);

    expect(res.edges).toHaveLength(3);
    const supEdge = res.edges.find((e) => e.role === "SOURCE")!;
    const resEdge = res.edges.find((e) => e.role === "TWO_TERMINAL")!;
    const ledEdge = res.edges.find((e) => e.role === "LED_FORWARD")!;

    expect(supEdge.netA).toBe(netPos);
    expect(supEdge.netB).toBe(netNeg);
    expect(resEdge.netA).toBe(netPos);
    expect(resEdge.netB).toBe(netMid);
    expect(ledEdge.netA).toBe(netMid);
    expect(ledEdge.netB).toBe(netNeg);
  });
});

// ---------------------------------------------------------------------------
// Task 1.3c: Conductor Graph
// ---------------------------------------------------------------------------

describe("buildNets (Task 1.3c - conductor graph)", () => {
  it("(1) wire edges preserve wireId, endpoints, and netIndex", () => {
    const bbDef = makeBreadboard();
    const supDef = makeSupply5V();
    const rDef = makeResistor();

    const snapshot: CircuitTopologySnapshot = {
      components: [
        makeDeskPart("bb1", FIXTURE.DEFAULT_ID_BREADBOARD, 0, 0),
        makeDeskPart("sup1", FIXTURE.DEFAULT_ID_SUPPLY, -0.2, 0),
        makeDeskPart("r1", FIXTURE.DEFAULT_ID_RESISTOR, 0.2, 0),
      ],
      wires: [
        {
          id: "w_pin_pin",
          from: { kind: "PIN", instanceId: "sup1", pinId: "POS" },
          to: { kind: "PIN", instanceId: "r1", pinId: "A" },
          color: "#ff0000",
        },
        {
          id: "w_pin_hole",
          from: { kind: "PIN", instanceId: "r1", pinId: "B" },
          to: { kind: "HOLE", boardId: "bb1", hole: { region: "MAIN", col: 3, row: 1 } },
          color: "#00ff00",
        },
        {
          id: "w_hole_hole",
          from: { kind: "HOLE", boardId: "bb1", hole: { region: "MAIN", col: 8, row: 0 } },
          to: { kind: "HOLE", boardId: "bb1", hole: { region: "TOP_NEG", col: 2, row: 0 } },
          color: "#000000",
        },
      ],
    };

    const res = buildNets(snapshot, makeRegistry([bbDef, supDef, rDef]), 1);
    expect(res.issues).toEqual([]);

    const wireEdges = res.conductorEdges.filter((e) => e.kind === "WIRE");
    expect(wireEdges).toHaveLength(3);
    expect(wireEdges.map((e) => e.wireId)).toEqual(["w_hole_hole", "w_pin_hole", "w_pin_pin"]);

    const ePinPin = wireEdges.find((e) => e.wireId === "w_pin_pin")!;
    expect(ePinPin.addressA).toBe("sup1:POS");
    expect(ePinPin.addressB).toBe("r1:A");
    expect(ePinPin.netIndex).toBe(res.netIndexByAddress.get("sup1:POS"));

    const ePinHole = wireEdges.find((e) => e.wireId === "w_pin_hole")!;
    expect(ePinHole.addressA).toBe("r1:B");
    expect(ePinHole.addressB).toBe(formatHoleAddress("bb1", { region: "MAIN", col: 3, row: 1 }));
    expect(ePinHole.netIndex).toBe(res.netIndexByAddress.get("r1:B"));

    const eHoleHole = wireEdges.find((e) => e.wireId === "w_hole_hole")!;
    expect(eHoleHole.addressA).toBe(formatHoleAddress("bb1", { region: "MAIN", col: 8, row: 0 }));
    expect(eHoleHole.addressB).toBe(formatHoleAddress("bb1", { region: "TOP_NEG", col: 2, row: 0 }));
    expect(eHoleHole.netIndex).toBe(res.netIndexByAddress.get(eHoleHole.addressA));
  });

  it("(2) strip edges preserve stripId from getStripId (MAIN & rail) and single-hole strips emit no edge", () => {
    const bbDef = makeBreadboard();
    if (bbDef.model.kind !== "BREADBOARD") throw new Error("expected breadboard");
    const grid = bbDef.model.grid;
    const supDef = makeSupply5V();

    const snapshot: CircuitTopologySnapshot = {
      components: [
        makeDeskPart("bb1", FIXTURE.DEFAULT_ID_BREADBOARD, 0, 0),
        makeDeskPart("sup1", FIXTURE.DEFAULT_ID_SUPPLY, -0.2, 0),
      ],
      wires: [
        // Two holes in MAIN col 5 side A (rows 1 and 4)
        {
          id: "w1",
          from: { kind: "PIN", instanceId: "sup1", pinId: "POS" },
          to: { kind: "HOLE", boardId: "bb1", hole: { region: "MAIN", col: 5, row: 4 } },
          color: "#ff0000",
        },
        {
          id: "w2",
          from: { kind: "HOLE", boardId: "bb1", hole: { region: "MAIN", col: 5, row: 1 } },
          to: { kind: "HOLE", boardId: "bb1", hole: { region: "TOP_POS", col: 0, row: 0 } },
          color: "#ff0000",
        },
        // Second hole in TOP_POS segment 0 (col 12) + single isolated hole in MAIN col 20 side A
        {
          id: "w3",
          from: { kind: "HOLE", boardId: "bb1", hole: { region: "TOP_POS", col: 12, row: 0 } },
          to: { kind: "HOLE", boardId: "bb1", hole: { region: "MAIN", col: 20, row: 2 } },
          color: "#ff0000",
        },
      ],
    };

    const res = buildNets(snapshot, makeRegistry([bbDef, supDef]), 1);
    expect(res.issues).toEqual([]);

    const expectedMainStripId = getStripId(grid, "bb1", { region: "MAIN", col: 5, row: 1 })!;
    const expectedRailStripId = getStripId(grid, "bb1", { region: "TOP_POS", col: 0, row: 0 })!;
    const singleHoleStripId = getStripId(grid, "bb1", { region: "MAIN", col: 20, row: 2 })!;

    const stripEdges = res.conductorEdges.filter((e) => e.kind === "STRIP");
    expect(stripEdges).toHaveLength(2);

    const mainEdge = stripEdges.find((e) => e.stripId === expectedMainStripId);
    expect(mainEdge).toBeDefined();
    expect(mainEdge!.addressA).toBe(formatHoleAddress("bb1", { region: "MAIN", col: 5, row: 1 }));
    expect(mainEdge!.addressB).toBe(formatHoleAddress("bb1", { region: "MAIN", col: 5, row: 4 }));

    const railEdge = stripEdges.find((e) => e.stripId === expectedRailStripId);
    expect(railEdge).toBeDefined();
    expect(railEdge!.addressA).toBe(formatHoleAddress("bb1", { region: "TOP_POS", col: 0, row: 0 }));
    expect(railEdge!.addressB).toBe(formatHoleAddress("bb1", { region: "TOP_POS", col: 12, row: 0 }));

    expect(stripEdges.some((e) => e.stripId === singleHoleStripId)).toBe(false);
  });

  it("(3) strip with 12 occupied holes chains only occupied holes in numeric hole order and sorts chainIndex >= 10 numerically", () => {
    const bbDef = makeBreadboard();
    if (bbDef.model.kind !== "BREADBOARD") throw new Error("expected breadboard");
    const grid = bbDef.model.grid;
    const supDef = makeSupply5V();

    // 12 non-contiguous cols in TOP_POS segment 0 (cols 0..24), provided out of order
    const occupiedCols = [15, 2, 11, 0, 10, 4, 8, 3, 12, 6, 9, 5];
    const sortedCols = [...occupiedCols].sort((a, b) => a - b);

    const wires: JumperWire[] = occupiedCols.map((col, idx) => ({
      id: `w_${String(idx).padStart(2, "0")}`,
      from: { kind: "PIN", instanceId: "sup1", pinId: idx % 2 === 0 ? "POS" : "NEG" },
      to: { kind: "HOLE", boardId: "bb1", hole: { region: "TOP_POS", col, row: 0 } },
      color: "#ff0000",
    }));

    const snapshot: CircuitTopologySnapshot = {
      components: [
        makeDeskPart("bb1", FIXTURE.DEFAULT_ID_BREADBOARD, 0, 0),
        makeDeskPart("sup1", FIXTURE.DEFAULT_ID_SUPPLY, -0.2, 0),
      ],
      wires,
    };

    const res = buildNets(snapshot, makeRegistry([bbDef, supDef]), 1);
    expect(res.issues).toEqual([]);

    const expectedStripId = getStripId(grid, "bb1", { region: "TOP_POS", col: 0, row: 0 })!;
    const stripEdges = res.conductorEdges.filter(
      (e) => e.kind === "STRIP" && e.stripId === expectedStripId
    );

    // 12 occupied holes => 11 chain edges (indices 0..10)
    expect(stripEdges).toHaveLength(11);
    expect(stripEdges.map((e) => (e.kind === "STRIP" ? e.chainIndex : -1))).toEqual([
      0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10,
    ]);

    for (let i = 0; i < sortedCols.length - 1; i++) {
      expect(stripEdges[i].addressA).toBe(
        formatHoleAddress("bb1", { region: "TOP_POS", col: sortedCols[i], row: 0 })
      );
      expect(stripEdges[i].addressB).toBe(
        formatHoleAddress("bb1", { region: "TOP_POS", col: sortedCols[i + 1], row: 0 })
      );
    }
  });

  it("(4) single strip with one mounted component pin and one wire lead includes both in its chain", () => {
    const bbDef = makeBreadboard();
    if (bbDef.model.kind !== "BREADBOARD") throw new Error("expected breadboard");
    const grid = bbDef.model.grid;
    const supDef = makeSupply5V();
    const rDef = makeResistor();

    // Resistor mounted at MAIN col 10 row 0 (A -> col 10 row 0, B -> col 14 row 0)
    // Wire lands at MAIN col 10 row 4 (same strip as r1:A)
    const snapshot: CircuitTopologySnapshot = {
      components: [
        makeDeskPart("bb1", FIXTURE.DEFAULT_ID_BREADBOARD, 0, 0),
        makeDeskPart("sup1", FIXTURE.DEFAULT_ID_SUPPLY, -0.2, 0),
        makeBoardMountedPart("r1", FIXTURE.DEFAULT_ID_RESISTOR, "bb1", "MAIN", 10, 0, 0),
      ],
      wires: [
        {
          id: "w_sup_r1",
          from: { kind: "PIN", instanceId: "sup1", pinId: "POS" },
          to: { kind: "HOLE", boardId: "bb1", hole: { region: "MAIN", col: 10, row: 4 } },
          color: "#ff0000",
        },
      ],
    };

    const res = buildNets(snapshot, makeRegistry([bbDef, supDef, rDef]), 1);
    expect(res.issues).toEqual([]);

    const stripId = getStripId(grid, "bb1", { region: "MAIN", col: 10, row: 0 })!;
    const stripEdges = res.conductorEdges.filter((e) => e.kind === "STRIP");
    expect(stripEdges).toHaveLength(1);
    expect(stripEdges[0].stripId).toBe(stripId);
    expect(stripEdges[0].addressA).toBe(
      formatHoleAddress("bb1", { region: "MAIN", col: 10, row: 0 })
    );
    expect(stripEdges[0].addressB).toBe(
      formatHoleAddress("bb1", { region: "MAIN", col: 10, row: 4 })
    );
  });

  it("(5) deterministic conductorEdges ordering independent of input array order and netIndex invariant holds", () => {
    const bbDef = makeBreadboard();
    const supDef = makeSupply5V();
    const rDef = makeResistor();
    const ledDef = makeLed();

    const components: PlacedComponent[] = [
      makeDeskPart("bb1", FIXTURE.DEFAULT_ID_BREADBOARD, 0, 0),
      makeDeskPart("sup1", FIXTURE.DEFAULT_ID_SUPPLY, -0.2, 0),
      makeBoardMountedPart("r1", FIXTURE.DEFAULT_ID_RESISTOR, "bb1", "MAIN", 10, 0, 0),
      makeBoardMountedPart("led1", FIXTURE.DEFAULT_ID_LED, "bb1", "MAIN", 14, 2, 0),
    ];
    const wires: JumperWire[] = [
      {
        id: "w_pos",
        from: { kind: "PIN", instanceId: "sup1", pinId: "POS" },
        to: { kind: "HOLE", boardId: "bb1", hole: { region: "MAIN", col: 10, row: 4 } },
        color: "#ff0000",
      },
      {
        id: "w_neg",
        from: { kind: "HOLE", boardId: "bb1", hole: { region: "MAIN", col: 15, row: 4 } },
        to: { kind: "PIN", instanceId: "sup1", pinId: "NEG" },
        color: "#000000",
      },
    ];

    const getDef = makeRegistry([bbDef, supDef, rDef, ledDef]);
    const res1 = buildNets({ components, wires }, getDef, 1);
    const res2 = buildNets(
      { components: [...components].reverse(), wires: [...wires].reverse() },
      getDef,
      1
    );

    expect(res1.conductorEdges).toEqual(res2.conductorEdges);
    expect(res1.conductorEdges.length).toBeGreaterThan(0);

    // Invariant: both endpoints of every conductor edge share the same netIndex
    for (const edge of res1.conductorEdges) {
      expect(res1.netIndexByAddress.get(edge.addressA)).toBe(edge.netIndex);
      expect(res1.netIndexByAddress.get(edge.addressB)).toBe(edge.netIndex);
    }
  });

  it("(6) invalid or skipped items emit NO conductor edge and DSU/net-graph remain unchanged from 1.3b", () => {
    const bbDef = makeBreadboard();
    const supDef = makeSupply5V();
    const rDef = makeResistor();

    const snapshot: CircuitTopologySnapshot = {
      components: [
        makeDeskPart("bb1", FIXTURE.DEFAULT_ID_BREADBOARD, 0, 0),
        makeDeskPart("sup1", FIXTURE.DEFAULT_ID_SUPPLY, -0.2, 0),
        makeBoardMountedPart("r_bad_board", FIXTURE.DEFAULT_ID_RESISTOR, "missing_bb", "MAIN", 1, 0, 0),
      ],
      wires: [
        {
          id: "w_valid",
          from: { kind: "PIN", instanceId: "sup1", pinId: "POS" },
          to: { kind: "HOLE", boardId: "bb1", hole: { region: "MAIN", col: 2, row: 0 } },
          color: "#ff0000",
        },
        {
          id: "w_valid",
          from: { kind: "PIN", instanceId: "sup1", pinId: "NEG" },
          to: { kind: "HOLE", boardId: "bb1", hole: { region: "MAIN", col: 2, row: 1 } },
          color: "#000000",
        },
        {
          id: "w_oob",
          from: { kind: "PIN", instanceId: "sup1", pinId: "NEG" },
          to: { kind: "HOLE", boardId: "bb1", hole: { region: "MAIN", col: 999, row: 0 } },
          color: "#000000",
        },
        {
          id: "w_bad_board",
          from: { kind: "PIN", instanceId: "sup1", pinId: "NEG" },
          to: { kind: "HOLE", boardId: "bad:id", hole: { region: "MAIN", col: 2, row: 2 } },
          color: "#000000",
        },
      ],
    };

    const res = buildNets(snapshot, makeRegistry([bbDef, supDef, rDef]), 1);
    expect(res.issues.length).toBeGreaterThan(0);

    // Only w_valid (the first one) should be in conductorEdges; no strip edge because col 2 has only 1 occupied hole
    expect(res.conductorEdges).toHaveLength(1);
    expect(res.conductorEdges[0].kind).toBe("WIRE");
    if (res.conductorEdges[0].kind === "WIRE") {
      expect(res.conductorEdges[0].wireId).toBe("w_valid");
    }
  });
});
