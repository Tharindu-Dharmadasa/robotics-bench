// ---------------------------------------------------------------------------
// src/store/telemetryStore.test.ts -- Unit tests for TelemetryStore (Task 1.6b)
//
// Plain ASCII only in all comments and strings.
// ---------------------------------------------------------------------------

import { describe, expect, it, vi } from "vitest";
import type {
  SimulationFrameOutput,
  TopologyDescriptor,
} from "../types/circuit";
import {
  createTelemetryStore,
  SCOPE_RING_CAPACITY,
  telemetryStore,
} from "./telemetryStore";

function makeDescriptor(epoch: number, netCount: number): TopologyDescriptor {
  return {
    topologyEpoch: epoch,
    nets: Array.from({ length: netCount }, (_, netIndex) => ({
      topologyEpoch: epoch,
      netIndex,
      netId: `net_${netIndex}`,
      pinAddresses: [`p${netIndex}:A`],
    })),
    flows: [],
    componentOrder: [],
  };
}

function makeFrame(opts: {
  epoch: number;
  tick: number;
  simTime: number;
  volts: number[];
  floating?: number[];
}): SimulationFrameOutput {
  const n = opts.volts.length;
  return {
    topologyEpoch: opts.epoch,
    simTimeSec: opts.simTime,
    tickCount: opts.tick,
    powerActive: true,
    converged: true,
    netVoltages: new Float32Array(opts.volts),
    netFloatingMask: new Uint8Array(opts.floating ?? new Array(n).fill(0)),
    netLogicLevels: new Uint8Array(n),
    netPwmDuties: new Float32Array(n),
    netFreqHz: new Float32Array(n),
    flowCurrentsMa: new Float32Array(0),
    flowRoles: new Uint8Array(0),
    componentFlags: new Uint8Array(0),
    componentHeat: new Float32Array(0),
  };
}

describe("telemetryStore", () => {
  it("s1: fresh store and default singleton start with null frame and topology", () => {
    const store = createTelemetryStore();
    expect(store.getFrame()).toBeNull();
    expect(store.getTopology()).toBeNull();
    expect(telemetryStore.getFrame()).toBeNull();
    expect(telemetryStore.getTopology()).toBeNull();
  });

  it("s2: pushFrame before setTopology returns false, keeps null, does not notify", () => {
    const store = createTelemetryStore();
    const listener = vi.fn();
    store.subscribe(listener);

    const frame = makeFrame({ epoch: 1, tick: 1, simTime: 0.016, volts: [5] });
    expect(store.pushFrame(frame)).toBe(false);
    expect(store.getFrame()).toBeNull();
    expect(listener).not.toHaveBeenCalled();
  });

  it("s3: after setTopology(epoch 3), matching frame returns true, keeps reference, notifies once", () => {
    const store = createTelemetryStore();
    const listener = vi.fn();
    store.subscribe(listener);

    const descriptor = makeDescriptor(3, 2);
    store.setTopology(descriptor);
    expect(store.getTopology()).toBe(descriptor);
    expect(listener).toHaveBeenCalledTimes(1);

    const frame = makeFrame({
      epoch: 3,
      tick: 1,
      simTime: 0.016,
      volts: [5, 0],
    });
    expect(store.pushFrame(frame)).toBe(true);
    expect(store.getFrame()).toBe(frame);
    expect(listener).toHaveBeenCalledTimes(2);
  });

  it("s4: older and newer mismatched epochs return false and do not replace frame or notify", () => {
    const store = createTelemetryStore();
    store.setTopology(makeDescriptor(3, 1));
    const accepted = makeFrame({ epoch: 3, tick: 1, simTime: 0.016, volts: [5] });
    expect(store.pushFrame(accepted)).toBe(true);

    const listener = vi.fn();
    store.subscribe(listener);

    const older = makeFrame({ epoch: 2, tick: 2, simTime: 0.032, volts: [1] });
    const newer = makeFrame({ epoch: 4, tick: 3, simTime: 0.048, volts: [2] });

    expect(store.pushFrame(older)).toBe(false);
    expect(store.pushFrame(newer)).toBe(false);
    expect(store.getFrame()).toBe(accepted);
    expect(listener).not.toHaveBeenCalled();
  });

  it("s5: latest-wins keeps only the most recent accepted frame", () => {
    const store = createTelemetryStore();
    store.setTopology(makeDescriptor(3, 1));

    const frameA = makeFrame({ epoch: 3, tick: 1, simTime: 0.016, volts: [3.3] });
    const frameB = makeFrame({ epoch: 3, tick: 2, simTime: 0.032, volts: [5.0] });

    expect(store.pushFrame(frameA)).toBe(true);
    expect(store.pushFrame(frameB)).toBe(true);
    expect(store.getFrame()).toBe(frameB);
  });

  it("s6: setTopology with new epoch clears frame and watches; same epoch preserves both", () => {
    const store = createTelemetryStore();
    store.setTopology(makeDescriptor(3, 2));
    store.watchNet(0);

    const f3 = makeFrame({ epoch: 3, tick: 1, simTime: 0.016, volts: [5, 0] });
    expect(store.pushFrame(f3)).toBe(true);
    expect(store.getSamples(0)?.volts.length).toBe(1);

    const d4 = makeDescriptor(4, 2);
    store.setTopology(d4);
    expect(store.getFrame()).toBeNull();
    expect(store.getSamples(0)).toBeNull();
    expect(store.pushFrame(f3)).toBe(false);

    store.watchNet(0);
    const f4 = makeFrame({ epoch: 4, tick: 2, simTime: 0.032, volts: [3.3, 0] });
    expect(store.pushFrame(f4)).toBe(true);
    expect(store.getSamples(0)?.volts.length).toBe(1);

    store.setTopology(makeDescriptor(4, 2));
    expect(store.getFrame()).toBe(f4);
    expect(Array.from(store.getSamples(0)?.volts ?? [])).toEqual([
      expect.closeTo(3.3, 5),
    ]);
  });

  it("s7: subscribe supports sync idempotent unsub, error isolation, self-unsub, and lifecycle triggers", () => {
    const store = createTelemetryStore();
    const calls: string[] = [];

    let unsubSelf: (() => void) | null = null;
    unsubSelf = store.subscribe(() => {
      calls.push("self");
      unsubSelf?.();
    });
    const unsubThrow = store.subscribe(() => {
      calls.push("throw");
      throw new Error("listener boom");
    });
    const unsubKeep = store.subscribe(() => {
      calls.push("keep");
    });

    store.setTopology(makeDescriptor(1, 1));
    expect(calls).toEqual(["self", "throw", "keep"]);

    calls.length = 0;
    store.pushFrame(makeFrame({ epoch: 1, tick: 1, simTime: 0.016, volts: [5] }));
    expect(calls).toEqual(["throw", "keep"]);

    unsubThrow();
    unsubThrow();

    calls.length = 0;
    store.reset();
    expect(calls).toEqual(["keep"]);

    unsubKeep();
    unsubKeep();
  });

  it("s8: watchNet throws RangeError on missing topology or invalid netIndex, accepts valid index", () => {
    const store = createTelemetryStore();
    expect(() => store.watchNet(0)).toThrow(RangeError);

    store.setTopology(makeDescriptor(1, 3));
    expect(() => store.watchNet(-1)).toThrow(RangeError);
    expect(() => store.watchNet(1.5)).toThrow(RangeError);
    expect(() => store.watchNet(Number.NaN)).toThrow(RangeError);
    expect(() => store.watchNet(3)).toThrow(RangeError);

    store.watchNet(1);
    const samples = store.getSamples(1);
    expect(samples).not.toBeNull();
    expect(samples?.times.length).toBe(0);
    expect(samples?.volts.length).toBe(0);
    expect(samples?.floating.length).toBe(0);
  });

  it("s9: capacity 4 with 3 samples returns lengths 3, volts [1,2,3], ascending times", () => {
    const store = createTelemetryStore({ scopeCapacity: 4 });
    store.setTopology(makeDescriptor(1, 1));
    store.watchNet(0);

    store.pushFrame(makeFrame({ epoch: 1, tick: 1, simTime: 0.1, volts: [1] }));
    store.pushFrame(makeFrame({ epoch: 1, tick: 2, simTime: 0.2, volts: [2] }));
    store.pushFrame(makeFrame({ epoch: 1, tick: 3, simTime: 0.3, volts: [3] }));

    const samples = store.getSamples(0);
    expect(samples).not.toBeNull();
    expect(samples?.times.length).toBe(3);
    expect(samples?.volts.length).toBe(3);
    expect(samples?.floating.length).toBe(3);
    expect(Array.from(samples!.volts)).toEqual([1, 2, 3]);
    expect(Array.from(samples!.times)).toEqual([0.1, 0.2, 0.3]);
  });

  it("s10: ring wraps oldest-first at capacity 4 and defaults to SCOPE_RING_CAPACITY (512)", () => {
    const small = createTelemetryStore({ scopeCapacity: 4 });
    small.setTopology(makeDescriptor(1, 1));
    small.watchNet(0);

    const t = (i: number) => i * 0.1;
    for (let i = 1; i <= 6; i += 1) {
      small.pushFrame(
        makeFrame({ epoch: 1, tick: i, simTime: t(i), volts: [i] })
      );
    }

    const smallSamples = small.getSamples(0);
    expect(Array.from(smallSamples!.volts)).toEqual([3, 4, 5, 6]);
    expect(Array.from(smallSamples!.times)).toEqual([3, 4, 5, 6].map(t));

    const defStore = createTelemetryStore();
    expect(SCOPE_RING_CAPACITY).toBe(512);
    defStore.setTopology(makeDescriptor(1, 1));
    defStore.watchNet(0);

    for (let i = 1; i <= 600; i += 1) {
      defStore.pushFrame(
        makeFrame({ epoch: 1, tick: i, simTime: i * 0.01, volts: [i] })
      );
    }

    const defSamples = defStore.getSamples(0);
    expect(defSamples?.volts.length).toBe(512);
    expect(defSamples?.volts[0]).toBe(89);
    expect(defSamples?.volts[511]).toBe(600);
  });

  it("s11: deduplicates only when BOTH tickCount and simTimeSec match last sample", () => {
    const store = createTelemetryStore({ scopeCapacity: 8 });
    store.setTopology(makeDescriptor(1, 1));
    store.watchNet(0);

    store.pushFrame(makeFrame({ epoch: 1, tick: 5, simTime: 0.5, volts: [1] }));
    store.pushFrame(makeFrame({ epoch: 1, tick: 5, simTime: 0.5, volts: [2] }));
    expect(store.getSamples(0)?.volts.length).toBe(1);

    store.pushFrame(makeFrame({ epoch: 1, tick: 5, simTime: 0.6, volts: [3] }));
    expect(store.getSamples(0)?.volts.length).toBe(2);

    store.pushFrame(makeFrame({ epoch: 1, tick: 6, simTime: 0.6, volts: [4] }));
    expect(store.getSamples(0)?.volts.length).toBe(3);
  });

  it("s12: floating samples record mask=1 and finite volts, never NaN", () => {
    const store = createTelemetryStore({ scopeCapacity: 4 });
    store.setTopology(makeDescriptor(1, 1));
    store.watchNet(0);

    store.pushFrame(
      makeFrame({
        epoch: 1,
        tick: 1,
        simTime: 0.1,
        volts: [0],
        floating: [1],
      })
    );
    store.pushFrame(
      makeFrame({
        epoch: 1,
        tick: 2,
        simTime: 0.2,
        volts: [4.5],
        floating: [0],
      })
    );

    const samples = store.getSamples(0);
    expect(Array.from(samples!.floating)).toEqual([1, 0]);
    for (const v of samples!.volts) {
      expect(Number.isFinite(v)).toBe(true);
    }
  });

  it("s13: rejected frames add no sample; unwatched or unwatchNet returns null", () => {
    const store = createTelemetryStore({ scopeCapacity: 4 });
    store.setTopology(makeDescriptor(2, 2));
    store.watchNet(0);

    expect(store.getSamples(1)).toBeNull();

    const stale = makeFrame({
      epoch: 1,
      tick: 1,
      simTime: 0.1,
      volts: [5, 5],
    });
    expect(store.pushFrame(stale)).toBe(false);
    expect(store.getSamples(0)?.volts.length).toBe(0);

    store.unwatchNet(0);
    expect(store.getSamples(0)).toBeNull();
  });

  it("s14: getSamples returns defensive copies", () => {
    const store = createTelemetryStore({ scopeCapacity: 4 });
    store.setTopology(makeDescriptor(1, 1));
    store.watchNet(0);
    store.pushFrame(makeFrame({ epoch: 1, tick: 1, simTime: 0.1, volts: [3.3] }));

    const first = store.getSamples(0)!;
    first.times[0] = 999;
    first.volts[0] = 999;
    first.floating[0] = 1;

    const second = store.getSamples(0)!;
    expect(second.times[0]).toBeCloseTo(0.1, 6);
    expect(second.volts[0]).toBeCloseTo(3.3, 5);
    expect(second.floating[0]).toBe(0);
  });

  it("s15: createTelemetryStore throws RangeError for invalid scopeCapacity", () => {
    expect(() => createTelemetryStore({ scopeCapacity: 0 })).toThrow(RangeError);
    expect(() => createTelemetryStore({ scopeCapacity: 2.5 })).toThrow(
      RangeError
    );
    expect(() => createTelemetryStore({ scopeCapacity: Number.NaN })).toThrow(
      RangeError
    );
  });

  it("s16: reset clears frame, topology, and samples, rejects subsequent frames, and notifies once", () => {
    const store = createTelemetryStore({ scopeCapacity: 4 });
    store.setTopology(makeDescriptor(1, 1));
    store.watchNet(0);
    store.pushFrame(makeFrame({ epoch: 1, tick: 1, simTime: 0.1, volts: [5] }));

    const listener = vi.fn();
    store.subscribe(listener);

    store.reset();
    expect(store.getFrame()).toBeNull();
    expect(store.getTopology()).toBeNull();
    expect(store.getSamples(0)).toBeNull();
    expect(listener).toHaveBeenCalledTimes(1);

    expect(
      store.pushFrame(
        makeFrame({ epoch: 1, tick: 2, simTime: 0.2, volts: [5] })
      )
    ).toBe(false);
  });

  it("s17: non-finite netVoltages (NaN, Infinity, -Infinity) are stored as 0 V with floating = 1", () => {
    const store = createTelemetryStore({ scopeCapacity: 4 });
    store.setTopology(makeDescriptor(1, 3));
    store.watchNet(0);
    store.watchNet(1);
    store.watchNet(2);

    const frame = makeFrame({
      epoch: 1,
      tick: 1,
      simTime: 0.1,
      volts: [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY],
      floating: [0, 0, 0],
    });
    expect(store.pushFrame(frame)).toBe(true);

    for (const idx of [0, 1, 2]) {
      const s = store.getSamples(idx)!;
      expect(Array.from(s.volts)).toEqual([0]);
      expect(Array.from(s.floating)).toEqual([1]);
    }
  });

  it("s18: missing netVoltages/netFloatingMask index is stored as 0 V with floating = 1", () => {
    const store = createTelemetryStore({ scopeCapacity: 4 });
    store.setTopology(makeDescriptor(1, 2));
    store.watchNet(1);

    const shortFrame = makeFrame({
      epoch: 1,
      tick: 1,
      simTime: 0.1,
      volts: [5],
      floating: [0],
    });
    expect(store.pushFrame(shortFrame)).toBe(true);

    const s = store.getSamples(1)!;
    expect(Array.from(s.volts)).toEqual([0]);
    expect(Array.from(s.floating)).toEqual([1]);
  });

  it("s19: watching an already-watched net keeps its samples", () => {
    const store = createTelemetryStore({ scopeCapacity: 4 });
    store.setTopology(makeDescriptor(1, 1));
    store.watchNet(0);

    store.pushFrame(makeFrame({ epoch: 1, tick: 1, simTime: 0.1, volts: [1] }));
    store.watchNet(0);
    store.pushFrame(makeFrame({ epoch: 1, tick: 2, simTime: 0.2, volts: [2] }));

    expect(Array.from(store.getSamples(0)!.volts)).toEqual([1, 2]);
  });

  it("s20: same-epoch setTopology is a complete no-op", () => {
    const store = createTelemetryStore({ scopeCapacity: 4 });
    const first = makeDescriptor(1, 1);
    store.setTopology(first);
    store.watchNet(0);

    const frame = makeFrame({ epoch: 1, tick: 1, simTime: 0.1, volts: [5] });
    expect(store.pushFrame(frame)).toBe(true);

    const listener = vi.fn();
    store.subscribe(listener);

    store.setTopology(makeDescriptor(1, 1));

    expect(listener).not.toHaveBeenCalled();
    expect(store.getTopology()).toBe(first);
    expect(store.getFrame()).toBe(frame);
    expect(store.getSamples(0)!.volts.length).toBe(1);
  });
});
