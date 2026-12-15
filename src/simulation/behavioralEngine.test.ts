import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  makeLed,
  makeResistor,
  makeSupply5V,
  makeUnoLike,
} from "../test/fixtures";
import type {
  CircuitTopologySnapshot,
  ComponentDef,
  JumperWire,
  PinAddress,
  PlacedComponent,
  SafeId,
} from "../types/circuit";
import { pinRefToAddress } from "../utils/breadboardGrid";
import {
  BehavioralSimulationEngine,
  type EngineProgram,
} from "./behavioralEngine";
import * as dcNodalSolverMod from "./dcNodalSolver";
import * as unionFindNetlistMod from "./unionFindNetlist";

vi.mock("./unionFindNetlist", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./unionFindNetlist")>();
  return {
    ...actual,
    buildNets: vi.fn(actual.buildNets),
  };
});

vi.mock("./dcNodalSolver", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./dcNodalSolver")>();
  return {
    ...actual,
    solveDcNetwork: vi.fn(actual.solveDcNetwork),
  };
});

const DT = 1 / 60;

function makeDeskPart(instanceId: SafeId, defId: SafeId): PlacedComponent {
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

function makeWire(
  id: SafeId,
  fromInst: SafeId,
  fromPin: SafeId,
  toInst: SafeId,
  toPin: SafeId
): JumperWire {
  return {
    id,
    from: { kind: "PIN", instanceId: fromInst, pinId: fromPin },
    to: { kind: "PIN", instanceId: toInst, pinId: toPin },
    color: "#ff0000",
  };
}

function createDefsMap(defs: ComponentDef[]): (defId: SafeId) => ComponentDef | undefined {
  const map = new Map<SafeId, ComponentDef>(defs.map((d) => [d.id, d]));
  return (id) => map.get(id);
}

function makeLedBurnSnapshot(): {
  snapshot: CircuitTopologySnapshot;
  getDef: (defId: SafeId) => ComponentDef | undefined;
} {
  const uno = makeUnoLike();
  const led = makeLed();
  return {
    getDef: createDefsMap([uno, led]),
    snapshot: {
      components: [
        makeDeskPart("mcu1", uno.id),
        makeDeskPart("led1", led.id),
      ],
      wires: [
        makeWire("w1", "mcu1", "D2", "led1", "A"),
        makeWire("w2", "led1", "K", "mcu1", "GND1"),
      ],
    },
  };
}

function makeSafeLedSnapshot(): {
  snapshot: CircuitTopologySnapshot;
  getDef: (defId: SafeId) => ComponentDef | undefined;
} {
  const sup = makeSupply5V();
  const res = makeResistor();
  const led = makeLed();
  return {
    getDef: createDefsMap([sup, res, led]),
    snapshot: {
      components: [
        makeDeskPart("sup1", sup.id),
        makeDeskPart("r1", res.id),
        makeDeskPart("led1", led.id),
      ],
      wires: [
        makeWire("w1", "sup1", "POS", "r1", "A"),
        makeWire("w2", "r1", "B", "led1", "A"),
        makeWire("w3", "led1", "K", "sup1", "NEG"),
      ],
    },
  };
}

describe("BehavioralSimulationEngine (Task 1.5b-1)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("h1: burn then rebuild keeps LED burnt and increments topologyEpoch", () => {
    const { snapshot, getDef } = makeLedBurnSnapshot();
    const engine = new BehavioralSimulationEngine({ getDef });
    const d1 = engine.loadTopology(snapshot);

    engine.setPower(true);
    engine.setManualPin({
      pinAddress: pinRefToAddress({ kind: "PIN", instanceId: "mcu1", pinId: "D2" }),
      mode: "OUTPUT_DIGITAL",
      digitalHigh: true,
      pwmDuty: 0,
      active: true,
    });

    let firstFlashingTick: number | null = null;
    let firstBurntTick: number | null = null;

    for (let tick = 1; tick <= 21; tick++) {
      engine.step(DT);
      const ledState = engine.getState().instanceStates.get("led1");
      if (firstFlashingTick === null && ledState === "FLASHING") {
        firstFlashingTick = tick;
      }
      if (firstBurntTick === null && ledState === "BURNT") {
        firstBurntTick = tick;
      }
    }

    expect(firstFlashingTick).not.toBeNull();
    expect(firstFlashingTick!).toBeGreaterThanOrEqual(8);
    expect(firstFlashingTick!).toBeLessThanOrEqual(9);

    expect(firstBurntTick).not.toBeNull();
    expect(firstBurntTick!).toBeGreaterThanOrEqual(20);
    expect(firstBurntTick!).toBeLessThanOrEqual(21);

    expect(engine.getState().burntInstanceIds.has("led1")).toBe(true);

    const d2 = engine.loadTopology(snapshot);
    expect(d2.topologyEpoch).toBe(d1.topologyEpoch + 1);
    expect(engine.getState().burntInstanceIds.has("led1")).toBe(true);
  });

  it("h2: prune on removal clears burnt LED so re-adding it restores OK", () => {
    const { snapshot, getDef } = makeLedBurnSnapshot();
    const engine = new BehavioralSimulationEngine({ getDef });
    engine.loadTopology(snapshot);
    engine.setPower(true);
    engine.setManualPin({
      pinAddress: "mcu1:D2",
      mode: "OUTPUT_DIGITAL",
      digitalHigh: true,
      pwmDuty: 0,
      active: true,
    });

    for (let i = 0; i < 21; i++) {
      engine.step(DT);
    }
    expect(engine.getState().burntInstanceIds.has("led1")).toBe(true);

    // Remove LED
    engine.loadTopology({
      components: [snapshot.components[0]],
      wires: [],
    });
    expect(engine.getState().burntInstanceIds.has("led1")).toBe(false);

    // Re-add LED
    engine.loadTopology(snapshot);
    expect(engine.getState().burntInstanceIds.has("led1")).toBe(false);
    expect(engine.getState().instanceStates.get("led1")).toBe("OK");
  });

  it("h3: resetFaults clears targeted or all fault latches and accumulators", () => {
    const { snapshot, getDef } = makeLedBurnSnapshot();
    const engine = new BehavioralSimulationEngine({ getDef });
    engine.loadTopology(snapshot);
    engine.setPower(true);
    engine.setManualPin({
      pinAddress: "mcu1:D2",
      mode: "OUTPUT_DIGITAL",
      digitalHigh: true,
      pwmDuty: 0,
      active: true,
    });

    for (let i = 0; i < 21; i++) {
      engine.step(DT);
    }
    expect(engine.getState().burntInstanceIds.has("led1")).toBe(true);

    // Unrelated ID leaves LED burnt
    engine.resetFaults(["someOtherId"]);
    expect(engine.getState().burntInstanceIds.has("led1")).toBe(true);

    // Targeted reset clears LED
    engine.resetFaults(["led1"]);
    expect(engine.getState().burntInstanceIds.has("led1")).toBe(false);
    expect(engine.getState().instanceStates.get("led1")).toBe("OK");

    // Burn again and reset all (no args)
    for (let i = 0; i < 21; i++) {
      engine.step(DT);
    }
    expect(engine.getState().burntInstanceIds.has("led1")).toBe(true);

    engine.resetFaults();
    const s = engine.getState();
    expect(s.burntInstanceIds.size).toBe(0);
    expect(s.latchedOverloadIds.size).toBe(0);
    expect(s.damagedPinAddresses.size).toBe(0);
    expect(s.instanceStates.get("led1")).toBe("OK");
  });

  it("k1: setPower(false) zeroes nets/LEDs, keeps latches, and makes step a no-op", () => {
    const { snapshot, getDef } = makeLedBurnSnapshot();
    const engine = new BehavioralSimulationEngine({ getDef });
    engine.loadTopology(snapshot);
    engine.setPower(true);
    engine.setManualPin({
      pinAddress: "mcu1:D2",
      mode: "OUTPUT_DIGITAL",
      digitalHigh: true,
      pwmDuty: 0,
      active: true,
    });

    for (let i = 0; i < 21; i++) {
      engine.step(DT);
    }
    expect(engine.getState().burntInstanceIds.has("led1")).toBe(true);

    engine.setPower(false);
    const afterOff = engine.getState();
    expect(afterOff.burntInstanceIds.has("led1")).toBe(true);
    expect(afterOff.solveResult.netVoltages.length).toBeGreaterThan(0);
    for (const v of afterOff.solveResult.netVoltages) {
      expect(v).toBe(0);
    }
    for (const lit of afterOff.solveResult.ledStates.values()) {
      expect(lit).toBe(false);
    }

    const timeBefore = afterOff.simTimeSec;
    const ticksBefore = afterOff.tickCount;
    engine.step(DT);
    expect(engine.getState().simTimeSec).toBe(timeBefore);
    expect(engine.getState().tickCount).toBe(ticksBefore);
  });

  it("k2: setPower(true) resets simTimeSec, tickCount, and program runtime while keeping latches", () => {
    const { snapshot, getDef } = makeLedBurnSnapshot();
    const getProgram = (id: SafeId): EngineProgram | undefined => {
      if (id !== "pulseOnce") return undefined;
      let n = 0;
      return {
        meta: {
          id: "pulseOnce",
          name: "Pulse Once",
          description: "Drives HIGH on first tick only",
          supportedMcuKinds: ["BEHAVIORAL"],
          pinRequirements: [
            {
              role: "out",
              label: "Out",
              direction: "OUTPUT",
              preferredModes: ["OUTPUT_DIGITAL"],
              required: true,
            },
          ],
        },
        pinBindings: new Map([["out", "D13"]]),
        step(ctx, pins) {
          n += 1;
          const outPin = pins.get("out");
          if (outPin) {
            ctx.writePinMode(outPin, "OUTPUT_DIGITAL");
            ctx.writeDigitalOut(outPin, n === 1);
          }
        },
      };
    };

    const engine = new BehavioralSimulationEngine({ getDef, getProgram });
    engine.loadTopology(snapshot);
    engine.loadProgram("pulseOnce");
    engine.setPower(true);

    // Burn LED via D2 while program runs on D13
    engine.setManualPin({
      pinAddress: "mcu1:D2",
      mode: "OUTPUT_DIGITAL",
      digitalHigh: true,
      pwmDuty: 0,
      active: true,
    });

    engine.step(DT);
    expect(engine.getState().pinDriveStates.get("mcu1:D13")).toBe("HIGH");

    engine.step(DT);
    expect(engine.getState().pinDriveStates.get("mcu1:D13")).toBe("LOW");
    expect(engine.getState().simTimeSec).toBeCloseTo(2 / 60, 6);
    expect(engine.getState().tickCount).toBe(2);

    // Finish burning LED
    for (let i = 0; i < 19; i++) {
      engine.step(DT);
    }
    expect(engine.getState().burntInstanceIds.has("led1")).toBe(true);

    // Power cycle
    engine.setPower(false);
    engine.setPower(true);

    const resetState = engine.getState();
    expect(resetState.simTimeSec).toBe(0);
    expect(resetState.tickCount).toBe(0);
    expect(resetState.burntInstanceIds.has("led1")).toBe(true);

    engine.step(DT);
    expect(engine.getState().pinDriveStates.get("mcu1:D13")).toBe("HIGH");
  });

  it("k3: pause() freezes time, start() resumes, and start() has no effect while unpowered", () => {
    const uno = makeUnoLike();
    const engine = new BehavioralSimulationEngine({
      getDef: createDefsMap([uno]),
    });
    engine.loadTopology({
      components: [makeDeskPart("mcu1", uno.id)],
      wires: [],
    });

    // Unpowered: start() does nothing
    engine.start();
    expect(engine.getState().running).toBe(false);
    engine.step(DT);
    expect(engine.getState().tickCount).toBe(0);

    // Powered
    engine.setPower(true);
    engine.pause();
    expect(engine.getState().paused).toBe(true);
    engine.step(DT);
    expect(engine.getState().tickCount).toBe(0);
    expect(engine.getState().simTimeSec).toBe(0);

    engine.start();
    expect(engine.getState().paused).toBe(false);
    engine.step(DT);
    expect(engine.getState().tickCount).toBe(1);
    expect(engine.getState().simTimeSec).toBeCloseTo(DT, 6);
  });

  it("e1: 1-tick latency on D2 -> D3 loopback", () => {
    const uno = makeUnoLike();
    const reads: boolean[] = [];

    const getProgram = (id: SafeId): EngineProgram | undefined => {
      if (id !== "loopback") return undefined;
      return {
        meta: {
          id: "loopback",
          name: "Loopback",
          description: "Writes D2 HIGH and reads D3",
          supportedMcuKinds: ["BEHAVIORAL"],
          pinRequirements: [
            {
              role: "out",
              label: "Out",
              direction: "OUTPUT",
              preferredModes: ["OUTPUT_DIGITAL"],
              required: true,
            },
            {
              role: "in",
              label: "In",
              direction: "INPUT",
              preferredModes: ["INPUT"],
              required: true,
            },
          ],
        },
        pinBindings: new Map([
          ["out", "D2"],
          ["in", "D3"],
        ]),
        step(ctx, pins) {
          const inPin = pins.get("in");
          const outPin = pins.get("out");
          if (inPin) {
            reads.push(ctx.readDigitalIn(inPin));
          }
          if (outPin) {
            ctx.writePinMode(outPin, "OUTPUT_DIGITAL");
            ctx.writeDigitalOut(outPin, true);
          }
        },
      };
    };

    const engine = new BehavioralSimulationEngine({
      getDef: createDefsMap([uno]),
      getProgram,
    });
    engine.loadTopology({
      components: [makeDeskPart("mcu1", uno.id)],
      wires: [makeWire("w1", "mcu1", "D2", "mcu1", "D3")],
    });
    engine.loadProgram("loopback");
    engine.setPower(true);

    engine.step(DT);
    engine.step(DT);
    engine.step(DT);
    engine.step(DT);

    expect(reads).toEqual([false, true, true, true]);
  });

  it("e2: Tier 2 setters do not rebuild DSU and clean ticks reuse solveResult", () => {
    const { snapshot, getDef } = makeSafeLedSnapshot();
    const engine = new BehavioralSimulationEngine({ getDef });

    engine.loadTopology(snapshot);
    expect(unionFindNetlistMod.buildNets).toHaveBeenCalledTimes(1);

    engine.setPower(true);
    engine.setInputState("r1", "dummy", 1);
    engine.setManualPin({
      pinAddress: "sup1:POS",
      mode: "INPUT",
      digitalHigh: false,
      pwmDuty: 0,
      active: false,
    });
    engine.loadProgram(null);
    expect(unionFindNetlistMod.buildNets).toHaveBeenCalledTimes(1);

    const solveCountAfterTier2 = vi.mocked(dcNodalSolverMod.solveDcNetwork).mock.calls.length;
    for (let i = 0; i < 5; i++) {
      engine.step(DT);
    }
    expect(vi.mocked(dcNodalSolverMod.solveDcNetwork)).toHaveBeenCalledTimes(
      solveCountAfterTier2
    );
    expect(engine.getState().tickCount).toBe(5);
  });

  it("e3: tripped MCU keeps GPIO active through step() and damages D2 at 6 ticks", () => {
    const uno = makeUnoLike();
    const engine = new BehavioralSimulationEngine({
      getDef: createDefsMap([uno]),
    });
    engine.loadTopology({
      components: [makeDeskPart("mcu1", uno.id)],
      wires: [
        makeWire("wShort5V", "mcu1", "5V", "mcu1", "GND1"),
        makeWire("wShortD2", "mcu1", "D2", "mcu1", "GND2"),
      ],
    });
    engine.setPower(true);
    engine.setManualPin({
      pinAddress: "mcu1:D2",
      mode: "OUTPUT_DIGITAL",
      digitalHigh: true,
      pwmDuty: 0,
      active: true,
    });

    const d2Addr: PinAddress = "mcu1:D2";
    engine.step(DT);
    engine.step(DT);
    expect(engine.getState().damagedPinAddresses.has(d2Addr)).toBe(false);
    expect(engine.getState().latchedOverloadIds.has("mcu1")).toBe(true);
    expect(engine.getState().burntInstanceIds.has("mcu1")).toBe(false);

    for (let i = 3; i <= 6; i++) {
      engine.step(DT);
    }
    expect(engine.getState().damagedPinAddresses.has(d2Addr)).toBe(true);
    expect(engine.getState().latchedOverloadIds.has("mcu1")).toBe(true);
    expect(engine.getState().burntInstanceIds.has("mcu1")).toBe(false);
  });

  it("e4: activeProgramPinAddresses emits FLOATING_PIN only for INPUT-direction bindings", () => {
    const uno = makeUnoLike();
    const getProgram = (id: SafeId): EngineProgram | undefined => {
      if (id === "withInput") {
        return {
          meta: {
            id: "withInput",
            name: "With Input",
            description: "Reads D3",
            supportedMcuKinds: ["BEHAVIORAL"],
            pinRequirements: [
              {
                role: "in",
                label: "In",
                direction: "INPUT",
                preferredModes: ["INPUT"],
                required: true,
              },
            ],
          },
          pinBindings: new Map([["in", "D3"]]),
          step() {},
        };
      }
      if (id === "outputOnly") {
        return {
          meta: {
            id: "outputOnly",
            name: "Output Only",
            description: "Drives D13",
            supportedMcuKinds: ["BEHAVIORAL"],
            pinRequirements: [
              {
                role: "out",
                label: "Out",
                direction: "OUTPUT",
                preferredModes: ["OUTPUT_DIGITAL"],
                required: true,
              },
            ],
          },
          pinBindings: new Map([["out", "D13"]]),
          step(ctx, pins) {
            const p = pins.get("out");
            if (p) {
              ctx.writePinMode(p, "OUTPUT_DIGITAL");
              ctx.writeDigitalOut(p, true);
            }
          },
        };
      }
      return undefined;
    };

    const engine = new BehavioralSimulationEngine({
      getDef: createDefsMap([uno]),
      getProgram,
    });
    engine.loadTopology({
      components: [makeDeskPart("mcu1", uno.id)],
      wires: [],
    });

    // Positive case: INPUT role on undriven mcu1:D3
    engine.loadProgram("withInput");
    engine.setPower(true);
    engine.step(DT);

    const floatingFaults = engine
      .getState()
      .faults.filter((f) => f.kind === "FLOATING_PIN");
    expect(floatingFaults.length).toBeGreaterThan(0);
    expect(
      floatingFaults.some((f) => f.affectedPinAddresses.includes("mcu1:D3"))
    ).toBe(true);

    // Negative case: OUTPUT-only role on mcu1:D13
    engine.loadProgram("outputOnly");
    engine.step(DT);
    expect(
      engine.getState().faults.filter((f) => f.kind === "FLOATING_PIN")
    ).toHaveLength(0);

    // Negative case: no program
    engine.loadProgram(null);
    engine.step(DT);
    expect(
      engine.getState().faults.filter((f) => f.kind === "FLOATING_PIN")
    ).toHaveLength(0);
  });

  it("e5: loadTopology descriptor has incrementing epoch, contiguous nets/flows, and sorted componentOrder", () => {
    const { snapshot, getDef } = makeSafeLedSnapshot();
    const engine = new BehavioralSimulationEngine({ getDef });

    const d1 = engine.loadTopology(snapshot);
    expect(d1.topologyEpoch).toBe(1);
    expect(d1.nets).toHaveLength(3);
    expect(d1.nets.map((n) => n.netIndex)).toEqual([0, 1, 2]);
    for (const net of d1.nets) {
      expect(net.topologyEpoch).toBe(1);
    }
    expect(d1.componentOrder).toEqual(["led1", "r1", "sup1"]);
    expect(d1.flows.map((f) => f.flowIndex)).toEqual(
      d1.flows.map((_, idx) => idx)
    );

    const d2 = engine.loadTopology(snapshot);
    expect(d2.topologyEpoch).toBe(2);
    for (const net of d2.nets) {
      expect(net.topologyEpoch).toBe(2);
    }
  });

  it("e6: loadProgram with unknown id throws and preserves previously loaded program", () => {
    const uno = makeUnoLike();
    const getProgram = (id: SafeId): EngineProgram | undefined => {
      if (id !== "keepMe") return undefined;
      return {
        meta: {
          id: "keepMe",
          name: "Keep Me",
          description: "Drives D13 HIGH",
          supportedMcuKinds: ["BEHAVIORAL"],
          pinRequirements: [
            {
              role: "out",
              label: "Out",
              direction: "OUTPUT",
              preferredModes: ["OUTPUT_DIGITAL"],
              required: true,
            },
          ],
        },
        pinBindings: new Map([["out", "D13"]]),
        step(ctx, pins) {
          const p = pins.get("out");
          if (p) {
            ctx.writePinMode(p, "OUTPUT_DIGITAL");
            ctx.writeDigitalOut(p, true);
          }
        },
      };
    };

    const engine = new BehavioralSimulationEngine({
      getDef: createDefsMap([uno]),
      getProgram,
    });
    engine.loadTopology({
      components: [makeDeskPart("mcu1", uno.id)],
      wires: [],
    });
    engine.loadProgram("keepMe");
    engine.setPower(true);

    expect(() => engine.loadProgram("nope")).toThrow();

    engine.step(DT);
    expect(engine.getState().pinDriveStates.get("mcu1:D13")).toBe("HIGH");
  });

  it("l-engine: MCU 5V rail into 4.9 ohm resistor flashes at tick 24-25 and burns at tick 36-37", () => {
    const uno = makeUnoLike();
    const r49 = makeResistor({ id: "resistor_4_9", ohms: 4.9 });
    const engine = new BehavioralSimulationEngine({
      getDef: createDefsMap([uno, r49]),
    });
    engine.loadTopology({
      components: [
        makeDeskPart("mcu1", uno.id),
        makeDeskPart("r1", r49.id),
      ],
      wires: [
        makeWire("w1", "mcu1", "5V", "r1", "A"),
        makeWire("w2", "r1", "B", "mcu1", "GND1"),
      ],
    });
    engine.setPower(true);

    let firstFlashingTick: number | null = null;
    let firstBurntTick: number | null = null;

    for (let tick = 1; tick <= 38; tick++) {
      engine.step(DT);
      const state = engine.getState().instanceStates.get("mcu1");
      if (firstFlashingTick === null && state === "FLASHING") {
        firstFlashingTick = tick;
      }
      if (firstBurntTick === null && state === "BURNT") {
        firstBurntTick = tick;
      }
    }

    expect(firstFlashingTick).not.toBeNull();
    expect(firstFlashingTick!).toBeGreaterThanOrEqual(24);
    expect(firstFlashingTick!).toBeLessThanOrEqual(25);

    expect(firstBurntTick).not.toBeNull();
    expect(firstBurntTick!).toBeGreaterThanOrEqual(36);
    expect(firstBurntTick!).toBeLessThanOrEqual(37);

    const finalState = engine.getState();
    expect(finalState.instanceStates.get("mcu1")).toBe("BURNT");
    expect(finalState.burntInstanceIds.has("mcu1")).toBe(true);
    expect(finalState.latchedOverloadIds.has("mcu1")).toBe(false);
  });
});
