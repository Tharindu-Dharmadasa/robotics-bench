// ---------------------------------------------------------------------------
// src/test/fixtures.test.ts -- Tests for fixtures.ts
// Plain ASCII only in all comments and strings.
// ---------------------------------------------------------------------------

import { describe, expect, it } from "vitest";
import { SHORT_OHM } from "@/types/circuit";
import { SAFE_ID_REGEX } from "@/types/persistence";
import {
  FIXTURE,
  FIXTURE_PITCH_M,
  makeBreadboard,
  makeLed,
  makePotentiometer,
  makePushbutton4Leg,
  makeResistor,
  makeSupply5V,
  makeUnoLike,
} from "@/test/fixtures";
import { mountedPinAddresses } from "@/utils/breadboardGrid";
import { isManifestValid, validateManifest } from "@/utils/manifestValidation";

describe("fixtures", () => {
  // 1. Every builder's default output has isManifestValid(def) === true; overrides validate; IDs match SAFE_ID_REGEX
  describe("builder validity", () => {
    const builders = [
      { name: "makeResistor", fn: () => makeResistor() },
      { name: "makeLed", fn: () => makeLed() },
      { name: "makeSupply5V", fn: () => makeSupply5V() },
      { name: "makeUnoLike", fn: () => makeUnoLike() },
      { name: "makePushbutton4Leg", fn: () => makePushbutton4Leg() },
      { name: "makePotentiometer", fn: () => makePotentiometer() },
      { name: "makeBreadboard", fn: () => makeBreadboard() },
    ];

    it.each(builders)(
      "default $name output is completely valid in calibrated mode",
      ({ fn }) => {
        const def = fn();
        const issues = validateManifest(def);
        expect(issues).toEqual([]);
        expect(isManifestValid(def)).toBe(true);
        expect(SAFE_ID_REGEX.test(def.id)).toBe(true);
      }
    );

    it("accepts valid overrides and still validates", () => {
      const resCustom = makeResistor({ id: "res_custom", ohms: 1000 });
      expect(isManifestValid(resCustom)).toBe(true);
      expect(resCustom.id).toBe("res_custom");
      expect(resCustom.model.kind === "RESISTOR" && resCustom.model.ohms).toBe(1000);

      const potCustom = makePotentiometer({ id: "pot_50k", totalOhms: 50000 });
      expect(isManifestValid(potCustom)).toBe(true);
      expect(potCustom.model.kind === "POTENTIOMETER" && potCustom.model.totalOhms).toBe(50000);
    });
  });

  // 2. Number-lock test asserting each FIXTURE value and each value in the comment table
  describe("number lock", () => {
    it("locks all canon numbers in FIXTURE", () => {
      // LED: vf 2.0 V, rdOhm 20, imaxMa 20 (12.5 mA in a 5V-220-LED-GND loop)
      expect(FIXTURE.LED_VF_V).toBe(2.0);
      expect(FIXTURE.LED_RD_OHM).toBe(20);
      expect(FIXTURE.LED_IMAX_MA).toBe(20);

      // Supply 5V: volts 5, internalOhm 0.1, maxMa 1000
      expect(FIXTURE.SUPPLY_VOLTS).toBe(5);
      expect(FIXTURE.SUPPLY_INTERNAL_OHM).toBe(0.1);
      expect(FIXTURE.SUPPLY_MAX_MA).toBe(1000);

      // GPIO: internalOhm 25, logicHighV 5, maxVoltage 5.5, maxCurrentMa 40
      expect(FIXTURE.GPIO_INTERNAL_OHM).toBe(25);
      expect(FIXTURE.GPIO_LOGIC_HIGH_V).toBe(5);
      expect(FIXTURE.GPIO_MAX_VOLTAGE).toBe(5.5);
      expect(FIXTURE.GPIO_MAX_CURRENT_MA).toBe(40);

      // MCU rails: 5V (nominal 5, maxCurrentMa 500, internalOhm 0.1), 3V3 (nominal 3.3, maxCurrentMa 150, internalOhm 0.1)
      expect(FIXTURE.MCU_5V_NOMINAL_V).toBe(5);
      expect(FIXTURE.MCU_5V_MAX_CURRENT_MA).toBe(500);
      expect(FIXTURE.MCU_5V_INTERNAL_OHM).toBe(0.1);
      expect(FIXTURE.MCU_3V3_NOMINAL_V).toBe(3.3);
      expect(FIXTURE.MCU_3V3_MAX_CURRENT_MA).toBe(150);
      expect(FIXTURE.MCU_3V3_INTERNAL_OHM).toBe(0.1);

      // Pushbutton: contactOhm 0.1, normallyClosed false
      expect(FIXTURE.PUSHBUTTON_CONTACT_OHM).toBe(0.1);
      expect(FIXTURE.PUSHBUTTON_NORMALLY_CLOSED).toBe(false);

      // Potentiometer totalOhms 10000; default resistor 220 ohm
      expect(FIXTURE.POT_TOTAL_OHMS).toBe(10000);
      expect(FIXTURE.DEFAULT_RESISTOR_OHMS).toBe(220);

      // Pitch
      expect(FIXTURE_PITCH_M).toBe(0.00254);
    });
  });

  // 3. Hand-calc sanity:
  //    (5 - vf) / (220 + rdOhm + 0.1) is < imaxMa/1000 and within 1e-4 A of 0.0125
  //    supply + contactOhm < SHORT_OHM
  describe("hand-calc electrical sanity", () => {
    it("verifies 5V-220-LED-GND loop current is ~12.5 mA and safely below imaxMa", () => {
      const vSupply = FIXTURE.SUPPLY_VOLTS;
      const rSupply = FIXTURE.SUPPLY_INTERNAL_OHM;
      const rResistor = FIXTURE.DEFAULT_RESISTOR_OHMS;
      const rLed = FIXTURE.LED_RD_OHM;
      const vfLed = FIXTURE.LED_VF_V;
      const iMaxA = FIXTURE.LED_IMAX_MA / 1000;

      const totalR = rResistor + rLed + rSupply; // 220 + 20 + 0.1 = 240.1 ohm
      const loopCurrentA = (vSupply - vfLed) / totalR; // (5 - 2) / 240.1 = 3 / 240.1 = 0.0124948 A ~ 12.5 mA

      expect(loopCurrentA).toBeLessThan(iMaxA);
      expect(Math.abs(loopCurrentA - 0.0125)).toBeLessThan(1e-4);
    });

    it("verifies supply + contactOhm < SHORT_OHM", () => {
      const closedLoopOhm = FIXTURE.SUPPLY_INTERNAL_OHM + FIXTURE.PUSHBUTTON_CONTACT_OHM; // 0.1 + 0.1 = 0.2 ohm
      expect(closedLoopOhm).toBeLessThan(SHORT_OHM); // SHORT_OHM = 1
    });
  });

  // 4. Anchor check using breadboardGrid:
  //    makeResistor, makeLed, makePushbutton4Leg and makePotentiometer each mount on
  //    makeBreadboard at a MAIN hole with quarterTurns 0 and 1 and mountedPinAddresses
  //    returns a full, in-bounds, collision-free result.
  describe("breadboard mounting integration", () => {
    it("mounts all four breadboard parts at k=0 and k=1 on makeBreadboard", () => {
      const bbDef = makeBreadboard();
      if (bbDef.model.kind !== "BREADBOARD") {
        throw new Error("Expected BREADBOARD kind");
      }
      const grid = bbDef.model.grid;

      const partsToMount = [
        { name: "Resistor", def: makeResistor() },
        { name: "LED", def: makeLed() },
        { name: "Pushbutton", def: makePushbutton4Leg() },
        { name: "Potentiometer", def: makePotentiometer() },
      ];

      // Anchor at MAIN col 15, row 2 for k=0 and k=1
      // For pushbutton, pins span rows 0..3 (z from -1.5p to +1.5p).
      // If anchored at row 1, it spans rows 1-3? Let's check:
      // P1A has smallest x (-p) and smallest z (-1.5p), so P1A is anchor pin.
      // P1B is at (+p, -1.5p) -> col + 2, row 0.
      // P2A is at (-p, +1.5p) -> col 0, row + 3.
      // P2B is at (+p, +1.5p) -> col + 2, row + 3.
      // When k=0, if anchored at col 15, row 1, rows are 1 and 4 (within top side 0..4).
      // When k=1, z offset becomes x offset, x offset becomes -z offset.
      // Let's test with anchor holes that fit the parts comfortably:
      // For Resistor: pins A (-2p) and B (+2p). Span is 4 pitches along x.
      // Anchor pin is A (-2p). B is at (+2p), dx = 4p.
      // At k=0: dx = 4p along x -> col increases by 4.
      // At k=1: (dx, dz) -> (0, -4p) along z -> row decreases by 4!
      // So at k=1, anchoring at row 4 resolves pin B to row 0.
      for (const { name, def } of partsToMount) {
        // At k=0: anchor at col 10, row 1 (all parts fit within top side)
        const resK0 = mountedPinAddresses(
          grid,
          "bb_test",
          def.pins,
          { region: "MAIN", col: 10, row: 1 },
          0
        );
        expect(
          resK0.ok,
          `${name} failed to mount at quarterTurns 0: ${resK0.ok ? "" : resK0.reason}`
        ).toBe(true);
        if (resK0.ok) {
          for (const pin of def.pins) {
            expect(resK0.addresses[pin.id]).toBeDefined();
          }
        }

        // At k=1: rotated 90 deg clockwise means positive x-offset becomes negative z-offset.
        // Anchor at col 20, row 4 so negative z-offset (up to -4 pitches) stays within rows 4..0.
        const resK1 = mountedPinAddresses(
          grid,
          "bb_test",
          def.pins,
          { region: "MAIN", col: 20, row: 4 },
          1
        );
        expect(
          resK1.ok,
          `${name} failed to mount at quarterTurns 1: ${resK1.ok ? "" : resK1.reason}`
        ).toBe(true);
        if (resK1.ok) {
          for (const pin of def.pins) {
            expect(resK1.addresses[pin.id]).toBeDefined();
          }
        }
      }
    });
  });
});
