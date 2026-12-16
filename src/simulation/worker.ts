// ---------------------------------------------------------------------------
// src/simulation/worker.ts -- Web Worker bootstrap for BehavioralSimulationEngine
//
// Plain ASCII only in all comments and strings.
// ---------------------------------------------------------------------------

import * as Comlink from "comlink";
import { BehavioralSimulationEngine } from "./behavioralEngine";
import { createWorkerApi } from "./workerApi";

// Decision BC: placeholder getDef until Task 2.2 populates src/registry/components/.
const engine = new BehavioralSimulationEngine({
  getDef: () => undefined,
});

Comlink.expose(createWorkerApi({ engine }));
