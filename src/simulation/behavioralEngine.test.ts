import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  makeLed,
  makeResistor,
  makeSupply5V,
  makeUnoLike,
} from "../test/fixtures";
import {
  COMPONENT_FLAG,
  type CircuitTopologySnapshot,
  type ComponentDef,
  type JumperWire,
  type PinAddress,
  type PlacedComponent,
  type SafeId,
  type SimulationFrameOutput,
} from "../types/circuit";
import { pinRefToAddress } from "../utils/breadboardGrid";
import {
  BehavioralSimulationEngine,
  FIXED_DT_SEC,
  MAX_SUBSTEPS,
  type EngineProgram,
  type EngineScheduler,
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

function makeFakeScheduler(initialMs = 0): {
  scheduler: EngineScheduler;
  advanceMs: (ms: number) => void;
  activeTimers: () => number;
} {
  let now = initialMs;
  let nextId = 1;
  const timers = new Map<number, () => void>();

  return {
    scheduler: {
      setInterval(fn: () => void): number {
        const id = nextId++;
        timers.set(id, fn);
        return id;
      },
      clearInterval(id: unknown): void {
        if (typeof id === "number") {
          timers.delete(id);
        }
      },
      nowMs(): number {
        return now;
      },
    },
    advanceMs(ms: number): void {
      now += ms;
      for (const fn of Array.from(timers.values())) {
        fn();
      }
    },
    activeTimers(): number {
      return timers.size;
    },
  };
}

describe("BehavioralSimulationEngine (Task 1.5b-2)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("m1: advance(0.2) at speed 1 clamps to 0.05 s and runs 3 steps", () => {
    const { snapshot, getDef } = makeSafeLedSnapshot();
    const engine = new BehavioralSimulationEngine({ getDef });
    engine.loadTopology(snapshot);
    engine.setPower(true);

    engine.advance(0.2);

    const state = engine.getState();
    expect(state.tickCount).toBe(3);
    expect(state.simTimeSec).toBeCloseTo(0.05, 10);
  });

  it("m2: advance(0.05) at speed 2 runs 6 steps", () => {
    const { snapshot, getDef } = makeSafeLedSnapshot();
    const engine = new BehavioralSimulationEngine({ getDef });
    engine.loadTopology(snapshot);
    engine.setPower(true);
    engine.setSpeed(2);

    engine.advance(0.05);

    const state = engine.getState();
    expect(state.tickCount).toBe(6);
    expect(state.simTimeSec).toBeCloseTo(0.1, 10);
  });

  it("m3: advance(0.05) at speed 0.5 runs 1 step with 0.008333 s leftover", () => {
    const { snapshot, getDef } = makeSafeLedSnapshot();
    const engine = new BehavioralSimulationEngine({ getDef });
    engine.loadTopology(snapshot);
    engine.setPower(true);
    engine.setSpeed(0.5);

    engine.advance(0.05);
    expect(engine.getState().tickCount).toBe(1);

    // 0.008333 + 0.017 * 0.5 = 0.016833 >= 1/60 -> runs step 2
    engine.advance(0.017);
    expect(engine.getState().tickCount).toBe(2);
  });

  it("m4: advance(0.05) at speed 0.25 runs 0 steps then 1 step on second advance(0.05)", () => {
    const { snapshot, getDef } = makeSafeLedSnapshot();
    const engine = new BehavioralSimulationEngine({ getDef });
    engine.loadTopology(snapshot);
    engine.setPower(true);
    engine.setSpeed(0.25);

    engine.advance(0.05);
    expect(engine.getState().tickCount).toBe(0);

    engine.advance(0.05);
    expect(engine.getState().tickCount).toBe(1);
  });

  it("m5: maxSubsteps cap drops leftover time above the cap", () => {
    const { snapshot, getDef } = makeSafeLedSnapshot();
    const engine = new BehavioralSimulationEngine({ getDef, maxSubsteps: 2 });
    engine.loadTopology(snapshot);
    engine.setPower(true);

    engine.advance(0.05);
    expect(engine.getState().tickCount).toBe(2);

    engine.advance(0.01);
    expect(engine.getState().tickCount).toBe(2);
  });

  it("m6: exports FIXED_DT_SEC = 1/60 and MAX_SUBSTEPS = 8 and defaults to 8", () => {
    expect(FIXED_DT_SEC).toBe(1 / 60);
    expect(MAX_SUBSTEPS).toBe(8);

    const { snapshot, getDef } = makeSafeLedSnapshot();
    const engine = new BehavioralSimulationEngine({ getDef });
    engine.loadTopology(snapshot);
    engine.setPower(true);
    engine.setSpeed(2);

    // 0.05 * 2 = 0.1 -> 6 steps (< 8, all 6 run)
    engine.advance(0.05);
    expect(engine.getState().tickCount).toBe(6);
  });

  it("m7: advance does nothing and accumulates nothing while unpowered", () => {
    const { snapshot, getDef } = makeSafeLedSnapshot();
    const engine = new BehavioralSimulationEngine({ getDef });
    engine.loadTopology(snapshot);

    engine.advance(0.05);
    expect(engine.getState().tickCount).toBe(0);

    engine.setPower(true);
    engine.advance(0.01);
    expect(engine.getState().tickCount).toBe(0);
  });

  it("m8: advance does nothing and accumulates nothing while paused", () => {
    const { snapshot, getDef } = makeSafeLedSnapshot();
    const engine = new BehavioralSimulationEngine({ getDef });
    engine.loadTopology(snapshot);
    engine.setPower(true);
    engine.pause();

    engine.advance(0.05);
    expect(engine.getState().tickCount).toBe(0);

    engine.start();
    engine.advance(0.01);
    expect(engine.getState().tickCount).toBe(0);
  });

  it("m9: advance ignores NaN, negative, and non-finite rawDtSec", () => {
    const { snapshot, getDef } = makeSafeLedSnapshot();
    const engine = new BehavioralSimulationEngine({ getDef });
    engine.loadTopology(snapshot);
    engine.setPower(true);

    engine.advance(Number.NaN);
    engine.advance(-1);
    engine.advance(Number.POSITIVE_INFINITY);
    engine.advance(Number.NEGATIVE_INFINITY);
    expect(engine.getState().tickCount).toBe(0);
  });

  it("m10: setSpeed accepts 0.25/0.5/1/2 and throws on invalid values without changing speed", () => {
    const { snapshot, getDef } = makeSafeLedSnapshot();
    const engine = new BehavioralSimulationEngine({ getDef });
    engine.loadTopology(snapshot);
    engine.setPower(true);

    for (const valid of [0.25, 0.5, 1, 2]) {
      expect(() => engine.setSpeed(valid)).not.toThrow();
    }
    engine.setSpeed(1);

    for (const invalid of [0.3, 0, -1, Number.NaN, 3]) {
      expect(() => engine.setSpeed(invalid)).toThrow();
    }

    engine.advance(0.05);
    expect(engine.getState().tickCount).toBe(3);
  });

  it("m11: setPower resets the dt accumulator", () => {
    const { snapshot, getDef } = makeSafeLedSnapshot();
    const engine = new BehavioralSimulationEngine({ getDef });
    engine.loadTopology(snapshot);
    engine.setPower(true);

    engine.advance(0.01);
    expect(engine.getState().tickCount).toBe(0);

    engine.setPower(false);
    engine.setPower(true);
    engine.advance(0.01);
    expect(engine.getState().tickCount).toBe(0);
  });

  it("m12: steady state does not re-solve after warm-up", () => {
    const { snapshot, getDef } = makeSafeLedSnapshot();
    const engine = new BehavioralSimulationEngine({ getDef });
    engine.loadTopology(snapshot);
    engine.setPower(true);

    engine.step(DT);
    engine.step(DT);
    const solveCallsAfterWarmup = vi.mocked(dcNodalSolverMod.solveDcNetwork).mock.calls.length;

    for (let i = 0; i < 10; i++) {
      engine.step(DT);
    }

    expect(vi.mocked(dcNodalSolverMod.solveDcNetwork).mock.calls.length).toBe(
      solveCallsAfterWarmup
    );
  });

  it("n1: timer loop with fake scheduler emits 1 frame per tick with expected tickCounts", () => {
    const fake = makeFakeScheduler(1000);
    const { snapshot, getDef } = makeSafeLedSnapshot();
    const engine = new BehavioralSimulationEngine({
      getDef,
      scheduler: fake.scheduler,
    });
    engine.loadTopology(snapshot);
    engine.setPower(true);

    const frames: SimulationFrameOutput[] = [];
    engine.subscribeFrames((f) => frames.push(f));

    engine.startLoop();
    fake.advanceMs(16);
    fake.advanceMs(16);
    fake.advanceMs(16);
    engine.stopLoop();

    expect(frames).toHaveLength(3);
    expect(frames.map((f) => f.tickCount)).toEqual([0, 1, 2]);
  });

  it("n2: stopLoop stops frames, unsubscribe is idempotent, startLoop twice creates one timer", () => {
    const fake = makeFakeScheduler(0);
    const { snapshot, getDef } = makeSafeLedSnapshot();
    const engine = new BehavioralSimulationEngine({
      getDef,
      scheduler: fake.scheduler,
    });
    engine.loadTopology(snapshot);
    engine.setPower(true);

    const frames: SimulationFrameOutput[] = [];
    const unsub = engine.subscribeFrames((f) => frames.push(f));

    engine.startLoop();
    engine.startLoop();
    expect(fake.activeTimers()).toBe(1);

    fake.advanceMs(16);
    expect(frames).toHaveLength(1);

    engine.stopLoop();
    engine.stopLoop();
    expect(fake.activeTimers()).toBe(0);
    fake.advanceMs(16);
    expect(frames).toHaveLength(1);

    engine.startLoop();
    unsub();
    unsub();
    fake.advanceMs(16);
    expect(frames).toHaveLength(1);
    engine.stopLoop();
  });

  it("f1: frame array lengths match TopologyDescriptor across two loadTopology calls", () => {
    const sup = makeSupply5V();
    const res = makeResistor();
    const led = makeLed();
    const getDef = createDefsMap([sup, res, led]);
    const engine = new BehavioralSimulationEngine({ getDef });

    const d1 = engine.loadTopology({
      components: [makeDeskPart("sup1", sup.id)],
      wires: [],
    });
    const f1 = engine.getFrame();
    expect(f1.topologyEpoch).toBe(1);
    expect(f1.netVoltages).toHaveLength(d1.nets.length);
    expect(f1.netFloatingMask).toHaveLength(d1.nets.length);
    expect(f1.netLogicLevels).toHaveLength(d1.nets.length);
    expect(f1.netPwmDuties).toHaveLength(d1.nets.length);
    expect(f1.netFreqHz).toHaveLength(d1.nets.length);
    expect(f1.flowCurrentsMa).toHaveLength(d1.flows.length);
    expect(f1.flowRoles).toHaveLength(d1.flows.length);
    expect(f1.componentFlags).toHaveLength(d1.componentOrder.length);
    expect(f1.componentHeat).toHaveLength(d1.componentOrder.length);

    const d2 = engine.loadTopology({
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
    });
    const f2 = engine.getFrame();
    expect(f2.topologyEpoch).toBe(2);
    expect(f2.netVoltages).toHaveLength(d2.nets.length);
    expect(f2.flowCurrentsMa).toHaveLength(d2.flows.length);
    expect(f2.componentFlags).toHaveLength(d2.componentOrder.length);
  });

  it("f2: frame reports expected resistor current (12.495 mA) and supply voltage (4.99875 V)", () => {
    const { snapshot, getDef } = makeSafeLedSnapshot();
    const engine = new BehavioralSimulationEngine({ getDef });
    const desc = engine.loadTopology(snapshot);
    engine.setPower(true);
    engine.step(DT);

    const frame = engine.getFrame();
    const resFlow = desc.flows.find((f) => f.segmentId === "r1:A->B");
    expect(resFlow).toBeDefined();
    expect(frame.flowCurrentsMa[resFlow!.flowIndex]).toBeCloseTo(12.4948, 2);

    const posNet = desc.nets.find((n) => n.pinAddresses.includes("sup1:POS"));
    expect(posNet).toBeDefined();
    expect(frame.netVoltages[posNet!.netIndex]).toBeCloseTo(4.99875, 4);
  });

  it("f3: floating net has mask 1, voltage 0, and all frame floats are finite", () => {
    const sup = makeSupply5V();
    const res = makeResistor();
    const engine = new BehavioralSimulationEngine({
      getDef: createDefsMap([sup, res]),
    });
    const desc = engine.loadTopology({
      components: [
        makeDeskPart("sup1", sup.id),
        makeDeskPart("r1", res.id),
      ],
      wires: [],
    });
    engine.setPower(true);
    engine.step(DT);

    const frame = engine.getFrame();
    const floatingNet = desc.nets.find((n) => n.pinAddresses.includes("r1:A"));
    expect(floatingNet).toBeDefined();
    expect(frame.netFloatingMask[floatingNet!.netIndex]).toBe(1);
    expect(frame.netVoltages[floatingNet!.netIndex]).toBe(0);

    for (const arr of [
      frame.netVoltages,
      frame.netPwmDuties,
      frame.netFreqHz,
      frame.flowCurrentsMa,
      frame.componentHeat,
    ]) {
      for (let i = 0; i < arr.length; i++) {
        expect(Number.isFinite(arr[i])).toBe(true);
      }
    }
  });

  it("f4: componentHeat for overloaded LED reaches ~0.5617 after 4 steps", () => {
    const { snapshot, getDef } = makeLedBurnSnapshot();
    const engine = new BehavioralSimulationEngine({ getDef });
    const desc = engine.loadTopology(snapshot);
    engine.setPower(true);
    engine.setManualPin({
      pinAddress: "mcu1:D2",
      mode: "OUTPUT_DIGITAL",
      digitalHigh: true,
      pwmDuty: 0,
      active: true,
    });

    for (let i = 0; i < 4; i++) {
      engine.step(DT);
    }

    const ledIdx = desc.componentOrder.indexOf("led1");
    expect(ledIdx).toBeGreaterThanOrEqual(0);
    expect(engine.getFrame().componentHeat[ledIdx]).toBeCloseTo(0.5617, 2);
  });

  it("f5: overloaded LED sets FLASHING (4) at step 8..9 and BURNT (1) with heat 1 at step 20..21", () => {
    const { snapshot, getDef } = makeLedBurnSnapshot();
    const engine = new BehavioralSimulationEngine({ getDef });
    const desc = engine.loadTopology(snapshot);
    const ledIdx = desc.componentOrder.indexOf("led1");

    engine.setPower(true);
    engine.setManualPin({
      pinAddress: "mcu1:D2",
      mode: "OUTPUT_DIGITAL",
      digitalHigh: true,
      pwmDuty: 0,
      active: true,
    });

    let firstFlashingStep: number | null = null;
    let firstBurntStep: number | null = null;

    for (let step = 1; step <= 21; step++) {
      engine.step(DT);
      const frame = engine.getFrame();
      const flags = frame.componentFlags[ledIdx];
      if (firstFlashingStep === null && (flags & COMPONENT_FLAG.FLASHING) !== 0) {
        firstFlashingStep = step;
      }
      if (firstBurntStep === null && (flags & COMPONENT_FLAG.BURNT) !== 0) {
        firstBurntStep = step;
      }
    }

    expect(firstFlashingStep).not.toBeNull();
    expect(firstFlashingStep!).toBeGreaterThanOrEqual(8);
    expect(firstFlashingStep!).toBeLessThanOrEqual(9);
    expect(firstBurntStep).not.toBeNull();
    expect(firstBurntStep!).toBeGreaterThanOrEqual(20);
    expect(firstBurntStep!).toBeLessThanOrEqual(21);
    expect(engine.getFrame().componentHeat[ledIdx]).toBe(1);
  });

  it("f6: netLogicLevels and manual PWM duties/freq reflect manual pin override modes", () => {
    const uno = makeUnoLike();
    const res = makeResistor();
    const engine = new BehavioralSimulationEngine({
      getDef: createDefsMap([uno, res]),
    });
    const desc = engine.loadTopology({
      components: [
        makeDeskPart("mcu1", uno.id),
        makeDeskPart("r1", res.id),
      ],
      wires: [
        makeWire("w1", "mcu1", "D2", "r1", "A"),
        makeWire("w2", "r1", "B", "mcu1", "GND1"),
      ],
    });
    const d2Net = desc.nets.find((n) => n.pinAddresses.includes("mcu1:D2"));
    const d3Net = desc.nets.find((n) => n.pinAddresses.includes("mcu1:D3"));
    expect(d2Net).toBeDefined();
    expect(d3Net).toBeDefined();
    const d2NetIdx = d2Net!.netIndex;
    const d3NetIdx = d3Net!.netIndex;

    engine.setPower(true);

    engine.setManualPin({
      pinAddress: "mcu1:D2",
      mode: "OUTPUT_DIGITAL",
      digitalHigh: true,
      pwmDuty: 0,
      active: true,
    });
    expect(engine.getFrame().netLogicLevels[d2NetIdx]).toBe(2);

    engine.setManualPin({
      pinAddress: "mcu1:D2",
      mode: "OUTPUT_DIGITAL",
      digitalHigh: false,
      pwmDuty: 0,
      active: true,
    });
    expect(engine.getFrame().netLogicLevels[d2NetIdx]).toBe(1);

    engine.setManualPin({
      pinAddress: "mcu1:D2",
      mode: "OUTPUT_PWM",
      digitalHigh: false,
      pwmDuty: 0.4,
      freqHz: 50,
      active: true,
    });
    const pwmFrame = engine.getFrame();
    expect(pwmFrame.netLogicLevels[d2NetIdx]).toBe(3);
    expect(pwmFrame.netPwmDuties[d2NetIdx]).toBeCloseTo(0.4, 5);
    expect(pwmFrame.netFreqHz[d2NetIdx]).toBe(50);

    engine.setManualPin({
      pinAddress: "mcu1:D3",
      mode: "INPUT",
      digitalHigh: false,
      pwmDuty: 0,
      active: true,
    });
    expect(engine.getFrame().netLogicLevels[d3NetIdx]).toBe(0);

    // Limitation (Task 4.1): OUTPUT_PWM on an unwired pin reads 0 (Z) because solver models PWM as Z.
    engine.setManualPin({
      pinAddress: "mcu1:D3",
      mode: "OUTPUT_PWM",
      digitalHigh: false,
      pwmDuty: 0.5,
      freqHz: 1000,
      active: true,
    });
    expect(engine.getFrame().netLogicLevels[d3NetIdx]).toBe(0);
  });

  it("f7: flowRoles has no FAULT (2) when healthy and sets FAULT (2) on faulted pin flow", () => {
    const healthy = makeSafeLedSnapshot();
    const healthyEngine = new BehavioralSimulationEngine({ getDef: healthy.getDef });
    healthyEngine.loadTopology(healthy.snapshot);
    healthyEngine.setPower(true);
    healthyEngine.step(DT);
    expect(Array.from(healthyEngine.getFrame().flowRoles)).not.toContain(2);

    const uno = makeUnoLike();
    const engine = new BehavioralSimulationEngine({
      getDef: createDefsMap([uno]),
    });
    const desc = engine.loadTopology({
      components: [makeDeskPart("mcu1", uno.id)],
      wires: [makeWire("w1", "mcu1", "D2", "mcu1", "GND1")],
    });
    engine.setPower(true);
    engine.setManualPin({
      pinAddress: "mcu1:D2",
      mode: "OUTPUT_DIGITAL",
      digitalHigh: true,
      pwmDuty: 0,
      active: true,
    });

    engine.step(DT);

    const faults = engine.getState().faults;
    expect(
      faults.some(
        (f) =>
          f.kind === "PIN_OVERCURRENT" &&
          f.affectedPinAddresses.includes("mcu1:D2")
      )
    ).toBe(true);

    const frame = engine.getFrame();
    const hasFaultOnD2 = desc.flows.some(
      (f) =>
        (f.fromAddress === "mcu1:D2" || f.toAddress === "mcu1:D2") &&
        frame.flowRoles[f.flowIndex] === 2
    );
    expect(hasFaultOnD2).toBe(true);
  });

  it("f8: faultEvents are emitted only on fault-set changes and [] once when cleared", () => {
    const fake = makeFakeScheduler(0);
    const { snapshot, getDef } = makeLedBurnSnapshot();
    const engine = new BehavioralSimulationEngine({
      getDef,
      scheduler: fake.scheduler,
    });
    engine.loadTopology(snapshot);
    engine.setPower(true);
    engine.setManualPin({
      pinAddress: "mcu1:D2",
      mode: "OUTPUT_DIGITAL",
      digitalHigh: true,
      pwmDuty: 0,
      active: true,
    });

    const frames: SimulationFrameOutput[] = [];
    engine.subscribeFrames((f) => frames.push(f));
    engine.startLoop();

    // Tick 1: fault appears -> faultEvents defined and non-empty
    fake.advanceMs(16);
    expect(frames[0].faultEvents).toBeDefined();
    expect(frames[0].faultEvents!.length).toBeGreaterThan(0);

    // Tick 2: same fault set -> faultEvents undefined
    fake.advanceMs(16);
    expect(frames[1].faultEvents).toBeUndefined();

    // Clear override and reset faults -> faultEvents = [] once, then undefined
    engine.setManualPin({
      pinAddress: "mcu1:D2",
      mode: "INPUT",
      digitalHigh: false,
      pwmDuty: 0,
      active: false,
    });
    engine.resetFaults();

    fake.advanceMs(16);
    expect(frames[2].faultEvents).toEqual([]);

    fake.advanceMs(16);
    expect(frames[3].faultEvents).toBeUndefined();

    engine.stopLoop();
  });

  it("f9: componentOutputs is undefined in every frame", () => {
    const { snapshot, getDef } = makeSafeLedSnapshot();
    const engine = new BehavioralSimulationEngine({ getDef });
    engine.loadTopology(snapshot);
    expect(engine.getFrame().componentOutputs).toBeUndefined();

    engine.setPower(true);
    engine.step(DT);
    expect(engine.getFrame().componentOutputs).toBeUndefined();
  });

  it("f10: two consecutive getFrame() calls return fresh independent typed arrays", () => {
    const { snapshot, getDef } = makeSafeLedSnapshot();
    const engine = new BehavioralSimulationEngine({ getDef });
    engine.loadTopology(snapshot);
    engine.setPower(true);
    engine.step(DT);

    const f1 = engine.getFrame();
    const f2 = engine.getFrame();

    expect(f1.netVoltages).not.toBe(f2.netVoltages);
    expect(f1.netFloatingMask).not.toBe(f2.netFloatingMask);
    expect(f1.netLogicLevels).not.toBe(f2.netLogicLevels);
    expect(f1.netPwmDuties).not.toBe(f2.netPwmDuties);
    expect(f1.netFreqHz).not.toBe(f2.netFreqHz);
    expect(f1.flowCurrentsMa).not.toBe(f2.flowCurrentsMa);
    expect(f1.flowRoles).not.toBe(f2.flowRoles);
    expect(f1.componentFlags).not.toBe(f2.componentFlags);
    expect(f1.componentHeat).not.toBe(f2.componentHeat);

    const origV = f2.netVoltages[0];
    f1.netVoltages[0] = 999;
    expect(f2.netVoltages[0]).toBe(origV);
  });

  it("f11: NaN in Float32 frame output suppresses frame emission and notifies error subscribers", () => {
    const fake = makeFakeScheduler(0);
    const { snapshot, getDef } = makeSafeLedSnapshot();
    const engine = new BehavioralSimulationEngine({
      getDef,
      scheduler: fake.scheduler,
    });
    engine.loadTopology(snapshot);

    vi.mocked(dcNodalSolverMod.solveDcNetwork).mockReturnValueOnce({
      converged: true,
      netVoltages: [Number.NaN, 0, 0],
      netFloatingMask: new Uint8Array([0, 0, 0]),
      branchCurrentsMa: new Map(),
      ledStates: new Map(),
      pinInjectionsMa: new Map(),
      flowSegments: [],
      shortedSourceIds: new Set(),
    });

    engine.setPower(true);

    const frames: SimulationFrameOutput[] = [];
    const errors: string[] = [];
    engine.subscribeFrames((f) => frames.push(f));
    engine.subscribeErrors((msg) => errors.push(msg));

    engine.startLoop();
    fake.advanceMs(16);
    engine.stopLoop();

    expect(frames).toHaveLength(0);
    expect(errors).toHaveLength(1);
    expect(errors[0].length).toBeGreaterThan(0);
  });

  it("f12: new subscriber receives current faults in its first frame after ticks with no subscribers", () => {
    const fake = makeFakeScheduler(0);
    const { snapshot, getDef } = makeLedBurnSnapshot();
    const engine = new BehavioralSimulationEngine({
      getDef,
      scheduler: fake.scheduler,
    });
    engine.loadTopology(snapshot);
    engine.setPower(true);
    engine.setManualPin({
      pinAddress: "mcu1:D2",
      mode: "OUTPUT_DIGITAL",
      digitalHigh: true,
      pwmDuty: 0,
      active: true,
    });

    engine.startLoop();
    fake.advanceMs(16);
    fake.advanceMs(16);

    const frames: SimulationFrameOutput[] = [];
    engine.subscribeFrames((f) => frames.push(f));
    fake.advanceMs(16);
    engine.stopLoop();

    expect(frames).toHaveLength(1);
    expect(frames[0].faultEvents).toBeDefined();
    expect(frames[0].faultEvents!.length).toBeGreaterThan(0);
  });
});
