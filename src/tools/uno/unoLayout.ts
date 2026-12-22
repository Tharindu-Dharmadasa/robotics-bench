export const MIL_TO_MM = 0.0254;
export const MM_TO_M = 0.001;

export const BOARD_WIDTH_MIL = 2700;
export const BOARD_HEIGHT_MIL = 2100;
export const BOARD_WIDTH_MM = BOARD_WIDTH_MIL * MIL_TO_MM; // 68.58 mm
export const BOARD_HEIGHT_MM = BOARD_HEIGHT_MIL * MIL_TO_MM; // 53.34 mm
export const BOARD_THICKNESS_MM = 1.6;

export const USB_PROTRUDE_MM = 6.5;
export const BBOX_METERS: readonly [number, number, number] = [0.07508, 0.0125, 0.05334];

export const X_OFFSET_MM = 31.04;
export const Z_OFFSET_MM = 26.67;

export const HEADER_TOP_Y_MM = 3.85;
export const HEADER_HEIGHT_MM = 8.5;
export const BOARD_TOP_Y_MM = HEADER_TOP_Y_MM - HEADER_HEIGHT_MM; // -4.65 mm
export const BOARD_BOTTOM_Y_MM = BOARD_TOP_Y_MM - BOARD_THICKNESS_MM; // -6.25 mm

export const PIN_PITCH_MM = 2.54;
export const HEADER_WIDTH_MM = 2.54;
export const HEADER_RECESS_SIZE_MM = 1.0;
export const HEADER_RECESS_DEPTH_MM = 5.5;

export const MOUNTING_HOLE_DIAMETER_MM = 3.2;

export type HeaderGroupName = "power" | "analog" | "digital_high" | "digital_low";

export interface PinLayoutSpec {
  id: string;
  group: HeaderGroupName;
  xMil: number;
  yMil: number;
  xMm: number;
  zMm: number;
}

export interface HeaderGroupSpec {
  group: HeaderGroupName;
  yMil: number;
  pins: readonly PinLayoutSpec[];
}

export interface MountingHoleSpec {
  name: string;
  xMil: number;
  yMil: number;
  xMm: number;
  zMm: number;
  diameterMm: number;
}

export function milToSceneXZ(xMil: number, yMil: number): { xMm: number; zMm: number } {
  return {
    xMm: xMil * MIL_TO_MM - X_OFFSET_MM,
    zMm: Z_OFFSET_MM - yMil * MIL_TO_MM,
  };
}

function makePin(id: string, group: HeaderGroupName, xMil: number, yMil: number): PinLayoutSpec {
  const { xMm, zMm } = milToSceneXZ(xMil, yMil);
  return { id, group, xMil, yMil, xMm, zMm };
}

export const UNO_HEADERS: readonly HeaderGroupSpec[] = [
  {
    group: "power",
    yMil: 100,
    pins: [
      makePin("NC", "power", 1100, 100),
      makePin("IOREF", "power", 1200, 100),
      makePin("RESET", "power", 1300, 100),
      makePin("3V3", "power", 1400, 100),
      makePin("5V", "power", 1500, 100),
      makePin("GND1", "power", 1600, 100),
      makePin("GND2", "power", 1700, 100),
      makePin("VIN", "power", 1800, 100),
    ],
  },
  {
    group: "analog",
    yMil: 100,
    pins: [
      makePin("A0", "analog", 2000, 100),
      makePin("A1", "analog", 2100, 100),
      makePin("A2", "analog", 2200, 100),
      makePin("A3", "analog", 2300, 100),
      makePin("A4", "analog", 2400, 100),
      makePin("A5", "analog", 2500, 100),
    ],
  },
  {
    group: "digital_high",
    yMil: 2000,
    pins: [
      makePin("SCL", "digital_high", 740, 2000),
      makePin("SDA", "digital_high", 840, 2000),
      makePin("AREF", "digital_high", 940, 2000),
      makePin("GND3", "digital_high", 1040, 2000),
      makePin("D13", "digital_high", 1140, 2000),
      makePin("D12", "digital_high", 1240, 2000),
      makePin("D11", "digital_high", 1340, 2000),
      makePin("D10", "digital_high", 1440, 2000),
      makePin("D9", "digital_high", 1540, 2000),
      makePin("D8", "digital_high", 1640, 2000),
    ],
  },
  {
    group: "digital_low",
    yMil: 2000,
    pins: [
      makePin("D7", "digital_low", 1800, 2000),
      makePin("D6", "digital_low", 1900, 2000),
      makePin("D5", "digital_low", 2000, 2000),
      makePin("D4", "digital_low", 2100, 2000),
      makePin("D3", "digital_low", 2200, 2000),
      makePin("D2", "digital_low", 2300, 2000),
      makePin("D1", "digital_low", 2400, 2000),
      makePin("D0", "digital_low", 2500, 2000),
    ],
  },
];

export const UNO_PINS: readonly PinLayoutSpec[] = UNO_HEADERS.flatMap((h) => h.pins);

function makeHole(name: string, xMil: number, yMil: number): MountingHoleSpec {
  const { xMm, zMm } = milToSceneXZ(xMil, yMil);
  return {
    name,
    xMil,
    yMil,
    xMm,
    zMm,
    diameterMm: MOUNTING_HOLE_DIAMETER_MM,
  };
}

export const MOUNTING_HOLES: readonly MountingHoleSpec[] = [
  makeHole("hole_1", 550, 100),
  makeHole("hole_2", 600, 2000),
  makeHole("hole_3", 2600, 300),
  makeHole("hole_4", 2600, 1400),
];
