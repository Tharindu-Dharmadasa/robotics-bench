// ---------------------------------------------------------------------------
// src/simulation/unionFindNetlist.ts -- DSU Net Builder and Net Graph Construction
//
// Pure module: builds electrical nets using Disjoint-Set Union (DSU) strictly
// over zero-resistance conductors (wires, breadboard strips/rails, internal pin groups)
// and extracts net-graph edges for components.
//
// Never throws on malformed input; records issues and skips offending items.
// Plain ASCII only in all comments and strings.
// ---------------------------------------------------------------------------

import type {
  CircuitTopologySnapshot,
  ComponentDef,
  ComponentElectricalModel,
  NetDescriptor,
  PinAddress,
  PinRef,
  PlacedComponent,
  SafeId,
} from "../types/circuit";
import { SAFE_ID_REGEX } from "../types/persistence";
import {
  formatHoleAddress,
  formatPinAddress,
  getStripId,
  isHoleInBounds,
  mountedPinAddresses,
  parseHoleAddress,
} from "../utils/breadboardGrid";

// ---------------------------------------------------------------------------
// Exported types
// ---------------------------------------------------------------------------

export type NetEdgeRole =
  | "TWO_TERMINAL"
  | "LED_FORWARD"
  | "SWITCH_CONTACT"
  | "POT_A_WIPER"
  | "POT_WIPER_B"
  | "SOURCE"
  | "MOTOR"
  | "LOAD_VCC_GND";

export interface NetGraphEdge {
  edgeId: string; // "<instanceId>:<pinA>-><pinB>" (same convention as CurrentFlowDescriptor.segmentId)
  instanceId: SafeId;
  defId: SafeId;
  kind: ComponentElectricalModel["kind"];
  role: NetEdgeRole;
  pinA: SafeId;
  pinB: SafeId; // direction matters: LED anode->cathode, SOURCE pos->neg, LOAD vcc->gnd, POT_A_WIPER a->wiper, POT_WIPER_B wiper->b
  addressA: PinAddress;
  addressB: PinAddress;
  netA: number;
  netB: number; // may be equal (shorted part); such self-loop edges are KEPT, never dropped
}

export type NetBuildIssueCode =
  | "DUPLICATE_INSTANCE"
  | "DUPLICATE_WIRE"
  | "UNKNOWN_DEF"
  | "UNKNOWN_BOARD"
  | "MOUNT_FAILED"
  | "UNKNOWN_PIN"
  | "HOLE_OUT_OF_BOUNDS"
  | "BAD_ID";

export interface NetBuildIssue {
  code: NetBuildIssueCode;
  message: string;
  instanceId?: SafeId;
  wireId?: SafeId;
  reason?: string;
}

export interface ConductorWireEdge {
  kind: "WIRE";  
  edgeId: string;
  wireId: SafeId;
  addressA: PinAddress;
  addressB: PinAddress;
  netIndex: number;
}

export interface ConductorStripEdge {
  kind: "STRIP";
  edgeId: string;
  stripId: string;
  chainIndex: number;
  addressA: PinAddress;
  addressB: PinAddress;
  netIndex: number;
}

export type ConductorEdge = ConductorWireEdge | ConductorStripEdge;

export interface NetBuildResult {
  nets: NetDescriptor[];
  netIndexByAddress: ReadonlyMap<PinAddress, number>;
  edges: NetGraphEdge[];
  conductorEdges: ConductorEdge[];
  issues: NetBuildIssue[];
}

// ---------------------------------------------------------------------------
// Private DSU with path compression and union by size over string keys
// ---------------------------------------------------------------------------

class DisjointSetUnion {
  private parent = new Map<PinAddress, PinAddress>();
  private size = new Map<PinAddress, number>();

  makeSet(x: PinAddress): void {
    if (!this.parent.has(x)) {
      this.parent.set(x, x);
      this.size.set(x, 1);
    }
  }

  has(x: PinAddress): boolean {
    return this.parent.has(x);
  }

  find(x: PinAddress): PinAddress {
    let root = x;
    while (root !== this.parent.get(root)) {
      const p = this.parent.get(root);
      if (p === undefined) break;
      root = p;
    }
    // Path compression
    let curr = x;
    while (curr !== root) {
      const next = this.parent.get(curr);
      if (next === undefined) break;
      this.parent.set(curr, root);
      curr = next;
    }
    return root;
  }

  union(x: PinAddress, y: PinAddress): void {
    this.makeSet(x);
    this.makeSet(y);
    const rootX = this.find(x);
    const rootY = this.find(y);
    if (rootX === rootY) return;

    const sizeX = this.size.get(rootX) ?? 1;
    const sizeY = this.size.get(rootY) ?? 1;

    // Union by size
    if (sizeX < sizeY) {
      this.parent.set(rootX, rootY);
      this.size.set(rootY, sizeX + sizeY);
    } else {
      this.parent.set(rootY, rootX);
      this.size.set(rootX, sizeX + sizeY);
    }
  }

  getRoots(): Map<PinAddress, PinAddress[]> {
    const groups = new Map<PinAddress, PinAddress[]>();
    for (const key of this.parent.keys()) {
      const root = this.find(key);
      let list = groups.get(root);
      if (!list) {
        list = [];
        groups.set(root, list);
      }
      list.push(key);
    }
    return groups;
  }
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function compareCodeUnits(a: string, b: string): number {
  if (a < b) return -1;
  if (a > b) return 1;
  return 0;
}

interface AcceptedComponent {
  comp: PlacedComponent;
  def: ComponentDef;
}

type EndpointResolveResult =
  | { ok: true; address: PinAddress; isHole: boolean }
  | { ok: false; issue: NetBuildIssue };

function resolveWireEndpoint(
  ref: PinRef,
  wireId: SafeId,
  acceptedComponents: Map<SafeId, AcceptedComponent>
): EndpointResolveResult {
  if (ref.kind === "PIN") {
    if (!SAFE_ID_REGEX.test(ref.instanceId) || !SAFE_ID_REGEX.test(ref.pinId)) {
      return {
        ok: false,
        issue: {
          code: "BAD_ID",
          message: `Wire endpoint PIN has invalid id: "${ref.instanceId}:${ref.pinId}"`,
          wireId,
        },
      };
    }
    const comp = acceptedComponents.get(ref.instanceId);
    if (!comp) {
      return {
        ok: false,
        issue: {
          code: "UNKNOWN_PIN",
          message: `Wire endpoint refers to unplaced component: "${ref.instanceId}"`,
          wireId,
        },
      };
    }
    const pinExists = comp.def.pins.some((p) => p.id === ref.pinId);
    if (!pinExists) {
      return {
        ok: false,
        issue: {
          code: "UNKNOWN_PIN",
          message: `Wire endpoint refers to unknown pin "${ref.pinId}" on component "${ref.instanceId}"`,
          wireId,
        },
      };
    }
    return {
      ok: true,
      address: formatPinAddress(ref.instanceId, ref.pinId),
      isHole: false,
    };
  } else if (ref.kind === "HOLE") {
    if (!SAFE_ID_REGEX.test(ref.boardId)) {
      return {
        ok: false,
        issue: {
          code: "BAD_ID",
          message: `Wire endpoint HOLE has invalid boardId: "${ref.boardId}"`,
          wireId,
        },
      };
    }
    const board = acceptedComponents.get(ref.boardId);
    if (!board) {
      return {
        ok: false,
        issue: {
          code: "UNKNOWN_BOARD",
          message: `Wire endpoint refers to unplaced board: "${ref.boardId}"`,
          wireId,
        },
      };
    }
    if (board.def.model.kind !== "BREADBOARD") {
      return {
        ok: false,
        issue: {
          code: "UNKNOWN_BOARD",
          message: `Wire endpoint board "${ref.boardId}" is not a breadboard`,
          wireId,
        },
      };
    }
    if (!isHoleInBounds(board.def.model.grid, ref.hole)) {
      return {
        ok: false,
        issue: {
          code: "HOLE_OUT_OF_BOUNDS",
          message: `Wire hole endpoint is out of bounds on board "${ref.boardId}"`,
          wireId,
        },
      };
    }
    return {
      ok: true,
      address: formatHoleAddress(ref.boardId, ref.hole),
      isHole: true,
    };
  } else {
    return {
      ok: false,
      issue: {
        code: "BAD_ID",
        message: "Unknown wire endpoint kind",
        wireId,
      },
    };
  }
}

// ---------------------------------------------------------------------------
// Main Net Builder
// ---------------------------------------------------------------------------

export function buildNets(
  snapshot: CircuitTopologySnapshot,
  getDef: (defId: SafeId) => ComponentDef | undefined,
  topologyEpoch: number
): NetBuildResult {
  const issues: NetBuildIssue[] = [];
  const dsu = new DisjointSetUnion();
  const occupiedHoles = new Set<PinAddress>();

  const acceptedComponents = new Map<SafeId, AcceptedComponent>();
  const seenInstanceIds = new Set<SafeId>();

  // 1. Nodes: every pin of every placed component
  for (const comp of snapshot.components) {
    if (!SAFE_ID_REGEX.test(comp.instanceId)) {
      issues.push({
        code: "BAD_ID",
        message: `Component instanceId fails safe regex: "${comp.instanceId}"`,
        instanceId: comp.instanceId,
      });
      continue;
    }

    if (seenInstanceIds.has(comp.instanceId)) {
      issues.push({
        code: "DUPLICATE_INSTANCE",
        message: `Duplicate component instanceId: "${comp.instanceId}"`,
        instanceId: comp.instanceId,
      });
      continue;
    }
    seenInstanceIds.add(comp.instanceId);

    if (!SAFE_ID_REGEX.test(comp.defId)) {
      issues.push({
        code: "BAD_ID",
        message: `Component defId fails safe regex: "${comp.defId}"`,
        instanceId: comp.instanceId,
      });
      continue;
    }

    const def = getDef(comp.defId);
    if (!def) {
      issues.push({
        code: "UNKNOWN_DEF",
        message: `Unknown component defId: "${comp.defId}"`,
        instanceId: comp.instanceId,
      });
      continue;
    }

    // Register all pins as nodes
    for (const pin of def.pins) {
      if (!SAFE_ID_REGEX.test(pin.id)) {
        issues.push({
          code: "BAD_ID",
          message: `Pin id fails safe regex: "${pin.id}"`,
          instanceId: comp.instanceId,
        });
        continue;
      }
      const pinAddr = formatPinAddress(comp.instanceId, pin.id);
      dsu.makeSet(pinAddr);
    }

    // 2. Internal groups: pins of the SAME instance sharing internalNetGroup are unioned.
    const groupsByName = new Map<string, PinAddress[]>();
    for (const pin of def.pins) {
      if (!SAFE_ID_REGEX.test(pin.id)) {
        continue;
      }
      if (pin.internalNetGroup !== undefined && pin.internalNetGroup !== "") {
        const pinAddr = formatPinAddress(comp.instanceId, pin.id);
        let list = groupsByName.get(pin.internalNetGroup);
        if (!list) {
          list = [];
          groupsByName.set(pin.internalNetGroup, list);
        }
        list.push(pinAddr);
      }
    }
    for (const list of groupsByName.values()) {
      if (list.length > 1) {
        for (let i = 1; i < list.length; i++) {
          dsu.union(list[0], list[i]);
        }
      }
    }

    acceptedComponents.set(comp.instanceId, { comp, def });
  }

  // 3. Breadboard mounting
  for (const { comp, def } of acceptedComponents.values()) {
    if (comp.placement.kind === "BREADBOARD") {
      // A part whose own def is kind BREADBOARD but is placed on a board => UNKNOWN_BOARD issue
      if (def.model.kind === "BREADBOARD") {
        issues.push({
          code: "UNKNOWN_BOARD",
          message: `A breadboard component cannot be placed on another breadboard: "${comp.instanceId}"`,
          instanceId: comp.instanceId,
        });
        continue;
      }

      const boardId = comp.placement.boardId;
      if (!SAFE_ID_REGEX.test(boardId)) {
        issues.push({
          code: "BAD_ID",
          message: `Board id fails safe regex: "${boardId}"`,
          instanceId: comp.instanceId,
        });
        continue;
      }

      const boardPart = acceptedComponents.get(boardId);
      if (!boardPart) {
        issues.push({
          code: "UNKNOWN_BOARD",
          message: `Mounted board instance not found: "${boardId}"`,
          instanceId: comp.instanceId,
        });
        continue;
      }

      if (boardPart.def.model.kind !== "BREADBOARD") {
        issues.push({
          code: "UNKNOWN_BOARD",
          message: `Mounted target "${boardId}" is not a breadboard`,
          instanceId: comp.instanceId,
        });
        continue;
      }

      const grid = boardPart.def.model.grid;
      const mountResult = mountedPinAddresses(
        grid,
        boardId,
        def.pins,
        comp.placement.anchorHole,
        comp.placement.quarterTurns
      );

      if (mountResult.ok) {
        for (const pin of def.pins) {
          if (!SAFE_ID_REGEX.test(pin.id)) {
            continue;
          }
          const pinAddr = formatPinAddress(comp.instanceId, pin.id);
          const holeAddr = mountResult.addresses[pin.id];
          if (holeAddr) {
            dsu.makeSet(holeAddr);
            occupiedHoles.add(holeAddr);
            dsu.union(pinAddr, holeAddr);
          }
        }
      } else {
        issues.push({
          code: "MOUNT_FAILED",
          message: `Mounting failed for instance "${comp.instanceId}": ${mountResult.reason}`,
          instanceId: comp.instanceId,
          reason: mountResult.reason,
        });
      }
    }
  }

  // 4. Wires
  const seenWireIds = new Set<SafeId>();
  const acceptedWires: Array<{ wireId: SafeId; addressA: PinAddress; addressB: PinAddress }> = [];
  for (const wire of snapshot.wires) {
    if (!SAFE_ID_REGEX.test(wire.id)) {
      issues.push({
        code: "BAD_ID",
        message: `Wire id fails safe regex: "${wire.id}"`,
        wireId: wire.id,
      });
      continue;
    }

    if (seenWireIds.has(wire.id)) {
      issues.push({
        code: "DUPLICATE_WIRE",
        message: `Duplicate wire id: "${wire.id}"`,
        wireId: wire.id,
      });
      continue;
    }
    seenWireIds.add(wire.id);

    const fromRes = resolveWireEndpoint(wire.from, wire.id, acceptedComponents);
    if (!fromRes.ok) {
      issues.push(fromRes.issue);
      continue;
    }

    const toRes = resolveWireEndpoint(wire.to, wire.id, acceptedComponents);
    if (!toRes.ok) {
      issues.push(toRes.issue);
      continue;
    }

    if (fromRes.isHole) {
      dsu.makeSet(fromRes.address);
      occupiedHoles.add(fromRes.address);
    }
    if (toRes.isHole) {
      dsu.makeSet(toRes.address);
      occupiedHoles.add(toRes.address);
    }

    dsu.union(fromRes.address, toRes.address);
    acceptedWires.push({
      wireId: wire.id,
      addressA: fromRes.address,
      addressB: toRes.address,
    });
  }

  // 5. Strips: per board, group occupied holes by getStripId; union all holes in a group
  const holesByStrip = new Map<
    string,
    Array<{ address: PinAddress; col: number; row: number }>
  >();
  for (const holeAddr of occupiedHoles) {
    const parsed = parseHoleAddress(holeAddr);
    if (parsed) {
      const board = acceptedComponents.get(parsed.boardId);
      if (board && board.def.model.kind === "BREADBOARD") {
        const stripId = getStripId(board.def.model.grid, parsed.boardId, parsed.hole);
        if (stripId !== null) {
          let list = holesByStrip.get(stripId);
          if (!list) {
            list = [];
            holesByStrip.set(stripId, list);
          }
          list.push({
            address: holeAddr,
            col: parsed.hole.col,
            row: parsed.hole.row,
          });
        }
      }
    }
  }
  for (const holeList of holesByStrip.values()) {
    if (holeList.length > 1) {
      for (let i = 1; i < holeList.length; i++) {
        dsu.union(holeList[0].address, holeList[i].address);
      }
    }
  }

  // 6. Nets construction
  const dsuRoots = dsu.getRoots();
  const rawNets: PinAddress[][] = [];
  for (const addrs of dsuRoots.values()) {
    addrs.sort(compareCodeUnits);
    rawNets.push(addrs);
  }
  rawNets.sort((gA, gB) => compareCodeUnits(gA[0], gB[0]));

  const nets: NetDescriptor[] = rawNets.map((pinAddresses, netIndex) => ({
    topologyEpoch,
    netIndex,
    netId: `net_${netIndex}`,
    pinAddresses,
  }));

  const netIndexByAddress = new Map<PinAddress, number>();
  for (const net of nets) {
    for (const addr of net.pinAddresses) {
      netIndexByAddress.set(addr, net.netIndex);
    }
  }

  // 7. Edges construction
  const edges: NetGraphEdge[] = [];

  const addEdge = (
    comp: PlacedComponent,
    kind: ComponentElectricalModel["kind"],
    role: NetEdgeRole,
    pinA: SafeId,
    pinB: SafeId
  ): void => {
    if (!SAFE_ID_REGEX.test(pinA) || !SAFE_ID_REGEX.test(pinB)) {
      return;
    }
    const addressA = formatPinAddress(comp.instanceId, pinA);
    const addressB = formatPinAddress(comp.instanceId, pinB);
    const netA = netIndexByAddress.get(addressA);
    const netB = netIndexByAddress.get(addressB);
    if (netA !== undefined && netB !== undefined) {
      edges.push({
        edgeId: `${comp.instanceId}:${pinA}->${pinB}`,
        instanceId: comp.instanceId,
        defId: comp.defId,
        kind,
        role,
        pinA,
        pinB,
        addressA,
        addressB,
        netA,
        netB,
      });
    }
  };

  for (const { comp, def } of acceptedComponents.values()) {
    const model = def.model;
    switch (model.kind) {
      case "RESISTOR":
        addEdge(comp, model.kind, "TWO_TERMINAL", model.pinA, model.pinB);
        break;
      case "GENERIC_PASSIVE":
        addEdge(comp, model.kind, "TWO_TERMINAL", model.pinA, model.pinB);
        break;
      case "LED":
        addEdge(comp, model.kind, "LED_FORWARD", model.anodePinId, model.cathodePinId);
        break;
      case "SWITCH":
        addEdge(comp, model.kind, "SWITCH_CONTACT", model.pinA, model.pinB);
        break;
      case "POTENTIOMETER":
        addEdge(comp, model.kind, "POT_A_WIPER", model.pinA, model.wiperPinId);
        addEdge(comp, model.kind, "POT_WIPER_B", model.wiperPinId, model.pinB);
        break;
      case "SOURCE":
        addEdge(comp, model.kind, "SOURCE", model.posPinId, model.negPinId);
        break;
      case "ACTUATOR_DC_MOTOR":
        addEdge(comp, model.kind, "MOTOR", model.pinA, model.pinB);
        break;
      case "ACTUATOR_SERVO":
      case "SENSOR_ULTRASONIC":
        addEdge(comp, model.kind, "LOAD_VCC_GND", model.vccPinId, model.gndPinId);
        break;
      case "MCU":
      case "ACTUATOR_MOTOR_DRIVER":
      case "BREADBOARD": {
        // Deferred in 1.3b; no edges in net graph
        break;
      }
      default: {
        const exhaustiveCheck: never = model;
        throw new Error(
          `Unhandled component model kind: ${(exhaustiveCheck as { kind: string }).kind}`
        );
      }
    }
  }

  edges.sort((e1, e2) => compareCodeUnits(e1.edgeId, e2.edgeId));

  // 8. Conductor graph construction (wires + breadboard strip chains)
  const conductorEdges: ConductorEdge[] = [];

  for (const w of acceptedWires) {
    const netIndex = netIndexByAddress.get(w.addressA);
    if (netIndex !== undefined) {
      conductorEdges.push({
        kind: "WIRE",
        edgeId: w.wireId,
        wireId: w.wireId,
        addressA: w.addressA,
        addressB: w.addressB,
        netIndex,
      });
    }
  }

  for (const [stripId, holeList] of holesByStrip.entries()) {
    if (holeList.length < 2) {
      continue;
    }
    holeList.sort((a, b) => a.col - b.col || a.row - b.row);
    const netIndex = netIndexByAddress.get(holeList[0].address);
    if (netIndex === undefined) {
      continue;
    }
    for (let i = 0; i < holeList.length - 1; i++) {
      conductorEdges.push({
        kind: "STRIP",
        edgeId: `${stripId}:${i}`,
        stripId,
        chainIndex: i,
        addressA: holeList[i].address,
        addressB: holeList[i + 1].address,
        netIndex,
      });
    }
  }

  conductorEdges.sort((a, b) => {
    if (a.kind !== b.kind) {
      return a.kind === "WIRE" ? -1 : 1;
    }
    if (a.kind === "WIRE" && b.kind === "WIRE") {
      return compareCodeUnits(a.wireId, b.wireId);
    }
    if (a.kind === "STRIP" && b.kind === "STRIP") {
      const stripCmp = compareCodeUnits(a.stripId, b.stripId);
      if (stripCmp !== 0) return stripCmp;
      return a.chainIndex - b.chainIndex;
    }
    return 0;
  });

  return {
    nets,
    netIndexByAddress,
    edges,
    conductorEdges,
    issues,
  };
}
