// ---------------------------------------------------------------------------
// src/simulation/dcNodalSolver.ts -- Pure Finite-Resistance DC Nodal Solver
//
// Task 1.4a: Connected island partitioning, reference-net selection (SS 5.6.3),
// Norton/resistive modeling with MIN_OHM and GMIN (SS 5.6.4), dense Gaussian
// elimination with partial pivoting, piecewise-linear LED iteration (cap 8),
// net voltages, and signed branch currents.
//
// Pure module: zero React, Three.js, store, or worker imports.
// Plain ASCII only in all comments and strings.
// ---------------------------------------------------------------------------

import {
  GMIN,
  MIN_OHM,
  SHORT_OHM,
  type CircuitTopologySnapshot,
  type ComponentDef,
  type CurrentFlowRole,
  type CurrentFlowSegment,
  type NetLogicLevel,
  type PinAddress,
  type PlacedComponent,
  type SafeId,
} from "../types/circuit";
import { formatPinAddress, mountedPinAddresses } from "../utils/breadboardGrid";
import type {
  ConductorEdge,
  NetBuildResult,
  NetGraphEdge,
} from "./unionFindNetlist";

// ---------------------------------------------------------------------------
// Exported input / output types (Task 1.4a)
// ---------------------------------------------------------------------------

export interface DcSolveInput {
  netBuild: NetBuildResult;
  snapshot: CircuitTopologySnapshot;
  getDef: (defId: SafeId) => ComponentDef | undefined;
  powerEnabled: boolean;
  inputStates: ReadonlyMap<SafeId, ReadonlyMap<SafeId, number | boolean>>;
  pinDriveStates?: ReadonlyMap<PinAddress, NetLogicLevel>;
  openInstanceIds?: ReadonlySet<SafeId>;
  railsOffInstanceIds?: ReadonlySet<SafeId>;
}

export interface DcSolveResult {
  converged: boolean;
  netVoltages: (number | null)[];
  netFloatingMask: Uint8Array;
  branchCurrentsMa: Map<string, number>;
  ledStates: Map<SafeId, boolean>;
  pinInjectionsMa: Map<PinAddress, number>;
  flowSegments: CurrentFlowSegment[];
  shortedSourceIds: Set<SafeId>;
}

// ---------------------------------------------------------------------------
// Internal branch representations
// ---------------------------------------------------------------------------

const MAX_LED_ITERATIONS = 8;
const FLOW_THRESHOLD_MA = 0.05;
const FLOW_SPEED_MAX_MA = 1000;
const FLOW_SPEED_DENOM = Math.log10(1 + FLOW_SPEED_MAX_MA / FLOW_THRESHOLD_MA);

interface ConductiveBranch {
  netA: number;
  netB: number;
  addressA?: PinAddress;
  addressB?: PinAddress;
  conductanceS: number; // 1 / R
  vSource: number; // V_A - V_B source/drop term (positive injects into A, extracts from B)
  bridges: boolean; // true if this branch connects islands topologically
  edgeId?: string; // present for NetGraphEdge branches
  isLed?: boolean;
  ledInstanceId?: SafeId;
  ledVf?: number;
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function clamp(value: number, min: number, max: number): number {
  if (value < min) return min;
  if (value > max) return max;
  return value;
}

function compareCodeUnits(a: string, b: string): number {
  if (a < b) return -1;
  if (a > b) return 1;
  return 0;
}

function flowDirection(currentMa: number): -1 | 0 | 1 {
  if (currentMa >= FLOW_THRESHOLD_MA) return 1;
  if (currentMa <= -FLOW_THRESHOLD_MA) return -1;
  return 0;
}

function flowNormalizedSpeed(currentMa: number): number {
  const absMa = Math.abs(currentMa);
  if (absMa < FLOW_THRESHOLD_MA) return 0;
  return Math.min(1, Math.log10(1 + absMa / FLOW_THRESHOLD_MA) / FLOW_SPEED_DENOM);
}

function conductorSegmentId(edge: ConductorEdge): string {
  return edge.kind === "WIRE" ? edge.wireId : `${edge.stripId}#${edge.chainIndex}`;
}

function computeNetRoles(
  netBuild: NetBuildResult,
  snapshot: CircuitTopologySnapshot,
  getDef: (defId: SafeId) => ComponentDef | undefined
): CurrentFlowRole[] {
  const roles: CurrentFlowRole[] = new Array(netBuild.nets.length).fill("POWER");
  for (const comp of snapshot.components) {
    const def = getDef(comp.defId);
    if (!def) continue;
    for (const pin of def.pins) {
      if (pin.type === "GPIO" || pin.type === "ANALOG_IN" || pin.type === "SIGNAL_IN") {
        const netIdx = netBuild.netIndexByAddress.get(
          formatPinAddress(comp.instanceId, pin.id)
        );
        if (netIdx !== undefined) {
          roles[netIdx] = "SIGNAL";
        }
      }
    }
  }
  return roles;
}

function findDeviceGndPin(
  compInstanceId: SafeId,
  def: ComponentDef,
  netIndexByAddress: ReadonlyMap<PinAddress, number>
): { netIndex: number; address: PinAddress } | undefined {
  const model = def.model;
  if (model.kind === "MCU") {
    for (const gndId of model.gndPinIds) {
      const address = formatPinAddress(compInstanceId, gndId);
      const netIndex = netIndexByAddress.get(address);
      if (netIndex !== undefined) return { netIndex, address };
    }
    return undefined;
  }
  if (
    model.kind === "ACTUATOR_SERVO" ||
    model.kind === "SENSOR_ULTRASONIC" ||
    model.kind === "ACTUATOR_MOTOR_DRIVER"
  ) {
    const address = formatPinAddress(compInstanceId, model.gndPinId);
    const netIndex = netIndexByAddress.get(address);
    return netIndex !== undefined ? { netIndex, address } : undefined;
  }
  if (model.kind === "SOURCE") {
    const address = formatPinAddress(compInstanceId, model.negPinId);
    const netIndex = netIndexByAddress.get(address);
    return netIndex !== undefined ? { netIndex, address } : undefined;
  }
  for (const pin of def.pins) {
    if (pin.type === "GND") {
      const address = formatPinAddress(compInstanceId, pin.id);
      const netIndex = netIndexByAddress.get(address);
      if (netIndex !== undefined) return { netIndex, address };
    }
  }
  return undefined;
}

/**
 * Solves dense linear system A * x = b using Gaussian elimination with partial
 * pivoting. Returns null only if matrix is identically singular (should not
 * occur with GMIN diagonal stability).
 */
function solveDenseLinearSystem(
  matrix: Float64Array[],
  rhs: Float64Array
): Float64Array | null {
  const n = rhs.length;
  if (n === 0) return new Float64Array(0);

  // Copy so callers retain clean inputs if needed
  const a: Float64Array[] = new Array(n);
  const b = new Float64Array(rhs);
  for (let i = 0; i < n; i++) {
    a[i] = new Float64Array(matrix[i]);
  }

  for (let col = 0; col < n; col++) {
    let pivotRow = col;
    let maxAbs = Math.abs(a[col][col]);
    for (let row = col + 1; row < n; row++) {
      const v = Math.abs(a[row][col]);
      if (v > maxAbs) {
        maxAbs = v;
        pivotRow = row;
      }
    }

    if (maxAbs === 0 || !Number.isFinite(maxAbs)) {
      return null;
    }

    if (pivotRow !== col) {
      const tmpRow = a[col];
      a[col] = a[pivotRow];
      a[pivotRow] = tmpRow;
      const tmpB = b[col];
      b[col] = b[pivotRow];
      b[pivotRow] = tmpB;
    }

    const pivot = a[col][col];
    for (let row = col + 1; row < n; row++) {
      const factor = a[row][col] / pivot;
      if (factor === 0) continue;
      a[row][col] = 0;
      for (let k = col + 1; k < n; k++) {
        a[row][k] -= factor * a[col][k];
      }
      b[row] -= factor * b[col];
    }
  }

  const x = new Float64Array(n);
  for (let row = n - 1; row >= 0; row--) {
    let sum = b[row];
    for (let k = row + 1; k < n; k++) {
      sum -= a[row][k] * x[k];
    }
    x[row] = sum / a[row][row];
  }

  return x;
}

// ---------------------------------------------------------------------------
// Main DC Nodal Solver
// ---------------------------------------------------------------------------

export function solveDcNetwork(input: DcSolveInput): DcSolveResult {
  const {
    netBuild,
    snapshot,
    getDef,
    powerEnabled,
    inputStates,
    pinDriveStates,
    openInstanceIds,
    railsOffInstanceIds,
  } = input;
  const numNets = netBuild.nets.length;

  const netRoles = computeNetRoles(netBuild, snapshot, getDef);

  // Decision 1 (SS 5.6.7): power-off zeroes net states and outputs.
  if (!powerEnabled) {
    const netVoltages: (number | null)[] = new Array(numNets).fill(0);
    const netFloatingMask = new Uint8Array(numNets);
    const branchCurrentsMa = new Map<string, number>();
    const ledStates = new Map<SafeId, boolean>();
    const pinInjectionsMa = new Map<PinAddress, number>();
    const flowSegments: CurrentFlowSegment[] = [];
    const shortedSourceIds = new Set<SafeId>();

    for (const addr of netBuild.netIndexByAddress.keys()) {
      pinInjectionsMa.set(addr, 0);
    }

    for (const ce of netBuild.conductorEdges) {
      flowSegments.push({
        segmentId: conductorSegmentId(ce),
        fromAddress: ce.addressA,
        toAddress: ce.addressB,
        currentMa: 0,
        direction: 0,
        normalizedSpeed: 0,
        role: netRoles[ce.netIndex] ?? "POWER",
      });
    }

    for (const edge of netBuild.edges) {
      branchCurrentsMa.set(edge.edgeId, 0);
      if (edge.role === "LED_FORWARD") {
        ledStates.set(edge.instanceId, false);
      }
      const role: CurrentFlowRole =
        netRoles[edge.netA] === "SIGNAL" || netRoles[edge.netB] === "SIGNAL"
          ? "SIGNAL"
          : "POWER";
      flowSegments.push({
        segmentId: edge.edgeId,
        fromAddress: edge.addressA,
        toAddress: edge.addressB,
        currentMa: 0,
        direction: 0,
        normalizedSpeed: 0,
        role,
      });
    }

    return {
      converged: true,
      netVoltages,
      netFloatingMask,
      branchCurrentsMa,
      ledStates,
      pinInjectionsMa,
      flowSegments,
      shortedSourceIds,
    };
  }

  // 1. Identify reference nets (SS 5.6.3): GND pins, SOURCE.negPinId, MCU.gndPinIds
  const referenceNets = new Set<number>();
  const compDefByInstance = new Map<SafeId, ComponentDef>();

  for (const comp of snapshot.components) {
    const def = getDef(comp.defId);
    if (!def) continue;
    compDefByInstance.set(comp.instanceId, def);

    for (const pin of def.pins) {
      if (pin.type === "GND") {
        const netIdx = netBuild.netIndexByAddress.get(
          formatPinAddress(comp.instanceId, pin.id)
        );
        if (netIdx !== undefined) referenceNets.add(netIdx);
      }
    }

    if (def.model.kind === "SOURCE") {
      const negNet = netBuild.netIndexByAddress.get(
        formatPinAddress(comp.instanceId, def.model.negPinId)
      );
      if (negNet !== undefined) referenceNets.add(negNet);
    } else if (def.model.kind === "MCU") {
      for (const gndId of def.model.gndPinIds) {
        const gndNet = netBuild.netIndexByAddress.get(
          formatPinAddress(comp.instanceId, gndId)
        );
        if (gndNet !== undefined) referenceNets.add(gndNet);
      }
    }
  }

  // 2. Build static & control-dependent branches (excluding LED on/off state)
  const baseBranches: ConductiveBranch[] = [];
  const ledEdges: { edge: NetGraphEdge; vf: number; rdOhm: number }[] = [];
  const ledStates = new Map<SafeId, boolean>();

  for (const edge of netBuild.edges) {
    const def = getDef(edge.defId);
    if (!def) continue;
    const model = def.model;

    if (model.kind !== "BREADBOARD" && openInstanceIds?.has(edge.instanceId)) {
      baseBranches.push({
        netA: edge.netA,
        netB: edge.netB,
        addressA: edge.addressA,
        addressB: edge.addressB,
        conductanceS: GMIN,
        vSource: 0,
        bridges: false,
        edgeId: edge.edgeId,
      });
      if (edge.role === "LED_FORWARD") {
        ledStates.set(edge.instanceId, false);
      }
      continue;
    }

    switch (edge.role) {
      case "TWO_TERMINAL": {
        if (model.kind === "RESISTOR" || model.kind === "GENERIC_PASSIVE") {
          const r = Math.max(model.ohms, MIN_OHM);
          baseBranches.push({
            netA: edge.netA,
            netB: edge.netB,
            addressA: edge.addressA,
            addressB: edge.addressB,
            conductanceS: 1 / r,
            vSource: 0,
            bridges: true,
            edgeId: edge.edgeId,
          });
        }
        break;
      }
      case "SWITCH_CONTACT": {
        if (model.kind === "SWITCH") {
          const pressed = Boolean(inputStates.get(edge.instanceId)?.get("pressed"));
          const closed = pressed !== Boolean(model.normallyClosed);
          if (closed) {
            const r = Math.max(model.contactOhm, MIN_OHM);
            baseBranches.push({
              netA: edge.netA,
              netB: edge.netB,
              addressA: edge.addressA,
              addressB: edge.addressB,
              conductanceS: 1 / r,
              vSource: 0,
              bridges: true,
              edgeId: edge.edgeId,
            });
          } else {
            // Open switch: GMIN only, must NOT bridge islands
            baseBranches.push({
              netA: edge.netA,
              netB: edge.netB,
              addressA: edge.addressA,
              addressB: edge.addressB,
              conductanceS: GMIN,
              vSource: 0,
              bridges: false,
              edgeId: edge.edgeId,
            });
          }
        }
        break;
      }
      case "POT_A_WIPER":
      case "POT_WIPER_B": {
        if (model.kind === "POTENTIOMETER") {
          const rawWiper = inputStates.get(edge.instanceId)?.get("wiper");
          const fraction = clamp(
            typeof rawWiper === "number" && Number.isFinite(rawWiper)
              ? rawWiper
              : 0.5,
            0.001,
            0.999
          );
          const partOhms =
            edge.role === "POT_A_WIPER"
              ? model.totalOhms * fraction
              : model.totalOhms * (1 - fraction);
          const r = Math.max(partOhms, MIN_OHM);
          baseBranches.push({
            netA: edge.netA,
            netB: edge.netB,
            addressA: edge.addressA,
            addressB: edge.addressB,
            conductanceS: 1 / r,
            vSource: 0,
            bridges: true,
            edgeId: edge.edgeId,
          });
        }
        break;
      }
      case "SOURCE": {
        if (model.kind === "SOURCE") {
          // Decision 3: SOURCE.model.internalOhm takes precedence over POWER_OUT.internalOhm
          const r = Math.max(model.internalOhm, MIN_OHM);
          baseBranches.push({
            netA: edge.netA,
            netB: edge.netB,
            addressA: edge.addressA,
            addressB: edge.addressB,
            conductanceS: 1 / r,
            vSource: model.volts,
            bridges: true,
            edgeId: edge.edgeId,
          });
        }
        break;
      }
      case "MOTOR": {
        if (model.kind === "ACTUATOR_DC_MOTOR") {
          const r = Math.max(model.loadOhm, MIN_OHM);
          baseBranches.push({
            netA: edge.netA,
            netB: edge.netB,
            addressA: edge.addressA,
            addressB: edge.addressB,
            conductanceS: 1 / r,
            vSource: 0,
            bridges: true,
            edgeId: edge.edgeId,
          });
        }
        break;
      }
      case "LOAD_VCC_GND": {
        if (
          model.kind === "ACTUATOR_SERVO" ||
          model.kind === "SENSOR_ULTRASONIC"
        ) {
          const r = Math.max(model.loadOhm, MIN_OHM);
          baseBranches.push({
            netA: edge.netA,
            netB: edge.netB,
            addressA: edge.addressA,
            addressB: edge.addressB,
            conductanceS: 1 / r,
            vSource: 0,
            bridges: true,
            edgeId: edge.edgeId,
          });
        }
        break;
      }
      case "LED_FORWARD": {
        if (model.kind === "LED") {
          ledEdges.push({
            edge,
            vf: model.vf,
            rdOhm: Math.max(model.rdOhm, MIN_OHM),
          });
          ledStates.set(edge.instanceId, false);
        }
        break;
      }
    }
  }

  // 3. Deferred MCU rail/GPIO branches and SIGNAL_IN branches from snapshot
  for (const comp of snapshot.components) {
    const def = compDefByInstance.get(comp.instanceId);
    if (!def) continue;
    const gndPin = findDeviceGndPin(
      comp.instanceId,
      def,
      netBuild.netIndexByAddress
    );

    const isOpen =
      def.model.kind !== "BREADBOARD" && Boolean(openInstanceIds?.has(comp.instanceId));

    if (def.model.kind === "MCU" && gndPin !== undefined) {
      const mcu = def.model;
      const isRailsOff = isOpen || Boolean(railsOffInstanceIds?.has(comp.instanceId));
      const railIds = [mcu.supply5vPinId, mcu.supply3v3PinId].filter(
        (id): id is SafeId => id !== undefined
      );

      for (const railId of railIds) {
        const railPin = def.pins.find((p) => p.id === railId);
        const railAddr = formatPinAddress(comp.instanceId, railId);
        const railNet = netBuild.netIndexByAddress.get(railAddr);
        if (railPin && railPin.type === "POWER_OUT" && railNet !== undefined) {
          if (isRailsOff) {
            baseBranches.push({
              netA: railNet,
              netB: gndPin.netIndex,
              addressA: railAddr,
              addressB: gndPin.address,
              conductanceS: GMIN,
              vSource: 0,
              bridges: false,
            });
          } else {
            const r = Math.max(railPin.internalOhm, MIN_OHM);
            baseBranches.push({
              netA: railNet,
              netB: gndPin.netIndex,
              addressA: railAddr,
              addressB: gndPin.address,
              conductanceS: 1 / r,
              vSource: railPin.nominalVoltage,
              bridges: true,
            });
          }
        }
      }

      for (const pin of def.pins) {
        if (pin.type !== "GPIO") continue;
        const addr = formatPinAddress(comp.instanceId, pin.id);
        const pinNet = netBuild.netIndexByAddress.get(addr);
        if (pinNet === undefined) continue;

        if (isOpen) {
          baseBranches.push({
            netA: pinNet,
            netB: gndPin.netIndex,
            addressA: addr,
            addressB: gndPin.address,
            conductanceS: GMIN,
            vSource: 0,
            bridges: false,
          });
          continue;
        }

        const drive = pinDriveStates?.get(addr);
        if (drive === "HIGH") {
          const r = Math.max(pin.internalOhm, MIN_OHM);
          baseBranches.push({
            netA: pinNet,
            netB: gndPin.netIndex,
            addressA: addr,
            addressB: gndPin.address,
            conductanceS: 1 / r,
            vSource: pin.logicHighV,
            bridges: true,
          });
        } else if (drive === "LOW") {
          const r = Math.max(pin.internalOhm, MIN_OHM);
          baseBranches.push({
            netA: pinNet,
            netB: gndPin.netIndex,
            addressA: addr,
            addressB: gndPin.address,
            conductanceS: 1 / r,
            vSource: 0,
            bridges: true,
          });
        } else if (drive === "Z" || drive === "PWM") {
          // Modification B: OUTPUT_PWM treated as Z in 1.4a
          baseBranches.push({
            netA: pinNet,
            netB: gndPin.netIndex,
            addressA: addr,
            addressB: gndPin.address,
            conductanceS: GMIN,
            vSource: 0,
            bridges: false,
          });
        } else if (pin.defaultMode === "INPUT_PULLUP") {
          const r = Math.max(pin.pullupOhm ?? 35000, MIN_OHM);
          baseBranches.push({
            netA: pinNet,
            netB: gndPin.netIndex,
            addressA: addr,
            addressB: gndPin.address,
            conductanceS: 1 / r,
            vSource: pin.logicHighV,
            bridges: true,
          });
        } else {
          // INPUT or unconfigured default: Z (GMIN, non-bridging)
          baseBranches.push({
            netA: pinNet,
            netB: gndPin.netIndex,
            addressA: addr,
            addressB: gndPin.address,
            conductanceS: GMIN,
            vSource: 0,
            bridges: false,
          });
        }
      }
    }

    // SIGNAL_IN pins connect to device GND through inputOhm (default 100000)
    if (gndPin !== undefined) {
      for (const pin of def.pins) {
        if (pin.type !== "SIGNAL_IN") continue;
        const pinAddr = formatPinAddress(comp.instanceId, pin.id);
        const pinNet = netBuild.netIndexByAddress.get(pinAddr);
        if (pinNet !== undefined) {
          if (isOpen) {
            baseBranches.push({
              netA: pinNet,
              netB: gndPin.netIndex,
              addressA: pinAddr,
              addressB: gndPin.address,
              conductanceS: GMIN,
              vSource: 0,
              bridges: false,
            });
          } else {
            const r = Math.max(pin.inputOhm ?? 100000, MIN_OHM);
            baseBranches.push({
              netA: pinNet,
              netB: gndPin.netIndex,
              addressA: pinAddr,
              addressB: gndPin.address,
              conductanceS: 1 / r,
              vSource: 0,
              bridges: true,
            });
          }
        }
      }
    }
  }

  // 4. Solve loop (piecewise-linear LED iteration, capped at 8 iterations)
  let netVoltages: (number | null)[] = new Array(numNets).fill(null);
  const netFloatingMask = new Uint8Array(numNets);
  let lastIslandOfNet = new Int32Array(numNets).fill(-1);
  let converged = false;

  const solveOnce = (allBranches: ConductiveBranch[]): void => {
    netVoltages = new Array(numNets).fill(null);
    netFloatingMask.fill(0);

    // Build topological adjacency over bridging branches only
    const adj: number[][] = Array.from({ length: numNets }, () => []);
    for (const br of allBranches) {
      if (!br.bridges || br.netA === br.netB) continue;
      adj[br.netA].push(br.netB);
      adj[br.netB].push(br.netA);
    }

    // Partition into connected islands via BFS
    const visited = new Uint8Array(numNets);
    const islandOfNet = new Int32Array(numNets).fill(-1);
    lastIslandOfNet = islandOfNet;
    const islands: number[][] = [];

    for (let start = 0; start < numNets; start++) {
      if (visited[start]) continue;
      const islandId = islands.length;
      const queue: number[] = [start];
      visited[start] = 1;
      islandOfNet[start] = islandId;
      const islandNets: number[] = [];

      for (let head = 0; head < queue.length; head++) {
        const u = queue[head];
        islandNets.push(u);
        for (const v of adj[u]) {
          if (!visited[v]) {
            visited[v] = 1;
            islandOfNet[v] = islandId;
            queue.push(v);
          }
        }
      }
      islands.push(islandNets);
    }

    // Pre-group branches by island (skipping cross-island non-bridging GMIN branches)
    const branchesByIsland: ConductiveBranch[][] = Array.from(
      { length: islands.length },
      () => []
    );
    for (const br of allBranches) {
      const iA = islandOfNet[br.netA];
      const iB = islandOfNet[br.netB];
      if (iA === iB) {
        branchesByIsland[iA].push(br);
      }
    }

    for (let islandId = 0; islandId < islands.length; islandId++) {
      const islandNets = islands[islandId];

      // Pick lowest netIndex among reference nets in this island
      let refNet: number | null = null;
      for (const n of islandNets) {
        if (referenceNets.has(n)) {
          if (refNet === null || n < refNet) {
            refNet = n;
          }
        }
      }

      if (refNet === null) {
        for (const n of islandNets) {
          netVoltages[n] = null;
          netFloatingMask[n] = 1;
        }
        continue;
      }

      netVoltages[refNet] = 0;
      const unknownNets = islandNets.filter((n) => n !== refNet);
      const m = unknownNets.length;
      if (m === 0) continue;

      const localIndex = new Map<number, number>();
      for (let i = 0; i < m; i++) {
        localIndex.set(unknownNets[i], i);
      }

      const gMatrix: Float64Array[] = Array.from(
        { length: m },
        () => new Float64Array(m)
      );
      const rhs = new Float64Array(m);

      // GMIN on diagonal for numerical stability
      for (let i = 0; i < m; i++) {
        gMatrix[i][i] = GMIN;
      }

      for (const br of branchesByIsland[islandId]) {
        if (br.netA === br.netB) continue;
        const idxA = localIndex.get(br.netA);
        const idxB = localIndex.get(br.netB);
        const g = br.conductanceS;
        const iNorton = g * br.vSource;

        if (idxA !== undefined) {
          gMatrix[idxA][idxA] += g;
          rhs[idxA] += iNorton;
        }
        if (idxB !== undefined) {
          gMatrix[idxB][idxB] += g;
          rhs[idxB] -= iNorton;
        }
        if (idxA !== undefined && idxB !== undefined) {
          gMatrix[idxA][idxB] -= g;
          gMatrix[idxB][idxA] -= g;
        }
      }

      const sol = solveDenseLinearSystem(gMatrix, rhs);
      if (sol === null) {
        for (const n of islandNets) {
          netVoltages[n] = null;
          netFloatingMask[n] = 1;
        }
        continue;
      }

      for (let i = 0; i < m; i++) {
        const v = sol[i];
        netVoltages[unknownNets[i]] = Number.isFinite(v) ? v : 0;
      }
    }
  };

  const buildActiveBranches = (): ConductiveBranch[] => {
    const branches = baseBranches.slice();
    for (const led of ledEdges) {
      const isOn = ledStates.get(led.edge.instanceId) ?? false;
      if (isOn) {
        branches.push({
          netA: led.edge.netA,
          netB: led.edge.netB,
          addressA: led.edge.addressA,
          addressB: led.edge.addressB,
          conductanceS: 1 / led.rdOhm,
          vSource: led.vf,
          bridges: true,
          edgeId: led.edge.edgeId,
          isLed: true,
          ledInstanceId: led.edge.instanceId,
          ledVf: led.vf,
        });
      } else {
        branches.push({
          netA: led.edge.netA,
          netB: led.edge.netB,
          addressA: led.edge.addressA,
          addressB: led.edge.addressB,
          conductanceS: GMIN,
          vSource: 0,
          bridges: false,
          edgeId: led.edge.edgeId,
          isLed: true,
          ledInstanceId: led.edge.instanceId,
          ledVf: led.vf,
        });
      }
    }
    return branches;
  };

  let activeBranches = buildActiveBranches();
  for (let iter = 0; iter < MAX_LED_ITERATIONS; iter++) {
    activeBranches = buildActiveBranches();
    solveOnce(activeBranches);

    let changed = false;
    for (const led of ledEdges) {
      const vA = netVoltages[led.edge.netA];
      const vB = netVoltages[led.edge.netB];
      const wasOn = ledStates.get(led.edge.instanceId) ?? false;

      if (vA === null || vB === null) {
        if (wasOn) {
          ledStates.set(led.edge.instanceId, false);
          changed = true;
        }
        continue;
      }

      if (!wasOn) {
        if (vA - vB > led.vf) {
          ledStates.set(led.edge.instanceId, true);
          changed = true;
        }
      } else {
        const iLedA = (vA - vB - led.vf) / led.rdOhm;
        if (iLedA <= 0) {
          ledStates.set(led.edge.instanceId, false);
          changed = true;
        }
      }
    }

    if (!changed) {
      converged = true;
      break;
    }
  }

  // 5. Compute signed branch currents (mA, positive from netA -> netB)
  //    and per-pin injections (mA, -iMa at addressA, +iMa at addressB)
  const branchCurrentsMa = new Map<string, number>();
  const pinInjectionsMa = new Map<PinAddress, number>();
  for (const addr of netBuild.netIndexByAddress.keys()) {
    pinInjectionsMa.set(addr, 0);
  }

  for (const br of activeBranches) {
    const vA = netVoltages[br.netA];
    const vB = netVoltages[br.netB];
    const sameIsland =
      vA !== null &&
      vB !== null &&
      br.netA !== br.netB &&
      lastIslandOfNet[br.netA] === lastIslandOfNet[br.netB];

    let iMa = 0;
    if (sameIsland) {
      const iAmps = br.conductanceS * (vA - vB) - br.conductanceS * br.vSource;
      iMa = Number.isFinite(iAmps) ? iAmps * 1000 : 0;
    }

    if (br.edgeId) {
      branchCurrentsMa.set(br.edgeId, iMa);
    }
    if (br.addressA && br.addressB && iMa !== 0) {
      pinInjectionsMa.set(
        br.addressA,
        (pinInjectionsMa.get(br.addressA) ?? 0) - iMa
      );
      pinInjectionsMa.set(
        br.addressB,
        (pinInjectionsMa.get(br.addressB) ?? 0) + iMa
      );
    }
  }

  // 6. Map breadboard-mounted pin addresses -> hole addresses for conductor distribution
  const compById = new Map<SafeId, PlacedComponent>();
  for (const comp of snapshot.components) {
    compById.set(comp.instanceId, comp);
  }
  const mountedPinToHole = new Map<PinAddress, PinAddress>();
  for (const comp of snapshot.components) {
    if (comp.placement.kind !== "BREADBOARD") continue;
    const def = compDefByInstance.get(comp.instanceId);
    const board = compById.get(comp.placement.boardId);
    const boardDef = board ? getDef(board.defId) : undefined;
    if (!def || !boardDef || boardDef.model.kind !== "BREADBOARD") continue;

    const mountRes = mountedPinAddresses(
      boardDef.model.grid,
      comp.placement.boardId,
      def.pins,
      comp.placement.anchorHole,
      comp.placement.quarterTurns
    );
    if (mountRes.ok) {
      for (const pin of def.pins) {
        const holeAddr = mountRes.addresses[pin.id];
        if (holeAddr) {
          mountedPinToHole.set(formatPinAddress(comp.instanceId, pin.id), holeAddr);
        }
      }
    }
  }

  // 7. Conductor-graph BFS spanning forest per net (SS 5.6.1)
  const conductorEdgesByNet = new Map<number, ConductorEdge[]>();
  for (const ce of netBuild.conductorEdges) {
    let list = conductorEdgesByNet.get(ce.netIndex);
    if (!list) {
      list = [];
      conductorEdgesByNet.set(ce.netIndex, list);
    }
    list.push(ce);
  }

  const conductorCurrentMaById = new Map<string, number>();
  for (const [netIndex, netEdges] of conductorEdgesByNet.entries()) {
    const conductorNodes = new Set<PinAddress>();
    const adj = new Map<PinAddress, ConductorEdge[]>();
    for (const ce of netEdges) {
      conductorNodes.add(ce.addressA);
      conductorNodes.add(ce.addressB);
      let listA = adj.get(ce.addressA);
      if (!listA) {
        listA = [];
        adj.set(ce.addressA, listA);
      }
      listA.push(ce);
      if (ce.addressA !== ce.addressB) {
        let listB = adj.get(ce.addressB);
        if (!listB) {
          listB = [];
          adj.set(ce.addressB, listB);
        }
        listB.push(ce);
      }
    }

    // Seed node injections; redirect mounted pin -> hole when pin is not a conductor node
    const nodeInj = new Map<PinAddress, number>();
    const netDesc = netBuild.nets[netIndex];
    if (netDesc) {
      for (const addr of netDesc.pinAddresses) {
        const inj = pinInjectionsMa.get(addr) ?? 0;
        if (inj === 0) continue;
        if (conductorNodes.has(addr)) {
          nodeInj.set(addr, (nodeInj.get(addr) ?? 0) + inj);
        } else {
          const holeAddr = mountedPinToHole.get(addr);
          if (holeAddr && conductorNodes.has(holeAddr)) {
            nodeInj.set(holeAddr, (nodeInj.get(holeAddr) ?? 0) + inj);
          }
        }
      }
    }

    const sortedNodes = Array.from(conductorNodes).sort(compareCodeUnits);
    const visited = new Set<PinAddress>();

    for (const root of sortedNodes) {
      if (visited.has(root)) continue;
      visited.add(root);

      const bfsOrder: PinAddress[] = [root];
      const parentOf = new Map<PinAddress, PinAddress>();
      const parentEdgeOf = new Map<PinAddress, ConductorEdge>();

      for (let head = 0; head < bfsOrder.length; head++) {
        const u = bfsOrder[head];
        const incident = adj.get(u);
        if (!incident) continue;
        // netBuild.conductorEdges is already sorted by WIRE < STRIP, wireId, stripId, chainIndex
        for (const ce of incident) {
          const v = ce.addressA === u ? ce.addressB : ce.addressA;
          if (!visited.has(v)) {
            visited.add(v);
            parentOf.set(v, u);
            parentEdgeOf.set(v, ce);
            bfsOrder.push(v);
          }
        }
      }

      const subtreeSum = new Map<PinAddress, number>();
      for (const node of bfsOrder) {
        subtreeSum.set(node, nodeInj.get(node) ?? 0);
      }

      // Bottom-up accumulation; root residual is left at root without redistribution
      for (let i = bfsOrder.length - 1; i >= 1; i--) {
        const u = bfsOrder[i];
        const p = parentOf.get(u)!;
        const ce = parentEdgeOf.get(u)!;
        const sumU = subtreeSum.get(u) ?? 0;
        subtreeSum.set(p, (subtreeSum.get(p) ?? 0) + sumU);
        const signedMa = ce.addressA === u ? sumU : -sumU;
        conductorCurrentMaById.set(ce.edgeId, Number.isFinite(signedMa) ? signedMa : 0);
      }
    }
  }

  const flowSegments: CurrentFlowSegment[] = [];
  for (const ce of netBuild.conductorEdges) {
    const currentMa = conductorCurrentMaById.get(ce.edgeId) ?? 0;
    flowSegments.push({
      segmentId: conductorSegmentId(ce),
      fromAddress: ce.addressA,
      toAddress: ce.addressB,
      currentMa,
      direction: flowDirection(currentMa),
      normalizedSpeed: flowNormalizedSpeed(currentMa),
      role: netRoles[ce.netIndex] ?? "POWER",
    });
  }

  for (const edge of netBuild.edges) {
    const currentMa = branchCurrentsMa.get(edge.edgeId) ?? 0;
    const role: CurrentFlowRole =
      netRoles[edge.netA] === "SIGNAL" || netRoles[edge.netB] === "SIGNAL"
        ? "SIGNAL"
        : "POWER";
    flowSegments.push({
      segmentId: edge.edgeId,
      fromAddress: edge.addressA,
      toAddress: edge.addressB,
      currentMa,
      direction: flowDirection(currentMa),
      normalizedSpeed: flowNormalizedSpeed(currentMa),
      role,
    });
  }

  // 8. Short classification (active SOURCE only; MCU rails deferred to Task 1.5a)
  const shortedSourceIds = new Set<SafeId>();
  for (const edge of netBuild.edges) {
    if (edge.role !== "SOURCE") continue;
    if (openInstanceIds?.has(edge.instanceId)) continue;
    const def = getDef(edge.defId);
    if (!def || def.model.kind !== "SOURCE") continue;
    const vA = netVoltages[edge.netA];
    const vB = netVoltages[edge.netB];
    if (vA === null || vB === null || edge.netA === edge.netB) continue;

    const iSourceMa = -(branchCurrentsMa.get(edge.edgeId) ?? 0);
    if (iSourceMa > def.model.maxMa) {
      const vTerminal = vA - vB;
      const rEqOhm = vTerminal / (iSourceMa / 1000);
      if (rEqOhm <= SHORT_OHM) {
        shortedSourceIds.add(edge.instanceId);
      }
    }
  }

  return {
    converged,
    netVoltages,
    netFloatingMask,
    branchCurrentsMa,
    ledStates,
    pinInjectionsMa,
    flowSegments,
    shortedSourceIds,
  };
}
