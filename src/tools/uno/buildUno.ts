import * as THREE from "three";
import {
  BOARD_BOTTOM_Y_MM,
  BOARD_HEIGHT_MM,
  BOARD_THICKNESS_MM,
  BOARD_TOP_Y_MM,
  BOARD_WIDTH_MM,
  HEADER_HEIGHT_MM,
  HEADER_RECESS_DEPTH_MM,
  HEADER_RECESS_SIZE_MM,
  HEADER_TOP_Y_MM,
  HEADER_WIDTH_MM,
  MM_TO_M,
  MOUNTING_HOLES,
  UNO_HEADERS,
  UNO_PART_CENTERS,
  USB_PROTRUDE_MM,
  X_OFFSET_MM,
  Z_OFFSET_MM,
  type HeaderGroupSpec,
} from "./unoLayout.ts";

// Minimal deterministic 3x5 vector stroke segments: [x0, y0, x1, y1] in [0..1, 0..1]
type Stroke = readonly [number, number, number, number];

const GLYPHS: Record<string, readonly Stroke[]> = {
  "0": [[0, 0, 1, 0], [1, 0, 1, 1], [1, 1, 0, 1], [0, 1, 0, 0]],
  "1": [[0.5, 0, 0.5, 1], [0.2, 0.8, 0.5, 1], [0.2, 0, 0.8, 0]],
  "2": [[0, 1, 1, 1], [1, 1, 1, 0.5], [1, 0.5, 0, 0.5], [0, 0.5, 0, 0], [0, 0, 1, 0]],
  "3": [[0, 1, 1, 1], [1, 1, 1, 0], [0, 0.5, 1, 0.5], [0, 0, 1, 0]],
  "4": [[0, 1, 0, 0.5], [0, 0.5, 1, 0.5], [1, 1, 1, 0]],
  "5": [[1, 1, 0, 1], [0, 1, 0, 0.5], [0, 0.5, 1, 0.5], [1, 0.5, 1, 0], [1, 0, 0, 0]],
  "6": [[1, 1, 0, 1], [0, 1, 0, 0], [0, 0, 1, 0], [1, 0, 1, 0.5], [1, 0.5, 0, 0.5]],
  "7": [[0, 1, 1, 1], [1, 1, 0.5, 0]],
  "8": [[0, 0, 1, 0], [1, 0, 1, 1], [1, 1, 0, 1], [0, 1, 0, 0], [0, 0.5, 1, 0.5]],
  "9": [[0, 0, 1, 0], [1, 0, 1, 1], [1, 1, 0, 1], [0, 1, 0, 0.5], [0, 0.5, 1, 0.5]],
  A: [[0, 0, 0.5, 1], [0.5, 1, 1, 0], [0.2, 0.4, 0.8, 0.4]],
  C: [[1, 1, 0, 1], [0, 1, 0, 0], [0, 0, 1, 0]],
  D: [[0, 0, 0, 1], [0, 1, 0.75, 1], [0.75, 1, 1, 0.75], [1, 0.75, 1, 0.25], [1, 0.25, 0.75, 0], [0.75, 0, 0, 0]],
  E: [[1, 1, 0, 1], [0, 1, 0, 0], [0, 0, 1, 0], [0, 0.5, 0.75, 0.5]],
  F: [[1, 1, 0, 1], [0, 1, 0, 0], [0, 0.5, 0.75, 0.5]],
  G: [[1, 1, 0, 1], [0, 1, 0, 0], [0, 0, 1, 0], [1, 0, 1, 0.5], [0.5, 0.5, 1, 0.5]],
  I: [[0.2, 1, 0.8, 1], [0.5, 1, 0.5, 0], [0.2, 0, 0.8, 0]],
  L: [[0, 1, 0, 0], [0, 0, 1, 0]],
  N: [[0, 0, 0, 1], [0, 1, 1, 0], [1, 0, 1, 1]],
  O: [[0, 0, 1, 0], [1, 0, 1, 1], [1, 1, 0, 1], [0, 1, 0, 0]],
  R: [[0, 0, 0, 1], [0, 1, 1, 1], [1, 1, 1, 0.5], [1, 0.5, 0, 0.5], [0.3, 0.5, 1, 0]],
  S: [[1, 1, 0, 1], [0, 1, 0, 0.5], [0, 0.5, 1, 0.5], [1, 0.5, 1, 0], [1, 0, 0, 0]],
  T: [[0, 1, 1, 1], [0.5, 1, 0.5, 0]],
  U: [[0, 1, 0, 0], [0, 0, 1, 0], [1, 0, 1, 1]],
  V: [[0, 1, 0.5, 0], [0.5, 0, 1, 1]],
  " ": [],
};

function buildFlatTextGeometry(
  text: string,
  charWidthM: number,
  charHeightM: number,
  strokeWidthM: number
): THREE.BufferGeometry {
  const positions: number[] = [];
  const indices: number[] = [];
  const stepX = charWidthM * 1.35;
  const totalWidth = text.length > 0 ? (text.length - 1) * stepX + charWidthM : 0;
  const startX = -totalWidth / 2;
  const halfStroke = strokeWidthM / 2;

  let vertCount = 0;

  for (let c = 0; c < text.length; c++) {
    const ch = text[c].toUpperCase();
    const strokes = GLYPHS[ch] ?? [];
    const ox = startX + c * stepX;
    const oz = -charHeightM / 2;

    for (const [x0, y0, x1, y1] of strokes) {
      const ax = ox + x0 * charWidthM;
      const az = oz + (1 - y0) * charHeightM;
      const bx = ox + x1 * charWidthM;
      const bz = oz + (1 - y1) * charHeightM;

      const dx = bx - ax;
      const dz = bz - az;
      const len = Math.hypot(dx, dz);
      if (len < 1e-9) continue;

      const nx = (-dz / len) * halfStroke;
      const nz = (dx / len) * halfStroke;

      positions.push(
        ax + nx, 0, az + nz,
        ax - nx, 0, az - nz,
        bx - nx, 0, bz - nz,
        bx + nx, 0, bz + nz
      );

      indices.push(
        vertCount, vertCount + 1, vertCount + 2,
        vertCount, vertCount + 2, vertCount + 3
      );
      vertCount += 4;
    }
  }

  const geom = new THREE.BufferGeometry();
  geom.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  geom.setIndex(indices);
  geom.computeVertexNormals();
  return geom;
}

function buildBoardGeometry(): THREE.BufferGeometry {
  // Shape in X (scene X) and Y (negated scene Z after rotateX(-PI/2))
  const minX = -X_OFFSET_MM * MM_TO_M;
  const maxX = (BOARD_WIDTH_MM - X_OFFSET_MM) * MM_TO_M;
  const minZ = (Z_OFFSET_MM - BOARD_HEIGHT_MM) * MM_TO_M;
  const maxZ = Z_OFFSET_MM * MM_TO_M;

  // In shape XY before rotateX(-PI/2): shape.x = scene.x, shape.y = -scene.z
  const yBottom = -maxZ;
  const yTop = -minZ;

  // Cosmetic Uno R3 outline notches on the right edge (+X) while preserving exact bbox extremes
  const notchX = maxX - 0.0025;
  const shape = new THREE.Shape();
  shape.moveTo(minX, yBottom);
  shape.lineTo(notchX, yBottom);
  shape.lineTo(notchX, yBottom + 0.003);
  shape.lineTo(maxX, yBottom + 0.0055);
  shape.lineTo(maxX, yTop - 0.015);
  shape.lineTo(notchX, yTop - 0.0125);
  shape.lineTo(notchX, yTop);
  shape.lineTo(minX, yTop);
  shape.closePath();

  for (const hole of MOUNTING_HOLES) {
    const holePath = new THREE.Path();
    holePath.absarc(
      hole.xMm * MM_TO_M,
      -hole.zMm * MM_TO_M,
      (hole.diameterMm / 2) * MM_TO_M,
      0,
      Math.PI * 2,
      true
    );
    shape.holes.push(holePath);
  }

  const extrude = new THREE.ExtrudeGeometry(shape, {
    depth: BOARD_THICKNESS_MM * MM_TO_M,
    bevelEnabled: false,
    curveSegments: 16,
  });
  // Extrude goes +Z in local space [0, thickness]; rotateX(-PI/2) maps local +Z -> world +Y, local +Y -> world -Z
  extrude.rotateX(-Math.PI / 2);
  extrude.translate(0, BOARD_BOTTOM_Y_MM * MM_TO_M, 0);
  return extrude;
}

function buildHeaderGroup(
  spec: HeaderGroupSpec,
  plasticMat: THREE.Material,
  contactMat: THREE.Material
): THREE.Group {
  const group = new THREE.Group();
  group.name = `header_${spec.group}`;

  const firstPin = spec.pins[0];
  const lastPin = spec.pins[spec.pins.length - 1];
  const halfW = (HEADER_WIDTH_MM / 2) * MM_TO_M;
  const minX = firstPin.xMm * MM_TO_M - halfW;
  const maxX = lastPin.xMm * MM_TO_M + halfW;
  const centerZ = firstPin.zMm * MM_TO_M;
  const minZ = centerZ - halfW;
  const maxZ = centerZ + halfW;

  const baseHeightM = (HEADER_HEIGHT_MM - HEADER_RECESS_DEPTH_MM) * MM_TO_M;
  const baseGeom = new THREE.BoxGeometry(maxX - minX, baseHeightM, maxZ - minZ);
  const baseMesh = new THREE.Mesh(baseGeom, plasticMat);
  baseMesh.name = `header_${spec.group}_base`;
  baseMesh.position.set(
    (minX + maxX) / 2,
    BOARD_TOP_Y_MM * MM_TO_M + baseHeightM / 2,
    centerZ
  );
  group.add(baseMesh);

  // Upper shell with real square recesses around each pin
  const shellShape = new THREE.Shape();
  shellShape.moveTo(minX, -maxZ);
  shellShape.lineTo(maxX, -maxZ);
  shellShape.lineTo(maxX, -minZ);
  shellShape.lineTo(minX, -minZ);
  shellShape.closePath();

  const halfRecess = (HEADER_RECESS_SIZE_MM / 2) * MM_TO_M;
  for (const pin of spec.pins) {
    const px = pin.xMm * MM_TO_M;
    const py = -pin.zMm * MM_TO_M;
    const recess = new THREE.Path();
    recess.moveTo(px - halfRecess, py - halfRecess);
    recess.lineTo(px - halfRecess, py + halfRecess);
    recess.lineTo(px + halfRecess, py + halfRecess);
    recess.lineTo(px + halfRecess, py - halfRecess);
    recess.closePath();
    shellShape.holes.push(recess);
  }

  const shellHeightM = HEADER_RECESS_DEPTH_MM * MM_TO_M;
  const shellGeom = new THREE.ExtrudeGeometry(shellShape, {
    depth: shellHeightM,
    bevelEnabled: false,
  });
  shellGeom.rotateX(-Math.PI / 2);
  shellGeom.translate(0, (HEADER_TOP_Y_MM - HEADER_RECESS_DEPTH_MM) * MM_TO_M, 0);

  const shellMesh = new THREE.Mesh(shellGeom, plasticMat);
  shellMesh.name = `header_${spec.group}_shell`;
  group.add(shellMesh);

  // Metallic contact floor inside each recess + pin_<id> marker at header top
  const contactFloorY = (HEADER_TOP_Y_MM - HEADER_RECESS_DEPTH_MM) * MM_TO_M + 0.0001;
  for (const pin of spec.pins) {
    const contactGeom = new THREE.BoxGeometry(0.0007, 0.0002, 0.0007);
    const contactMesh = new THREE.Mesh(contactGeom, contactMat);
    contactMesh.name = `contact_${pin.id}`;
    contactMesh.position.set(pin.xMm * MM_TO_M, contactFloorY, pin.zMm * MM_TO_M);
    group.add(contactMesh);

    const marker = new THREE.Object3D();
    marker.name = `pin_${pin.id}`;
    marker.position.set(
      pin.xMm * MM_TO_M,
      HEADER_TOP_Y_MM * MM_TO_M,
      pin.zMm * MM_TO_M
    );
    group.add(marker);
  }

  return group;
}

// Component centres are reference positions from the official Arduino Uno Rev3e
// board file (CC BY-SA 4.0); no CAD geometry, footprints, silkscreen art or traces
// are copied. Everything below is original procedural Three.js geometry. Body
// dimensions are approximate; pin, header and mounting-hole positions are exact.
interface UnoMaterials {
  blackPlastic: THREE.Material;
  silverMetal: THREE.Material;
  gold: THREE.Material;
  chip: THREE.Material;
  darkCavity: THREE.Material;
  redButton: THREE.Material;
  ledBody: THREE.Material;
  fuseBody: THREE.Material;
  pin1Dot: THREE.Material;
}

const mm = (valueMm: number): number => valueMm * MM_TO_M;

function getPartCenter(name: string): { xMm: number; zMm: number } {
  const center = UNO_PART_CENTERS[name];
  if (!center || center.xMm === null) {
    throw new Error(`Missing Uno part center: ${name}`);
  }
  return { xMm: center.xMm, zMm: center.zMm };
}

function makePartGroup(
  name: string,
  xMm: number,
  zMm: number,
  boardTopM: number
): THREE.Group {
  const group = new THREE.Group();
  group.name = name;
  group.position.set(mm(xMm), boardTopM, mm(zMm));
  return group;
}

function addBox(
  group: THREE.Group,
  widthMm: number,
  heightMm: number,
  depthMm: number,
  material: THREE.Material,
  xMm = 0,
  zMm = 0,
  bottomMm = 0
): THREE.Mesh {
  const mesh = new THREE.Mesh(
    new THREE.BoxGeometry(mm(widthMm), mm(heightMm), mm(depthMm)),
    material
  );
  mesh.position.set(mm(xMm), mm(bottomMm + heightMm / 2), mm(zMm));
  group.add(mesh);
  return mesh;
}

function addCylinderY(
  group: THREE.Group,
  radiusMm: number,
  heightMm: number,
  radialSegments: number,
  material: THREE.Material,
  xMm = 0,
  zMm = 0,
  bottomMm = 0
): THREE.Mesh {
  const mesh = new THREE.Mesh(
    new THREE.CylinderGeometry(
      mm(radiusMm),
      mm(radiusMm),
      mm(heightMm),
      radialSegments
    ),
    material
  );
  mesh.position.set(mm(xMm), mm(bottomMm + heightMm / 2), mm(zMm));
  group.add(mesh);
  return mesh;
}

function addCylinderX(
  group: THREE.Group,
  radiusMm: number,
  lengthMm: number,
  radialSegments: number,
  material: THREE.Material,
  xMm: number,
  yMm: number,
  zMm: number
): THREE.Mesh {
  const mesh = new THREE.Mesh(
    new THREE.CylinderGeometry(
      mm(radiusMm),
      mm(radiusMm),
      mm(lengthMm),
      radialSegments
    ),
    material
  );
  mesh.rotation.z = Math.PI / 2;
  mesh.position.set(mm(xMm), mm(yMm), mm(zMm));
  group.add(mesh);
  return mesh;
}

function buildUsbB(mats: UnoMaterials, boardTopM: number): THREE.Group {
  const usbLengthMm = 16;
  const usbWidthMm = 12;
  const usbHeightMm = 10.9; // -4.65 mm + 10.9 mm = +6.25 mm
  const centerX = -X_OFFSET_MM - USB_PROTRUDE_MM + usbLengthMm / 2;
  const group = makePartGroup(
    "usb_b",
    centerX,
    UNO_PART_CENTERS.usb_b.zMm,
    boardTopM
  );
  const wallMm = 1.0;

  // Hollow metal shell with a dark cavity and visible opening on the -X face.
  addBox(
    group,
    usbLengthMm,
    wallMm,
    usbWidthMm,
    mats.silverMetal,
    0,
    0,
    usbHeightMm - wallMm
  );
  addBox(group, usbLengthMm, wallMm, usbWidthMm, mats.silverMetal, 0, 0, 0);
  addBox(
    group,
    usbLengthMm,
    usbHeightMm,
    wallMm,
    mats.silverMetal,
    0,
    (usbWidthMm - wallMm) / 2,
    0
  );
  addBox(
    group,
    usbLengthMm,
    usbHeightMm,
    wallMm,
    mats.silverMetal,
    0,
    -(usbWidthMm - wallMm) / 2,
    0
  );
  addBox(
    group,
    wallMm,
    usbHeightMm,
    usbWidthMm,
    mats.silverMetal,
    usbLengthMm / 2 - wallMm / 2,
    0,
    0
  );
  addBox(
    group,
    usbLengthMm - 2 * wallMm,
    usbHeightMm - 2 * wallMm,
    usbWidthMm - 2 * wallMm,
    mats.darkCavity,
    0,
    0,
    wallMm
  );
  return group;
}

function buildBarrelJack(mats: UnoMaterials, boardTopM: number): THREE.Group {
  const center = getPartCenter("barrel_jack");
  const group = makePartGroup("barrel_jack", center.xMm, center.zMm, boardTopM);
  const widthMm = 13.5;
  const depthMm = 9.0;
  const heightMm = 10.5;

  addBox(group, widthMm, heightMm, depthMm, mats.blackPlastic, 0, 0, 0);

  // Round socket and metal pin on the -X face.
  const frontX = -widthMm / 2;
  const socketY = heightMm / 2;
  const bezelLengthMm = 0.25;
  addCylinderX(
    group,
    3.2,
    bezelLengthMm,
    16,
    mats.silverMetal,
    frontX - 0.075 + bezelLengthMm / 2,
    socketY,
    0
  );
  const socketLengthMm = 0.35;
  addCylinderX(
    group,
    2.7,
    socketLengthMm,
    16,
    mats.darkCavity,
    frontX - 0.125 + socketLengthMm / 2,
    socketY,
    0
  );
  const pinLengthMm = 0.5;
  addCylinderX(
    group,
    0.55,
    pinLengthMm,
    12,
    mats.silverMetal,
    frontX - 0.18 + pinLengthMm / 2,
    socketY,
    0
  );
  return group;
}

function buildResetButton(mats: UnoMaterials, boardTopM: number): THREE.Group {
  const center = getPartCenter("reset_button");
  const group = makePartGroup("reset_button", center.xMm, center.zMm, boardTopM);
  const baseHeightMm = 1.8;
  addBox(group, 6.0, baseHeightMm, 6.0, mats.silverMetal, 0, 0, 0);
  addCylinderY(group, 2.1, 1.8, 16, mats.redButton, 0, 0, baseHeightMm);
  return group;
}

function buildIcspHeader(
  name: string,
  colsX: number,
  rowsZ: number,
  baseDepthMm: number | null,
  mats: UnoMaterials,
  boardTopM: number
): THREE.Group {
  const center = getPartCenter(name);
  const group = makePartGroup(name, center.xMm, center.zMm, boardTopM);
  const pitchMm = 2.54;
  const baseWidthMm = colsX * pitchMm;
  const depthMm = baseDepthMm ?? rowsZ * pitchMm;

  addBox(group, baseWidthMm, 2.5, depthMm, mats.blackPlastic, 0, 0, 0);
  for (let col = 0; col < colsX; col++) {
    const px = (col - (colsX - 1) / 2) * pitchMm;
    for (let row = 0; row < rowsZ; row++) {
      const pz = (row - (rowsZ - 1) / 2) * pitchMm;
      addBox(group, 0.64, 6.0, 0.64, mats.gold, px, pz, 0);
    }
  }
  return group;
}

function buildAtmega328p(mats: UnoMaterials, boardTopM: number): THREE.Group {
  const center = getPartCenter("atmega328p");
  const group = makePartGroup("atmega328p", center.xMm, center.zMm, boardTopM);
  const bodyLengthMm = 35.0;
  const bodyWidthMm = 6.4;
  const bodyHeightMm = 3.2;
  const bodyBottomMm = 0.6;
  const rowOffsetMm = 150 * 0.0254; // 3.81 mm, rows at y = 495 and 795 mil

  addBox(
    group,
    bodyLengthMm,
    bodyHeightMm,
    bodyWidthMm,
    mats.chip,
    0,
    0,
    bodyBottomMm
  );

  for (let i = 0; i < 14; i++) {
    const px = (i - 6.5) * 2.54; // x = 1175..2475 mil, step 100 mil
    for (const side of [-1, 1]) {
      const pinZ = side * rowOffsetMm;
      addBox(group, 0.64, 1.2, 0.64, mats.silverMetal, px, pinZ, 0);
      const shoulderDepthMm = rowOffsetMm - bodyWidthMm / 2 + 0.2;
      const shoulderCenterZ =
        side * (bodyWidthMm / 2 - 0.2 + shoulderDepthMm / 2);
      addBox(
        group,
        0.64,
        0.35,
        shoulderDepthMm,
        mats.silverMetal,
        px,
        shoulderCenterZ,
        0.85
      );
    }
  }

  addCylinderY(
    group,
    0.4,
    0.07,
    8,
    mats.pin1Dot,
    -15.6,
    -2.2,
    bodyBottomMm + bodyHeightMm - 0.01
  );
  return group;
}

function buildAtmega16u2(mats: UnoMaterials, boardTopM: number): THREE.Group {
  const center = getPartCenter("atmega16u2");
  const group = makePartGroup("atmega16u2", center.xMm, center.zMm, boardTopM);
  const bodySizeMm = 5.0;
  const bodyHeightMm = 1.6;
  const bodyBottomMm = 0.35;

  addBox(
    group,
    bodySizeMm,
    bodyHeightMm,
    bodySizeMm,
    mats.chip,
    0,
    0,
    bodyBottomMm
  );

  const legOffsetsMm: number[] = [];
  for (let i = 0; i < 8; i++) {
    legOffsetsMm.push((i - 3.5) * 0.5);
  }
  const halfBodyMm = bodySizeMm / 2;
  const legCenterOffsetMm = halfBodyMm + 0.2;
  for (const side of [-1, 1]) {
    for (const offset of legOffsetsMm) {
      addBox(
        group,
        0.7,
        0.45,
        0.28,
        mats.silverMetal,
        side * legCenterOffsetMm,
        offset,
        0.15
      );
      addBox(
        group,
        0.28,
        0.45,
        0.7,
        mats.silverMetal,
        offset,
        side * legCenterOffsetMm,
        0.15
      );
    }
  }

  addCylinderY(
    group,
    0.3,
    0.06,
    8,
    mats.pin1Dot,
    -1.85,
    -1.85,
    bodyBottomMm + bodyHeightMm - 0.01
  );
  return group;
}

function buildRegulator(mats: UnoMaterials, boardTopM: number): THREE.Group {
  const center = getPartCenter("regulator");
  const group = makePartGroup("regulator", center.xMm, center.zMm, boardTopM);
  const bodyWidthMm = 3.6;
  const bodyDepthMm = 6.6;
  const bodyHeightMm = 2.2;
  const bodyBottomMm = 0.35;

  addBox(
    group,
    bodyWidthMm,
    bodyHeightMm,
    bodyDepthMm,
    mats.chip,
    0,
    0,
    bodyBottomMm
  );

  for (const side of [-1, 1]) {
    for (const pinZ of [-2.2, 0, 2.2]) {
      addBox(
        group,
        0.8,
        0.45,
        0.55,
        mats.silverMetal,
        side * (bodyWidthMm / 2 + 0.25),
        pinZ,
        0.1
      );
    }
  }

  addCylinderY(
    group,
    0.25,
    0.06,
    8,
    mats.pin1Dot,
    -1.1,
    -2.5,
    bodyBottomMm + bodyHeightMm - 0.01
  );
  return group;
}

function buildOpampU5(mats: UnoMaterials, boardTopM: number): THREE.Group {
  const center = getPartCenter("opamp_u5");
  const group = makePartGroup("opamp_u5", center.xMm, center.zMm, boardTopM);
  const bodySizeMm = 3.0;
  const bodyHeightMm = 1.4;
  const bodyBottomMm = 0.25;

  addBox(
    group,
    bodySizeMm,
    bodyHeightMm,
    bodySizeMm,
    mats.chip,
    0,
    0,
    bodyBottomMm
  );

  const legOffsetsMm = [-0.9, -0.3, 0.3, 0.9];
  for (const side of [-1, 1]) {
    for (const offset of legOffsetsMm) {
      addBox(
        group,
        0.65,
        0.45,
        0.25,
        mats.silverMetal,
        side * (bodySizeMm / 2 + 0.175),
        offset,
        0.1
      );
    }
  }

  addCylinderY(
    group,
    0.25,
    0.06,
    8,
    mats.pin1Dot,
    -0.95,
    -0.95,
    bodyBottomMm + bodyHeightMm - 0.01
  );
  return group;
}

function buildCrystal(mats: UnoMaterials, boardTopM: number): THREE.Group {
  const center = getPartCenter("crystal_16mhz");
  const group = makePartGroup(
    "crystal_16mhz",
    center.xMm,
    center.zMm,
    boardTopM
  );
  const radiusMm = 2.0;
  const lengthMm = 6.4;
  const heightScale = 0.78;
  const heightMm = 2 * radiusMm * heightScale;

  const can = new THREE.Mesh(
    new THREE.CapsuleGeometry(mm(radiusMm), mm(lengthMm), 4, 12),
    mats.silverMetal
  );
  can.rotation.z = Math.PI / 2;
  can.scale.set(heightScale, 1, 1);
  can.position.set(0, mm(heightMm / 2), 0);
  group.add(can);
  return group;
}

function buildCapacitor(
  name: string,
  mats: UnoMaterials,
  boardTopM: number
): THREE.Group {
  const center = getPartCenter(name);
  const group = makePartGroup(name, center.xMm, center.zMm, boardTopM);
  const baseSizeMm = 5.2;
  const baseHeightMm = 1.0;

  addBox(
    group,
    baseSizeMm,
    baseHeightMm,
    baseSizeMm,
    mats.blackPlastic,
    0,
    0,
    0
  );
  addCylinderY(group, 2.2, 5.2, 16, mats.silverMetal, 0, 0, baseHeightMm);
  return group;
}

function buildSmdPart(
  name: string,
  lengthXMm: number,
  widthZMm: number,
  heightMm: number,
  bodyMat: THREE.Material,
  termMat: THREE.Material,
  boardTopM: number
): THREE.Group {
  const center = getPartCenter(name);
  const group = makePartGroup(name, center.xMm, center.zMm, boardTopM);
  const bodyBottomMm = 0.15;

  addBox(group, lengthXMm, heightMm, widthZMm, bodyMat, 0, 0, bodyBottomMm);

  const capLengthMm = Math.min(0.5, lengthXMm * 0.22);
  const capHeightMm = Math.min(0.65, heightMm * 0.65);
  const capWidthMm = widthZMm * 0.84;
  const capBottomMm = Math.max(0.05, bodyBottomMm - 0.06);
  for (const side of [-1, 1]) {
    addBox(
      group,
      capLengthMm,
      capHeightMm,
      capWidthMm,
      termMat,
      side * (lengthXMm / 2 - capLengthMm / 2),
      0,
      capBottomMm
    );
  }
  return group;
}

function buildResonatorY2(mats: UnoMaterials, boardTopM: number): THREE.Group {
  const center = getPartCenter("resonator_y2");
  const group = makePartGroup("resonator_y2", center.xMm, center.zMm, boardTopM);

  addBox(group, 3.2, 1.1, 1.6, mats.blackPlastic, 0, 0, 0.2);
  for (const pinX of [-1.27, 0, 1.27]) {
    addBox(group, 0.4, 0.5, 0.5, mats.silverMetal, pinX, 0, 0);
  }
  return group;
}

export function buildUnoScene(): THREE.Scene {
  const scene = new THREE.Scene();
  scene.name = "arduino_uno_r3";

  const boardMat = new THREE.MeshStandardMaterial({
    color: 0x00878f,
    roughness: 0.45,
    metalness: 0.1,
  });
  const blackPlasticMat = new THREE.MeshStandardMaterial({
    color: 0x1a1a1a,
    roughness: 0.65,
    metalness: 0.05,
  });
  const silverMetalMat = new THREE.MeshStandardMaterial({
    color: 0xc8cdd2,
    roughness: 0.28,
    metalness: 0.85,
  });
  const goldMat = new THREE.MeshStandardMaterial({
    color: 0xd4af37,
    roughness: 0.3,
    metalness: 0.85,
  });
  const chipMat = new THREE.MeshStandardMaterial({
    color: 0x222222,
    roughness: 0.55,
    metalness: 0.1,
  });
  const labelMat = new THREE.MeshStandardMaterial({
    color: 0xf4f4f0,
    roughness: 0.8,
    metalness: 0.0,
    side: THREE.DoubleSide,
  });
  const darkCavityMat = new THREE.MeshStandardMaterial({
    color: 0x050505,
    roughness: 0.9,
    metalness: 0.0,
  });
  const redButtonMat = new THREE.MeshStandardMaterial({
    color: 0xc62828,
    roughness: 0.5,
    metalness: 0.0,
  });
  const ledBodyMat = new THREE.MeshStandardMaterial({
    color: 0xf0ead2,
    roughness: 0.5,
    metalness: 0.0,
  });
  const fuseBodyMat = new THREE.MeshStandardMaterial({
    color: 0xd8c58c,
    roughness: 0.7,
    metalness: 0.05,
  });
  const pin1DotMat = new THREE.MeshStandardMaterial({
    color: 0xb8bcc0,
    roughness: 0.45,
    metalness: 0.35,
  });
  const mats: UnoMaterials = {
    blackPlastic: blackPlasticMat,
    silverMetal: silverMetalMat,
    gold: goldMat,
    chip: chipMat,
    darkCavity: darkCavityMat,
    redButton: redButtonMat,
    ledBody: ledBodyMat,
    fuseBody: fuseBodyMat,
    pin1Dot: pin1DotMat,
  };

  const boardTopM = BOARD_TOP_Y_MM * MM_TO_M;

  // 1. Teal PCB with 4 real mounting holes
  const boardMesh = new THREE.Mesh(buildBoardGeometry(), boardMat);
  boardMesh.name = "board_pcb";
  scene.add(boardMesh);

  // Mounting hole markers + copper rings (rings do not cover hole centers)
  for (const hole of MOUNTING_HOLES) {
    const holeObj = new THREE.Object3D();
    holeObj.name = hole.name;
    holeObj.position.set(hole.xMm * MM_TO_M, boardTopM, hole.zMm * MM_TO_M);
    scene.add(holeObj);

    const innerR = (hole.diameterMm / 2) * MM_TO_M;
    const outerR = innerR + 0.0009;
    const ringGeom = new THREE.RingGeometry(innerR, outerR, 16);
    ringGeom.rotateX(-Math.PI / 2);
    const ringMesh = new THREE.Mesh(ringGeom, goldMat);
    ringMesh.name = `${hole.name}_pad`;
    ringMesh.position.set(hole.xMm * MM_TO_M, boardTopM + 0.00002, hole.zMm * MM_TO_M);
    scene.add(ringMesh);
  }

  // 2. Female headers + pin_<id> markers + flat label_<id> geometry
  for (const header of UNO_HEADERS) {
    scene.add(buildHeaderGroup(header, blackPlasticMat, goldMat));

    const isTopRow = header.yMil >= 1000;
    const labelZOffsetM = isTopRow ? 0.00182 : -0.0028;
    const labelHeightM = isTopRow ? 0.0008 : 0.0013;
    for (const pin of header.pins) {
      const labelGeom = buildFlatTextGeometry(pin.id, 0.00085, labelHeightM, 0.00022);
      const labelMesh = new THREE.Mesh(labelGeom, labelMat);
      labelMesh.name = `label_${pin.id}`;
      labelMesh.position.set(
        pin.xMm * MM_TO_M,
        boardTopM + 0.00004,
        pin.zMm * MM_TO_M + labelZOffsetM
      );
      scene.add(labelMesh);
    }
  }

  // 3. "UNO R3" silkscreen text
  const unoTextGeom = buildFlatTextGeometry("UNO R3", 0.0022, 0.0034, 0.0005);
  const unoTextMesh = new THREE.Mesh(unoTextGeom, labelMat);
  unoTextMesh.name = "silkscreen_uno_r3";
  unoTextMesh.position.set(0.004, boardTopM + 0.00004, -0.005);
  scene.add(unoTextMesh);

  // 4-10. Realistic Uno components at reference positions from the Rev3e board file.
  scene.add(buildUsbB(mats, boardTopM));
  scene.add(buildBarrelJack(mats, boardTopM));
  scene.add(buildAtmega328p(mats, boardTopM));
  scene.add(buildCrystal(mats, boardTopM));
  scene.add(buildCapacitor("capacitor_1", mats, boardTopM));
  scene.add(buildCapacitor("capacitor_2", mats, boardTopM));
  scene.add(buildResetButton(mats, boardTopM));
  scene.add(buildIcspHeader("icsp_header", 2, 3, null, mats, boardTopM));
  // ICSP1 base depth is reduced to 4.4 mm to clear the top-row silkscreen labels.
  scene.add(buildIcspHeader("icsp1_header", 3, 2, 4.4, mats, boardTopM));
  scene.add(buildAtmega16u2(mats, boardTopM));
  scene.add(buildRegulator(mats, boardTopM));
  scene.add(
    buildSmdPart("diode_d1", 4.5, 3.8, 1.8, mats.chip, mats.silverMetal, boardTopM)
  );
  scene.add(
    buildSmdPart(
      "fuse_f1",
      3.2,
      4.5,
      1.4,
      mats.fuseBody,
      mats.silverMetal,
      boardTopM
    )
  );
  scene.add(buildOpampU5(mats, boardTopM));
  scene.add(buildResonatorY2(mats, boardTopM));
  scene.add(
    buildSmdPart("led_on", 2.0, 1.25, 0.8, mats.ledBody, mats.silverMetal, boardTopM)
  );
  scene.add(
    buildSmdPart("led_rx", 2.0, 1.25, 0.8, mats.ledBody, mats.silverMetal, boardTopM)
  );
  scene.add(
    buildSmdPart("led_tx", 2.0, 1.25, 0.8, mats.ledBody, mats.silverMetal, boardTopM)
  );
  scene.add(
    buildSmdPart("led_l", 2.0, 1.25, 0.8, mats.ledBody, mats.silverMetal, boardTopM)
  );
  scene.add(
    buildSmdPart("rn_1", 3.2, 1.6, 0.7, mats.chip, mats.silverMetal, boardTopM)
  );
  scene.add(
    buildSmdPart("rn_2", 3.2, 1.6, 0.7, mats.chip, mats.silverMetal, boardTopM)
  );
  scene.add(
    buildSmdPart("rn_3", 3.2, 1.6, 0.7, mats.chip, mats.silverMetal, boardTopM)
  );
  scene.add(
    buildSmdPart("rn_4", 3.2, 1.6, 0.7, mats.chip, mats.silverMetal, boardTopM)
  );

  return scene;
}
