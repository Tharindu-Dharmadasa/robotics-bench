// ---------------------------------------------------------------------------
// src/simulation/workerApi.test.ts -- Comlink MessageChannel tests (Task 1.6a-i)
//
// Async waiting mechanism:
//   createLatch(count, timeoutMs = 1000) returns a Promise that resolves once
//   N frames or errors arrive, or rejects after 1000 ms.
//   Negative checks (w5 "0 frames", w6 "no further frames") register a sentinel
//   listener, await the sentinel receiving its expected frame(s), then settle
//   for 30 ms (<= 50 ms) before asserting zero deliveries on the target listener.
//
// Plain ASCII only in all comments and strings.
// ---------------------------------------------------------------------------

import * as Comlink from "comlink";
import { afterEach, describe, expect, it } from "vitest";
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
  PlacedComponent,
  SafeId,
  SimulationFrameOutput,
} from "../types/circuit";
import { pinRefToAddress } from "../utils/breadboardGrid";
import {
  BehavioralSimulationEngine,
  type EngineScheduler,
} from "./behavioralEngine";
import {
  cloneFrameForTransfer,
  createWorkerApi,
  type WorkerSimulationEngineApi,
} from "./workerApi";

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

function createDefsMap(
  defs: ComponentDef[]
): (defId: SafeId) => ComponentDef | undefined {
  const map = new Map<SafeId, ComponentDef>(defs.map((d) => [d.id, d]));
  return (id) => map.get(id);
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

function makeNaNSnapshot(): {
  snapshot: CircuitTopologySnapshot;
  getDef: (defId: SafeId) => ComponentDef | undefined;
} {
  const sup = makeSupply5V();
  const res = makeResistor();
  const uno = makeUnoLike();
  return {
    getDef: createDefsMap([sup, res, uno]),
    snapshot: {
      components: [
        makeDeskPart("sup1", sup.id),
        makeDeskPart("r1", res.id),
        makeDeskPart("mcu1", uno.id),
      ],
      wires: [
        makeWire("w1", "sup1", "POS", "r1", "A"),
        makeWire("w2", "r1", "B", "sup1", "NEG"),
        makeWire("w3", "mcu1", "D2", "r1", "A"),
      ],
    },
  };
}

function makeShortSupplySnapshot(): {
  snapshot: CircuitTopologySnapshot;
  getDef: (defId: SafeId) => ComponentDef | undefined;
} {
  const sup = makeSupply5V();
  return {
    getDef: createDefsMap([sup]),
    snapshot: {
      components: [makeDeskPart("sup1", sup.id)],
      wires: [makeWire("w1", "sup1", "POS", "sup1", "NEG")],
    },
  };
}

interface Latch<T> {
  promise: Promise<T[]>;
  push(value: T): void;
  items: T[];
}

function createLatch<T>(count: number, timeoutMs = 1000): Latch<T> {
  const items: T[] = [];
  let resolved = false;
  let resolveFn!: (values: T[]) => void;
  let rejectFn!: (err: Error) => void;

  const timer = setTimeout(() => {
    if (!resolved) {
      resolved = true;
      rejectFn(new Error(`Timed out after ${timeoutMs} ms waiting for ${count} items (got ${items.length})`));
    }
  }, timeoutMs);

  const promise = new Promise<T[]>((resolve, reject) => {
    resolveFn = resolve;
    rejectFn = reject;
  });

  return {
    promise,
    items,
    push(value: T) {
      items.push(value);
      if (!resolved && items.length >= count) {
        resolved = true;
        clearTimeout(timer);
        resolveFn([...items]);
      }
    },
  };
}

function settle(ms = 30): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

interface TestHarness {
  engine: BehavioralSimulationEngine;
  api: Comlink.Remote<WorkerSimulationEngineApi>;
  intervals: Map<number, () => void>;
  tick(dtMs?: number): void;
  port1: MessagePort;
  port2: MessagePort;
}

const activeHarnesses: TestHarness[] = [];

async function setupHarness(
  getDef: (defId: SafeId) => ComponentDef | undefined,
  options?: { autoInit?: boolean }
): Promise<TestHarness> {
  let now = 0;
  let nextTimerId = 1;
  const intervals = new Map<number, () => void>();
  const scheduler: EngineScheduler = {
    setInterval(fn: () => void): unknown {
      const id = nextTimerId++;
      intervals.set(id, fn);
      return id;
    },
    clearInterval(id: unknown): void {
      intervals.delete(id as number);
    },
    nowMs(): number {
      return now;
    },
  };

  const engine = new BehavioralSimulationEngine({ getDef, scheduler });
  const rawApi = createWorkerApi({ engine });
  const channel = new MessageChannel();
  Comlink.expose(rawApi, channel.port1);
  const api = Comlink.wrap<WorkerSimulationEngineApi>(channel.port2);

  const harness: TestHarness = {
    engine,
    api,
    intervals,
    tick(dtMs = 20): void {
      now += dtMs;
      for (const fn of Array.from(intervals.values())) {
        fn();
      }
    },
    port1: channel.port1,
    port2: channel.port2,
  };
  activeHarnesses.push(harness);

  if (options?.autoInit !== false) {
    await api.init();
  }
  return harness;
}

afterEach(async () => {
  while (activeHarnesses.length > 0) {
    const h = activeHarnesses.pop()!;
    try {
      await h.api.dispose();
    } catch {
      // Ignore cleanup errors when testing unimplemented stubs in RED phase.
    }
    h.api[Comlink.releaseProxy]();
    h.port1.close();
    h.port2.close();
  }
});

describe("workerApi (Task 1.6a-i)", () => {
  it("w1: a frame arrives through the proxied callback and tickCount matches hand steps", async () => {
    const { snapshot, getDef } = makeSafeLedSnapshot();
    const h = await setupHarness(getDef);
    await h.api.loadTopology(snapshot);
    await h.api.setPower(true);

    const latch = createLatch<SimulationFrameOutput>(2);
    await h.api.subscribeFrames(
      Comlink.proxy((frame: SimulationFrameOutput) => {
        latch.push(frame);
      })
    );

    h.tick(20);
    h.tick(20);
    const frames = await latch.promise;
    expect(frames).toHaveLength(2);
    expect(frames[1].tickCount).toBe(2);
  });

  it("w2: frame.netVoltages.length equals descriptor.nets.length", async () => {
    const { snapshot, getDef } = makeSafeLedSnapshot();
    const h = await setupHarness(getDef);
    const descriptor = await h.api.loadTopology(snapshot);
    await h.api.setPower(true);

    const latch = createLatch<SimulationFrameOutput>(1);
    await h.api.subscribeFrames(
      Comlink.proxy((frame: SimulationFrameOutput) => {
        latch.push(frame);
      })
    );

    h.tick(20);
    const [frame] = await latch.promise;
    expect(frame.netVoltages.length).toBe(descriptor.nets.length);
  });

  it("w3: two subscribers receive intact equal netVoltages matching nodal solution", async () => {
    const { snapshot, getDef } = makeSafeLedSnapshot();
    const h = await setupHarness(getDef);
    const descriptor = await h.api.loadTopology(snapshot);
    await h.api.setPower(true);

    const latch1 = createLatch<SimulationFrameOutput>(1);
    const latch2 = createLatch<SimulationFrameOutput>(1);
    await h.api.subscribeFrames(
      Comlink.proxy((frame: SimulationFrameOutput) => {
        latch1.push(frame);
      })
    );
    await h.api.subscribeFrames(
      Comlink.proxy((frame: SimulationFrameOutput) => {
        latch2.push(frame);
      })
    );

    h.tick(20);
    const [[f1], [f2]] = await Promise.all([latch1.promise, latch2.promise]);

    const findNetIndex = (addr: string): number => {
      const found = descriptor.nets.find((n) => n.pinAddresses.includes(addr));
      if (!found) throw new Error(`Missing net for ${addr}`);
      return found.netIndex;
    };

    const posIdx = findNetIndex(
      pinRefToAddress({ kind: "PIN", instanceId: "sup1", pinId: "POS" })
    );
    const ledAnodeIdx = findNetIndex(
      pinRefToAddress({ kind: "PIN", instanceId: "led1", pinId: "A" })
    );
    const negIdx = findNetIndex(
      pinRefToAddress({ kind: "PIN", instanceId: "sup1", pinId: "NEG" })
    );

    // I = (5 - 2) / (0.1 + 220 + 20) = 3 / 240.1 = 0.0124948 A
    // V(sup1:POS) = 5 - 0.1 * 0.0124948 = 4.99875 V
    // V(led1:A)   = 2 + 20 * 0.0124948  = 2.24990 V (4.99875 - 220 * 0.0124948 = 2.24989 V)
    // V(sup1:NEG) = 0 V (reference net)
    for (const f of [f1, f2]) {
      expect(f.netVoltages.length).toBe(3);
      expect(f.netVoltages[posIdx]).toBeCloseTo(4.99875, 3);
      expect(f.netVoltages[ledAnodeIdx]).toBeCloseTo(2.24989, 3);
      expect(f.netVoltages[negIdx]).toBeCloseTo(0, 3);
    }
    expect(Array.from(f1.netVoltages)).toEqual(Array.from(f2.netVoltages));
  });

  it("w4: cloneFrameForTransfer copies all 9 typed arrays and leaves engine frame intact", async () => {
    const { snapshot, getDef } = makeSafeLedSnapshot();
    const h = await setupHarness(getDef);
    await h.api.loadTopology(snapshot);
    await h.api.setPower(true);

    const src = h.engine.getFrame();
    const srcBuffers = new Set<ArrayBufferLike>([
      src.netVoltages.buffer,
      src.netFloatingMask.buffer,
      src.netLogicLevels.buffer,
      src.netPwmDuties.buffer,
      src.netFreqHz.buffer,
      src.flowCurrentsMa.buffer,
      src.flowRoles.buffer,
      src.componentFlags.buffer,
      src.componentHeat.buffer,
    ]);

    const cloned = cloneFrameForTransfer(src);
    expect(cloned.buffers).toHaveLength(9);
    for (const buf of cloned.buffers) {
      expect(srcBuffers.has(buf)).toBe(false);
    }

    let originalFrame: SimulationFrameOutput | undefined;
    const directUnsub = h.engine.subscribeFrames((f) => {
      originalFrame = f;
    });

    const latch = createLatch<SimulationFrameOutput>(1);
    await h.api.subscribeFrames(
      Comlink.proxy((frame: SimulationFrameOutput) => {
        latch.push(frame);
      })
    );

    h.tick(20);
    await latch.promise;
    directUnsub();

    expect(originalFrame).toBeDefined();
    expect(originalFrame!.netVoltages.byteLength).toBe(12);
  });

  it("w5: error callback fires through proxy on NaN output and drops frame", async () => {
    const { snapshot, getDef } = makeNaNSnapshot();
    const h = await setupHarness(getDef);
    await h.api.loadTopology(snapshot);
    await h.api.setPower(true);

    const receivedFrames: SimulationFrameOutput[] = [];
    await h.api.subscribeFrames(
      Comlink.proxy((frame: SimulationFrameOutput) => {
        receivedFrames.push(frame);
      })
    );

    const errLatch = createLatch<string>(1);
    await h.api.subscribeErrors(
      Comlink.proxy((msg: string) => {
        errLatch.push(msg);
      })
    );

    await h.api.setManualPin({
      pinAddress: pinRefToAddress({
        kind: "PIN",
        instanceId: "mcu1",
        pinId: "D2",
      }),
      active: true,
      mode: "OUTPUT_PWM",
      digitalHigh: false,
      pwmDuty: Number.NaN,
      freqHz: 1000,
    });

    h.tick(20);
    await errLatch.promise;
    await settle(30);

    expect(errLatch.items).toEqual([
      "Simulation solver produced NaN output; frame dropped.",
    ]);
    expect(receivedFrames).toHaveLength(0);
  });

  it("w6: unsubscribeFrames decrements diagnostics to 0 and stops frame delivery", async () => {
    const { snapshot, getDef } = makeSafeLedSnapshot();
    const h = await setupHarness(getDef);
    await h.api.loadTopology(snapshot);
    await h.api.setPower(true);

    const deliveredAfterUnsub: SimulationFrameOutput[] = [];
    let unsubscribed = false;
    const subId = await h.api.subscribeFrames(
      Comlink.proxy((frame: SimulationFrameOutput) => {
        if (unsubscribed) {
          deliveredAfterUnsub.push(frame);
        }
      })
    );

    expect((await h.api.getDiagnostics()).frameSubscriptions).toBe(1);

    await h.api.unsubscribeFrames(subId);
    unsubscribed = true;
    expect((await h.api.getDiagnostics()).frameSubscriptions).toBe(0);

    const sentinelLatch = createLatch<SimulationFrameOutput>(2);
    await h.api.subscribeFrames(
      Comlink.proxy((frame: SimulationFrameOutput) => {
        sentinelLatch.push(frame);
      })
    );

    h.tick(20);
    h.tick(20);
    await sentinelLatch.promise;
    await settle(30);

    expect(deliveredAfterUnsub).toHaveLength(0);
  });

  it("w7: unsubscribe of unknown and already-removed id resolves and changes nothing", async () => {
    const { getDef } = makeSafeLedSnapshot();
    const h = await setupHarness(getDef);

    await expect(h.api.unsubscribeFrames(999)).resolves.toBeUndefined();
    await expect(h.api.unsubscribeErrors(999)).resolves.toBeUndefined();

    const subId = await h.api.subscribeFrames(
      Comlink.proxy(() => {
        // No-op listener.
      })
    );
    await h.api.unsubscribeFrames(subId);
    await expect(h.api.unsubscribeFrames(subId)).resolves.toBeUndefined();

    expect(await h.api.getDiagnostics()).toEqual({
      frameSubscriptions: 0,
      errorSubscriptions: 0,
    });
  });

  it("w8: init() starts the loop and is idempotent", async () => {
    const { getDef } = makeSafeLedSnapshot();
    const h = await setupHarness(getDef, { autoInit: false });

    expect(h.intervals.size).toBe(0);
    await h.api.init();
    await h.api.init();
    expect(h.intervals.size).toBe(1);
  });

  it("w9: dispose() stops the loop, clears subscriptions, and is idempotent", async () => {
    const { getDef } = makeSafeLedSnapshot();
    const h = await setupHarness(getDef);

    await h.api.subscribeFrames(
      Comlink.proxy(() => {
        // No-op listener.
      })
    );
    await h.api.subscribeErrors(
      Comlink.proxy(() => {
        // No-op listener.
      })
    );

    expect(h.intervals.size).toBe(1);
    expect(await h.api.getDiagnostics()).toEqual({
      frameSubscriptions: 1,
      errorSubscriptions: 1,
    });

    await h.api.dispose();
    await h.api.dispose();

    expect(h.intervals.size).toBe(0);
    expect(await h.api.getDiagnostics()).toEqual({
      frameSubscriptions: 0,
      errorSubscriptions: 0,
    });
  });

  it("w10: loadTopology returns TopologyDescriptor once, increments epoch by 1, and frames omit descriptor", async () => {
    const { snapshot, getDef } = makeSafeLedSnapshot();
    const h = await setupHarness(getDef);

    const d1 = await h.api.loadTopology(snapshot);
    const d2 = await h.api.loadTopology(snapshot);
    expect(d1.topologyEpoch).toBe(1);
    expect(d2.topologyEpoch).toBe(2);
    expect(d2.topologyEpoch - d1.topologyEpoch).toBe(1);

    await h.api.setPower(true);
    const latch = createLatch<SimulationFrameOutput>(1);
    await h.api.subscribeFrames(
      Comlink.proxy((frame: SimulationFrameOutput) => {
        latch.push(frame);
      })
    );

    h.tick(20);
    const [frame] = await latch.promise;
    expect("nets" in frame).toBe(false);
    expect("flows" in frame).toBe(false);
  });

  it("w11: loadProgram(unknown) and setSpeed(3) reject; setSpeed(0.5) steps once on tick(40)", async () => {
    const { snapshot, getDef } = makeSafeLedSnapshot();
    const h = await setupHarness(getDef);
    await h.api.loadTopology(snapshot);
    await h.api.setPower(true);

    const latch = createLatch<SimulationFrameOutput>(1);
    await h.api.subscribeFrames(
      Comlink.proxy((frame: SimulationFrameOutput) => {
        latch.push(frame);
      })
    );

    await expect(h.api.loadProgram("missing_prog")).rejects.toThrow(
      /Unknown program id/
    );
    await expect(h.api.setSpeed(3)).rejects.toThrow(/Invalid speed multiplier/);
    await expect(h.api.setSpeed(0.5)).resolves.toBeUndefined();

    // At 0.5x, tick(40) = 0.040 * 0.5 = 0.020 s -> 1 step (1x would yield 2 steps).
    h.tick(40);
    const [frame] = await latch.promise;
    expect(frame.tickCount).toBe(1);
  });

  it("w12: late subscriber receives active faultEvents in its first frame", async () => {
    const { snapshot, getDef } = makeShortSupplySnapshot();
    const h = await setupHarness(getDef);
    await h.api.loadTopology(snapshot);
    await h.api.setPower(true);

    const latch1 = createLatch<SimulationFrameOutput>(2);
    await h.api.subscribeFrames(
      Comlink.proxy((frame: SimulationFrameOutput) => {
        latch1.push(frame);
      })
    );

    h.tick(20);
    h.tick(20);
    const frames1 = await latch1.promise;
    expect(frames1[0].faultEvents).toHaveLength(1);
    expect(frames1[0].faultEvents![0].kind).toBe("DEAD_SHORT");
    expect(frames1[1].faultEvents).toBeUndefined();

    const latch2 = createLatch<SimulationFrameOutput>(1);
    await h.api.subscribeFrames(
      Comlink.proxy((frame: SimulationFrameOutput) => {
        latch2.push(frame);
      })
    );

    h.tick(20);
    const [lateFrame] = await latch2.promise;
    expect(lateFrame.faultEvents).toHaveLength(1);
    expect(lateFrame.faultEvents![0].kind).toBe("DEAD_SHORT");
  });

  it("w13: a rejecting listener does not stop delivery to another listener", async () => {
    const { snapshot, getDef } = makeSafeLedSnapshot();
    const h = await setupHarness(getDef);
    await h.api.loadTopology(snapshot);
    await h.api.setPower(true);

    await h.api.subscribeFrames(
      Comlink.proxy(async () => {
        throw new Error("boom");
      })
    );

    const goodLatch = createLatch<SimulationFrameOutput>(1);
    await h.api.subscribeFrames(
      Comlink.proxy((frame: SimulationFrameOutput) => {
        goodLatch.push(frame);
      })
    );

    h.tick(20);
    const [frame] = await goodLatch.promise;
    expect(frame.tickCount).toBe(1);
  });
});
