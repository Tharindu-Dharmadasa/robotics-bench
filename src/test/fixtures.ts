// ---------------------------------------------------------------------------
// src/test/fixtures.ts -- Test ComponentDef Fixtures
// Plain ASCII only in all comments and strings.
//
// Number Lock and Fixture Reference Table:
//   LED: vf 2.0 V, rdOhm 20, imaxMa 20 (12.5 mA in a 5V-220-LED-GND loop)
//   Supply 5V: volts 5, internalOhm 0.1 (BOTH SOURCE.internalOhm and POWER_OUT pin), maxMa 1000; NEG GND pin internalOhm 0.1, maxCurrentMa 1000
//   GPIO: internalOhm 25, logicHighV 5, maxVoltage 5.5, maxCurrentMa 40
//   MCU rails: 5V (nominal 5, maxCurrentMa 500, internalOhm 0.1), 3V3 (nominal 3.3, maxCurrentMa 150, internalOhm 0.1)
//   Pushbutton contactOhm 0.1, normallyClosed false
//   Potentiometer totalOhms 10000; default resistor 220 ohm
//   Defaults for ids: resistor_220, led_red, supply_5v, uno_like, pushbutton_4leg, pot_10k, breadboard_830
// ---------------------------------------------------------------------------

import type {
  ComponentDef,
  GndPinDef,
  GpioPinDef,
  GridSpec,
  PassivePinDef,
  PowerOutPinDef,
} from "@/types/circuit";

/** Standard 2.54 mm breadboard pitch in meters. */
export const FIXTURE_PITCH_M = 0.00254;

/** Canonical locked numbers for tests. Kept in sync with the table above. */
export const FIXTURE = {
  // LED
  LED_VF_V: 2.0,
  LED_RD_OHM: 20,
  LED_IMAX_MA: 20,

  // Supply 5V
  SUPPLY_VOLTS: 5,
  SUPPLY_INTERNAL_OHM: 0.1,
  SUPPLY_MAX_MA: 1000,

  // GPIO
  GPIO_INTERNAL_OHM: 25,
  GPIO_LOGIC_HIGH_V: 5,
  GPIO_MAX_VOLTAGE: 5.5,
  GPIO_MAX_CURRENT_MA: 40,

  // MCU rails
  MCU_5V_NOMINAL_V: 5,
  MCU_5V_MAX_CURRENT_MA: 500,
  MCU_5V_INTERNAL_OHM: 0.1,
  MCU_3V3_NOMINAL_V: 3.3,
  MCU_3V3_MAX_CURRENT_MA: 150,
  MCU_3V3_INTERNAL_OHM: 0.1,

  // Pushbutton
  PUSHBUTTON_CONTACT_OHM: 0.1,
  PUSHBUTTON_NORMALLY_CLOSED: false,

  // Potentiometer & Resistor
  POT_TOTAL_OHMS: 10000,
  DEFAULT_RESISTOR_OHMS: 220,

  // Default IDs
  DEFAULT_ID_RESISTOR: "resistor_220",
  DEFAULT_ID_LED: "led_red",
  DEFAULT_ID_SUPPLY: "supply_5v",
  DEFAULT_ID_UNO: "uno_like",
  DEFAULT_ID_PUSHBUTTON: "pushbutton_4leg",
  DEFAULT_ID_POT: "pot_10k",
  DEFAULT_ID_BREADBOARD: "breadboard_830",
} as const;

// ---------------------------------------------------------------------------
// Builder overrides interfaces
// ---------------------------------------------------------------------------

export interface ResistorOverrides {
  id?: string;
  ohms?: number;
}

export interface LedOverrides {
  id?: string;
}

export interface Supply5VOverrides {
  id?: string;
}

export interface UnoLikeOverrides {
  id?: string;
}

export interface Pushbutton4LegOverrides {
  id?: string;
}

export interface PotentiometerOverrides {
  id?: string;
  totalOhms?: number;
}

export interface BreadboardOverrides {
  id?: string;
}

// ---------------------------------------------------------------------------
// Builder functions
// ---------------------------------------------------------------------------

/**
 * Builds a 2-pin resistor ComponentDef.
 * Pins A (-2p,0,0) and B (+2p,0,0) on x-axis.
 */
export function makeResistor(overrides?: ResistorOverrides): ComponentDef {
  const p = FIXTURE_PITCH_M;
  const id = overrides?.id ?? FIXTURE.DEFAULT_ID_RESISTOR;
  const ohms = overrides?.ohms ?? FIXTURE.DEFAULT_RESISTOR_OHMS;

  const pinA: PassivePinDef = {
    id: "A",
    label: "A",
    type: "PASSIVE",
    localPosition: [-2 * p, 0, 0],
    normal: [0, 1, 0],
  };

  const pinB: PassivePinDef = {
    id: "B",
    label: "B",
    type: "PASSIVE",
    localPosition: [2 * p, 0, 0],
    normal: [0, 1, 0],
  };

  // Pin extent in x: -2p to 2p (span = 4p). With 1 pitch margin each side: span = 6p.
  // In y and z: pins at 0. With 1 pitch margin each side: span = 2p.
  return {
    id,
    modelVersion: 1,
    modelScale: 1,
    name: "Resistor",
    category: "PASSIVE",
    modelUrl: "/models/test.glb",
    mountStyle: "BREADBOARD_SNAP",
    boundingBox: [6 * p, 2 * p, 2 * p],
    pins: [pinA, pinB],
    model: {
      kind: "RESISTOR",
      pinA: "A",
      pinB: "B",
      ohms,
    },
  };
}

/**
 * Builds a 2-pin LED ComponentDef.
 * Pins A (anode, x=-p/2) and K (cathode, x=+p/2).
 */
export function makeLed(overrides?: LedOverrides): ComponentDef {
  const p = FIXTURE_PITCH_M;
  const id = overrides?.id ?? FIXTURE.DEFAULT_ID_LED;

  const pinA: PassivePinDef = {
    id: "A",
    label: "A",
    type: "PASSIVE",
    localPosition: [-p / 2, 0, 0],
    normal: [0, 1, 0],
  };

  const pinK: PassivePinDef = {
    id: "K",
    label: "K",
    type: "PASSIVE",
    localPosition: [p / 2, 0, 0],
    normal: [0, 1, 0],
  };

  // Pin extent in x: -0.5p to 0.5p (span = p). With 1 pitch margin each side: 3p.
  return {
    id,
    modelVersion: 1,
    modelScale: 1,
    name: "LED Red",
    category: "PASSIVE",
    modelUrl: "/models/test.glb",
    mountStyle: "BREADBOARD_SNAP",
    boundingBox: [3 * p, 2 * p, 2 * p],
    pins: [pinA, pinK],
    model: {
      kind: "LED",
      anodePinId: "A",
      cathodePinId: "K",
      vf: FIXTURE.LED_VF_V,
      rdOhm: FIXTURE.LED_RD_OHM,
      imaxMa: FIXTURE.LED_IMAX_MA,
    },
  };
}

/**
 * Builds a 2-pin 5V power supply ComponentDef.
 * Pins POS (POWER_OUT) and NEG (GND).
 */
export function makeSupply5V(overrides?: Supply5VOverrides): ComponentDef {
  const p = FIXTURE_PITCH_M;
  const id = overrides?.id ?? FIXTURE.DEFAULT_ID_SUPPLY;

  const pinPos: PowerOutPinDef = {
    id: "POS",
    label: "+5V",
    type: "POWER_OUT",
    nominalVoltage: FIXTURE.SUPPLY_VOLTS,
    maxCurrentMa: FIXTURE.SUPPLY_MAX_MA,
    internalOhm: FIXTURE.SUPPLY_INTERNAL_OHM,
    localPosition: [p, 0, 0],
    normal: [0, 1, 0],
  };

  const pinNeg: GndPinDef = {
    id: "NEG",
    label: "GND",
    type: "GND",
    maxCurrentMa: FIXTURE.SUPPLY_MAX_MA,
    internalOhm: FIXTURE.SUPPLY_INTERNAL_OHM,
    localPosition: [-p, 0, 0],
    normal: [0, 1, 0],
  };

  return {
    id,
    modelVersion: 1,
    modelScale: 1,
    name: "5V Power Supply",
    category: "POWER",
    modelUrl: "/models/test.glb",
    mountStyle: "DESK_FREE",
    boundingBox: [4 * p, 2 * p, 2 * p],
    pins: [pinPos, pinNeg],
    model: {
      kind: "SOURCE",
      posPinId: "POS",
      negPinId: "NEG",
      volts: FIXTURE.SUPPLY_VOLTS,
      maxMa: FIXTURE.SUPPLY_MAX_MA,
      internalOhm: FIXTURE.SUPPLY_INTERNAL_OHM,
    },
  };
}

/**
 * Builds an Arduino Uno-like MCU ComponentDef.
 * Pins: 5V, 3V3, GND1, GND2 (internalNetGroup "gnd"), GPIO D2, D3, D13, ANALOG_IN A0.
 */
export function makeUnoLike(overrides?: UnoLikeOverrides): ComponentDef {
  const p = FIXTURE_PITCH_M;
  const id = overrides?.id ?? FIXTURE.DEFAULT_ID_UNO;

  const makeGpio = (pinId: string, x: number): GpioPinDef => ({
    id: pinId,
    label: pinId,
    type: "GPIO",
    logicHighV: FIXTURE.GPIO_LOGIC_HIGH_V,
    maxVoltage: FIXTURE.GPIO_MAX_VOLTAGE,
    maxCurrentMa: FIXTURE.GPIO_MAX_CURRENT_MA,
    internalOhm: FIXTURE.GPIO_INTERNAL_OHM,
    allowedModes: ["INPUT", "INPUT_PULLUP", "OUTPUT_DIGITAL", "OUTPUT_PWM"],
    defaultMode: "INPUT",
    localPosition: [x, 0, p],
    normal: [0, 1, 0],
  });

  const pin5V: PowerOutPinDef = {
    id: "5V",
    label: "5V",
    type: "POWER_OUT",
    nominalVoltage: FIXTURE.MCU_5V_NOMINAL_V,
    maxCurrentMa: FIXTURE.MCU_5V_MAX_CURRENT_MA,
    internalOhm: FIXTURE.MCU_5V_INTERNAL_OHM,
    localPosition: [-3 * p, 0, -p],
    normal: [0, 1, 0],
  };

  const pin3V3: PowerOutPinDef = {
    id: "3V3",
    label: "3.3V",
    type: "POWER_OUT",
    nominalVoltage: FIXTURE.MCU_3V3_NOMINAL_V,
    maxCurrentMa: FIXTURE.MCU_3V3_MAX_CURRENT_MA,
    internalOhm: FIXTURE.MCU_3V3_INTERNAL_OHM,
    localPosition: [-2 * p, 0, -p],
    normal: [0, 1, 0],
  };

  const pinGnd1: GndPinDef = {
    id: "GND1",
    label: "GND",
    type: "GND",
    maxCurrentMa: 500,
    internalOhm: 0.1,
    internalNetGroup: "gnd",
    localPosition: [-p, 0, -p],
    normal: [0, 1, 0],
  };

  const pinGnd2: GndPinDef = {
    id: "GND2",
    label: "GND",
    type: "GND",
    maxCurrentMa: 500,
    internalOhm: 0.1,
    internalNetGroup: "gnd",
    localPosition: [0, 0, -p],
    normal: [0, 1, 0],
  };

  const pinA0 = {
    id: "A0",
    label: "A0",
    type: "ANALOG_IN" as const,
    maxVoltage: 5.5,
    localPosition: [p, 0, -p] as [number, number, number],
    normal: [0, 1, 0] as [number, number, number],
  };

  const pinD2 = makeGpio("D2", -p);
  const pinD3 = makeGpio("D3", 0);
  const pinD13 = makeGpio("D13", p);

  // x span from -3p to +p (span = 4p, width = 6p).
  // z span from -p to +p (span = 2p, depth = 4p).
  return {
    id,
    modelVersion: 1,
    modelScale: 1,
    name: "Uno-like MCU",
    category: "MCU",
    modelUrl: "/models/test.glb",
    mountStyle: "DESK_FREE",
    boundingBox: [8 * p, 4 * p, 6 * p],
    pins: [pin5V, pin3V3, pinGnd1, pinGnd2, pinA0, pinD2, pinD3, pinD13],
    model: {
      kind: "MCU",
      architecture: "BEHAVIORAL",
      logicHighV: 5,
      supply5vPinId: "5V",
      supply3v3PinId: "3V3",
      gndPinIds: ["GND1", "GND2"],
    },
  };
}

/**
 * Builds a 4-leg momentary tactile pushbutton ComponentDef.
 * Pins P1A, P1B at z = -1.5p; P2A, P2B at z = +1.5p.
 * This 3-pitch z span matches the breadboard centre gap.
 */
export function makePushbutton4Leg(overrides?: Pushbutton4LegOverrides): ComponentDef {
  const p = FIXTURE_PITCH_M;
  const id = overrides?.id ?? FIXTURE.DEFAULT_ID_PUSHBUTTON;

  const makePbPin = (
    pinId: string,
    x: number,
    z: number,
    group: string
  ): PassivePinDef => ({
    id: pinId,
    label: pinId,
    type: "PASSIVE",
    localPosition: [x, 0, z],
    normal: [0, 1, 0],
    internalNetGroup: group,
  });

  const pinP1A = makePbPin("P1A", -p, -1.5 * p, "side1");
  const pinP1B = makePbPin("P1B", p, -1.5 * p, "side1");
  const pinP2A = makePbPin("P2A", -p, 1.5 * p, "side2");
  const pinP2B = makePbPin("P2B", p, 1.5 * p, "side2");

  // x span: -p to +p (span = 2p, width = 4p).
  // z span: -1.5p to +1.5p (span = 3p, depth = 5p).
  return {
    id,
    modelVersion: 1,
    modelScale: 1,
    name: "Pushbutton 4-Leg",
    category: "PASSIVE",
    modelUrl: "/models/test.glb",
    mountStyle: "BREADBOARD_SNAP",
    boundingBox: [4 * p, 2 * p, 5 * p],
    pins: [pinP1A, pinP1B, pinP2A, pinP2B],
    model: {
      kind: "SWITCH",
      pinA: "P1A",
      pinB: "P2A",
      contactOhm: FIXTURE.PUSHBUTTON_CONTACT_OHM,
      normallyClosed: FIXTURE.PUSHBUTTON_NORMALLY_CLOSED,
    },
  };
}

/**
 * Builds a 3-pin potentiometer ComponentDef.
 * Pins A (-p), W (0), B (+p) along the x-axis.
 */
export function makePotentiometer(overrides?: PotentiometerOverrides): ComponentDef {
  const p = FIXTURE_PITCH_M;
  const id = overrides?.id ?? FIXTURE.DEFAULT_ID_POT;
  const totalOhms = overrides?.totalOhms ?? FIXTURE.POT_TOTAL_OHMS;

  const pinA: PassivePinDef = {
    id: "A",
    label: "A",
    type: "PASSIVE",
    localPosition: [-p, 0, 0],
    normal: [0, 1, 0],
  };

  const pinW: PassivePinDef = {
    id: "W",
    label: "W",
    type: "PASSIVE",
    localPosition: [0, 0, 0],
    normal: [0, 1, 0],
  };

  const pinB: PassivePinDef = {
    id: "B",
    label: "B",
    type: "PASSIVE",
    localPosition: [p, 0, 0],
    normal: [0, 1, 0],
  };

  // x span from -p to +p (span = 2p, width = 4p).
  return {
    id,
    modelVersion: 1,
    modelScale: 1,
    name: "Potentiometer 10k",
    category: "PASSIVE",
    modelUrl: "/models/test.glb",
    mountStyle: "BREADBOARD_SNAP",
    boundingBox: [4 * p, 2 * p, 2 * p],
    pins: [pinA, pinW, pinB],
    model: {
      kind: "POTENTIOMETER",
      pinA: "A",
      wiperPinId: "W",
      pinB: "B",
      totalOhms,
    },
  };
}

/**
 * Builds an 830-point breadboard ComponentDef.
 * Grid: cols 63, rowsPerSide 5, pitch FIXTURE_PITCH_M, hasCenterGap true, hasPowerRails true, railCols 50, railSegments [25, 25].
 * Bounding box covers full grid footprint plus 2-pitch margin:
 *   widthX = 63 * pitch + 2 * pitch = 65 * pitch
 *   heightY = 4 * pitch
 *   depthZ: main rows span = 2*5 - 1 + 2 (gap) = 11 pitches.
 *           rails span = 2 * (1.5 (offset) + 1 (rail)) = 5 pitches.
 *           Total physical hole span = 16 pitches. With 2-pitch margin = 18 * pitch.
 */
export function makeBreadboard(overrides?: BreadboardOverrides): ComponentDef {
  const p = FIXTURE_PITCH_M;
  const id = overrides?.id ?? FIXTURE.DEFAULT_ID_BREADBOARD;

  const grid: GridSpec = {
    cols: 63,
    rowsPerSide: 5,
    pitchMeters: p,
    hasCenterGap: true,
    hasPowerRails: true,
    railCols: 50,
    railSegments: [25, 25],
  };

  return {
    id,
    modelVersion: 1,
    modelScale: 1,
    name: "830-Point Breadboard",
    category: "PROTOTYPING",
    modelUrl: "/models/test.glb",
    mountStyle: "DESK_FREE",
    boundingBox: [65 * p, 4 * p, 18 * p],
    pins: [],
    model: {
      kind: "BREADBOARD",
      grid,
    },
  };
}
