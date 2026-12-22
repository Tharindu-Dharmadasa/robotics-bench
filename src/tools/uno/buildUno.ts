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
  X_OFFSET_MM,
  Z_OFFSET_MM,
  milToSceneXZ,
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

export function buildUnoScene(): THREE.Scene {
  const scene = new THREE.Scene();
  scene.name = "arduino_uno_r3";

  const boardMat = new THREE.MeshStandardMaterial({
    color: 0x006699,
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

  const boardTopM = BOARD_TOP_Y_MM * MM_TO_M;

  // 1. Blue PCB with 4 real mounting holes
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

    const labelZOffsetM = header.yMil < 1000 ? -0.0028 : 0.0028;
    for (const pin of header.pins) {
      const labelGeom = buildFlatTextGeometry(pin.id, 0.00085, 0.0013, 0.00022);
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

  // 4. Silver USB-B connector (protrudes 6.5 mm toward -X, top at +6.25 mm)
  const usbLenM = 0.016;
  const usbHeightM = 0.0109; // -4.65 mm + 10.9 mm = +6.25 mm
  const usbWidthM = 0.012;
  const usbCenterPos = milToSceneXZ(0, 1300);
  const usbMesh = new THREE.Mesh(
    new THREE.BoxGeometry(usbLenM, usbHeightM, usbWidthM),
    silverMetalMat
  );
  usbMesh.name = "usb_b";
  usbMesh.position.set(
    -X_OFFSET_MM * MM_TO_M - 0.0065 + usbLenM / 2,
    boardTopM + usbHeightM / 2,
    usbCenterPos.zMm * MM_TO_M
  );
  scene.add(usbMesh);

  // 5. Black barrel jack
  const barrelLenM = 0.012;
  const barrelHeightM = 0.0105;
  const barrelWidthM = 0.0088;
  const barrelPos = milToSceneXZ(236, 360);
  const barrelMesh = new THREE.Mesh(
    new THREE.BoxGeometry(barrelLenM, barrelHeightM, barrelWidthM),
    blackPlasticMat
  );
  barrelMesh.name = "barrel_jack";
  barrelMesh.position.set(
    barrelPos.xMm * MM_TO_M,
    boardTopM + barrelHeightM / 2,
    barrelPos.zMm * MM_TO_M
  );
  scene.add(barrelMesh);

  // 6. ATmega328P DIP-28
  const mcuPos = milToSceneXZ(1750, 700);
  const mcuMesh = new THREE.Mesh(
    new THREE.BoxGeometry(0.035, 0.0042, 0.0076),
    chipMat
  );
  mcuMesh.name = "atmega328p";
  mcuMesh.position.set(
    mcuPos.xMm * MM_TO_M,
    boardTopM + 0.0021,
    mcuPos.zMm * MM_TO_M
  );
  scene.add(mcuMesh);

  // 7. 16 MHz Crystal
  const crystalPos = milToSceneXZ(950, 920);
  const crystalMesh = new THREE.Mesh(
    new THREE.BoxGeometry(0.0105, 0.0032, 0.0042),
    silverMetalMat
  );
  crystalMesh.name = "crystal_16mhz";
  crystalMesh.position.set(
    crystalPos.xMm * MM_TO_M,
    boardTopM + 0.0016,
    crystalPos.zMm * MM_TO_M
  );
  scene.add(crystalMesh);

  // 8. 2 Electrolytic Capacitors
  const capPositions = [
    milToSceneXZ(680, 420),
    milToSceneXZ(960, 420),
  ];
  capPositions.forEach((pos, idx) => {
    const capMesh = new THREE.Mesh(
      new THREE.CylinderGeometry(0.0031, 0.0031, 0.0054, 16),
      silverMetalMat
    );
    capMesh.name = `capacitor_${idx + 1}`;
    capMesh.position.set(pos.xMm * MM_TO_M, boardTopM + 0.0027, pos.zMm * MM_TO_M);
    scene.add(capMesh);
  });

  // 9. Reset Button
  const resetPos = milToSceneXZ(280, 1820);
  const resetBase = new THREE.Mesh(
    new THREE.BoxGeometry(0.006, 0.0024, 0.006),
    silverMetalMat
  );
  resetBase.name = "reset_button";
  resetBase.position.set(
    resetPos.xMm * MM_TO_M,
    boardTopM + 0.0012,
    resetPos.zMm * MM_TO_M
  );
  scene.add(resetBase);

  const resetPlunger = new THREE.Mesh(
    new THREE.CylinderGeometry(0.0014, 0.0014, 0.0012, 12),
    labelMat
  );
  resetPlunger.name = "reset_button_plunger";
  resetPlunger.position.set(
    resetPos.xMm * MM_TO_M,
    boardTopM + 0.003,
    resetPos.zMm * MM_TO_M
  );
  scene.add(resetPlunger);

  // 10. 2x3 ICSP Headers
  const icspCenter = milToSceneXZ(2520, 1050);
  const icspGroup = new THREE.Group();
  icspGroup.name = "icsp_header";
  const icspBase = new THREE.Mesh(
    new THREE.BoxGeometry(0.00508, 0.0025, 0.00762),
    blackPlasticMat
  );
  icspBase.position.set(
    icspCenter.xMm * MM_TO_M,
    boardTopM + 0.00125,
    icspCenter.zMm * MM_TO_M
  );
  icspGroup.add(icspBase);

  for (let col = 0; col < 2; col++) {
    for (let row = 0; row < 3; row++) {
      const pinMesh = new THREE.Mesh(
        new THREE.BoxGeometry(0.00064, 0.006, 0.00064),
        goldMat
      );
      pinMesh.position.set(
        icspCenter.xMm * MM_TO_M + (col - 0.5) * 0.00254,
        boardTopM + 0.003,
        icspCenter.zMm * MM_TO_M + (row - 1) * 0.00254
      );
      icspGroup.add(pinMesh);
    }
  }
  scene.add(icspGroup);

  return scene;
}
