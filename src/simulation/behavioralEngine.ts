// ---------------------------------------------------------------------------
// src/simulation/behavioralEngine.ts -- Behavioral Simulation Engine Core
//
// Task 1.5b-1: Three-tier invalidation core, synchronous step(dtSec),
// power/pause/fault-latch lifecycle, and read-only state view.
//
// Pure module: zero React, Three.js, store, or worker imports.
// Plain ASCII only in all comments and strings.
// ---------------------------------------------------------------------------

import type {
  CircuitFault,
  CircuitTopologySnapshot,
  ComponentDef,
  CurrentFlowDescriptor,
  GpioPinMode,
  NetLogicLevel,
  PinAddress,
  SafeId,
  TopologyDescriptor,
} from "../types/circuit";
import type {
  ManualPinOverride,
  ProgramMeta,
  ProgramRuntimeContext,
} from "../types/program";
import { formatPinAddress } from "../utils/breadboardGrid";
import {
  solveDcNetwork,
  type DcSolveResult,
} from "./dcNodalSolver";
import {
  deriveSolveMasks,
  validate,
  type InstanceFaultState,
} from "./faultValidator";
import {
  buildNets,
  type NetBuildResult,
} from "./unionFindNetlist";

// ---------------------------------------------------------------------------
// Exported constants & types
// ---------------------------------------------------------------------------

/**
 * Threshold fraction of MCU logicHighV used by readDigitalIn().
 * Recommended constant (docs do not specify a digital input threshold).
 */
export const DIGITAL_READ_THRESHOLD_FRACTION = 0.5;

export interface EngineProgram {
  meta: ProgramMeta;
  pinBindings: ReadonlyMap<SafeId, SafeId>; // role -> MCU pinId
  step(ctx: ProgramRuntimeContext, pins: ReadonlyMap<SafeId, PinAddress>): void;
}

export interface BehavioralSimulationEngineOptions {
  getDef: (defId: SafeId) => ComponentDef | undefined;
  getProgram?: (id: SafeId) => EngineProgram | undefined;
}

export interface BehavioralEngineState {
  readonly topologyEpoch: number;
  readonly simTimeSec: number;
  readonly tickCount: number;
  readonly powerEnabled: boolean;
  readonly running: boolean;
  readonly paused: boolean;
  readonly burntInstanceIds: ReadonlySet<SafeId>;
  readonly latchedOverloadIds: ReadonlySet<SafeId>;
  readonly damagedPinAddresses: ReadonlySet<PinAddress>;
  readonly instanceStates: ReadonlyMap<SafeId, InstanceFaultState>;
  readonly faults: readonly CircuitFault[];
  readonly noCommonGroundPinAddresses: ReadonlySet<PinAddress>;
  readonly pinDriveStates: ReadonlyMap<PinAddress, NetLogicLevel>;
  readonly solveResult: DcSolveResult;
  readonly netBuild: NetBuildResult;
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function compareCodeUnits(a: string, b: string): number {
  if (a < b) return -1;
  if (a > b) return 1;
  return 0;
}

function owningInstanceId(keyOrAddress: string): SafeId {
  const colonIdx = keyOrAddress.indexOf(":");
  return colonIdx === -1 ? keyOrAddress : keyOrAddress.slice(0, colonIdx);
}

function mapsEqual<K, V>(a: ReadonlyMap<K, V>, b: ReadonlyMap<K, V>): boolean {
  if (a.size !== b.size) return false;
  for (const [k, v] of a.entries()) {
    if (!b.has(k) || b.get(k) !== v) return false;
  }
  return true;
}

function setsEqual<T>(a: ReadonlySet<T>, b: ReadonlySet<T>): boolean {
  if (a.size !== b.size) return false;
  for (const v of a) {
    if (!b.has(v)) return false;
  }
  return true;
}

function createEmptySolveResult(): DcSolveResult {
  return {
    converged: true,
    netVoltages: [],
    netFloatingMask: new Uint8Array(0),
    branchCurrentsMa: new Map(),
    ledStates: new Map(),
    pinInjectionsMa: new Map(),
    flowSegments: [],
    shortedSourceIds: new Set(),
  };
}

function createEmptyNetBuild(): NetBuildResult {
  return {
    nets: [],
    netIndexByAddress: new Map(),
    edges: [],
    conductorEdges: [],
    issues: [],
  };
}

// ---------------------------------------------------------------------------
// BehavioralSimulationEngine
// ---------------------------------------------------------------------------

export class BehavioralSimulationEngine {
  private readonly getDef: (defId: SafeId) => ComponentDef | undefined;
  private readonly getProgram?: (id: SafeId) => EngineProgram | undefined;

  private topologyEpoch = 0;
  private simTimeSec = 0;
  private tickCount = 0;
  private powerEnabled = false;
  private running = false;
  private paused = false;

  private snapshot: CircuitTopologySnapshot = { components: [], wires: [] };
  private netBuild: NetBuildResult = createEmptyNetBuild();
  private solveResult: DcSolveResult = createEmptySolveResult();

  private primaryMcuId: SafeId | null = null;
  private currentProgramId: SafeId | null = null;
  private currentProgram: EngineProgram | null = null;

  private readonly inputStates = new Map<SafeId, Map<SafeId, number | boolean>>();
  private readonly manualOverrides = new Map<PinAddress, ManualPinOverride>();
  private readonly programPinModes = new Map<PinAddress, GpioPinMode>();
  private readonly programPinDigitalLevels = new Map<PinAddress, boolean>();

  private effectivePinDriveStates = new Map<PinAddress, NetLogicLevel>();
  private sampledDigitalInputs = new Map<PinAddress, boolean>();
  private sampledAnalogInputs = new Map<PinAddress, number | null>();

  private burntInstanceIds = new Set<SafeId>();
  private latchedOverloadIds = new Set<SafeId>();
  private damagedPinAddresses = new Set<PinAddress>();
  private i2tAccumulatorsA2s = new Map<string, number>();
  private flashTimersSec = new Map<SafeId, number>();
  private instanceStates = new Map<SafeId, InstanceFaultState>();
  private faults: CircuitFault[] = [];
  private noCommonGroundPinAddresses = new Set<PinAddress>();

  private dirty = true;

  constructor(options: BehavioralSimulationEngineOptions) {
    this.getDef = options.getDef;
    this.getProgram = options.getProgram;
  }

  // -------------------------------------------------------------------------
  // Tier 1: Topology commit
  // -------------------------------------------------------------------------

  loadTopology(snapshot: CircuitTopologySnapshot): TopologyDescriptor {
    this.topologyEpoch += 1;
    this.snapshot = {
      components: [...snapshot.components],
      wires: [...snapshot.wires],
    };

    this.netBuild = buildNets(this.snapshot, this.getDef, this.topologyEpoch);

    // Prune fault latches/accumulators only for instanceIds removed from topology.
    const presentIds = new Set<SafeId>(
      this.snapshot.components.map((c) => c.instanceId)
    );
    this.pruneFaultStateExcept(presentIds);

    // Limitation (P5): drive only the first MCU instance ordered by instanceId.
    const mcuIds = this.snapshot.components
      .filter((c) => this.getDef(c.defId)?.model.kind === "MCU")
      .map((c) => c.instanceId)
      .sort(compareCodeUnits);
    this.primaryMcuId = mcuIds[0] ?? null;

    this.dirty = true;
    this.reSolveAndValidateZeroDt();

    const flows: CurrentFlowDescriptor[] = this.solveResult.flowSegments.map(
      (seg, flowIndex) => ({
        flowIndex,
        segmentId: seg.segmentId,
        fromAddress: seg.fromAddress,
        toAddress: seg.toAddress,
      })
    );

    const componentOrder = this.snapshot.components
      .map((c) => c.instanceId)
      .sort(compareCodeUnits);

    return {
      topologyEpoch: this.topologyEpoch,
      nets: this.netBuild.nets.map((n) => ({
        topologyEpoch: n.topologyEpoch,
        netIndex: n.netIndex,
        netId: n.netId,
        pinAddresses: [...n.pinAddresses],
      })),
      flows,
      componentOrder,
    };
  }

  // -------------------------------------------------------------------------
  // Tier 2: Control / input / manual pin / program / fault reset
  // -------------------------------------------------------------------------

  setPower(enabled: boolean): void {
    if (enabled) {
      this.powerEnabled = true;
      this.running = true;
      this.paused = false;
    } else {
      this.powerEnabled = false;
      this.running = false;
    }

    this.resetProgramRuntime();
    this.dirty = true;
    this.reSolveAndValidateZeroDt();
  }

  setInputState(
    instanceId: SafeId,
    controlId: SafeId,
    value: number | boolean
  ): void {
    let compInputs = this.inputStates.get(instanceId);
    if (!compInputs) {
      compInputs = new Map<SafeId, number | boolean>();
      this.inputStates.set(instanceId, compInputs);
    }
    compInputs.set(controlId, value);
    this.dirty = true;
    this.reSolveAndValidateZeroDt();
  }

  setManualPin(override: ManualPinOverride): void {
    this.manualOverrides.set(override.pinAddress, { ...override });
    this.dirty = true;
    this.reSolveAndValidateZeroDt();
  }

  loadProgram(programId: SafeId | null): void {
    if (programId === null) {
      this.currentProgramId = null;
      this.currentProgram = null;
    } else {
      const fresh = this.getProgram?.(programId);
      if (!fresh) {
        throw new Error(`Unknown program id: "${programId}"`);
      }
      this.currentProgramId = programId;
      this.currentProgram = fresh;
    }

    this.resetProgramRuntime();
    this.dirty = true;
    this.reSolveAndValidateZeroDt();
  }

  start(): void {
    if (!this.powerEnabled) return;
    this.running = true;
    this.paused = false;
  }

  pause(): void {
    if (!this.powerEnabled) return;
    this.paused = true;
  }

  resetFaults(instanceIds?: SafeId[]): void {
    if (instanceIds === undefined) {
      this.burntInstanceIds.clear();
      this.latchedOverloadIds.clear();
      this.damagedPinAddresses.clear();
      this.i2tAccumulatorsA2s.clear();
      this.flashTimersSec.clear();
    } else {
      const targets = new Set<SafeId>(instanceIds);
      for (const id of Array.from(this.burntInstanceIds)) {
        if (targets.has(id)) this.burntInstanceIds.delete(id);
      }
      for (const id of Array.from(this.latchedOverloadIds)) {
        if (targets.has(id)) this.latchedOverloadIds.delete(id);
      }
      for (const id of Array.from(this.flashTimersSec.keys())) {
        if (targets.has(id)) this.flashTimersSec.delete(id);
      }
      for (const addr of Array.from(this.damagedPinAddresses)) {
        if (targets.has(owningInstanceId(addr))) {
          this.damagedPinAddresses.delete(addr);
        }
      }
      for (const key of Array.from(this.i2tAccumulatorsA2s.keys())) {
        if (targets.has(owningInstanceId(key))) {
          this.i2tAccumulatorsA2s.delete(key);
        }
      }
    }

    this.dirty = true;
    this.reSolveAndValidateZeroDt();
  }

  // -------------------------------------------------------------------------
  // Tier 3: Single simulation tick
  // -------------------------------------------------------------------------

  step(dtSec: number): void {
    if (!this.powerEnabled || !this.running || this.paused) {
      return;
    }

    // 1) Program step (reads sampled inputs from previous tick)
    if (this.currentProgram && this.primaryMcuId !== null) {
      const resolvedPins = this.resolveProgramPins(
        this.currentProgram,
        this.primaryMcuId
      );
      const ctx = this.createProgramContext();
      this.currentProgram.step(ctx, resolvedPins);
    }

    // 2) Build pin drive map (program + manual overrides) -> deriveSolveMasks
    const desiredDriveStates = this.buildDesiredPinDriveStates();
    const masks = deriveSolveMasks({
      snapshot: this.snapshot,
      getDef: this.getDef,
      burntInstanceIds: this.burntInstanceIds,
      latchedOverloadIds: this.latchedOverloadIds,
      damagedPinAddresses: this.damagedPinAddresses,
      pinDriveStates: desiredDriveStates,
    });

    if (!mapsEqual(masks.pinDriveStates, this.effectivePinDriveStates)) {
      this.dirty = true;
    }
    this.effectivePinDriveStates = masks.pinDriveStates;

    // 3) Solve DC network if dirty, else reuse cached solveResult
    if (this.dirty) {
      this.solveResult = solveDcNetwork({
        netBuild: this.netBuild,
        snapshot: this.snapshot,
        getDef: this.getDef,
        powerEnabled: this.powerEnabled,
        inputStates: this.inputStates,
        pinDriveStates: masks.pinDriveStates,
        openInstanceIds: masks.openInstanceIds,
        railsOffInstanceIds: masks.railsOffInstanceIds,
      });
      this.dirty = false;
    }

    // 4) Sample inputs for next tick (explicit 1-tick latency)
    this.sampleInputs();

    // 5) Validate faults, integrate I^2*t, and advance time
    this.runValidateAndStore(dtSec);

    this.simTimeSec += dtSec;
    this.tickCount += 1;
  }

  // -------------------------------------------------------------------------
  // Read-only state view
  // -------------------------------------------------------------------------

  getState(): BehavioralEngineState {
    return {
      topologyEpoch: this.topologyEpoch,
      simTimeSec: this.simTimeSec,
      tickCount: this.tickCount,
      powerEnabled: this.powerEnabled,
      running: this.running,
      paused: this.paused,
      burntInstanceIds: new Set(this.burntInstanceIds),
      latchedOverloadIds: new Set(this.latchedOverloadIds),
      damagedPinAddresses: new Set(this.damagedPinAddresses),
      instanceStates: new Map(this.instanceStates),
      faults: [...this.faults],
      noCommonGroundPinAddresses: new Set(this.noCommonGroundPinAddresses),
      pinDriveStates: new Map(this.effectivePinDriveStates),
      solveResult: this.cloneSolveResult(this.solveResult),
      netBuild: this.netBuild,
    };
  }

  // -------------------------------------------------------------------------
  // Private helpers
  // -------------------------------------------------------------------------

  private pruneFaultStateExcept(presentIds: ReadonlySet<SafeId>): void {
    for (const id of Array.from(this.burntInstanceIds)) {
      if (!presentIds.has(id)) this.burntInstanceIds.delete(id);
    }
    for (const id of Array.from(this.latchedOverloadIds)) {
      if (!presentIds.has(id)) this.latchedOverloadIds.delete(id);
    }
    for (const id of Array.from(this.flashTimersSec.keys())) {
      if (!presentIds.has(id)) this.flashTimersSec.delete(id);
    }
    for (const addr of Array.from(this.damagedPinAddresses)) {
      if (!presentIds.has(owningInstanceId(addr))) {
        this.damagedPinAddresses.delete(addr);
      }
    }
    for (const key of Array.from(this.i2tAccumulatorsA2s.keys())) {
      if (!presentIds.has(owningInstanceId(key))) {
        this.i2tAccumulatorsA2s.delete(key);
      }
    }
  }

  private resetProgramRuntime(): void {
    if (this.currentProgramId !== null) {
      const fresh = this.getProgram?.(this.currentProgramId);
      if (fresh) {
        this.currentProgram = fresh;
      }
    }
    this.programPinModes.clear();
    this.programPinDigitalLevels.clear();
    this.sampledDigitalInputs.clear();
    this.sampledAnalogInputs.clear();
    this.simTimeSec = 0;
    this.tickCount = 0;
  }

  private resolveProgramPins(
    program: EngineProgram,
    mcuId: SafeId
  ): Map<SafeId, PinAddress> {
    const resolved = new Map<SafeId, PinAddress>();
    for (const [role, pinId] of program.pinBindings.entries()) {
      resolved.set(role, formatPinAddress(mcuId, pinId));
    }
    return resolved;
  }

  private getActiveProgramInputPins(): Set<PinAddress> {
    const result = new Set<PinAddress>();
    if (!this.currentProgram || this.primaryMcuId === null) {
      return result;
    }
    // Limitation (P1): only "INPUT" roles are included; "BIDIRECTIONAL" is excluded.
    for (const req of this.currentProgram.meta.pinRequirements) {
      if (req.direction !== "INPUT") continue;
      const pinId = this.currentProgram.pinBindings.get(req.role);
      if (pinId !== undefined) {
        result.add(formatPinAddress(this.primaryMcuId, pinId));
      }
    }
    return result;
  }

  private createProgramContext(): ProgramRuntimeContext {
    return {
      simTimeSec: this.simTimeSec,
      tickCount: this.tickCount,
      readDigitalIn: (addr: PinAddress): boolean => {
        if (this.noCommonGroundPinAddresses.has(addr)) return false;
        return this.sampledDigitalInputs.get(addr) ?? false;
      },
      readAnalogIn: (addr: PinAddress): number | null => {
        if (this.noCommonGroundPinAddresses.has(addr)) return null;
        return this.sampledAnalogInputs.get(addr) ?? null;
      },
      writePinMode: (addr: PinAddress, mode: GpioPinMode): void => {
        this.programPinModes.set(addr, mode);
      },
      writeDigitalOut: (addr: PinAddress, high: boolean): void => {
        this.programPinDigitalLevels.set(addr, high);
      },
      writePwmOut: (addr: PinAddress): void => {
        // Limitation (P2): PWM is not modeled in Task 1.5b-1; pin maps to "Z".
        this.programPinModes.set(addr, "OUTPUT_PWM");
      },
      pulseInUs: (): number | null => {
        // Out of scope in Task 1.5b-1 (ultrasonic deferred to Task 4.1a).
        return null;
      },
    };
  }

  private buildDesiredPinDriveStates(): Map<PinAddress, NetLogicLevel> {
    const drive = new Map<PinAddress, NetLogicLevel>();

    // Program-driven pins
    const programAddrs = new Set<PinAddress>([
      ...this.programPinModes.keys(),
      ...this.programPinDigitalLevels.keys(),
    ]);
    for (const addr of programAddrs) {
      const mode = this.programPinModes.get(addr);
      if (mode === "OUTPUT_DIGITAL" || mode === undefined) {
        if (this.programPinDigitalLevels.has(addr)) {
          drive.set(
            addr,
            this.programPinDigitalLevels.get(addr) ? "HIGH" : "LOW"
          );
        } else if (mode === "OUTPUT_DIGITAL") {
          drive.set(addr, "LOW");
        }
      } else {
        // Limitation (P2): OUTPUT_PWM, INPUT, and INPUT_PULLUP map to "Z".
        drive.set(addr, "Z");
      }
    }

    // Manual overrides replace program drive for the same pin when active (rule S)
    for (const override of this.manualOverrides.values()) {
      if (!override.active) continue;
      if (override.mode === "OUTPUT_DIGITAL") {
        drive.set(override.pinAddress, override.digitalHigh ? "HIGH" : "LOW");
      } else if (override.mode === "OUTPUT_PWM") {
        drive.set(override.pinAddress, "PWM");
      } else {
        drive.set(override.pinAddress, "Z");
      }
    }

    return drive;
  }

  private sampleInputs(): void {
    this.sampledDigitalInputs.clear();
    this.sampledAnalogInputs.clear();

    if (!this.powerEnabled) return;

    for (const comp of this.snapshot.components) {
      const def = this.getDef(comp.defId);
      if (!def || def.model.kind !== "MCU") continue;

      let gndNetIdx: number | undefined;
      for (const gndId of def.model.gndPinIds) {
        const idx = this.netBuild.netIndexByAddress.get(
          formatPinAddress(comp.instanceId, gndId)
        );
        if (idx !== undefined) {
          gndNetIdx = idx;
          break;
        }
      }

      const vGnd =
        gndNetIdx === undefined ||
        this.solveResult.netFloatingMask[gndNetIdx] === 1
          ? null
          : (this.solveResult.netVoltages[gndNetIdx] ?? null);

      for (const pin of def.pins) {
        const addr = formatPinAddress(comp.instanceId, pin.id);
        if (this.noCommonGroundPinAddresses.has(addr)) {
          this.sampledDigitalInputs.set(addr, false);
          this.sampledAnalogInputs.set(addr, null);
          continue;
        }

        const pinNetIdx = this.netBuild.netIndexByAddress.get(addr);
        if (
          pinNetIdx === undefined ||
          this.solveResult.netFloatingMask[pinNetIdx] === 1 ||
          vGnd === null
        ) {
          this.sampledDigitalInputs.set(addr, false);
          this.sampledAnalogInputs.set(addr, null);
          continue;
        }

        const vPin = this.solveResult.netVoltages[pinNetIdx];
        if (vPin === null || vPin === undefined) {
          this.sampledDigitalInputs.set(addr, false);
          this.sampledAnalogInputs.set(addr, null);
          continue;
        }

        const vRel = vPin - vGnd;
        const logicHighV =
          pin.type === "GPIO" ? pin.logicHighV : def.model.logicHighV;
        this.sampledDigitalInputs.set(
          addr,
          vRel >= DIGITAL_READ_THRESHOLD_FRACTION * logicHighV
        );
        this.sampledAnalogInputs.set(addr, vRel);
      }
    }
  }

  private reSolveAndValidateZeroDt(): void {
    const desiredDriveStates = this.buildDesiredPinDriveStates();
    const masks = deriveSolveMasks({
      snapshot: this.snapshot,
      getDef: this.getDef,
      burntInstanceIds: this.burntInstanceIds,
      latchedOverloadIds: this.latchedOverloadIds,
      damagedPinAddresses: this.damagedPinAddresses,
      pinDriveStates: desiredDriveStates,
    });

    this.effectivePinDriveStates = masks.pinDriveStates;
    this.solveResult = solveDcNetwork({
      netBuild: this.netBuild,
      snapshot: this.snapshot,
      getDef: this.getDef,
      powerEnabled: this.powerEnabled,
      inputStates: this.inputStates,
      pinDriveStates: masks.pinDriveStates,
      openInstanceIds: masks.openInstanceIds,
      railsOffInstanceIds: masks.railsOffInstanceIds,
    });
    this.dirty = false;

    this.runValidateAndStore(0);
    this.sampleInputs();
  }

  private runValidateAndStore(dtSec: number): void {
    const result = validate({
      solveResult: this.solveResult,
      netBuild: this.netBuild,
      snapshot: this.snapshot,
      getDef: this.getDef,
      powerEnabled: this.powerEnabled,
      dtSec,
      pinDriveStates: this.effectivePinDriveStates,
      activeProgramPinAddresses: this.getActiveProgramInputPins(),
      burntInstanceIds: this.burntInstanceIds,
      latchedOverloadIds: this.latchedOverloadIds,
      damagedPinAddresses: this.damagedPinAddresses,
      i2tAccumulatorsA2s: this.i2tAccumulatorsA2s,
      flashTimersSec: this.flashTimersSec,
    });

    if (
      !setsEqual(result.burntInstanceIds, this.burntInstanceIds) ||
      !setsEqual(result.latchedOverloadIds, this.latchedOverloadIds) ||
      !setsEqual(result.damagedPinAddresses, this.damagedPinAddresses) ||
      !mapsEqual(result.instanceStates, this.instanceStates)
    ) {
      this.dirty = true;
    }

    this.burntInstanceIds = result.burntInstanceIds;
    this.latchedOverloadIds = result.latchedOverloadIds;
    this.damagedPinAddresses = result.damagedPinAddresses;
    this.i2tAccumulatorsA2s = result.i2tAccumulatorsA2s;
    this.flashTimersSec = result.flashTimersSec;
    this.instanceStates = result.instanceStates;
    this.faults = result.faults;
    this.noCommonGroundPinAddresses = result.noCommonGroundPinAddresses;
  }

  private cloneSolveResult(src: DcSolveResult): DcSolveResult {
    return {
      converged: src.converged,
      netVoltages: [...src.netVoltages],
      netFloatingMask: new Uint8Array(src.netFloatingMask),
      branchCurrentsMa: new Map(src.branchCurrentsMa),
      ledStates: new Map(src.ledStates),
      pinInjectionsMa: new Map(src.pinInjectionsMa),
      flowSegments: src.flowSegments.map((s) => ({ ...s })),
      shortedSourceIds: new Set(src.shortedSourceIds),
    };
  }
}
