// ---------------------------------------------------------------------------
// src/simulation/faultValidator.ts -- Pure Circuit Fault Validator
//
// Evaluates electrical faults, precedence masking, I^2*t thermal accumulation,
// 0.2 s simulated-time flash timers, and latch states without hidden module state.
//
// Pure module: zero React, Three.js, store, or worker imports.
// Plain ASCII only in all comments and strings.
// ---------------------------------------------------------------------------

import {
  DEFAULT_I2T_FACTOR_S,
  DEFAULT_I2T_LIMIT_A2S,
  FAULT_ORDER,
  FAULT_PRECEDENCE_LEVEL,
  MIN_OHM,
  SHORT_OHM,
  type CircuitFault,
  type CircuitFaultKind,
  type CircuitTopologySnapshot,
  type ComponentDef,
  type NetLogicLevel,
  type PinAddress,
  type PinDefinition,
  type PlacedComponent,
  type SafeId,
} from "../types/circuit";
import { formatPinAddress } from "../utils/breadboardGrid";
import type { DcSolveResult } from "./dcNodalSolver";
import type { NetBuildResult } from "./unionFindNetlist";

// ---------------------------------------------------------------------------
// Exported types
// ---------------------------------------------------------------------------

export type InstanceFaultState = "OK" | "FLASHING" | "OVERLOADED" | "BURNT";

export interface ValidateInput {
  solveResult: DcSolveResult;
  netBuild: NetBuildResult;
  snapshot: CircuitTopologySnapshot;
  getDef: (defId: SafeId) => ComponentDef | undefined;
  powerEnabled: boolean;
  dtSec: number;
  pinDriveStates?: ReadonlyMap<PinAddress, NetLogicLevel>;
  activeProgramPinAddresses?: ReadonlySet<PinAddress>;
  burntInstanceIds: ReadonlySet<SafeId>;
  latchedOverloadIds: ReadonlySet<SafeId>;
  damagedPinAddresses: ReadonlySet<PinAddress>;
  i2tAccumulatorsA2s: ReadonlyMap<string, number>;
  flashTimersSec: ReadonlyMap<SafeId, number>;
}

export interface ValidateResult {
  faults: CircuitFault[];
  burntInstanceIds: Set<SafeId>;
  latchedOverloadIds: Set<SafeId>;
  damagedPinAddresses: Set<PinAddress>;
  i2tAccumulatorsA2s: Map<string, number>;
  flashTimersSec: Map<SafeId, number>;
  instanceStates: Map<SafeId, InstanceFaultState>;
  noCommonGroundPinAddresses: Set<PinAddress>;
}

export interface DeriveSolveMasksInput {
  snapshot: CircuitTopologySnapshot;
  getDef: (defId: SafeId) => ComponentDef | undefined;
  burntInstanceIds: ReadonlySet<SafeId>;
  latchedOverloadIds: ReadonlySet<SafeId>;
  damagedPinAddresses: ReadonlySet<PinAddress>;
  pinDriveStates?: ReadonlyMap<PinAddress, NetLogicLevel>;
}

export interface DeriveSolveMasksResult {
  openInstanceIds: Set<SafeId>;
  railsOffInstanceIds: Set<SafeId>;
  pinDriveStates: Map<PinAddress, NetLogicLevel>;
}

/**
 * Purely derives solver open/rails-off masks and effective pin drive states
 * from fault latch sets without mutating any caller-owned inputs.
 */
export function deriveSolveMasks(input: DeriveSolveMasksInput): DeriveSolveMasksResult {
  const {
    snapshot,
    getDef,
    burntInstanceIds,
    latchedOverloadIds,
    damagedPinAddresses,
    pinDriveStates,
  } = input;

  const openInstanceIds = new Set<SafeId>();
  const railsOffInstanceIds = new Set<SafeId>();
  const nextPinDriveStates = new Map<PinAddress, NetLogicLevel>(pinDriveStates);

  for (const comp of snapshot.components) {
    const def = getDef(comp.defId);
    if (!def) continue;

    if (burntInstanceIds.has(comp.instanceId)) {
      if (def.model.kind !== "BREADBOARD") {
        openInstanceIds.add(comp.instanceId);
      }
      continue;
    }

    if (latchedOverloadIds.has(comp.instanceId)) {
      if (def.model.kind === "SOURCE") {
        openInstanceIds.add(comp.instanceId);
      } else if (def.model.kind === "MCU") {
        railsOffInstanceIds.add(comp.instanceId);
      }
    }
  }

  for (const pinAddr of damagedPinAddresses) {
    nextPinDriveStates.set(pinAddr, "Z");
  }

  return {
    openInstanceIds,
    railsOffInstanceIds,
    pinDriveStates: nextPinDriveStates,
  };
}

// ---------------------------------------------------------------------------
// Constants (from ARCHITECTURE SS 5.2, SS 5.6.5)
// ---------------------------------------------------------------------------

const FLASH_DURATION_SEC = 0.2;
const REVERSE_POLARITY_V = -0.3;
const TIMER_EPSILON_SEC = 1e-9;

const FAULT_ORDER_INDEX = new Map<CircuitFaultKind, number>(
  FAULT_ORDER.map((kind, index) => [kind, index])
);

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function compareCodeUnits(a: string, b: string): number {
  if (a < b) return -1;
  if (a > b) return 1;
  return 0;
}

function uniqueSorted(items: Iterable<string>): string[] {
  return Array.from(new Set(items)).sort(compareCodeUnits);
}

function makeFaultId(
  kind: CircuitFaultKind,
  netId: string | undefined,
  affectedInstanceIds: string[],
  affectedPinAddresses: string[]
): string {
  return `${kind}:${netId ?? "none"}:${affectedInstanceIds.join(",")}:${affectedPinAddresses.join(",")}`;
}

function buildFault(params: {
  kind: CircuitFaultKind;
  severity: "ERROR" | "WARN";
  netId?: string;
  affectedInstanceIds: string[];
  affectedPinAddresses: string[];
  message: string;
  remediation: string;
}): CircuitFault {
  const instIds = uniqueSorted(params.affectedInstanceIds);
  const pinAddrs = uniqueSorted(params.affectedPinAddresses);
  return {
    id: makeFaultId(params.kind, params.netId, instIds, pinAddrs),
    kind: params.kind,
    severity: params.severity,
    ...(params.netId !== undefined ? { netId: params.netId } : {}),
    affectedInstanceIds: instIds,
    affectedPinAddresses: pinAddrs,
    message: params.message,
    remediation: params.remediation,
  };
}

function findDeviceGndNet(
  instanceId: SafeId,
  def: ComponentDef,
  netIndexByAddress: ReadonlyMap<PinAddress, number>
): number | undefined {
  const model = def.model;
  if (model.kind === "MCU") {
    for (const gndId of model.gndPinIds) {
      const idx = netIndexByAddress.get(formatPinAddress(instanceId, gndId));
      if (idx !== undefined) return idx;
    }
    return undefined;
  }
  if (model.kind === "SOURCE") {
    return netIndexByAddress.get(formatPinAddress(instanceId, model.negPinId));
  }
  if (
    model.kind === "ACTUATOR_SERVO" ||
    model.kind === "SENSOR_ULTRASONIC" ||
    model.kind === "ACTUATOR_MOTOR_DRIVER"
  ) {
    return netIndexByAddress.get(formatPinAddress(instanceId, model.gndPinId));
  }
  for (const pin of def.pins) {
    if (pin.type === "GND") {
      const idx = netIndexByAddress.get(formatPinAddress(instanceId, pin.id));
      if (idx !== undefined) return idx;
    }
  }
  return undefined;
}

export function pinI2tLimitA2s(maxCurrentMa: number | undefined, explicitLimit?: number): number {
  if (explicitLimit !== undefined) return explicitLimit;
  if (maxCurrentMa !== undefined && maxCurrentMa > 0) {
    const imaxA = maxCurrentMa / 1000;
    return DEFAULT_I2T_FACTOR_S * imaxA * imaxA;
  }
  return DEFAULT_I2T_LIMIT_A2S;
}

function computeInstanceStates(
  snapshot: CircuitTopologySnapshot,
  burntInstanceIds: ReadonlySet<SafeId>,
  latchedOverloadIds: ReadonlySet<SafeId>,
  damagedPinAddresses: ReadonlySet<PinAddress>,
  flashTimersSec: ReadonlyMap<SafeId, number>,
  getDef: (defId: SafeId) => ComponentDef | undefined
): Map<SafeId, InstanceFaultState> {
  const damagedInstances = new Set<SafeId>();
  for (const comp of snapshot.components) {
    const def = getDef(comp.defId);
    if (!def) continue;
    for (const pin of def.pins) {
      if (damagedPinAddresses.has(formatPinAddress(comp.instanceId, pin.id))) {
        damagedInstances.add(comp.instanceId);
        break;
      }
    }
  }

  const states = new Map<SafeId, InstanceFaultState>();
  for (const comp of snapshot.components) {
    const id = comp.instanceId;
    if (burntInstanceIds.has(id)) {
      states.set(id, "BURNT");
    } else if (flashTimersSec.has(id)) {
      states.set(id, "FLASHING");
    } else if (latchedOverloadIds.has(id) || damagedInstances.has(id)) {
      states.set(id, "OVERLOADED");
    } else {
      states.set(id, "OK");
    }
  }
  return states;
}

function isTrippedSourceOrMcu(
  instanceId: SafeId,
  def: ComponentDef,
  latchedOverloadIds: ReadonlySet<SafeId>
): boolean {
  return (
    latchedOverloadIds.has(instanceId) &&
    (def.model.kind === "SOURCE" || def.model.kind === "MCU")
  );
}

// ---------------------------------------------------------------------------
// Candidate fault wrapper for post-masking side effects
// ---------------------------------------------------------------------------

interface CandidateFault {
  fault: CircuitFault;
  suppressesOthers?: boolean;
  latchOverloadInstanceId?: SafeId;
  burnImmediateInstanceId?: SafeId;
  noCommonGroundPin?: PinAddress;
  overcurrentLedId?: SafeId;
  overcurrentPin?: { instanceId: SafeId; pinAddr: PinAddress };
}

function maskAndSortCandidates(candidates: CandidateFault[]): CandidateFault[] {
  const kept: CandidateFault[] = [];
  for (let i = 0; i < candidates.length; i++) {
    const cand = candidates[i];
    const candLevel = FAULT_PRECEDENCE_LEVEL[cand.fault.kind];
    let suppressed = false;

    for (let j = 0; j < candidates.length; j++) {
      if (i === j) continue;
      const other = candidates[j];
      if (other.suppressesOthers === false) continue;
      const otherLevel = FAULT_PRECEDENCE_LEVEL[other.fault.kind];
      if (otherLevel >= candLevel) continue;

      const sharesNet =
        other.fault.netId !== undefined &&
        cand.fault.netId !== undefined &&
        other.fault.netId === cand.fault.netId;
      const sharesInstance = other.fault.affectedInstanceIds.some((id) =>
        cand.fault.affectedInstanceIds.includes(id)
      );

      if (sharesNet || sharesInstance) {
        suppressed = true;
        break;
      }
    }

    if (!suppressed) {
      kept.push(cand);
    }
  }

  kept.sort((a, b) => {
    const levelDiff =
      FAULT_PRECEDENCE_LEVEL[a.fault.kind] - FAULT_PRECEDENCE_LEVEL[b.fault.kind];
    if (levelDiff !== 0) return levelDiff;

    const orderDiff =
      (FAULT_ORDER_INDEX.get(a.fault.kind) ?? 0) -
      (FAULT_ORDER_INDEX.get(b.fault.kind) ?? 0);
    if (orderDiff !== 0) return orderDiff;

    const instDiff = compareCodeUnits(
      a.fault.affectedInstanceIds[0] ?? "",
      b.fault.affectedInstanceIds[0] ?? ""
    );
    if (instDiff !== 0) return instDiff;

    return compareCodeUnits(
      a.fault.affectedPinAddresses[0] ?? "",
      b.fault.affectedPinAddresses[0] ?? ""
    );
  });

  return kept;
}

// ---------------------------------------------------------------------------
// Main validator
// ---------------------------------------------------------------------------

export function validate(input: ValidateInput): ValidateResult {
  const {
    solveResult,
    netBuild,
    snapshot,
    getDef,
    powerEnabled,
    dtSec,
    pinDriveStates,
    activeProgramPinAddresses,
    burntInstanceIds,
    latchedOverloadIds,
    damagedPinAddresses,
    i2tAccumulatorsA2s,
    flashTimersSec,
  } = input;

  const nextBurnt = new Set<SafeId>(burntInstanceIds);
  const nextLatchedOverload = new Set<SafeId>(latchedOverloadIds);
  const nextDamagedPins = new Set<PinAddress>(damagedPinAddresses);
  const nextI2t = new Map<string, number>(i2tAccumulatorsA2s);
  const nextFlashTimers = new Map<SafeId, number>(flashTimersSec);
  const noCommonGroundPinAddresses = new Set<PinAddress>();

  if (!powerEnabled) {
    return {
      faults: [],
      burntInstanceIds: nextBurnt,
      latchedOverloadIds: nextLatchedOverload,
      damagedPinAddresses: nextDamagedPins,
      i2tAccumulatorsA2s: nextI2t,
      flashTimersSec: nextFlashTimers,
      instanceStates: computeInstanceStates(
        snapshot,
        nextBurnt,
        nextLatchedOverload,
        nextDamagedPins,
        nextFlashTimers,
        getDef
      ),
      noCommonGroundPinAddresses,
    };
  }

  const defByInstance = new Map<SafeId, ComponentDef>();
  const compByInstance = new Map<SafeId, PlacedComponent>();

  for (const comp of snapshot.components) {
    compByInstance.set(comp.instanceId, comp);
    const def = getDef(comp.defId);
    if (!def) continue;
    defByInstance.set(comp.instanceId, def);
  }

  const candidates: CandidateFault[] = [];
  const deadShortEmittedInstances = new Set<SafeId>();

  // 1. RAIL_CONTENTION (strict inequality on nominal voltages; checked early for Decision 1)
  const railContentionNets = new Set<number>();
  const railsByNet = new Map<
    number,
    { instanceId: SafeId; pinAddr: PinAddress; nominalV: number }[]
  >();

  for (const comp of snapshot.components) {
    const def = defByInstance.get(comp.instanceId);
    if (!def || nextBurnt.has(comp.instanceId)) continue;
    if (isTrippedSourceOrMcu(comp.instanceId, def, latchedOverloadIds)) continue;

    for (const pin of def.pins) {
      if (pin.type !== "POWER_OUT") continue;
      const addr = formatPinAddress(comp.instanceId, pin.id);
      const netIdx = netBuild.netIndexByAddress.get(addr);
      if (netIdx === undefined) continue;
      const list = railsByNet.get(netIdx) ?? [];
      list.push({ instanceId: comp.instanceId, pinAddr: addr, nominalV: pin.nominalVoltage });
      railsByNet.set(netIdx, list);
    }
  }

  for (const [netIdx, entries] of railsByNet.entries()) {
    if (entries.length < 2) continue;
    const distinctVoltages = new Set<number>(entries.map((e) => e.nominalV));
    if (distinctVoltages.size >= 2) {
      railContentionNets.add(netIdx);
      const netId = netBuild.nets[netIdx]?.netId;
      candidates.push({
        fault: buildFault({
          kind: "RAIL_CONTENTION",
          severity: "ERROR",
          netId,
          affectedInstanceIds: entries.map((e) => e.instanceId),
          affectedPinAddresses: entries.map((e) => e.pinAddr),
          message: `Multiple unequal power rails connected on ${netId ?? "net"}`,
          remediation: "Separate conflicting power rails onto different nets.",
        }),
      });
    }
  }

  // 2. DEAD_SHORT: DSU pre-check (runs regardless of openInstanceIds, source's own return only)
  for (const comp of snapshot.components) {
    const def = defByInstance.get(comp.instanceId);
    if (!def || nextBurnt.has(comp.instanceId)) continue;

    if (def.model.kind === "SOURCE") {
      const posAddr = formatPinAddress(comp.instanceId, def.model.posPinId);
      const negAddr = formatPinAddress(comp.instanceId, def.model.negPinId);
      const posNet = netBuild.netIndexByAddress.get(posAddr);
      const negNet = netBuild.netIndexByAddress.get(negAddr);
      if (posNet !== undefined && negNet !== undefined && posNet === negNet) {
        const netId = netBuild.nets[posNet]?.netId;
        deadShortEmittedInstances.add(comp.instanceId);
        candidates.push({
          fault: buildFault({
            kind: "DEAD_SHORT",
            severity: "ERROR",
            netId,
            affectedInstanceIds: [comp.instanceId],
            affectedPinAddresses: [posAddr, negAddr],
            message: `Zero-resistance short from ${posAddr} to ground`,
            remediation: "Remove the direct short between supply positive and ground.",
          }),
          latchOverloadInstanceId: comp.instanceId,
        });
      }
    } else if (def.model.kind === "MCU") {
      const mcuGndNets = new Set<number>();
      for (const gndId of def.model.gndPinIds) {
        const gndNet = netIndexOrUndefined(netBuild.netIndexByAddress, comp.instanceId, gndId);
        if (gndNet !== undefined) mcuGndNets.add(gndNet);
      }
      const railIds = [def.model.supply5vPinId, def.model.supply3v3PinId].filter(
        (id): id is SafeId => id !== undefined
      );
      for (const railId of railIds) {
        const railAddr = formatPinAddress(comp.instanceId, railId);
        const railNet = netBuild.netIndexByAddress.get(railAddr);
        if (railNet !== undefined && mcuGndNets.has(railNet)) {
          const netId = netBuild.nets[railNet]?.netId;
          deadShortEmittedInstances.add(comp.instanceId);
          candidates.push({
            fault: buildFault({
              kind: "DEAD_SHORT",
              severity: "ERROR",
              netId,
              affectedInstanceIds: [comp.instanceId],
              affectedPinAddresses: [railAddr],
              message: `Zero-resistance short from ${railAddr} to ground`,
              remediation: "Remove the direct short between the MCU rail and ground.",
            }),
            suppressesOthers: !latchedOverloadIds.has(comp.instanceId),
            latchOverloadInstanceId: comp.instanceId,
          });
        }
      }
    }
  }

  // 3. DEAD_SHORT: Post-solve check (SOURCE + MCU rails), excluding RAIL_CONTENTION nets
  for (const instId of solveResult.shortedSourceIds) {
    if (deadShortEmittedInstances.has(instId) || nextBurnt.has(instId)) continue;
    const def = defByInstance.get(instId);
    if (!def || def.model.kind !== "SOURCE") continue;
    const posAddr = formatPinAddress(instId, def.model.posPinId);
    const posNet = netBuild.netIndexByAddress.get(posAddr);
    if (posNet === undefined || railContentionNets.has(posNet)) continue;
    const netId = netBuild.nets[posNet]?.netId;
    deadShortEmittedInstances.add(instId);
    candidates.push({
      fault: buildFault({
        kind: "DEAD_SHORT",
        severity: "ERROR",
        netId,
        affectedInstanceIds: [instId],
        affectedPinAddresses: [posAddr],
        message: `Dead short detected on source ${instId} (R_eq <= ${SHORT_OHM} ohm)`,
        remediation: "Add current-limiting resistance or remove the short circuit.",
      }),
      latchOverloadInstanceId: instId,
    });
  }

  for (const comp of snapshot.components) {
    const def = defByInstance.get(comp.instanceId);
    if (!def || def.model.kind !== "MCU") continue;
    if (nextBurnt.has(comp.instanceId) || deadShortEmittedInstances.has(comp.instanceId)) {
      continue;
    }
    const gndNet = findDeviceGndNet(comp.instanceId, def, netBuild.netIndexByAddress);
    if (gndNet === undefined) continue;
    const vGnd = solveResult.netVoltages[gndNet];
    if (vGnd === null) continue;

    const railIds = [def.model.supply5vPinId, def.model.supply3v3PinId].filter(
      (id): id is SafeId => id !== undefined
    );
    for (const railId of railIds) {
      const railPin = def.pins.find((p) => p.id === railId);
      if (!railPin || railPin.type !== "POWER_OUT") continue;
      const railAddr = formatPinAddress(comp.instanceId, railId);
      const railNet = netBuild.netIndexByAddress.get(railAddr);
      if (railNet === undefined || railContentionNets.has(railNet)) continue;
      const vRail = solveResult.netVoltages[railNet];
      if (vRail === null) continue;

      const iSourceMa = solveResult.pinInjectionsMa.get(railAddr) ?? 0;
      if (iSourceMa > railPin.maxCurrentMa) {
        const vTerminal = vRail - vGnd;
        const rEqOhm = vTerminal / (iSourceMa / 1000);
        if (rEqOhm <= SHORT_OHM) {
          const netId = netBuild.nets[railNet]?.netId;
          deadShortEmittedInstances.add(comp.instanceId);
          candidates.push({
            fault: buildFault({
              kind: "DEAD_SHORT",
              severity: "ERROR",
              netId,
              affectedInstanceIds: [comp.instanceId],
              affectedPinAddresses: [railAddr],
              message: `Dead short detected on MCU rail ${railAddr} (R_eq <= ${SHORT_OHM} ohm)`,
              remediation: "Remove the low-resistance short on the MCU power rail.",
            }),
            latchOverloadInstanceId: comp.instanceId,
          });
        }
      }
    }
  }

  // 4. Re-emit DEAD_SHORT for instances already in latchedOverloadIds
  for (const instId of latchedOverloadIds) {
    if (deadShortEmittedInstances.has(instId) || nextBurnt.has(instId)) continue;
    const def = defByInstance.get(instId);
    if (!def) continue;
    if (def.model.kind === "SOURCE") {
      const posAddr = formatPinAddress(instId, def.model.posPinId);
      const posNet = netBuild.netIndexByAddress.get(posAddr);
      const netId = posNet !== undefined ? netBuild.nets[posNet]?.netId : undefined;
      deadShortEmittedInstances.add(instId);
      candidates.push({
        fault: buildFault({
          kind: "DEAD_SHORT",
          severity: "ERROR",
          netId,
          affectedInstanceIds: [instId],
          affectedPinAddresses: [posAddr],
          message: `Source ${instId} is latched tripped due to a dead short`,
          remediation: "Fix the short circuit and reset faults.",
        }),
        latchOverloadInstanceId: instId,
      });
    } else if (def.model.kind === "MCU") {
      const railId = def.model.supply5vPinId ?? def.model.supply3v3PinId;
      const railAddr = railId ? formatPinAddress(instId, railId) : undefined;
      const railNet = railAddr ? netBuild.netIndexByAddress.get(railAddr) : undefined;
      const netId = railNet !== undefined ? netBuild.nets[railNet]?.netId : undefined;
      deadShortEmittedInstances.add(instId);
      candidates.push({
        fault: buildFault({
          kind: "DEAD_SHORT",
          severity: "ERROR",
          netId,
          affectedInstanceIds: [instId],
          affectedPinAddresses: railAddr ? [railAddr] : [],
          message: `MCU ${instId} is latched tripped due to a dead short`,
          remediation: "Fix the short circuit and reset faults.",
        }),
        suppressesOthers: false,
        latchOverloadInstanceId: instId,
      });
    }
  }

  // 5. GPIO_CONTENTION
  const gpioDriveByNet = new Map<
    number,
    {
      high: { instanceId: SafeId; pinAddr: PinAddress }[];
      low: { instanceId: SafeId; pinAddr: PinAddress }[];
    }
  >();

  for (const comp of snapshot.components) {
    const def = defByInstance.get(comp.instanceId);
    if (!def || def.model.kind !== "MCU") continue;
    if (nextBurnt.has(comp.instanceId)) {
      continue;
    }
    for (const pin of def.pins) {
      if (pin.type !== "GPIO") continue;
      const addr = formatPinAddress(comp.instanceId, pin.id);
      if (nextDamagedPins.has(addr)) continue;
      const drive = pinDriveStates?.get(addr);
      if (drive !== "HIGH" && drive !== "LOW") continue;
      const netIdx = netBuild.netIndexByAddress.get(addr);
      if (netIdx === undefined) continue;
      const entry = gpioDriveByNet.get(netIdx) ?? { high: [], low: [] };
      if (drive === "HIGH") entry.high.push({ instanceId: comp.instanceId, pinAddr: addr });
      else entry.low.push({ instanceId: comp.instanceId, pinAddr: addr });
      gpioDriveByNet.set(netIdx, entry);
    }
  }

  for (const [netIdx, entry] of gpioDriveByNet.entries()) {
    if (entry.high.length > 0 && entry.low.length > 0) {
      const all = [...entry.high, ...entry.low];
      const netId = netBuild.nets[netIdx]?.netId;
      candidates.push({
        fault: buildFault({
          kind: "GPIO_CONTENTION",
          severity: "ERROR",
          netId,
          affectedInstanceIds: all.map((e) => e.instanceId),
          affectedPinAddresses: all.map((e) => e.pinAddr),
          message: `GPIO HIGH and LOW outputs contending on ${netId ?? "net"}`,
          remediation: "Do not drive the same net HIGH and LOW simultaneously.",
        }),
      });
    }
  }

  // 6. REVERSE_POLARITY & OVER_VOLTAGE
  for (const comp of snapshot.components) {
    const def = defByInstance.get(comp.instanceId);
    if (!def || nextBurnt.has(comp.instanceId)) continue;
    const gndNet = findDeviceGndNet(comp.instanceId, def, netBuild.netIndexByAddress);
    const vGnd = gndNet !== undefined ? solveResult.netVoltages[gndNet] : null;

    if (def.model.kind === "SOURCE") {
      const posAddr = formatPinAddress(comp.instanceId, def.model.posPinId);
      const negAddr = formatPinAddress(comp.instanceId, def.model.negPinId);
      const posNet = netBuild.netIndexByAddress.get(posAddr);
      const negNet = netBuild.netIndexByAddress.get(negAddr);
      const vPos = posNet !== undefined ? solveResult.netVoltages[posNet] : null;
      const vNeg = negNet !== undefined ? solveResult.netVoltages[negNet] : null;
      if (vPos !== null && vNeg !== null && vPos - vNeg < REVERSE_POLARITY_V) {
        const netId = posNet !== undefined ? netBuild.nets[posNet]?.netId : undefined;
        candidates.push({
          fault: buildFault({
            kind: "REVERSE_POLARITY",
            severity: "ERROR",
            netId,
            affectedInstanceIds: [comp.instanceId],
            affectedPinAddresses: [posAddr, negAddr],
            message: `Reversed polarity across supply ${comp.instanceId}`,
            remediation: "Swap the supply connections to match positive and ground.",
          }),
        });
      }
    }

    for (const pin of def.pins) {
      const pinAddr = formatPinAddress(comp.instanceId, pin.id);
      const pinNet = netBuild.netIndexByAddress.get(pinAddr);
      if (pinNet === undefined) continue;
      const vPin = solveResult.netVoltages[pinNet];
      if (vPin === null || vGnd === null) continue;
      const vRel = vPin - vGnd;
      const netId = netBuild.nets[pinNet]?.netId;

      if (pin.type === "POWER_IN" && pin.polarized !== false && vRel < REVERSE_POLARITY_V) {
        candidates.push({
          fault: buildFault({
            kind: "REVERSE_POLARITY",
            severity: "ERROR",
            netId,
            affectedInstanceIds: [comp.instanceId],
            affectedPinAddresses: [pinAddr],
            message: `Reverse polarity (${vRel.toFixed(2)} V) on ${pinAddr}`,
            remediation: "Correct the power polarity on the component.",
          }),
        });
      }

      const maxVoltage = getPinMaxVoltage(pin);
      if (maxVoltage !== undefined && vRel > maxVoltage) {
        candidates.push({
          fault: buildFault({
            kind: "OVER_VOLTAGE",
            severity: "ERROR",
            netId,
            affectedInstanceIds: [comp.instanceId],
            affectedPinAddresses: [pinAddr],
            message: `Over-voltage (${vRel.toFixed(2)} V > ${maxVoltage} V) on ${pinAddr}`,
            remediation: "Reduce applied voltage below the pin rating.",
          }),
          burnImmediateInstanceId: comp.instanceId,
        });
      }
    }
  }

  // 7. LED_OVERCURRENT
  const ledEdgeByInstance = new Map<
    SafeId,
    { edgeId: string; netA: number; addrA: PinAddress; addrB: PinAddress; imaxMa: number; i2tLimitA2s?: number }
  >();
  for (const edge of netBuild.edges) {
    if (edge.role !== "LED_FORWARD") continue;
    const def = defByInstance.get(edge.instanceId);
    if (!def || def.model.kind !== "LED" || nextBurnt.has(edge.instanceId)) continue;

    ledEdgeByInstance.set(edge.instanceId, {
      edgeId: edge.edgeId,
      netA: edge.netA,
      addrA: edge.addressA,
      addrB: edge.addressB,
      imaxMa: def.model.imaxMa,
      i2tLimitA2s: def.model.i2tLimitA2s,
    });

    const iMa = solveResult.branchCurrentsMa.get(edge.edgeId) ?? 0;
    if (iMa > def.model.imaxMa) {
      const netId = netBuild.nets[edge.netA]?.netId;
      candidates.push({
        fault: buildFault({
          kind: "LED_OVERCURRENT",
          severity: "ERROR",
          netId,
          affectedInstanceIds: [edge.instanceId],
          affectedPinAddresses: [edge.addressA, edge.addressB],
          message: `LED current ${iMa.toFixed(1)} mA exceeds ${def.model.imaxMa} mA`,
          remediation: "Add a series current-limiting resistor.",
        }),
        overcurrentLedId: edge.instanceId,
      });
    }
  }

  // 8. PIN_OVERCURRENT
  const pinRatingEntries: {
    instanceId: SafeId;
    def: ComponentDef;
    pin: PinDefinition;
    pinAddr: PinAddress;
    pinNet: number;
    maxCurrentMa: number;
    i2tLimitA2s?: number;
    effectiveCurrentMa: number;
  }[] = [];

  for (const comp of snapshot.components) {
    const def = defByInstance.get(comp.instanceId);
    if (!def || nextBurnt.has(comp.instanceId)) continue;
    if (def.model.kind === "SOURCE" && latchedOverloadIds.has(comp.instanceId)) continue;
    const isLatchedMcu =
      def.model.kind === "MCU" && latchedOverloadIds.has(comp.instanceId);

    for (const pin of def.pins) {
      if (
        isLatchedMcu &&
        def.model.kind === "MCU" &&
        (pin.id === def.model.supply5vPinId || pin.id === def.model.supply3v3PinId)
      ) {
        continue;
      }
      if (
        pin.type !== "GPIO" &&
        pin.type !== "POWER_OUT" &&
        pin.type !== "POWER_IN" &&
        pin.type !== "GND"
      ) {
        continue;
      }
      const pinAddr = formatPinAddress(comp.instanceId, pin.id);
      if (nextDamagedPins.has(pinAddr)) continue;
      const pinNet = netBuild.netIndexByAddress.get(pinAddr);
      if (pinNet === undefined) continue;

      const mcuGndNet =
        def.model.kind === "MCU"
          ? findDeviceGndNet(comp.instanceId, def, netBuild.netIndexByAddress)
          : undefined;

      let iMa = Math.abs(solveResult.pinInjectionsMa.get(pinAddr) ?? 0);
      if (
        def.model.kind === "MCU" &&
        pin.type === "GPIO" &&
        mcuGndNet !== undefined &&
        pinNet === mcuGndNet &&
        pinDriveStates?.get(pinAddr) === "HIGH"
      ) {
        iMa = (pin.logicHighV / Math.max(pin.internalOhm, MIN_OHM)) * 1000;
      }

      pinRatingEntries.push({
        instanceId: comp.instanceId,
        def,
        pin,
        pinAddr,
        pinNet,
        maxCurrentMa: pin.maxCurrentMa,
        i2tLimitA2s: pin.i2tLimitA2s,
        effectiveCurrentMa: iMa,
      });

      if (iMa > pin.maxCurrentMa) {
        const netId = netBuild.nets[pinNet]?.netId;
        candidates.push({
          fault: buildFault({
            kind: "PIN_OVERCURRENT",
            severity: "ERROR",
            netId,
            affectedInstanceIds: [comp.instanceId],
            affectedPinAddresses: [pinAddr],
            message: `Pin current ${iMa.toFixed(1)} mA exceeds ${pin.maxCurrentMa} mA on ${pinAddr}`,
            remediation: "Reduce load current or add series resistance.",
          }),
          overcurrentPin: { instanceId: comp.instanceId, pinAddr },
        });
      }
    }
  }

  // 9. NO_COMMON_GROUND (two devices' GND netIndex differ on a driven signal net)
  const signalDriversByNet = new Map<
    number,
    { instanceId: SafeId; gndNet: number }[]
  >();
  const signalReceiversByNet = new Map<
    number,
    { instanceId: SafeId; pinAddr: PinAddress; gndNet: number }[]
  >();

  for (const comp of snapshot.components) {
    const def = defByInstance.get(comp.instanceId);
    if (!def || nextBurnt.has(comp.instanceId)) continue;
    const gndNet = findDeviceGndNet(comp.instanceId, def, netBuild.netIndexByAddress);
    if (gndNet === undefined) continue;

    for (const pin of def.pins) {
      const pinAddr = formatPinAddress(comp.instanceId, pin.id);
      const pinNet = netBuild.netIndexByAddress.get(pinAddr);
      if (pinNet === undefined) continue;

      if (pin.type === "GPIO") {
        if (nextDamagedPins.has(pinAddr)) continue;
        const drive = pinDriveStates?.get(pinAddr);
        if (drive === "HIGH" || drive === "LOW") {
          const list = signalDriversByNet.get(pinNet) ?? [];
          list.push({ instanceId: comp.instanceId, gndNet });
          signalDriversByNet.set(pinNet, list);
        } else if (drive !== "PWM") {
          const list = signalReceiversByNet.get(pinNet) ?? [];
          list.push({ instanceId: comp.instanceId, pinAddr, gndNet });
          signalReceiversByNet.set(pinNet, list);
        }
      } else if (pin.type === "SIGNAL_OUT") {
        const list = signalDriversByNet.get(pinNet) ?? [];
        list.push({ instanceId: comp.instanceId, gndNet });
        signalDriversByNet.set(pinNet, list);
      } else if (pin.type === "SIGNAL_IN" || pin.type === "ANALOG_IN") {
        const list = signalReceiversByNet.get(pinNet) ?? [];
        list.push({ instanceId: comp.instanceId, pinAddr, gndNet });
        signalReceiversByNet.set(pinNet, list);
      }
    }
  }

  for (const [netIdx, drivers] of signalDriversByNet.entries()) {
    const receivers = signalReceiversByNet.get(netIdx);
    if (!receivers || receivers.length === 0) continue;
    const netId = netBuild.nets[netIdx]?.netId;

    for (const receiver of receivers) {
      const mismatchDriver = drivers.find(
        (d) => d.instanceId !== receiver.instanceId && d.gndNet !== receiver.gndNet
      );
      if (mismatchDriver) {
        candidates.push({
          fault: buildFault({
            kind: "NO_COMMON_GROUND",
            severity: "WARN",
            netId,
            affectedInstanceIds: [mismatchDriver.instanceId, receiver.instanceId],
            affectedPinAddresses: [receiver.pinAddr],
            message: `No common ground between ${mismatchDriver.instanceId} and ${receiver.instanceId}`,
            remediation: "Connect GND pins of both devices together.",
          }),
          noCommonGroundPin: receiver.pinAddr,
        });
      }
    }
  }

  // 10. FLOATING_PIN (netFloatingMask === 1 and pin is not INPUT_PULLUP)
  for (const comp of snapshot.components) {
    const def = defByInstance.get(comp.instanceId);
    if (!def || nextBurnt.has(comp.instanceId)) continue;

    for (const pin of def.pins) {
      const pinAddr = formatPinAddress(comp.instanceId, pin.id);
      const pinNet = netBuild.netIndexByAddress.get(pinAddr);
      if (pinNet === undefined) continue;
      if (solveResult.netFloatingMask[pinNet] !== 1) continue;

      let shouldWarn = false;
      if (def.model.kind === "MCU") {
        const isReferenced = activeProgramPinAddresses?.has(pinAddr) ?? false;
        if (isReferenced && pin.type === "ANALOG_IN") {
          shouldWarn = true;
        } else if (isReferenced && pin.type === "GPIO") {
          const drive = pinDriveStates?.get(pinAddr);
          const isDriven = drive === "HIGH" || drive === "LOW" || drive === "PWM";
          if (!isDriven && pin.defaultMode !== "INPUT_PULLUP") {
            shouldWarn = true;
          }
        }
      } else if (pin.type === "SIGNAL_IN" && pin.requiredDriven === true) {
        shouldWarn = true;
      }

      if (shouldWarn) {
        const netId = netBuild.nets[pinNet]?.netId;
        candidates.push({
          fault: buildFault({
            kind: "FLOATING_PIN",
            severity: "WARN",
            netId,
            affectedInstanceIds: [comp.instanceId],
            affectedPinAddresses: [pinAddr],
            message: `Input pin ${pinAddr} is floating without a driver or pull-up`,
            remediation: "Drive the input pin or enable a pull-up/pull-down resistor.",
          }),
        });
      }
    }
  }

  // 11. Precedence masking and deterministic sorting
  const surviving = maskAndSortCandidates(candidates);
  const survivingFaults = surviving.map((c) => c.fault);

  // Track which candidate overcurrent faults were masked (masked faults do not accumulate or latch)
  const survivingLedOvercurrent = new Set<SafeId>();
  const maskedLedOvercurrent = new Set<SafeId>();
  const survivingPinOvercurrent = new Set<PinAddress>();
  const maskedPinOvercurrent = new Set<PinAddress>();

  for (const c of surviving) {
    if (c.latchOverloadInstanceId) {
      nextLatchedOverload.add(c.latchOverloadInstanceId);
    }
    if (c.burnImmediateInstanceId) {
      nextBurnt.add(c.burnImmediateInstanceId);
      nextFlashTimers.delete(c.burnImmediateInstanceId);
    }
    if (c.noCommonGroundPin) {
      noCommonGroundPinAddresses.add(c.noCommonGroundPin);
    }
    if (c.overcurrentLedId) {
      survivingLedOvercurrent.add(c.overcurrentLedId);
    }
    if (c.overcurrentPin) {
      survivingPinOvercurrent.add(c.overcurrentPin.pinAddr);
    }
  }

  for (const c of candidates) {
    if (c.overcurrentLedId && !survivingLedOvercurrent.has(c.overcurrentLedId)) {
      maskedLedOvercurrent.add(c.overcurrentLedId);
    }
    if (c.overcurrentPin && !survivingPinOvercurrent.has(c.overcurrentPin.pinAddr)) {
      maskedPinOvercurrent.add(c.overcurrentPin.pinAddr);
    }
  }

  // 12. Tick existing flash timers (0.2 s simulated time -> BURNT)
  for (const [instId, remaining] of Array.from(nextFlashTimers.entries())) {
    if (nextBurnt.has(instId)) {
      nextFlashTimers.delete(instId);
      continue;
    }
    const updated = remaining - dtSec;
    if (updated <= TIMER_EPSILON_SEC) {
      nextFlashTimers.delete(instId);
      nextBurnt.add(instId);
    } else {
      nextFlashTimers.set(instId, updated);
    }
  }

  // 13. Update I^2*t accumulators for LEDs (SS 5.6.5)
  for (const [ledId, ledInfo] of ledEdgeByInstance.entries()) {
    if (nextBurnt.has(ledId) || nextFlashTimers.has(ledId)) continue;
    if (maskedLedOvercurrent.has(ledId)) continue;

    const iMa = Math.max(0, solveResult.branchCurrentsMa.get(ledInfo.edgeId) ?? 0);
    const iA = iMa / 1000;
    const imaxA = ledInfo.imaxMa / 1000;
    const limit = pinI2tLimitA2s(ledInfo.imaxMa, ledInfo.i2tLimitA2s);
    const prevAcc = nextI2t.get(ledId) ?? 0;

    if (iA > imaxA) {
      const acc = prevAcc + (iA * iA - imaxA * imaxA) * dtSec;
      nextI2t.set(ledId, acc);
      if (acc >= limit) {
        nextFlashTimers.set(ledId, FLASH_DURATION_SEC);
      }
    } else if (prevAcc > 0) {
      const acc = Math.max(0, prevAcc - imaxA * imaxA * dtSec);
      nextI2t.set(ledId, acc);
    }
  }

  // 14. Update I^2*t accumulators for pins (SS 5.6.5)
  for (const entry of pinRatingEntries) {
    if (nextBurnt.has(entry.instanceId)) continue;
    if (maskedPinOvercurrent.has(entry.pinAddr)) continue;
    if (!(entry.def.model.kind === "MCU" && entry.pin.type === "GPIO") && nextFlashTimers.has(entry.instanceId)) continue;

    const iA = entry.effectiveCurrentMa / 1000;
    const imaxA = entry.maxCurrentMa / 1000;
    const limit = pinI2tLimitA2s(entry.maxCurrentMa, entry.i2tLimitA2s);
    const prevAcc = nextI2t.get(entry.pinAddr) ?? 0;

    if (iA > imaxA) {
      const acc = prevAcc + (iA * iA - imaxA * imaxA) * dtSec;
      nextI2t.set(entry.pinAddr, acc);
      if (acc >= limit) {
        if (entry.def.model.kind === "MCU" && entry.pin.type === "GPIO") {
          nextDamagedPins.add(entry.pinAddr);
        } else {
          nextFlashTimers.set(entry.instanceId, FLASH_DURATION_SEC);
        }
      }
    } else if (prevAcc > 0) {
      const acc = Math.max(0, prevAcc - imaxA * imaxA * dtSec);
      nextI2t.set(entry.pinAddr, acc);
    }
  }

  return {
    faults: survivingFaults,
    burntInstanceIds: nextBurnt,
    latchedOverloadIds: nextLatchedOverload,
    damagedPinAddresses: nextDamagedPins,
    i2tAccumulatorsA2s: nextI2t,
    flashTimersSec: nextFlashTimers,
    instanceStates: computeInstanceStates(
      snapshot,
      nextBurnt,
      nextLatchedOverload,
      nextDamagedPins,
      nextFlashTimers,
      getDef
    ),
    noCommonGroundPinAddresses,
  };
}

function netIndexOrUndefined(
  netIndexByAddress: ReadonlyMap<PinAddress, number>,
  instanceId: SafeId,
  pinId: SafeId
): number | undefined {
  return netIndexByAddress.get(formatPinAddress(instanceId, pinId));
}

function getPinMaxVoltage(pin: PinDefinition): number | undefined {
  switch (pin.type) {
    case "POWER_IN":
    case "GPIO":
    case "ANALOG_IN":
    case "SIGNAL_IN":
    case "SIGNAL_OUT":
    case "PASSIVE":
      return pin.maxVoltage;
    case "POWER_OUT":
    case "GND":
      return undefined;
  }
}
