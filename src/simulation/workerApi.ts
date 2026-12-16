// ---------------------------------------------------------------------------
// src/simulation/workerApi.ts -- Comlink RPC API for BehavioralSimulationEngine
//
// Pure worker-layer module: zero React, Three.js, store, or DOM imports.
// Plain ASCII only in all comments and strings.
// ---------------------------------------------------------------------------

import * as Comlink from "comlink";
import type {
  CircuitFault,
  CircuitTopologySnapshot,
  SafeId,
  SimulationFrameOutput,
  TopologyDescriptor,
} from "../types/circuit";
import type { ManualPinOverride } from "../types/program";
import type { BehavioralSimulationEngine } from "./behavioralEngine";
import type { IWorkerSimulationEngine } from "./engineInterface";

export interface WorkerDiagnostics {
  frameSubscriptions: number;
  errorSubscriptions: number;
}

export interface WorkerSimulationEngineApi extends IWorkerSimulationEngine {
  getDiagnostics(): Promise<WorkerDiagnostics>;
}

export interface CreateWorkerApiOptions {
  engine: BehavioralSimulationEngine;
}

interface SubscriptionEntry<TListener> {
  listener: TListener;
  unsubscribe: () => void;
}

function releaseListenerProxy(listener: unknown): void {
  const maybeProxy = listener as
    | { [Comlink.releaseProxy]?: () => void }
    | null
    | undefined;
  if (maybeProxy && typeof maybeProxy[Comlink.releaseProxy] === "function") {
    maybeProxy[Comlink.releaseProxy]();
  }
}

function invokeIsolated(fn: () => unknown): void {
  try {
    Promise.resolve(fn()).catch(() => {
      // Isolate rejected remote listener so other listeners keep receiving.
    });
  } catch {
    // Isolate synchronous listener throw so other listeners keep receiving.
  }
}

function cloneFaultEvents(
  faults: readonly CircuitFault[]
): CircuitFault[] {
  return faults.map((f) => ({
    ...f,
    affectedInstanceIds: [...f.affectedInstanceIds],
    affectedPinAddresses: [...f.affectedPinAddresses],
  }));
}

function cloneComponentOutputs(
  outputs: Record<SafeId, Record<string, number | boolean>>
): Record<SafeId, Record<string, number | boolean>> {
  const copy: Record<SafeId, Record<string, number | boolean>> = {};
  for (const [id, record] of Object.entries(outputs)) {
    copy[id] = { ...record };
  }
  return copy;
}

export function cloneFrameForTransfer(
  frame: SimulationFrameOutput
): { frame: SimulationFrameOutput; buffers: ArrayBuffer[] } {
  const netVoltages = new Float32Array(frame.netVoltages);
  const netFloatingMask = new Uint8Array(frame.netFloatingMask);
  const netLogicLevels = new Uint8Array(frame.netLogicLevels);
  const netPwmDuties = new Float32Array(frame.netPwmDuties);
  const netFreqHz = new Float32Array(frame.netFreqHz);
  const flowCurrentsMa = new Float32Array(frame.flowCurrentsMa);
  const flowRoles = new Uint8Array(frame.flowRoles);
  const componentFlags = new Uint8Array(frame.componentFlags);
  const componentHeat = new Float32Array(frame.componentHeat);

  const cloned: SimulationFrameOutput = {
    topologyEpoch: frame.topologyEpoch,
    simTimeSec: frame.simTimeSec,
    tickCount: frame.tickCount,
    powerActive: frame.powerActive,
    converged: frame.converged,
    netVoltages,
    netFloatingMask,
    netLogicLevels,
    netPwmDuties,
    netFreqHz,
    flowCurrentsMa,
    flowRoles,
    componentFlags,
    componentHeat,
    ...(frame.componentOutputs !== undefined
      ? { componentOutputs: cloneComponentOutputs(frame.componentOutputs) }
      : {}),
    ...(frame.faultEvents !== undefined
      ? { faultEvents: cloneFaultEvents(frame.faultEvents) }
      : {}),
  };

  const buffers: ArrayBuffer[] = [
    netVoltages.buffer,
    netFloatingMask.buffer,
    netLogicLevels.buffer,
    netPwmDuties.buffer,
    netFreqHz.buffer,
    flowCurrentsMa.buffer,
    flowRoles.buffer,
    componentFlags.buffer,
    componentHeat.buffer,
  ];

  return { frame: cloned, buffers };
}

export function createWorkerApi(
  options: CreateWorkerApiOptions
): WorkerSimulationEngineApi {
  const { engine } = options;

  let nextSubscriptionId = 1;
  let disposed = false;

  const frameSubscriptions = new Map<
    number,
    SubscriptionEntry<(frame: SimulationFrameOutput) => void>
  >();
  const errorSubscriptions = new Map<
    number,
    SubscriptionEntry<(message: string) => void>
  >();

  return {
    async init(): Promise<void> {
      engine.startLoop();
    },

    async loadTopology(
      snapshot: CircuitTopologySnapshot
    ): Promise<TopologyDescriptor> {
      return engine.loadTopology(snapshot);
    },

    async loadProgram(programId: SafeId | null): Promise<void> {
      engine.loadProgram(programId);
    },

    async setPower(enabled: boolean): Promise<void> {
      engine.setPower(enabled);
    },

    async start(): Promise<void> {
      engine.start();
    },

    async pause(): Promise<void> {
      engine.pause();
    },

    async setSpeed(multiplier: number): Promise<void> {
      engine.setSpeed(multiplier);
    },

    async setInputState(
      instanceId: SafeId,
      controlId: SafeId,
      value: number | boolean
    ): Promise<void> {
      engine.setInputState(instanceId, controlId, value);
    },

    async setManualPin(override: ManualPinOverride): Promise<void> {
      engine.setManualPin(override);
    },

    async resetFaults(instanceIds?: SafeId[]): Promise<void> {
      engine.resetFaults(instanceIds);
    },

    async subscribeFrames(
      listener: (frame: SimulationFrameOutput) => void
    ): Promise<number> {
      if (disposed) {
        releaseListenerProxy(listener);
        throw new Error("WorkerSimulationEngine has been disposed.");
      }

      const subscriptionId = nextSubscriptionId++;
      const unsubscribe = engine.subscribeFrames((frame) => {
        const { frame: cloned, buffers } = cloneFrameForTransfer(frame);
        invokeIsolated(() => listener(Comlink.transfer(cloned, buffers)));
      });
      frameSubscriptions.set(subscriptionId, { listener, unsubscribe });
      return subscriptionId;
    },

    async unsubscribeFrames(subscriptionId: number): Promise<void> {
      const entry = frameSubscriptions.get(subscriptionId);
      if (!entry) return;
      frameSubscriptions.delete(subscriptionId);
      entry.unsubscribe();
      releaseListenerProxy(entry.listener);
    },

    async subscribeErrors(
      listener: (message: string) => void
    ): Promise<number> {
      if (disposed) {
        releaseListenerProxy(listener);
        throw new Error("WorkerSimulationEngine has been disposed.");
      }

      const subscriptionId = nextSubscriptionId++;
      const unsubscribe = engine.subscribeErrors((message) => {
        invokeIsolated(() => listener(message));
      });
      errorSubscriptions.set(subscriptionId, { listener, unsubscribe });
      return subscriptionId;
    },

    async unsubscribeErrors(subscriptionId: number): Promise<void> {
      const entry = errorSubscriptions.get(subscriptionId);
      if (!entry) return;
      errorSubscriptions.delete(subscriptionId);
      entry.unsubscribe();
      releaseListenerProxy(entry.listener);
    },

    async dispose(): Promise<void> {
      disposed = true;
      engine.stopLoop();

      for (const entry of frameSubscriptions.values()) {
        entry.unsubscribe();
        releaseListenerProxy(entry.listener);
      }
      frameSubscriptions.clear();

      for (const entry of errorSubscriptions.values()) {
        entry.unsubscribe();
        releaseListenerProxy(entry.listener);
      }
      errorSubscriptions.clear();
    },

    async getDiagnostics(): Promise<WorkerDiagnostics> {
      return {
        frameSubscriptions: frameSubscriptions.size,
        errorSubscriptions: errorSubscriptions.size,
      };
    },
  };
}
