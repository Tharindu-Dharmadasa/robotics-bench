// ---------------------------------------------------------------------------
// src/test/phase1Blink.integration.test.ts -- Phase 1 Blink Integration Test
//
// Uses real MessageChannel + createWorkerApi + BehavioralSimulationEngine
// + createEngineClient + createTelemetryStore (never singleton telemetryStore).
// Plain ASCII only in all comments and strings.
// ---------------------------------------------------------------------------

import * as Comlink from "comlink";
import { afterEach, describe, expect, it } from "vitest";
import {
  BehavioralSimulationEngine,
  type EngineProgram,
  type EngineScheduler,
} from "../simulation/behavioralEngine";
import {
  createEngineClient,
  type FrameScheduler,
} from "../simulation/engineClient";
import type { IEngineClient } from "../simulation/engineInterface";
import {
  createWorkerApi,
  type WorkerSimulationEngineApi,
} from "../simulation/workerApi";
import {
  createTelemetryStore,
  SCOPE_RING_CAPACITY,
  type TelemetryStore,
} from "../store/telemetryStore";
import type {
  CircuitTopologySnapshot,
  ComponentDef,
  JumperWire,
  PlacedComponent,
  SafeId,
  SimulationFrameOutput,
} from "../types/circuit";
import { makeLed, makeResistor, makeUnoLike } from "./fixtures";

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

function makeBlinkProgram(): EngineProgram {
  return {
    meta: {
      id: "blink",
      name: "Blink LED",
      description: "Test-only blink program on D13",
      supportedMcuKinds: ["BEHAVIORAL"],
      pinRequirements: [
        {
          role: "LED",
          label: "LED pin",
          direction: "OUTPUT",
          preferredModes: ["OUTPUT_DIGITAL"],
          required: true,
        },
      ],
    },
    pinBindings: new Map<SafeId, SafeId>([["LED", "D13"]]),
    step(ctx, pins): void {
      const addr = pins.get("LED");
      if (!addr) return;
      ctx.writePinMode(addr, "OUTPUT_DIGITAL");
      ctx.writeDigitalOut(addr, Math.floor(ctx.simTimeSec / 0.1) % 2 === 0);
    },
  };
}

function makeBlinkSnapshot(): {
  snapshot: CircuitTopologySnapshot;
  getDef: (defId: SafeId) => ComponentDef | undefined;
} {
  const uno = makeUnoLike();
  const res = makeResistor();
  const led = makeLed();
  const defs = new Map<SafeId, ComponentDef>([
    [uno.id, uno],
    [res.id, res],
    [led.id, led],
  ]);
  return {
    getDef: (id) => defs.get(id),
    snapshot: {
      components: [
        makeDeskPart("mcu1", uno.id),
        makeDeskPart("r1", res.id),
        makeDeskPart("led1", led.id),
      ],
      wires: [
        makeWire("w1", "mcu1", "D13", "r1", "A"),
        makeWire("w2", "r1", "B", "led1", "A"),
        makeWire("w3", "led1", "K", "mcu1", "GND1"),
      ],
    },
  };
}

interface Latch<T> {
  promise: Promise<T[]>;
  push(value: T): void;
  items: T[];
}

function createLatch<T>(count: number, timeoutMs = 1500): Latch<T> {
  const items: T[] = [];
  let resolved = false;
  let resolveFn!: (values: T[]) => void;
  let rejectFn!: (err: Error) => void;

  const timer = setTimeout(() => {
    if (!resolved) {
      resolved = true;
      rejectFn(
        new Error(
          `Timed out after ${timeoutMs} ms waiting for ${count} items (got ${items.length})`
        )
      );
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

function settle(ms = 35): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function waitUntil(
  pred: () => boolean | Promise<boolean>,
  timeoutMs = 1500
): Promise<void> {
  const start = Date.now();
  while (!(await pred())) {
    if (Date.now() - start > timeoutMs) {
      throw new Error("waitUntil timed out");
    }
    await new Promise<void>((r) => setTimeout(r, 5));
  }
}

function createManualEngineScheduler(): {
  scheduler: EngineScheduler;
  tick: (dtMs: number) => void;
} {
  let now = 0;
  let nextId = 1;
  const callbacks = new Map<number, () => void>();
  return {
    scheduler: {
      setInterval(cb) {
        const id = nextId++;
        callbacks.set(id, cb);
        return id;
      },
      clearInterval(handle) {
        callbacks.delete(handle as number);
      },
      nowMs: () => now,
    },
    tick(dtMs: number) {
      now += dtMs;
      for (const cb of [...callbacks.values()]) {
        cb();
      }
    },
  };
}

function createManualFrameScheduler(): FrameScheduler {
  let nextId = 1;
  const callbacks = new Map<number, () => void>();
  return {
    request(cb) {
      const id = nextId++;
      callbacks.set(id, cb);
      return id;
    },
    cancel(id) {
      callbacks.delete(id);
    },
  };
}

interface BlinkHarness {
  client: IEngineClient;
  rawApi: WorkerSimulationEngineApi;
  store: TelemetryStore;
  snapshot: CircuitTopologySnapshot;
  tick: (dtMs: number) => void;
  cleanup: () => Promise<void>;
}

const cleanups: Array<() => Promise<void>> = [];

function setupBlinkHarness(): BlinkHarness {
  const { snapshot, getDef } = makeBlinkSnapshot();
  const manualEngine = createManualEngineScheduler();
  const frameScheduler = createManualFrameScheduler();

  const engine = new BehavioralSimulationEngine({
    getDef,
    getProgram: (id) => (id === "blink" ? makeBlinkProgram() : undefined),
    scheduler: manualEngine.scheduler,
    tickIntervalMs: 16,
  });

  const rawApi = createWorkerApi({ engine });
  const channel = new MessageChannel();
  Comlink.expose(rawApi, channel.port1);

  const client = createEngineClient({
    createEndpoint: () => ({
      endpoint: channel.port2,
      terminate: () => {
        channel.port2.close();
      },
    }),
    scheduler: frameScheduler,
  });

  const store = createTelemetryStore();

  const cleanup = async (): Promise<void> => {
    await rawApi.dispose();
    client.dispose();
    await settle(35);
    channel.port1.close();
    channel.port2.close();
  };
  cleanups.push(cleanup);

  return {
    client,
    rawApi,
    store,
    snapshot,
    tick: manualEngine.tick,
    cleanup,
  };
}

afterEach(async () => {
  while (cleanups.length > 0) {
    await cleanups.pop()?.();
  }
});

describe("phase1Blink integration", () => {
  it("i1: loadTopology returns descriptor with D13 net, led1:A->K flow, and componentOrder", async () => {
    const h = setupBlinkHarness();
    await h.client.init();
    const descriptor = await h.client.loadTopology(h.snapshot);

    expect(descriptor.topologyEpoch).toBeGreaterThanOrEqual(1);
    const d13Net = descriptor.nets.find((n) =>
      n.pinAddresses.includes("mcu1:D13")
    );
    expect(d13Net).toBeDefined();

    const ledFlow = descriptor.flows.find(
      (f) => f.segmentId === "led1:A->K"
    );
    expect(ledFlow).toBeDefined();

    expect(descriptor.componentOrder).toEqual(["led1", "mcu1", "r1"]);
  });

  it("i2: blink runs 24 ticks with >= 4 transitions, matching D13 logic levels, and zero faults", async () => {
    const h = setupBlinkHarness();
    await h.client.init();
    h.client.onFrame((frame) => {
      h.store.pushFrame(frame);
    });
    h.client.onError(() => {});

    const descriptor = await h.client.loadTopology(h.snapshot);
    h.store.setTopology(descriptor);

    const d13Net = descriptor.nets.find((n) =>
      n.pinAddresses.includes("mcu1:D13")
    )!.netIndex;
    const ledFlow = descriptor.flows.find(
      (f) => f.segmentId === "led1:A->K"
    )!.flowIndex;

    const latch = createLatch<SimulationFrameOutput>(24);
    const unsubStore = h.store.subscribe(() => {
      const f = h.store.getFrame();
      if (f) latch.push(f);
    });

    await h.client.loadProgram("blink");
    await h.client.setPower(true);

    for (let i = 0; i < 24; i += 1) {
      h.tick(50);
    }

    const frames = await latch.promise;
    unsubStore();
    expect(frames.length).toBe(24);

    let transitions = 0;
    let prevOn: boolean | null = null;
    for (const frame of frames) {
      const current = frame.flowCurrentsMa[ledFlow];
      const isOn = current > 5 && current < 20;
      const isOff = Math.abs(current) < 0.05;
      expect(isOn || isOff).toBe(true);

      if (prevOn !== null && prevOn !== isOn) {
        transitions += 1;
      }
      prevOn = isOn;

      if (frame.tickCount > 0) {
        if (isOn) {
          expect(frame.netLogicLevels[d13Net]).toBe(2);
        } else {
          expect(frame.netLogicLevels[d13Net]).toBe(1);
        }
      }

      if (frame.faultEvents !== undefined) {
        expect(frame.faultEvents.length).toBe(0);
      }
    }

    expect(transitions).toBeGreaterThanOrEqual(4);
  });

  it("i3: store.getFrame() keeps reference identity and transferred typed arrays", async () => {
    const h = setupBlinkHarness();
    await h.client.init();
    h.client.onFrame((frame) => {
      h.store.pushFrame(frame);
    });

    const descriptor = await h.client.loadTopology(h.snapshot);
    h.store.setTopology(descriptor);

    const latch = createLatch<SimulationFrameOutput>(1);
    const unsub = h.store.subscribe(() => {
      const f = h.store.getFrame();
      if (f) latch.push(f);
    });

    await h.client.loadProgram("blink");
    await h.client.setPower(true);
    h.tick(50);

    const [frame] = await latch.promise;
    unsub();

    expect(h.store.getFrame()).toBe(frame);
    expect(frame.netVoltages).toBeInstanceOf(Float32Array);
    expect(frame.netLogicLevels).toBeInstanceOf(Uint8Array);
  });

  it("i4: watchNet records D13 scope samples across high and low states with increasing finite times", async () => {
    const h = setupBlinkHarness();
    await h.client.init();
    h.client.onFrame((frame) => {
      h.store.pushFrame(frame);
    });

    const descriptor = await h.client.loadTopology(h.snapshot);
    h.store.setTopology(descriptor);

    const d13Net = descriptor.nets.find((n) =>
      n.pinAddresses.includes("mcu1:D13")
    )!.netIndex;

    h.store.watchNet(d13Net);

    const latch = createLatch<SimulationFrameOutput>(24);
    const unsub = h.store.subscribe(() => {
      const f = h.store.getFrame();
      if (f) latch.push(f);
    });

    await h.client.loadProgram("blink");
    await h.client.setPower(true);
    for (let i = 0; i < 24; i += 1) {
      h.tick(50);
    }
    await latch.promise;
    unsub();

    const samples = h.store.getSamples(d13Net);
    expect(samples).not.toBeNull();
    expect(samples!.times.length).toBeGreaterThan(0);
    expect(samples!.times.length).toBeLessThanOrEqual(SCOPE_RING_CAPACITY);

    let hasHigh = false;
    let hasLow = false;
    for (let i = 0; i < samples!.volts.length; i += 1) {
      const v = samples!.volts[i];
      expect(Number.isFinite(v)).toBe(true);
      if (v > 3) hasHigh = true;
      if (v < 0.5) hasLow = true;
      if (i > 0) {
        expect(samples!.times[i]).toBeGreaterThan(samples!.times[i - 1]);
      }
    }
    expect(hasHigh).toBe(true);
    expect(hasLow).toBe(true);
  });

  it("i5: stale epoch frames are rejected after second loadTopology and new epoch frames arrive", async () => {
    const h = setupBlinkHarness();
    await h.client.init();
    const rawFrames: SimulationFrameOutput[] = [];
    h.client.onFrame((frame) => {
      rawFrames.push(frame);
      h.store.pushFrame(frame);
    });

    const desc1 = await h.client.loadTopology(h.snapshot);
    h.store.setTopology(desc1);

    const latch1 = createLatch<SimulationFrameOutput>(1);
    const unsub1 = h.store.subscribe(() => {
      const f = h.store.getFrame();
      if (f) latch1.push(f);
    });

    await h.client.loadProgram("blink");
    await h.client.setPower(true);
    h.tick(50);
    const [firstFrame] = await latch1.promise;
    unsub1();

    const desc2 = await h.client.loadTopology(h.snapshot);
    const rawCountAtLoad = rawFrames.length;
    expect(desc2.topologyEpoch).toBe(desc1.topologyEpoch + 1);
    h.store.setTopology(desc2);

    const staleCopy: SimulationFrameOutput = {
      ...firstFrame,
      topologyEpoch: desc1.topologyEpoch,
    };
    expect(h.store.pushFrame(staleCopy)).toBe(false);
    expect(h.store.getFrame()).toBeNull();

    // Smoke test: a genuinely in-flight stale frame cannot be forced without
    // touching engineClient.ts; the client epoch filter is proven by c16 in
    // engineClient.test.ts.
    const latch2 = createLatch<SimulationFrameOutput>(5);
    const unsub2 = h.store.subscribe(() => {
      const f = h.store.getFrame();
      if (f) latch2.push(f);
    });

    for (let i = 0; i < 5; i += 1) {
      h.tick(50);
    }

    await latch2.promise;
    unsub2();
    const postRaw = rawFrames.slice(rawCountAtLoad);
    expect(postRaw.length).toBe(5);
    for (const f of postRaw) {
      expect(f.topologyEpoch).toBe(desc2.topologyEpoch);
    }
  });

  it("i6: unsubscribe releases worker subscriptions with zero leaks and dispose does not throw", async () => {
    const h = setupBlinkHarness();
    await h.client.init();

    const unsubFrame = h.client.onFrame((frame) => {
      h.store.pushFrame(frame);
    });
    const unsubError = h.client.onError(() => {});

    const desc = await h.client.loadTopology(h.snapshot);
    h.store.setTopology(desc);

    await waitUntil(async () => {
      const d = await h.rawApi.getDiagnostics();
      return d.frameSubscriptions === 1 && d.errorSubscriptions === 1;
    });
    expect(await h.rawApi.getDiagnostics()).toEqual({
      frameSubscriptions: 1,
      errorSubscriptions: 1,
    });

    unsubFrame();
    unsubError();
    await waitUntil(async () => {
      const d = await h.rawApi.getDiagnostics();
      return d.frameSubscriptions === 0 && d.errorSubscriptions === 0;
    });
    expect(await h.rawApi.getDiagnostics()).toEqual({
      frameSubscriptions: 0,
      errorSubscriptions: 0,
    });

    expect(() => h.client.dispose()).not.toThrow();
  });
});
