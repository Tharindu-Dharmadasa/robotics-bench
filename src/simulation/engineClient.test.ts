// ---------------------------------------------------------------------------
// src/simulation/engineClient.test.ts -- Comlink EngineClient tests (Task 1.6a-ii)
//
// Uses real MessageChannel + createWorkerApi + BehavioralSimulationEngine.
// A thin pass-through wrapper around the real worker API counts, delays,
// or captures calls without mocking engine or Comlink behavior.
//
// Plain ASCII only in all comments and strings.
// ---------------------------------------------------------------------------

import * as Comlink from "comlink";
import { afterEach, describe, expect, it, vi } from "vitest";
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
  createEngineClient,
  type FrameScheduler,
} from "./engineClient";
import type { IEngineClient } from "./engineInterface";
import {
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
        resolveFn(items);
      }
    },
  };
}

function settle(ms = 35): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function createManualEngineScheduler(): {
  scheduler: EngineScheduler;
  tick: () => void;
  activeCount: () => number;
  startCalls: () => number;
} {
  let nextId = 1;
  let startCount = 0;
  const callbacks = new Map<number, () => void>();
  return {
    scheduler: {
      setInterval(cb) {
        startCount += 1;
        const id = nextId++;
        callbacks.set(id, cb);
        return id;
      },
      clearInterval(handle) {
        callbacks.delete(handle as number);
      },
      nowMs: () => 0,
    },
    tick() {
      for (const cb of [...callbacks.values()]) {
        cb();
      }
    },
    activeCount: () => callbacks.size,
    startCalls: () => startCount,
  };
}

function createManualFrameScheduler(): {
  scheduler: FrameScheduler;
  flushFrame: () => void;
  pendingCount: () => number;
  cancelCalls: () => number;
} {
  let nextId = 1;
  let cancels = 0;
  const callbacks = new Map<number, () => void>();
  return {
    scheduler: {
      request(cb) {
        const id = nextId++;
        callbacks.set(id, cb);
        return id;
      },
      cancel(id) {
        cancels += 1;
        callbacks.delete(id);
      },
    },
    flushFrame() {
      const pending = [...callbacks.entries()];
      callbacks.clear();
      for (const [, cb] of pending) {
        cb();
      }
    },
    pendingCount: () => callbacks.size,
    cancelCalls: () => cancels,
  };
}

interface Deferred<T = void> {
  promise: Promise<T>;
  resolve: (value: T) => void;
  reject: (err: unknown) => void;
}

function createDeferred<T = void>(): Deferred<T> {
  let resolve!: (value: T) => void;
  let reject!: (err: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

interface TestHarness {
  client: IEngineClient;
  engine: BehavioralSimulationEngine;
  realApi: WorkerSimulationEngineApi;
  engineScheduler: ReturnType<typeof createManualEngineScheduler>;
  frameScheduler: ReturnType<typeof createManualFrameScheduler>;
  calls: string[];
  inputPayloads: Array<{
    instanceId: SafeId;
    controlId: SafeId;
    value: number | boolean;
  }>;
  terminateCalls: number;
  capturedFrameListeners: Array<(frame: SimulationFrameOutput) => void>;
  setApiHooks: (hooks: {
    beforeInit?: () => Promise<void>;
    beforeLoadTopology?: (
      snapshot: CircuitTopologySnapshot
    ) => Promise<void>;
    afterLoadTopology?: () => Promise<void>;
    beforeSubscribeFrames?: () => Promise<void>;
    beforeSetInputState?: () => Promise<void>;
    beforeDispose?: () => Promise<void>;
  }) => void;
}

const cleanups: Array<() => Promise<void> | void> = [];

afterEach(async () => {
  while (cleanups.length > 0) {
    const fn = cleanups.pop()!;
    await fn();
  }
});

function setupHarness(
  getDef: (defId: SafeId) => ComponentDef | undefined
): TestHarness {
  const engineScheduler = createManualEngineScheduler();
  const frameScheduler = createManualFrameScheduler();
  const engine = new BehavioralSimulationEngine({
    getDef,
    scheduler: engineScheduler.scheduler,
    tickIntervalMs: 16,
  });
  const realApi = createWorkerApi({ engine });

  const calls: string[] = [];
  const inputPayloads: Array<{
    instanceId: SafeId;
    controlId: SafeId;
    value: number | boolean;
  }> = [];
  const capturedFrameListeners: Array<(frame: SimulationFrameOutput) => void> = [];

  let hooks: {
    beforeInit?: () => Promise<void>;
    beforeLoadTopology?: (
      snapshot: CircuitTopologySnapshot
    ) => Promise<void>;
    afterLoadTopology?: () => Promise<void>;
    beforeSubscribeFrames?: () => Promise<void>;
    beforeSetInputState?: () => Promise<void>;
    beforeDispose?: () => Promise<void>;
  } = {};

  const wrappedApi: WorkerSimulationEngineApi = {
    async init() {
      calls.push("init");
      if (hooks.beforeInit) await hooks.beforeInit();
      return realApi.init();
    },
    async loadTopology(snapshot) {
      calls.push("loadTopology");
      if (hooks.beforeLoadTopology) await hooks.beforeLoadTopology(snapshot);
      const desc = await realApi.loadTopology(snapshot);
      if (hooks.afterLoadTopology) await hooks.afterLoadTopology();
      return desc;
    },
    async loadProgram(programId) {
      calls.push("loadProgram");
      return realApi.loadProgram(programId);
    },
    async setPower(enabled) {
      calls.push("setPower");
      return realApi.setPower(enabled);
    },
    async start() {
      calls.push("start");
      return realApi.start();
    },
    async pause() {
      calls.push("pause");
      return realApi.pause();
    },
    async setSpeed(multiplier) {
      calls.push("setSpeed");
      return realApi.setSpeed(multiplier);
    },
    async setInputState(instanceId, controlId, value) {
      calls.push("setInputState");
      inputPayloads.push({ instanceId, controlId, value });
      if (hooks.beforeSetInputState) await hooks.beforeSetInputState();
      return realApi.setInputState(instanceId, controlId, value);
    },
    async setManualPin(override) {
      calls.push("setManualPin");
      return realApi.setManualPin(override);
    },
    async resetFaults(instanceIds) {
      calls.push("resetFaults");
      return realApi.resetFaults(instanceIds);
    },
    async subscribeFrames(listener) {
      calls.push("subscribeFrames");
      capturedFrameListeners.push(listener);
      if (hooks.beforeSubscribeFrames) await hooks.beforeSubscribeFrames();
      return realApi.subscribeFrames(listener);
    },
    async unsubscribeFrames(subscriptionId) {
      calls.push("unsubscribeFrames");
      return realApi.unsubscribeFrames(subscriptionId);
    },
    async subscribeErrors(listener) {
      calls.push("subscribeErrors");
      return realApi.subscribeErrors(listener);
    },
    async unsubscribeErrors(subscriptionId) {
      calls.push("unsubscribeErrors");
      return realApi.unsubscribeErrors(subscriptionId);
    },
    async dispose() {
      calls.push("dispose");
      if (hooks.beforeDispose) await hooks.beforeDispose();
      return realApi.dispose();
    },
    async getDiagnostics() {
      return realApi.getDiagnostics();
    },
  };

  const channel = new MessageChannel();
  Comlink.expose(wrappedApi, channel.port1);

  const harness: TestHarness = {
    client: null as unknown as IEngineClient,
    engine,
    realApi,
    engineScheduler,
    frameScheduler,
    calls,
    inputPayloads,
    terminateCalls: 0,
    capturedFrameListeners,
    setApiHooks(next) {
      hooks = next;
    },
  };

  const client = createEngineClient({
    createEndpoint: () => ({
      endpoint: channel.port2,
      terminate: () => {
        harness.terminateCalls += 1;
        calls.push("terminate");
        channel.port1.close();
        channel.port2.close();
      },
    }),
    scheduler: frameScheduler.scheduler,
  });
  harness.client = client;

  cleanups.push(async () => {
    client.dispose();
    await settle(15);
    channel.port1.close();
    channel.port2.close();
  });

  return harness;
}

describe("EngineClient (Task 1.6a-ii)", () => {
  it("c1: proxied frame callback fires", async () => {
    const { snapshot, getDef } = makeSafeLedSnapshot();
    const h = setupHarness(getDef);

    await h.client.init();
    await h.client.loadTopology(snapshot);

    const latch = createLatch<SimulationFrameOutput>(1);
    const unsub = h.client.onFrame((frame) => latch.push(frame));
    await settle();

    h.engineScheduler.tick();
    const frames = await latch.promise;
    expect(frames.length).toBeGreaterThanOrEqual(1);
    expect(frames[0].netVoltages).toBeInstanceOf(Float32Array);

    unsub();
  });

  it("c2: proxied error callback fires on NaN pwmDuty manual pin", async () => {
    const { snapshot, getDef } = makeNaNSnapshot();
    const h = setupHarness(getDef);

    await h.client.init();
    await h.client.loadTopology(snapshot);
    await h.client.setPower(true);

    const receivedFrames: SimulationFrameOutput[] = [];
    const unsubFrame = h.client.onFrame((f) => receivedFrames.push(f));
    const errorLatch = createLatch<string>(1);
    const unsub = h.client.onError((msg) => errorLatch.push(msg));
    await settle();

    await h.client.setManualPin({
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
    h.engineScheduler.tick();

    const errors = await errorLatch.promise;
    expect(errors.length).toBe(1);
    expect(errors[0]).toMatch(/NaN/i);
    expect(receivedFrames).toHaveLength(0);

    unsubFrame();
    unsub();
  });

  it("c3: unsubscribe after id arrives sets diagnostics 1 then 0", async () => {
    const { snapshot, getDef } = makeSafeLedSnapshot();
    const h = setupHarness(getDef);

    await h.client.init();
    await h.client.loadTopology(snapshot);

    const unsub = h.client.onFrame(() => {});
    await settle();
    expect((await h.realApi.getDiagnostics()).frameSubscriptions).toBe(1);

    unsub();
    await settle();
    expect((await h.realApi.getDiagnostics()).frameSubscriptions).toBe(0);
  });

  it("c4: unsubscribe before id arrives calls subscribe once and diagnostics end at 0", async () => {
    const { getDef } = makeSafeLedSnapshot();
    const h = setupHarness(getDef);
    const gate = createDeferred<void>();
    h.setApiHooks({ beforeSubscribeFrames: () => gate.promise });

    const unsub = h.client.onFrame(() => {});
    unsub();

    gate.resolve();
    await settle();

    expect(h.calls.filter((c) => c === "subscribeFrames")).toHaveLength(1);
    expect((await h.realApi.getDiagnostics()).frameSubscriptions).toBe(0);
  });

  it("c5: init() twice calls worker init once with one interval", async () => {
    const { getDef } = makeSafeLedSnapshot();
    const h = setupHarness(getDef);

    await Promise.all([h.client.init(), h.client.init()]);
    await h.client.init();

    expect(h.calls.filter((c) => c === "init")).toHaveLength(1);
    expect(h.engineScheduler.startCalls()).toBe(1);
    expect(h.engineScheduler.activeCount()).toBe(1);
  });

  it("c6: dispose() twice calls worker dispose once and terminate once after settle", async () => {
    const { snapshot, getDef } = makeSafeLedSnapshot();
    const h = setupHarness(getDef);
    const disposeGate = createDeferred<void>();
    const settledLatch = createLatch<string>(1);

    await h.client.init();
    await h.client.loadTopology(snapshot);
    h.client.onFrame(() => {});
    await settle();

    h.setApiHooks({
      beforeDispose: async () => {
        await disposeGate.promise;
        settledLatch.push("dispose-gate-released");
      },
    });

    h.client.dispose();
    h.client.dispose();
    await settle();

    expect(h.calls.filter((c) => c === "dispose")).toHaveLength(1);
    expect(h.terminateCalls).toBe(0);

    disposeGate.resolve();
    await settledLatch.promise;
    await settle();

    expect(h.terminateCalls).toBe(1);
    expect((await h.realApi.getDiagnostics()).frameSubscriptions).toBe(0);
  });

  it("c7: loadTopology returns descriptor and frame netVoltages.length matches", async () => {
    const { snapshot, getDef } = makeSafeLedSnapshot();
    const h = setupHarness(getDef);

    await h.client.init();
    const descriptor = await h.client.loadTopology(snapshot);
    expect(descriptor.nets.length).toBeGreaterThan(0);

    const latch = createLatch<SimulationFrameOutput>(1);
    const unsub = h.client.onFrame((f) => latch.push(f));
    await settle();

    h.engineScheduler.tick();
    const [frame] = await latch.promise;
    expect(frame.topologyEpoch).toBe(descriptor.topologyEpoch);
    expect(frame.netVoltages.length).toBe(descriptor.nets.length);

    unsub();
  });

  it("c8: drops frames before first commit while sentinel receives them", async () => {
    const { getDef } = makeSafeLedSnapshot();
    const h = setupHarness(getDef);

    await h.client.init();

    const received: SimulationFrameOutput[] = [];
    const unsub = h.client.onFrame((f) => received.push(f));
    const sentinelLatch = createLatch<SimulationFrameOutput>(1);
    const unsubSentinel = h.engine.subscribeFrames((f) =>
      sentinelLatch.push(f)
    );
    await settle();

    h.engineScheduler.tick();
    await sentinelLatch.promise;
    await settle();

    expect(received.length).toBe(0);

    unsubSentinel();
    unsub();
  });

  it("c9: drops stale-epoch frames during and after a new load", async () => {
    const { snapshot, getDef } = makeSafeLedSnapshot();
    const h = setupHarness(getDef);

    await h.client.init();
    const desc1 = await h.client.loadTopology(snapshot);
    expect(desc1.topologyEpoch).toBe(1);

    const received: SimulationFrameOutput[] = [];
    const unsub = h.client.onFrame((f) => received.push(f));
    await settle();

    // Hold loadTopology #2 response after realApi.loadTopology runs.
    const load2Gate = createDeferred<void>();
    h.setApiHooks({ afterLoadTopology: () => load2Gate.promise });

    const load2Promise = h.client.loadTopology(snapshot);
    await settle();

    // Tick while load2 is in flight -> dropped.
    const sentinel1 = createLatch<SimulationFrameOutput>(1);
    const unsubSentinel1 = h.engine.subscribeFrames((f) => sentinel1.push(f));
    h.engineScheduler.tick();
    await sentinel1.promise;
    unsubSentinel1();
    await settle();
    expect(received.length).toBe(0);

    // Complete load2 -> activeEpoch becomes 2.
    load2Gate.resolve();
    const desc2 = await load2Promise;
    expect(desc2.topologyEpoch).toBe(2);

    // Inject a stale epoch-1 frame directly through the captured listener.
    const staleFrame: SimulationFrameOutput = {
      topologyEpoch: 1,
      simTimeSec: 0,
      tickCount: 99,
      powerActive: false,
      converged: true,
      netVoltages: new Float32Array(desc1.nets.length),
      netFloatingMask: new Uint8Array(desc1.nets.length),
      netLogicLevels: new Uint8Array(desc1.nets.length),
      netPwmDuties: new Float32Array(desc1.nets.length),
      netFreqHz: new Float32Array(desc1.nets.length),
      flowCurrentsMa: new Float32Array(desc1.flows.length),
      flowRoles: new Uint8Array(desc1.flows.length),
      componentFlags: new Uint8Array(desc1.componentOrder.length),
      componentHeat: new Float32Array(desc1.componentOrder.length),
    };
    await h.capturedFrameListeners[0](staleFrame);
    await settle();
    expect(received.length).toBe(0);

    h.engineScheduler.tick();
    await settle();
    expect(received.length).toBe(1);
    expect(received[0].topologyEpoch).toBe(desc2.topologyEpoch);

    unsub();
  });

  it("c10: three setInputState calls to one key and one to another in one frame produce 2 worker calls", async () => {
    const { snapshot, getDef } = makeSafeLedSnapshot();
    const h = setupHarness(getDef);

    await h.client.init();
    await h.client.loadTopology(snapshot);

    const p1 = h.client.setInputState("sw1", "pressed", true);
    const p2 = h.client.setInputState("sw1", "pressed", true);
    const p3 = h.client.setInputState("sw1", "pressed", false);
    const p4 = h.client.setInputState("sw2", "pressed", false);

    expect(h.frameScheduler.pendingCount()).toBe(1);
    h.frameScheduler.flushFrame();
    await Promise.all([p1, p2, p3, p4]);

    expect(h.inputPayloads).toHaveLength(2);
    expect(h.inputPayloads).toEqual([
      {
        instanceId: "sw1",
        controlId: "pressed",
        value: false,
      },
      {
        instanceId: "sw2",
        controlId: "pressed",
        value: false,
      },
    ]);
  });

  it("c11: pending inputs reach the worker before another RPC without awaiting input resolution", async () => {
    const { snapshot, getDef } = makeSafeLedSnapshot();
    const h = setupHarness(getDef);

    await h.client.init();
    await h.client.loadTopology(snapshot);
    h.calls.length = 0;

    const inputGate = createDeferred<void>();
    h.setApiHooks({ beforeSetInputState: () => inputGate.promise });

    const inputPromise = h.client.setInputState("pot1", "wiper", 0.75);
    expect(h.frameScheduler.pendingCount()).toBe(1);

    // Call another RPC while input flush is still pending; setPower must not wait for inputGate.
    const powerPromise = h.client.setPower(true);
    await powerPromise;

    expect(h.frameScheduler.pendingCount()).toBe(0);
    expect(h.frameScheduler.cancelCalls()).toBeGreaterThanOrEqual(1);
    expect(h.calls).toEqual(["setInputState", "setPower"]);

    inputGate.resolve();
    await inputPromise;
  });

  it("c12: dispose() with pending flush sends nothing and the promise resolves", async () => {
    const { snapshot, getDef } = makeSafeLedSnapshot();
    const h = setupHarness(getDef);

    await h.client.init();
    await h.client.loadTopology(snapshot);
    h.calls.length = 0;

    const inputPromise = h.client.setInputState("pot1", "wiper", 0.5);
    expect(h.frameScheduler.pendingCount()).toBe(1);

    h.client.dispose();
    await expect(inputPromise).resolves.toBeUndefined();
    h.frameScheduler.flushFrame();
    await settle();

    expect(h.inputPayloads).toHaveLength(0);
    expect(h.calls).not.toContain("setInputState");
  });

  it("c13: after dispose() promise methods reject; onFrame/onError and old unsubscribes do not throw", async () => {
    const { snapshot, getDef } = makeSafeLedSnapshot();
    const h = setupHarness(getDef);

    const initPromise = h.client.init();
    await initPromise;
    const oldUnsubFrame = h.client.onFrame(() => {});
    const oldUnsubError = h.client.onError(() => {});
    await settle();

    h.client.dispose();
    await settle();

    await expect(h.client.init()).rejects.toThrow(Error);
    await expect(h.client.loadTopology(snapshot)).rejects.toThrow(Error);
    await expect(h.client.loadProgram(null)).rejects.toThrow(Error);
    await expect(h.client.setPower(true)).rejects.toThrow(Error);
    await expect(h.client.start()).rejects.toThrow(Error);
    await expect(h.client.pause()).rejects.toThrow(Error);
    await expect(h.client.setSpeed(1)).rejects.toThrow(Error);
    await expect(h.client.setInputState("a", "b", 1)).rejects.toThrow(Error);
    await expect(
      h.client.setManualPin({
        pinAddress: pinRefToAddress({
          kind: "PIN",
          instanceId: "a",
          pinId: "b",
        }),
        active: false,
        mode: "INPUT",
        digitalHigh: false,
        pwmDuty: 0,
        freqHz: 0,
      })
    ).rejects.toThrow(Error);
    await expect(h.client.resetFaults()).rejects.toThrow(Error);

    expect(() => oldUnsubFrame()).not.toThrow();
    expect(() => oldUnsubError()).not.toThrow();
    expect(() => h.client.onFrame(() => {})()).not.toThrow();
    expect(() => h.client.onError(() => {})()).not.toThrow();
  });

  it("c14: import and dispose() on an unused client create no Worker and need no rAF", async () => {
    const origWorker = globalThis.Worker;
    const origRaf = globalThis.requestAnimationFrame;
    const origCaf = globalThis.cancelAnimationFrame;

    let workerConstructed = 0;
    let rafCalled = 0;

    (globalThis as Record<string, unknown>).Worker = function FakeWorker() {
      workerConstructed += 1;
    };
    (globalThis as Record<string, unknown>).requestAnimationFrame = () => {
      rafCalled += 1;
      return 1;
    };
    (globalThis as Record<string, unknown>).cancelAnimationFrame = () => {};

    try {
      vi.resetModules();
      const mod = await import("./engineClient");
      const unused = mod.createEngineClient();
      unused.dispose();
      mod.engineClient.dispose();

      expect(workerConstructed).toBe(0);
      expect(rafCalled).toBe(0);
    } finally {
      (globalThis as Record<string, unknown>).Worker = origWorker;
      (globalThis as Record<string, unknown>).requestAnimationFrame = origRaf;
      (globalThis as Record<string, unknown>).cancelAnimationFrame = origCaf;
    }
  });

  it("c15: load A succeeds, overlapping load B rejects without calling real loadTopology: frames of A's epoch are accepted", async () => {
    const { snapshot, getDef } = makeSafeLedSnapshot();
    const h = setupHarness(getDef);

    await h.client.init();

    const loadAGate = createDeferred<void>();
    const loadBGate = createDeferred<void>();
    let callNum = 0;
    h.setApiHooks({
      beforeLoadTopology: async () => {
        callNum += 1;
        if (callNum === 1) {
          await loadAGate.promise;
        } else {
          await loadBGate.promise;
          throw new Error("Simulated load B failure");
        }
      },
    });

    const loadAPromise = h.client.loadTopology(snapshot);
    const loadBPromise = h.client.loadTopology(snapshot);
    await settle();

    loadAGate.resolve();
    const descA = await loadAPromise;

    loadBGate.resolve();
    await expect(loadBPromise).rejects.toThrow("Simulated load B failure");

    const latch = createLatch<SimulationFrameOutput>(1);
    const unsub = h.client.onFrame((f) => latch.push(f));
    await settle();

    h.engineScheduler.tick();
    const frames = await latch.promise;
    expect(frames[0].topologyEpoch).toBe(descA.topologyEpoch);

    unsub();
  });

  it("c16: faultEvents in a frame dropped during load B still reaches the listener on epoch B", async () => {
    const { snapshot, getDef } = makeShortSupplySnapshot();
    const h = setupHarness(getDef);

    await h.client.init();
    const descA = await h.client.loadTopology(snapshot);
    await h.client.setPower(true);

    const received: SimulationFrameOutput[] = [];
    const unsub = h.client.onFrame((f) => received.push(f));
    const sentinelFrames: SimulationFrameOutput[] = [];
    const unsubSentinel = h.engine.subscribeFrames((f) =>
      sentinelFrames.push(f)
    );
    await settle();

    // Hold load B BEFORE calling realApi.loadTopology.
    const loadBGate = createDeferred<void>();
    h.setApiHooks({ beforeLoadTopology: () => loadBGate.promise });
    const loadBPromise = h.client.loadTopology(snapshot);
    await settle();

    // Tick while load B is in flight: epoch-A frame has faultEvents and is dropped by client.
    h.engineScheduler.tick();
    await settle();
    expect(sentinelFrames.length).toBe(1);
    expect(sentinelFrames[0].topologyEpoch).toBe(descA.topologyEpoch);
    expect(sentinelFrames[0].faultEvents?.length).toBeGreaterThan(0);
    expect(received.length).toBe(0);

    // Release load B, then tick. Sentinel proves worker emitted no faultEvents on epoch-B frame.
    loadBGate.resolve();
    const descB = await loadBPromise;
    expect(descB.topologyEpoch).toBe(descA.topologyEpoch + 1);

    h.engineScheduler.tick();
    await settle();
    expect(sentinelFrames.length).toBe(2);
    expect(sentinelFrames[1].topologyEpoch).toBe(descB.topologyEpoch);
    expect(sentinelFrames[1].faultEvents).toBeUndefined();

    expect(received.length).toBe(1);
    expect(received[0].topologyEpoch).toBe(descB.topologyEpoch);
    expect(received[0].faultEvents).toBeDefined();
    expect(received[0].faultEvents!.length).toBeGreaterThan(0);

    unsubSentinel();
    unsub();
  });

  it("c17: dispose() swallows remote.dispose() rejection, still releases and terminates once", async () => {
    const { getDef } = makeSafeLedSnapshot();
    const h = setupHarness(getDef);

    await h.client.init();

    let unhandled = 0;
    const onUnhandled = () => {
      unhandled += 1;
    };
    process.on("unhandledRejection", onUnhandled);

    try {
      h.setApiHooks({
        beforeDispose: async () => {
          throw new Error("Worker dispose failed");
        },
      });

      h.client.dispose();
      await settle();

      expect(h.terminateCalls).toBe(1);
      expect(unhandled).toBe(0);
    } finally {
      process.off("unhandledRejection", onUnhandled);
    }
  });

  it("c18: rejected flushed input rejects only setInputState promise; subsequent RPC resolves", async () => {
    const { snapshot, getDef } = makeSafeLedSnapshot();
    const h = setupHarness(getDef);

    await h.client.init();
    await h.client.loadTopology(snapshot);

    h.setApiHooks({
      beforeSetInputState: async () => {
        throw new Error("Input RPC failed");
      },
    });

    const inputPromise = h.client.setInputState("sw1", "pressed", true);
    const inputAssertion = expect(inputPromise).rejects.toThrow(
      "Input RPC failed"
    );
    await expect(h.client.setPower(true)).resolves.toBeUndefined();
    await inputAssertion;
  });
});
