import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import * as THREE from "three";
import { describe, expect, it } from "vitest";
import { buildUnoScene } from "@/tools/uno/buildUno";
import { exportUnoGlb } from "@/tools/uno/exportUno";

const MIL_TO_MM = 0.0254;
const X_OFFSET_MM = 31.04;
const Z_OFFSET_MM = 26.67;
const HEADER_TOP_Y_MM = 3.85;
const BOARD_THICKNESS_MM = 1.6;
const HEADER_HEIGHT_MM = 8.5;
const BOARD_TOP_Y_MM = HEADER_TOP_Y_MM - HEADER_HEIGHT_MM; // -4.65 mm
const BOARD_MIN_X_MM = -X_OFFSET_MM; // -31.04 mm
const BOARD_MAX_X_MM = 2700 * MIL_TO_MM - X_OFFSET_MM; // +37.54 mm
const BOARD_MIN_Z_MM = Z_OFFSET_MM - 2100 * MIL_TO_MM; // -26.67 mm
const BOARD_MAX_Z_MM = Z_OFFSET_MM; // +26.67 mm

interface ExpectedPin {
  id: string;
  group: "power" | "analog" | "digital_high" | "digital_low";
  xMil: number;
  yMil: number;
}

const EXPECTED_PINS: ExpectedPin[] = [
  // Bottom headers (y = 100 mil)
  { id: "NC", group: "power", xMil: 1100, yMil: 100 },
  { id: "IOREF", group: "power", xMil: 1200, yMil: 100 },
  { id: "RESET", group: "power", xMil: 1300, yMil: 100 },
  { id: "3V3", group: "power", xMil: 1400, yMil: 100 },
  { id: "5V", group: "power", xMil: 1500, yMil: 100 },
  { id: "GND1", group: "power", xMil: 1600, yMil: 100 },
  { id: "GND2", group: "power", xMil: 1700, yMil: 100 },
  { id: "VIN", group: "power", xMil: 1800, yMil: 100 },
  { id: "A0", group: "analog", xMil: 2000, yMil: 100 },
  { id: "A1", group: "analog", xMil: 2100, yMil: 100 },
  { id: "A2", group: "analog", xMil: 2200, yMil: 100 },
  { id: "A3", group: "analog", xMil: 2300, yMil: 100 },
  { id: "A4", group: "analog", xMil: 2400, yMil: 100 },
  { id: "A5", group: "analog", xMil: 2500, yMil: 100 },
  // Top headers (y = 2000 mil)
  { id: "SCL", group: "digital_high", xMil: 740, yMil: 2000 },
  { id: "SDA", group: "digital_high", xMil: 840, yMil: 2000 },
  { id: "AREF", group: "digital_high", xMil: 940, yMil: 2000 },
  { id: "GND3", group: "digital_high", xMil: 1040, yMil: 2000 },
  { id: "D13", group: "digital_high", xMil: 1140, yMil: 2000 },
  { id: "D12", group: "digital_high", xMil: 1240, yMil: 2000 },
  { id: "D11", group: "digital_high", xMil: 1340, yMil: 2000 },
  { id: "D10", group: "digital_high", xMil: 1440, yMil: 2000 },
  { id: "D9", group: "digital_high", xMil: 1540, yMil: 2000 },
  { id: "D8", group: "digital_high", xMil: 1640, yMil: 2000 },
  { id: "D7", group: "digital_low", xMil: 1800, yMil: 2000 },
  { id: "D6", group: "digital_low", xMil: 1900, yMil: 2000 },
  { id: "D5", group: "digital_low", xMil: 2000, yMil: 2000 },
  { id: "D4", group: "digital_low", xMil: 2100, yMil: 2000 },
  { id: "D3", group: "digital_low", xMil: 2200, yMil: 2000 },
  { id: "D2", group: "digital_low", xMil: 2300, yMil: 2000 },
  { id: "D1", group: "digital_low", xMil: 2400, yMil: 2000 },
  { id: "D0", group: "digital_low", xMil: 2500, yMil: 2000 },
];

const EXPECTED_HOLES = [
  { name: "hole_1", xMil: 550, yMil: 100, safeOffsetMm: [0, -3] as const },
  { name: "hole_2", xMil: 600, yMil: 2000, safeOffsetMm: [0, 3] as const },
  { name: "hole_3", xMil: 2600, yMil: 300, safeOffsetMm: [-3, 0] as const },
  { name: "hole_4", xMil: 2600, yMil: 1400, safeOffsetMm: [-3, 0] as const },
];

interface ExpectedPart {
  name: string;
  xMil: number | null;
  yMil: number;
}

const EXPECTED_PARTS: ExpectedPart[] = [
  { name: "usb_b", xMil: null, yMil: 1500 },
  { name: "barrel_jack", xMil: 195, yMil: 307 },
  { name: "reset_button", xMil: 250, yMil: 1945 },
  { name: "icsp_header", xMil: 2555, yMil: 1100 },
  { name: "icsp1_header", xMil: 720, yMil: 1820 },
  { name: "atmega328p", xMil: 1825, yMil: 645 },
  { name: "crystal_16mhz", xMil: 745, yMil: 1030 },
  { name: "capacitor_1", xMil: 1005, yMil: 360 },
  { name: "capacitor_2", xMil: 725, yMil: 360 },
  { name: "atmega16u2", xMil: 785, yMil: 1365 },
  { name: "regulator", xMil: 305, yMil: 685 },
  { name: "diode_d1", xMil: 850, yMil: 110 },
  { name: "fuse_f1", xMil: 160, yMil: 1045 },
  { name: "opamp_u5", xMil: 750, yMil: 800 },
  { name: "resonator_y2", xMil: 1625, yMil: 980 },
  { name: "led_on", xMil: 2300, yMil: 1440 },
  { name: "led_rx", xMil: 1100, yMil: 1350 },
  { name: "led_tx", xMil: 1100, yMil: 1440 },
  { name: "led_l", xMil: 1100, yMil: 1660 },
  { name: "rn_1", xMil: 1100, yMil: 940 },
  { name: "rn_2", xMil: 1100, yMil: 1550 },
  { name: "rn_3", xMil: 505, yMil: 1450 },
  { name: "rn_4", xMil: 2300, yMil: 1330 },
];

function milToSceneXZ(xMil: number, yMil: number): { xMm: number; zMm: number } {
  return {
    xMm: xMil * MIL_TO_MM - X_OFFSET_MM,
    zMm: Z_OFFSET_MM - yMil * MIL_TO_MM,
  };
}

function getWorldPosition(obj: THREE.Object3D): THREE.Vector3 {
  const v = new THREE.Vector3();
  obj.getWorldPosition(v);
  return v;
}

function collectRaycastTargets(scene: THREE.Scene): THREE.Mesh[] {
  const targets: THREE.Mesh[] = [];
  scene.traverse((obj) => {
    if (obj instanceof THREE.Mesh && !obj.name.startsWith("pin_")) {
      targets.push(obj);
    }
  });
  return targets;
}

function countGeometryTriangles(geom: THREE.BufferGeometry): number {
  if (geom.index) {
    return Math.floor(geom.index.count / 3);
  }
  const pos = geom.getAttribute("position");
  return pos ? Math.floor(pos.count / 3) : 0;
}

function boxesOverlapXZ(a: THREE.Box3, b: THREE.Box3): boolean {
  return a.min.x < b.max.x && a.max.x > b.min.x && a.min.z < b.max.z && a.max.z > b.min.z;
}

describe("Arduino Uno R3 generated model", () => {
  it("1. has exactly 32 pin ids, all unique", () => {
    const scene = buildUnoScene();
    scene.updateMatrixWorld(true);
    const pinNodes: THREE.Object3D[] = [];
    scene.traverse((obj) => {
      if (obj.name.startsWith("pin_")) {
        pinNodes.push(obj);
      }
    });
    const ids = pinNodes.map((n) => n.name.slice("pin_".length));
    expect(ids).toHaveLength(32);
    expect(new Set(ids).size).toBe(32);
    expect(new Set(ids)).toEqual(new Set(EXPECTED_PINS.map((p) => p.id)));
  });

  it("2. each pin x and z in the built scene matches the layout table within 0.001 mm", () => {
    const scene = buildUnoScene();
    scene.updateMatrixWorld(true);
    for (const expected of EXPECTED_PINS) {
      const node = scene.getObjectByName(`pin_${expected.id}`);
      expect(node, `Missing pin_${expected.id}`).toBeDefined();
      const pos = getWorldPosition(node!);
      const { xMm, zMm } = milToSceneXZ(expected.xMil, expected.yMil);
      expect(Math.abs(pos.x * 1000 - xMm)).toBeLessThanOrEqual(0.001);
      expect(Math.abs(pos.z * 1000 - zMm)).toBeLessThanOrEqual(0.001);
    }
  });

  it("3. neighbours in a header are 2.54 mm apart and D8 to D7 is 4.064 mm", () => {
    const scene = buildUnoScene();
    scene.updateMatrixWorld(true);

    const groups: Array<ExpectedPin["group"]> = [
      "power",
      "analog",
      "digital_high",
      "digital_low",
    ];

    for (const group of groups) {
      const pins = EXPECTED_PINS.filter((p) => p.group === group);
      for (let i = 1; i < pins.length; i++) {
        const a = getWorldPosition(scene.getObjectByName(`pin_${pins[i - 1].id}`)!);
        const b = getWorldPosition(scene.getObjectByName(`pin_${pins[i].id}`)!);
        const distMm = Math.hypot((b.x - a.x) * 1000, (b.z - a.z) * 1000);
        expect(Math.abs(distMm - 2.54)).toBeLessThanOrEqual(0.001);
      }
    }

    const d8 = getWorldPosition(scene.getObjectByName("pin_D8")!);
    const d7 = getWorldPosition(scene.getObjectByName("pin_D7")!);
    const d8ToD7Mm = Math.hypot((d7.x - d8.x) * 1000, (d7.z - d8.z) * 1000);
    expect(Math.abs(d8ToD7Mm - 4.064)).toBeLessThanOrEqual(0.001);
  });

  it("4. downward ray at each pin centre (skipping pin_ markers) first hits at least 2 mm below header top", () => {
    const scene = buildUnoScene();
    scene.updateMatrixWorld(true);
    const targets = collectRaycastTargets(scene);
    const raycaster = new THREE.Raycaster();
    const down = new THREE.Vector3(0, -1, 0);

    for (const expected of EXPECTED_PINS) {
      const { xMm, zMm } = milToSceneXZ(expected.xMil, expected.yMil);
      raycaster.set(new THREE.Vector3(xMm / 1000, 0.02, zMm / 1000), down);
      const hits = raycaster.intersectObjects(targets, false);
      expect(hits.length, `No hit at pin ${expected.id}`).toBeGreaterThan(0);
      const hitYMm = hits[0].point.y * 1000;
      expect(
        hitYMm,
        `Pin ${expected.id} hit at y=${hitYMm.toFixed(3)} mm, expected <= ${(HEADER_TOP_Y_MM - 2).toFixed(3)} mm`
      ).toBeLessThanOrEqual(HEADER_TOP_Y_MM - 2 + 0.001);
    }
  });

  it("5. downward ray midway between neighbouring pins hits header top", () => {
    const scene = buildUnoScene();
    scene.updateMatrixWorld(true);
    const targets = collectRaycastTargets(scene);
    const raycaster = new THREE.Raycaster();
    const down = new THREE.Vector3(0, -1, 0);

    const groups: Array<ExpectedPin["group"]> = [
      "power",
      "analog",
      "digital_high",
      "digital_low",
    ];

    for (const group of groups) {
      const pins = EXPECTED_PINS.filter((p) => p.group === group);
      for (let i = 1; i < pins.length; i++) {
        const a = milToSceneXZ(pins[i - 1].xMil, pins[i - 1].yMil);
        const b = milToSceneXZ(pins[i].xMil, pins[i].yMil);
        const midX = (a.xMm + b.xMm) / 2000;
        const midZ = (a.zMm + b.zMm) / 2000;
        raycaster.set(new THREE.Vector3(midX, 0.02, midZ), down);
        const hits = raycaster.intersectObjects(targets, false);
        expect(hits.length).toBeGreaterThan(0);
        const hitYMm = hits[0].point.y * 1000;
        expect(Math.abs(hitYMm - HEADER_TOP_Y_MM)).toBeLessThanOrEqual(0.01);
      }
    }
  });

  it("6. built bounding box equals [0.07508, 0.0125, 0.05334] m and is centred within 0.01 mm", () => {
    const scene = buildUnoScene();
    scene.updateMatrixWorld(true);
    const box = new THREE.Box3().setFromObject(scene);
    const size = new THREE.Vector3();
    const center = new THREE.Vector3();
    box.getSize(size);
    box.getCenter(center);

    expect(Math.abs(size.x - 0.07508) * 1000).toBeLessThanOrEqual(0.01);
    expect(Math.abs(size.y - 0.0125) * 1000).toBeLessThanOrEqual(0.01);
    expect(Math.abs(size.z - 0.05334) * 1000).toBeLessThanOrEqual(0.01);

    expect(Math.abs(center.x) * 1000).toBeLessThanOrEqual(0.01);
    expect(Math.abs(center.y) * 1000).toBeLessThanOrEqual(0.01);
    expect(Math.abs(center.z) * 1000).toBeLessThanOrEqual(0.01);
  });

  it("7. downward ray through each mounting hole misses the board; ray 3 mm beside it hits", () => {
    const scene = buildUnoScene();
    scene.updateMatrixWorld(true);
    const board = scene.getObjectByName("board_pcb");
    expect(board, "Missing board_pcb").toBeDefined();
    const raycaster = new THREE.Raycaster();
    const down = new THREE.Vector3(0, -1, 0);

    for (const hole of EXPECTED_HOLES) {
      expect(scene.getObjectByName(hole.name), `Missing ${hole.name}`).toBeDefined();
      const { xMm, zMm } = milToSceneXZ(hole.xMil, hole.yMil);

      raycaster.set(new THREE.Vector3(xMm / 1000, 0.02, zMm / 1000), down);
      const holeHits = raycaster.intersectObject(board!, false);
      expect(holeHits.length, `Ray through ${hole.name} should miss board`).toBe(0);

      const rimOffsetsMm: ReadonlyArray<readonly [number, number]> = [
        [1.4, 0],
        [-1.4, 0],
        [0, 1.4],
        [0, -1.4],
      ];
      for (const [ox, oz] of rimOffsetsMm) {
        raycaster.set(new THREE.Vector3((xMm + ox) / 1000, 0.02, (zMm + oz) / 1000), down);
        const rimHits = raycaster.intersectObject(board!, false);
        expect(
          rimHits.length,
          `Ray at ${hole.name} offset (${ox}, ${oz}) mm should miss board`
        ).toBe(0);
      }

      const besideX = (xMm + hole.safeOffsetMm[0]) / 1000;
      const besideZ = (zMm + hole.safeOffsetMm[1]) / 1000;
      raycaster.set(new THREE.Vector3(besideX, 0.02, besideZ), down);
      const besideHits = raycaster.intersectObject(board!, false);
      expect(besideHits.length, `Ray 3 mm beside ${hole.name} should hit board`).toBeGreaterThan(0);
      expect(Math.abs(besideHits[0].point.y * 1000 - BOARD_TOP_Y_MM)).toBeLessThanOrEqual(0.01);
    }

    expect(BOARD_TOP_Y_MM - BOARD_THICKNESS_MM).toBeCloseTo(-6.25, 5);
  });

  it("8. two builds give identical bytes and equal the committed public/models/arduino_uno.glb", async () => {
    const bytesA = await exportUnoGlb();
    const bytesB = await exportUnoGlb();
    expect(Buffer.compare(Buffer.from(bytesA), Buffer.from(bytesB))).toBe(0);

    const repoRoot = fileURLToPath(new URL("../../", import.meta.url));
    const glbPath = path.join(repoRoot, "public", "models", "arduino_uno.glb");
    expect(fs.existsSync(glbPath)).toBe(true);
    const committed = fs.readFileSync(glbPath);
    expect(Buffer.compare(Buffer.from(bytesA), committed)).toBe(0);
  });

  it("9. pin top y equals 3.85 mm for all 32 pins", () => {
    const scene = buildUnoScene();
    scene.updateMatrixWorld(true);
    for (const expected of EXPECTED_PINS) {
      const node = scene.getObjectByName(`pin_${expected.id}`);
      expect(node, `Missing pin_${expected.id}`).toBeDefined();
      const pos = getWorldPosition(node!);
      expect(Math.abs(pos.y * 1000 - HEADER_TOP_Y_MM)).toBeLessThanOrEqual(0.001);
    }
  });

  it("10. has 32 label_ nodes, each with at least 1 triangle and inside the board outline", () => {
    const scene = buildUnoScene();
    scene.updateMatrixWorld(true);
    const labelNodes: THREE.Mesh[] = [];
    scene.traverse((obj) => {
      if (obj instanceof THREE.Mesh && obj.name.startsWith("label_")) {
        labelNodes.push(obj);
      }
    });

    expect(labelNodes).toHaveLength(32);
    const labelIds = labelNodes.map((n) => n.name.slice("label_".length));
    expect(new Set(labelIds)).toEqual(new Set(EXPECTED_PINS.map((p) => p.id)));

    for (const mesh of labelNodes) {
      expect(countGeometryTriangles(mesh.geometry)).toBeGreaterThanOrEqual(1);
      const box = new THREE.Box3().setFromObject(mesh);
      expect(box.min.x * 1000).toBeGreaterThanOrEqual(BOARD_MIN_X_MM);
      expect(box.max.x * 1000).toBeLessThanOrEqual(BOARD_MAX_X_MM);
      expect(box.min.z * 1000).toBeGreaterThanOrEqual(BOARD_MIN_Z_MM);
      expect(box.max.z * 1000).toBeLessThanOrEqual(BOARD_MAX_Z_MM);
    }
  });

  it("11. each label bbox centre is within 1.27 mm of its pin x and 1.5 to 4 mm in z", () => {
    const scene = buildUnoScene();
    scene.updateMatrixWorld(true);
    for (const expected of EXPECTED_PINS) {
      const pinNode = scene.getObjectByName(`pin_${expected.id}`);
      const labelNode = scene.getObjectByName(`label_${expected.id}`);
      expect(pinNode, `Missing pin_${expected.id}`).toBeDefined();
      expect(labelNode, `Missing label_${expected.id}`).toBeDefined();
      const pinPos = getWorldPosition(pinNode!);
      const labelBox = new THREE.Box3().setFromObject(labelNode!);
      const labelCenter = new THREE.Vector3();
      labelBox.getCenter(labelCenter);

      const dxMm = Math.abs(labelCenter.x - pinPos.x) * 1000;
      const dzMm = Math.abs(labelCenter.z - pinPos.z) * 1000;
      expect(dxMm, `label_${expected.id} dx=${dxMm.toFixed(3)} mm`).toBeLessThanOrEqual(1.27);
      expect(dzMm, `label_${expected.id} dz=${dzMm.toFixed(3)} mm`).toBeGreaterThanOrEqual(1.5);
      expect(dzMm, `label_${expected.id} dz=${dzMm.toFixed(3)} mm`).toBeLessThanOrEqual(4.0);
    }
  });

  it("12. each named part exists and its bbox centre x,z matches the board table within 0.5 mm", () => {
    const scene = buildUnoScene();
    scene.updateMatrixWorld(true);

    for (const expected of EXPECTED_PARTS) {
      const node = scene.getObjectByName(expected.name);
      expect(node, `Missing ${expected.name}`).toBeDefined();
      const box = new THREE.Box3().setFromObject(node!);
      const center = new THREE.Vector3();
      box.getCenter(center);
      const { xMm, zMm } = milToSceneXZ(expected.xMil ?? 0, expected.yMil);

      if (expected.xMil !== null) {
        const dxMm = Math.abs(center.x * 1000 - xMm);
        expect(dxMm, `${expected.name} dx=${dxMm.toFixed(3)} mm`).toBeLessThanOrEqual(0.5);
      }
      const dzMm = Math.abs(center.z * 1000 - zMm);
      expect(dzMm, `${expected.name} dz=${dzMm.toFixed(3)} mm`).toBeLessThanOrEqual(0.5);
    }

    const icspHeader = scene.getObjectByName("icsp_header");
    expect(icspHeader, "Missing icsp_header").toBeDefined();
    const icspSize = new THREE.Box3().setFromObject(icspHeader!).getSize(new THREE.Vector3());
    expect(icspSize.z, "icsp_header should be longer in z than x").toBeGreaterThan(icspSize.x);

    const icsp1Header = scene.getObjectByName("icsp1_header");
    expect(icsp1Header, "Missing icsp1_header").toBeDefined();
    const icsp1Size = new THREE.Box3().setFromObject(icsp1Header!).getSize(new THREE.Vector3());
    expect(icsp1Size.x, "icsp1_header should be longer in x than z").toBeGreaterThan(icsp1Size.z);
  });

  it("13. all named parts exist and no label_ bbox overlaps any part or header shell in x-z", () => {
    const scene = buildUnoScene();
    scene.updateMatrixWorld(true);

    const partBoxes = EXPECTED_PARTS.map((expected) => {
      const node = scene.getObjectByName(expected.name);
      expect(node, `Missing ${expected.name}`).toBeDefined();
      return { name: expected.name, box: new THREE.Box3().setFromObject(node!) };
    });

    const shellBoxes = ["power", "analog", "digital_high", "digital_low"].map((group) => {
      const name = `header_${group}_shell`;
      const node = scene.getObjectByName(name);
      expect(node, `Missing ${name}`).toBeDefined();
      return { name, box: new THREE.Box3().setFromObject(node!) };
    });

    const labelNodes: THREE.Mesh[] = [];
    scene.traverse((obj) => {
      if (obj instanceof THREE.Mesh && obj.name.startsWith("label_")) {
        labelNodes.push(obj);
      }
    });
    expect(labelNodes).toHaveLength(32);

    const obstacles = [...partBoxes, ...shellBoxes];
    for (const label of labelNodes) {
      const labelBox = new THREE.Box3().setFromObject(label);
      for (const obstacle of obstacles) {
        expect(
          boxesOverlapXZ(labelBox, obstacle.box),
          `${label.name} overlaps ${obstacle.name} in x-z`
        ).toBe(false);
      }
    }
  });
});
