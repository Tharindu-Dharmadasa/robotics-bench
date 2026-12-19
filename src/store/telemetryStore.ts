// ---------------------------------------------------------------------------
// src/store/telemetryStore.ts -- Transient Non-Reactive Telemetry Store
//
// Pure main-thread store: imports ONLY types from ../types/circuit.
// No side effects at import. No React, zustand, three, or DOM globals.
// Plain ASCII only in all comments and strings.
// ---------------------------------------------------------------------------

import type {
  SimulationFrameOutput,
  TopologyDescriptor,
} from "../types/circuit";

export const SCOPE_RING_CAPACITY = 512;

export interface TelemetryStoreOptions {
  scopeCapacity?: number;
}

export interface ScopeSamples {
  times: Float64Array;
  volts: Float32Array;
  floating: Uint8Array;
}

export interface TelemetryStore {
  setTopology(d: TopologyDescriptor): void;
  getTopology(): TopologyDescriptor | null;
  pushFrame(f: SimulationFrameOutput): boolean;
  getFrame(): SimulationFrameOutput | null;
  subscribe(l: () => void): () => void;
  watchNet(netIndex: number): void;
  unwatchNet(netIndex: number): void;
  getSamples(netIndex: number): ScopeSamples | null;
  reset(): void;
}

interface NetRing {
  times: Float64Array;
  volts: Float32Array;
  floating: Uint8Array;
  head: number;
  count: number;
  lastTick: number;
  lastSimTime: number;
}

function createNetRing(capacity: number): NetRing {
  return {
    times: new Float64Array(capacity),
    volts: new Float32Array(capacity),
    floating: new Uint8Array(capacity),
    head: 0,
    count: 0,
    lastTick: 0,
    lastSimTime: 0,
  };
}

export function createTelemetryStore(
  options?: TelemetryStoreOptions
): TelemetryStore {
  const capacity = options?.scopeCapacity ?? SCOPE_RING_CAPACITY;
  if (!Number.isInteger(capacity) || capacity < 1) {
    throw new RangeError(
      `scopeCapacity must be an integer >= 1, got ${String(capacity)}`
    );
  }

  let topology: TopologyDescriptor | null = null;
  let latestFrame: SimulationFrameOutput | null = null;
  const listeners = new Set<() => void>();
  const rings = new Map<number, NetRing>();

  function notify(): void {
    for (const listener of [...listeners]) {
      try {
        listener();
      } catch {
        // Isolate throwing listener so remaining subscribers still run.
      }
    }
  }

  return {
    setTopology(d: TopologyDescriptor): void {
      if (topology !== null && topology.topologyEpoch === d.topologyEpoch) {
        return;
      }
      topology = d;
      latestFrame = null;
      rings.clear();
      notify();
    },

    getTopology(): TopologyDescriptor | null {
      return topology;
    },

    pushFrame(f: SimulationFrameOutput): boolean {
      if (topology === null || f.topologyEpoch !== topology.topologyEpoch) {
        return false;
      }

      latestFrame = f;

      for (const [netIndex, ring] of rings.entries()) {
        if (
          ring.count > 0 &&
          ring.lastTick === f.tickCount &&
          ring.lastSimTime === f.simTimeSec
        ) {
          continue;
        }

        const raw: number | undefined = f.netVoltages[netIndex];
        const finite = raw !== undefined && Number.isFinite(raw);
        const volt = finite ? raw : 0;
        const mask = finite
          ? (f.netFloatingMask[netIndex] ?? 0) !== 0
            ? 1
            : 0
          : 1;

        ring.times[ring.head] = f.simTimeSec;
        ring.volts[ring.head] = volt;
        ring.floating[ring.head] = mask;
        ring.head = (ring.head + 1) % capacity;
        if (ring.count < capacity) {
          ring.count += 1;
        }
        ring.lastTick = f.tickCount;
        ring.lastSimTime = f.simTimeSec;
      }

      notify();
      return true;
    },

    getFrame(): SimulationFrameOutput | null {
      return latestFrame;
    },

    subscribe(l: () => void): () => void {
      listeners.add(l);
      let active = true;
      return () => {
        if (!active) {
          return;
        }
        active = false;
        listeners.delete(l);
      };
    },

    watchNet(netIndex: number): void {
      if (
        topology === null ||
        !Number.isInteger(netIndex) ||
        netIndex < 0 ||
        netIndex >= topology.nets.length
      ) {
        throw new RangeError(
          `netIndex out of range: ${String(netIndex)}`
        );
      }
      if (!rings.has(netIndex)) {
        rings.set(netIndex, createNetRing(capacity));
      }
    },

    unwatchNet(netIndex: number): void {
      rings.delete(netIndex);
    },

    getSamples(netIndex: number): ScopeSamples | null {
      const ring = rings.get(netIndex);
      if (!ring) {
        return null;
      }

      const times = new Float64Array(ring.count);
      const volts = new Float32Array(ring.count);
      const floating = new Uint8Array(ring.count);

      const start = (ring.head - ring.count + capacity) % capacity;
      for (let i = 0; i < ring.count; i += 1) {
        const idx = (start + i) % capacity;
        times[i] = ring.times[idx];
        volts[i] = ring.volts[idx];
        floating[i] = ring.floating[idx];
      }

      return { times, volts, floating };
    },

    reset(): void {
      topology = null;
      latestFrame = null;
      rings.clear();
      notify();
    },
  };
}

export const telemetryStore: TelemetryStore = createTelemetryStore();
