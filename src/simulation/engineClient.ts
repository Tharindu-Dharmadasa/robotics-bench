// ---------------------------------------------------------------------------
// src/simulation/engineClient.ts -- Main-thread Comlink client for simulation
//
// Pure client-layer module: imports only types from engineInterface.ts.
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
import type { IEngineClient, IWorkerSimulationEngine } from "./engineInterface";

export interface FrameScheduler {
  request(cb: () => void): number;
  cancel(id: number): void;
}

export interface EngineEndpoint {
  endpoint: Comlink.Endpoint;
  terminate: () => void;
}

export interface CreateEngineClientOptions {
  createEndpoint?: () => EngineEndpoint;
  scheduler?: FrameScheduler;
}

interface InputWaiter {
  resolve: () => void;
  reject: (err: unknown) => void;
}

interface PendingInput {
  instanceId: SafeId;
  controlId: SafeId;
  value: number | boolean;
  waiters: InputWaiter[];
}

function defaultCreateEndpoint(): EngineEndpoint {
  const worker = new Worker(new URL("./worker.ts", import.meta.url), {
    type: "module",
  });
  return {
    endpoint: worker,
    terminate: () => worker.terminate(),
  };
}

const defaultScheduler: FrameScheduler = {
  request: (cb) => requestAnimationFrame(cb),
  cancel: (id) => cancelAnimationFrame(id),
};

const DISPOSED_ERROR_MESSAGE = "EngineClient has been disposed.";

export function createEngineClient(
  options: CreateEngineClientOptions = {}
): IEngineClient {
  const createEndpoint = options.createEndpoint ?? defaultCreateEndpoint;
  const scheduler = options.scheduler ?? defaultScheduler;

  let disposed = false;
  let remote: Comlink.Remote<IWorkerSimulationEngine> | null = null;
  let terminateFn: (() => void) | null = null;
  let initPromise: Promise<void> | null = null;

  let inFlightLoads = 0;
  let activeEpoch: number | null = null;
  let lastSuccessfulEpoch: number | null = null;

  const pendingInputs = new Map<string, PendingInput>();
  let scheduledFrameId: number | null = null;

  function ensureRemote(): Comlink.Remote<IWorkerSimulationEngine> {
    if (!remote) {
      const created = createEndpoint();
      remote = Comlink.wrap<IWorkerSimulationEngine>(created.endpoint);
      terminateFn = created.terminate;
    }
    return remote;
  }

  function flushPendingInputs(): void {
    if (scheduledFrameId !== null) {
      scheduler.cancel(scheduledFrameId);
      scheduledFrameId = null;
    }
    if (disposed || pendingInputs.size === 0) {
      return;
    }

    const batch = [...pendingInputs.values()];
    pendingInputs.clear();
    const api = ensureRemote();

    for (const item of batch) {
      api.setInputState(item.instanceId, item.controlId, item.value).then(
        () => {
          for (const waiter of item.waiters) {
            waiter.resolve();
          }
        },
        (err) => {
          for (const waiter of item.waiters) {
            waiter.reject(err);
          }
        }
      );
    }
  }

  function callWithFlush<T>(
    fn: (api: Comlink.Remote<IWorkerSimulationEngine>) => Promise<T>
  ): Promise<T> {
    if (disposed) {
      return Promise.reject(new Error(DISPOSED_ERROR_MESSAGE));
    }
    flushPendingInputs();
    return fn(ensureRemote());
  }

  return {
    init(): Promise<void> {
      if (disposed) {
        return Promise.reject(new Error(DISPOSED_ERROR_MESSAGE));
      }
      if (initPromise) {
        return initPromise;
      }
      flushPendingInputs();
      const api = ensureRemote();
      initPromise = api.init();
      return initPromise;
    },

    async loadTopology(
      snapshot: CircuitTopologySnapshot
    ): Promise<TopologyDescriptor> {
      if (disposed) {
        throw new Error(DISPOSED_ERROR_MESSAGE);
      }
      flushPendingInputs();
      const api = ensureRemote();
      inFlightLoads += 1;
      try {
        const descriptor = await api.loadTopology(snapshot);
        lastSuccessfulEpoch = descriptor.topologyEpoch;
        return descriptor;
      } finally {
        inFlightLoads -= 1;
        if (inFlightLoads === 0 && lastSuccessfulEpoch !== null) {
          activeEpoch = lastSuccessfulEpoch;
          lastSuccessfulEpoch = null;
        }
      }
    },

    loadProgram(programId: SafeId | null): Promise<void> {
      return callWithFlush((api) => api.loadProgram(programId));
    },

    setPower(enabled: boolean): Promise<void> {
      return callWithFlush((api) => api.setPower(enabled));
    },

    start(): Promise<void> {
      return callWithFlush((api) => api.start());
    },

    pause(): Promise<void> {
      return callWithFlush((api) => api.pause());
    },

    setSpeed(multiplier: number): Promise<void> {
      return callWithFlush((api) => api.setSpeed(multiplier));
    },

    setInputState(
      instanceId: SafeId,
      controlId: SafeId,
      value: number | boolean
    ): Promise<void> {
      if (disposed) {
        return Promise.reject(new Error(DISPOSED_ERROR_MESSAGE));
      }

      const key = `${instanceId}:${controlId}`;
      return new Promise<void>((resolve, reject) => {
        const existing = pendingInputs.get(key);
        if (existing) {
          existing.value = value;
          existing.waiters.push({ resolve, reject });
        } else {
          pendingInputs.set(key, {
            instanceId,
            controlId,
            value,
            waiters: [{ resolve, reject }],
          });
        }

        if (scheduledFrameId === null) {
          scheduledFrameId = scheduler.request(flushPendingInputs);
        }
      });
    },

    setManualPin(override: ManualPinOverride): Promise<void> {
      return callWithFlush((api) => api.setManualPin(override));
    },

    resetFaults(instanceIds?: SafeId[]): Promise<void> {
      return callWithFlush((api) => api.resetFaults(instanceIds));
    },

    onFrame(listener: (frame: SimulationFrameOutput) => void): () => void {
      if (disposed) {
        return () => {};
      }

      let cancelled = false;
      let subscriptionId: number | null = null;
      let keptFaultEvents: CircuitFault[] | undefined = undefined;

      const proxied = Comlink.proxy((frame: SimulationFrameOutput) => {
        if (disposed || cancelled) {
          return;
        }
        const accepted =
          inFlightLoads === 0 &&
          activeEpoch !== null &&
          frame.topologyEpoch === activeEpoch;

        if (!accepted) {
          if (frame.faultEvents !== undefined) {
            keptFaultEvents = frame.faultEvents;
          }
          return;
        }

        let delivered = frame;
        if (frame.faultEvents !== undefined) {
          keptFaultEvents = undefined;
        } else if (keptFaultEvents !== undefined) {
          delivered = {
            ...frame,
            faultEvents: keptFaultEvents,
          };
          keptFaultEvents = undefined;
        }

        listener(delivered);
      });

      const api = ensureRemote();
      api.subscribeFrames(proxied).then(
        (id) => {
          if (disposed) {
            return;
          }
          if (cancelled) {
            remote?.unsubscribeFrames(id).catch(() => {});
            return;
          }
          subscriptionId = id;
        },
        () => {
          // Ignore subscribe rejection (e.g. concurrent dispose).
        }
      );

      return () => {
        if (cancelled || disposed) {
          return;
        }
        cancelled = true;
        if (subscriptionId !== null) {
          const id = subscriptionId;
          subscriptionId = null;
          remote?.unsubscribeFrames(id).catch(() => {});
        }
      };
    },

    onError(listener: (message: string) => void): () => void {
      if (disposed) {
        return () => {};
      }

      let cancelled = false;
      let subscriptionId: number | null = null;

      const proxied = Comlink.proxy((message: string) => {
        if (disposed || cancelled) {
          return;
        }
        listener(message);
      });

      const api = ensureRemote();
      api.subscribeErrors(proxied).then(
        (id) => {
          if (disposed) {
            return;
          }
          if (cancelled) {
            remote?.unsubscribeErrors(id).catch(() => {});
            return;
          }
          subscriptionId = id;
        },
        () => {
          // Ignore subscribe rejection (e.g. concurrent dispose).
        }
      );

      return () => {
        if (cancelled || disposed) {
          return;
        }
        cancelled = true;
        if (subscriptionId !== null) {
          const id = subscriptionId;
          subscriptionId = null;
          remote?.unsubscribeErrors(id).catch(() => {});
        }
      };
    },

    dispose(): void {
      if (disposed) {
        return;
      }
      disposed = true;

      if (scheduledFrameId !== null) {
        scheduler.cancel(scheduledFrameId);
        scheduledFrameId = null;
      }

      for (const item of pendingInputs.values()) {
        for (const waiter of item.waiters) {
          waiter.resolve();
        }
      }
      pendingInputs.clear();

      const currentRemote = remote;
      const currentTerminate = terminateFn;
      remote = null;
      terminateFn = null;
      initPromise = null;

      if (!currentRemote) {
        return;
      }

      Promise.resolve(currentRemote.dispose())
        .catch(() => {
          // Swallow worker dispose() rejection before releasing and terminating.
        })
        .finally(() => {
          try {
            currentRemote[Comlink.releaseProxy]();
          } finally {
            currentTerminate?.();
          }
        });
    },
  };
}

export const engineClient: IEngineClient = createEngineClient();
