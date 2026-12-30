# Robotics Bench Sandbox — Progress Tracker

> Updated by the AI agent at the end of every task (see ANTIGRAVITY_GUIDE.md). Verify it yourself before committing.
> Status values: `Not started` · `In progress` · `Done` · `Blocked`

**Last updated:** 2026-12-30 **Branch:** `feat/sandbox`

---

## Building now

_(none)_

## Next up

1. Task 2.1b — 3D Pin Calibrator UI (`src/components/devtools/PinCalibrator.tsx`) (calibrates `uno_cartoon.glb`)

## Done

- **Task 0 — Repo audit** (Status: Done)
  - Goal: read-only audit of the existing project before adding anything.
  - Files touched: `src/docs/sandbox/PROGRESS.md` only.
  - Notes: See "Repo audit" section below.
- **Task 1.1 — Dependencies, folders, ESLint import guards** (Status: Done)
  - Files created/updated: `vite.config.ts` (`PluginOption[]` typing, conditional `singlefile` mode, `@` alias, `worker.format: "es"`), `eslint.config.js` (ESLint 9 flat config with `typescript-eslint`, `@eslint/js`, `globals`, `eslint-plugin-react-hooks`, and `no-restricted-imports` boundary rules a, b, c), `src/test/trivial.test.ts`, `vitest.config.ts`, `package.json` (`lint`, `typecheck`, `test` scripts and Phase 1 deps).
  - Decisions: Scoped 3 noisy rules on legacy files (`no-irregular-whitespace` in `src/components/Batch23Geometry.tsx`, `react-hooks/rules-of-hooks` in `src/components/PartGeometry.tsx`, `no-useless-escape` in `src/customLab/**`) so baseline lint passes without modifying existing app files. Combined `no-restricted-imports` rules for overlapping layers (`src/types/**`, `src/registry/**`, `src/simulation/**` and pure `src/utils/*`) so flat-config blocks do not overwrite each other.
  - Verification: Proven all 3 boundary rules (a, b, c) fail on temporary violating files, deleted all temporary files (including `src/components/tmpViolation1.ts`), and verified `npm run build`, `npm run lint`, `npm run typecheck`, and `npm run test` all pass.
- **Task 1.2a — `src/types/circuit.ts`** (Status: Done)
  - Files created: `src/types/circuit.ts`, `src/types/circuit.test.ts`.
  - Tests: 27 passing (8 describe blocks: constants, FAULT_ORDER, FAULT_PRECEDENCE_LEVEL, PinDefinition narrowing, ComponentElectricalModel narrowing, ComponentPlacement narrowing, PinRef + CircuitFaultKind, NetDescriptor + SimulationFrameOutput).
  - Verification: `npm run build`, `npm run lint`, `npm run typecheck`, and `npm run test` all pass. Proved `expectTypeOf` is checked by `tsc --noEmit` via deliberate break/revert of `quarterTurns` type assertion.
- **Task 1.2b — Program types, persistence schemas, engine interface** (Status: Done)
  - Files created: `src/types/program.ts`, `src/types/persistence.ts`, `src/simulation/engineInterface.ts`, `src/types/program.test.ts`, `src/types/persistence.test.ts`, `src/simulation/engineInterface.test.ts`.
  - Tests: 26 new tests passing (`program.test.ts` 4, `persistence.test.ts` 18, `engineInterface.test.ts` 4; 54 total across 5 test files).
  - Verification: `npm run build`, `npm run lint`, `npm run typecheck`, and `npm run test` all pass. Proved `expectTypeOf` is checked by `tsc --noEmit` via deliberate break/revert in all three test files.
- **Task 1.2c — `src/utils/breadboardGrid.ts` (grid, offsets, hit-testing, mounting, AABB)** (Status: Done)
  - Files created/updated: `src/utils/breadboardGrid.ts`, `src/utils/breadboardGrid.test.ts`.
  - Tests: 52 tests passing (106 total across 6 test files).
  - Scope: 1.2c-i (address formatting/parsing, hole bounds, strip connectivity), 1.2c-ii (local 3D hole positions, analytic nearestHoleLocal hit-testing), and 1.2c-iii (anchor pin selection, rotation table, mounted pin address resolution, rotated and mounted footprint AABB).
  - Verification: `npm run build`, `npm run lint`, `npm run typecheck`, and `npm run test` all pass, with zero changes to `src/types/**`.
- **Task 1.2d — `src/utils/manifestValidation.ts`, `src/test/fixtures.ts`** (Status: Done)
  - Files created: `src/utils/manifestValidation.ts`, `src/utils/manifestValidation.test.ts`, `src/test/fixtures.ts`, `src/test/fixtures.test.ts`.
  - Tests: 48 new tests passing (`manifestValidation.test.ts` 36, `fixtures.test.ts` 12; 154 total across 8 test files).
  - Scope: ComponentDef validation across all 13 model kinds, deterministic issue reporting, uncalibrated mode bounds skip, test-only component builders, locked fixture numbers, electrical sanity checks, and breadboard mounting validation.
  - Verification: `npm run build`, `npm run lint`, `npm run typecheck`, and `npm run test` all pass, with zero changes to `src/types/**`.
- **Task 1.3a — `src/utils/breadboardGrid.ts` (`getStripId`)** (Status: Done)
  - Files created/updated: `src/utils/breadboardGrid.ts`, `src/utils/breadboardGrid.test.ts`.
  - Tests: 24 new tests passing (76 total in `breadboardGrid.test.ts`; 178 total across 8 test files).
  - Scope: Canonical strip ID generation (`getStripId`) for MAIN (`:A` / `:B` with center gap, `:ALL` without gap) and rails (`:<region>:<segIndex>`), with null handling and fast-check equivalence property against `areHolesInSameStrip`.
  - Verification: `npm run build`, `npm run lint`, `npm run typecheck`, and `npm run test` all pass, with zero changes to `src/types/**`.
- **Task 1.3b — `src/simulation/unionFindNetlist.ts` (DSU nets + net-graph edges)** (Status: Done)
  - Files created/updated: `src/utils/breadboardGrid.ts` (`formatPinAddress`, `pinRefToAddress`), `src/utils/breadboardGrid.test.ts`, `src/simulation/unionFindNetlist.ts`, `src/simulation/unionFindNetlist.test.ts`.
  - Tests: 17 new tests passing (`breadboardGrid.test.ts` +5 = 81 total; `unionFindNetlist.test.ts` 12; 195 total across 9 test files).
  - Scope: Pure DSU net builder over zero-resistance conductors (wires, breadboard strips/rails, internalNetGroup, mounted pins) and net-graph edge extraction without switch-state input.
  - Verification: `npm run typecheck`, `npm run lint`, `npm run test`, and `npm run build` all pass, with zero changes to `src/types/**`.
- **Task 1.3c — `src/simulation/unionFindNetlist.ts` (conductor graph)** (Status: Done)
  - Files updated: `src/simulation/unionFindNetlist.ts`, `src/simulation/unionFindNetlist.test.ts`.
  - Tests: 6 new tests passing (`unionFindNetlist.test.ts` 18 total; 201 total across 9 test files).
  - Scope: Added `ConductorEdge` (`ConductorWireEdge` | `ConductorStripEdge`) and `conductorEdges` to `NetBuildResult`—one edge per accepted `JumperWire` and `k - 1` chain edges per breadboard strip with `k >= 2` occupied holes sorted in numeric `(col, row)` hole order; deterministic ordering by `wireId` and `(stripId, chainIndex)` numerically.
  - Verification: `npm run typecheck`, `npm run lint`, `npm run test`, and `npm run build` all pass, with zero changes to `src/types/**`.
- **Task 1.4a — `src/simulation/dcNodalSolver.ts` (solver core)** (Status: Done)
  - Files created: `src/simulation/dcNodalSolver.ts`, `src/simulation/dcNodalSolver.test.ts`.
  - Tests: 10 new tests passing (`dcNodalSolver.test.ts` 10: criteria a, b, c, d, e, f, i, j, power-off, and fast-check property; 211 total across 10 test files).
  - Scope: Connected island partitioning (open switches, `Z` pins, and off LEDs do not bridge), reference-net selection (§5.6.3), Norton/resistive models with `MIN_OHM`/`GMIN` (§5.6.4), dense Gaussian elimination with partial pivoting, piecewise-linear LED iteration (cap 8), `netVoltages`, `netFloatingMask`, `branchCurrentsMa`, and `ledStates`.
  - Verification: `npm run typecheck`, `npm run lint`, `npm run test`, and `npm run build` all pass, with zero changes to `src/types/**` or `src/simulation/unionFindNetlist.ts`.
  - Red phase: unverified.
- **Task 1.4b — `src/simulation/dcNodalSolver.ts` (conductor flow, shorts, criteria g–h)** (Status: Done)
  - Files updated: `src/simulation/dcNodalSolver.ts`, `src/simulation/dcNodalSolver.test.ts`.
  - Tests: 6 new tests passing (`dcNodalSolver.test.ts` 16 total: criteria g-1, g-2, h, a-flow, power-off, and fast-check property; 217 total across 10 test files).
  - Scope: `pinInjectionsMa` (signed mA injected into each `PinAddress`), `flowSegments` (`CurrentFlowSegment[]` via deterministic per-net BFS spanning forest over `conductorEdges` + `branchCurrentsMa` component segments, `direction`, `normalizedSpeed`, `POWER`/`SIGNAL` `role`), and `shortedSourceIds` (active `SOURCE` classification via `rEqOhm <= SHORT_OHM` and `iSourceMa > maxMa`).
  - Verification: `npm run typecheck`, `npm run lint`, `npm run test`, and `npm run build` all pass, with zero changes to `src/types/**`, `src/simulation/unionFindNetlist.ts`, or existing 1.4a tests.
- **Task 1.5a — `src/simulation/faultValidator.ts` + Step 0 (`openInstanceIds`)** (Status: Done)
  - Files created/updated: `src/simulation/faultValidator.ts`, `src/simulation/faultValidator.test.ts`, `src/simulation/dcNodalSolver.ts` (additive `openInstanceIds` only), `src/simulation/dcNodalSolver.test.ts` (+4 Step 0 tests).
  - Tests: 18 new tests passing (`dcNodalSolver.test.ts` 20 total; `faultValidator.test.ts` 14 total: criteria a–g, i, j, l, x1–x4; 235 total across 11 test files).
  - Scope: Step 0 `openInstanceIds` contract in `DcSolveInput` (`BREADBOARD` never opens); pure `validate()` implementing `DEAD_SHORT` (DSU pre-check + post-solve + latched re-emission), `RAIL_CONTENTION`, `GPIO_CONTENTION`, `REVERSE_POLARITY`, `OVER_VOLTAGE`, `LED_OVERCURRENT`, `PIN_OVERCURRENT`, `NO_COMMON_GROUND`, `FLOATING_PIN`, `FAULT_PRECEDENCE_LEVEL` masking, `FAULT_ORDER` tie-breaking, and `I²t` accumulation/recovery with `0.2 s` simulated-time flash.
  - Verification: `npm run typecheck`, `npm run lint`, `npm run test`, and `npm run build` all pass, with zero changes to `src/types/**` or `src/simulation/unionFindNetlist.ts`.
  - Red phase: unverified.
- **Task 1.5b-0 — Tripped MCU rails-off mask + `deriveSolveMasks` + non-suppressing latched MCU `DEAD_SHORT`** (Status: Done)
  - Files updated: `src/simulation/dcNodalSolver.ts` (`railsOffInstanceIds` on `DcSolveInput`), `src/simulation/faultValidator.ts` (`deriveSolveMasks`, tripped MCU GPIO/GND checks, non-suppressing latched MCU `DEAD_SHORT`), `src/simulation/dcNodalSolver.test.ts` (+1 test `y1`), `src/simulation/faultValidator.test.ts` (+3 tests `y2`–`y4`).
  - Tests: 4 new tests passing (`dcNodalSolver.test.ts` 21 total; `faultValidator.test.ts` 17 total; 239 total across 11 test files).
  - Verification: Red phase verified (4 new tests failed, 235 passed); green phase verified (`npm run typecheck`, `npm run lint`, `npm run test`, and `npm run build` all pass), with zero changes to `src/types/**` or `src/simulation/unionFindNetlist.ts`.
- **Task 1.5b-0b — Fix MCU rail flash re-arm in `src/simulation/faultValidator.ts`** (Status: Done)
  - Files updated: `src/simulation/faultValidator.ts` (one-line guard at line 1061 so only MCU `GPIO` pins bypass `nextFlashTimers.has(entry.instanceId)`), `src/simulation/faultValidator.test.ts` (+1 test `(l2)`).
  - Tests: 1 new test passing (`faultValidator.test.ts` 18 total; 240 total across 11 test files).
  - Verification: Red phase verified (`(l2)` and `l-engine` failed, 251 passed); green phase verified (`npm run build`, `npm run lint`, `npm run typecheck`, `npm run test` all pass).
- **Task 1.5b-1 — `src/simulation/behavioralEngine.ts` (engine core)** (Status: Done)
  - Files created: `src/simulation/behavioralEngine.ts`, `src/simulation/behavioralEngine.test.ts`.
  - Tests: 13 new tests passing (`h1`–`h3`, `k1`–`k3`, `e1`–`e6`, `l-engine`; 253 total across 12 test files).
  - Scope: Three-tier invalidation core (`loadTopology`, Tier 2 setters with immediate `dtSec = 0` re-solve/validate, pure synchronous `step(dtSec)`), `EngineProgram` runtime with 1-tick input sampling latency (`DIGITAL_READ_THRESHOLD_FRACTION = 0.5`), `ManualPinOverride`, `start()`/`pause()`/`setPower()`/`resetFaults()`, and read-only `getState()`.
  - Known limitations: `BIDIRECTIONAL` program roles excluded from `activeProgramPinAddresses`; `OUTPUT_PWM`/`INPUT`/`INPUT_PULLUP` map to `"Z"` for the solver; `pulseInUs` returns `null`; program drives only the first `MCU` ordered by `instanceId` (code-unit order).
  - Verification: Red phase verified (13 failed on stub; exact prior passing count cannot be reconstructed; green phase 253 total across 12 files).
- **Task 1.5b-2a — Export `pinI2tLimitA2s` from `src/simulation/faultValidator.ts`** (Status: Done)
  - Files updated: `src/simulation/faultValidator.ts` (1-line `export` on `pinI2tLimitA2s`, no behavior change), `src/simulation/faultValidator.test.ts` (+2 tests `i2t-1`, `i2t-2`).
  - Tests: 2 new tests passing (`faultValidator.test.ts` 20 total; 255 total across 12 test files).
  - Verification: `npm run build`, `npm run lint`, `npm run typecheck`, and `npm run test` all pass.
- **Task 1.5b-2 — `src/simulation/behavioralEngine.ts` (timer, dt clamp, speed, accumulator, frame)** (Status: Done)
  - Files updated: `src/simulation/behavioralEngine.ts`, `src/simulation/behavioralEngine.test.ts`, `src/docs/sandbox/ARCHITECTURE.md`, `src/docs/sandbox/PROGRESS.md`.
  - Tests: 26 new tests passing (`m1`–`m12`, `n1`–`n2`, `f1`–`f12`; `behavioralEngine.test.ts` 39 total; 281 total across 12 test files).
  - Scope: Injectable `EngineScheduler`, `startLoop()`/`stopLoop()` separate from `start()`/`pause()`, `advance(rawDtSec)` with invalid-dt guard, `0.05s` clamp, speed multiplier `{0.25, 0.5, 1, 2}`, `FIXED_DT_SEC = 1/60` (`1e-9` epsilon), `maxSubsteps` cap (default `MAX_SUBSTEPS = 8`) dropping leftover above cap, accumulator reset on `setPower`, `getFrame()` returning fresh typed arrays without `getState()`, `componentHeat` via `pinI2tLimitA2s`, `flowRoles` `FAULT` (2) assignment, `netLogicLevels` + manual PWM duty/freq, change-only `faultEvents`, `subscribeFrames`/`subscribeErrors`, and `NaN` frame suppression.
  - Verification: `npm run build`, `npm run lint`, `npm run typecheck`, and `npm run test` all pass.
- **Task 1.6a-i — `src/simulation/workerApi.ts`, `src/simulation/worker.ts`, `src/simulation/workerApi.test.ts`** (Status: Done)
  - Files created: `src/simulation/workerApi.ts`, `src/simulation/worker.ts`, `src/simulation/workerApi.test.ts`.
  - Tests: 13 new tests passing (`w1`–`w13` in `workerApi.test.ts`; 294 total across 13 test files).
  - Scope: `createWorkerApi({ engine })` implementing `IWorkerSimulationEngine` plus `getDiagnostics()`, `cloneFrameForTransfer(frame)` copying all 9 typed arrays and returning 9 distinct `ArrayBuffer`s for `Comlink.transfer`, per-client engine subscriptions, monotonic shared subscription IDs from `1`, `releaseProxy` cleanup with plain-function guard, idempotent `init()`/`dispose()`, post-dispose rejection with proxy release, isolated listener error handling, and `worker.ts` thin bootstrap with placeholder `getDef: () => undefined` until Task 2.2.
  - Decisions: AS–BC.
  - Verification: Red phase verified (`13` failed in `workerApi.test.ts`, `281` passed); green phase verified (`npm run build`, `npm run lint`, `npm run typecheck`, and `npm run test` all pass).
- **Task 1.6a-ii — `src/simulation/engineClient.ts`, `src/simulation/engineClient.test.ts`** (Status: Done)
  - Files created: `src/simulation/engineClient.ts`, `src/simulation/engineClient.test.ts`.
  - Tests: 18 new tests passing (`c1`–`c18` in `engineClient.test.ts`; 312 total across 14 test files).
  - Scope: `createEngineClient(options)` with injectable `createEndpoint` and `FrameScheduler` plus lazy `engineClient` singleton, `Comlink.proxy` listener wrapping with synchronous idempotent unsubscribe (including before ID arrival and post-dispose no-ops), cached `init()`, idempotent `dispose()` awaiting/swallowing `remote.dispose()` before `releaseProxy` + `terminate()`, in-flight/epoch frame filtering, per-subscription latest `faultEvents` carry-over from dropped frames, and latest-wins `setInputState` coalescing flushed synchronously before other RPCs.
  - Decisions: BD–BH.
  - Verification: Red phase verified (`17` failed, `1` passed in `engineClient.test.ts`); 5 mutations (a–e) verified to fail expected tests and reverted; green phase verified (`npm run build`, `npm run lint`, `npm run typecheck`, and `npm run test` all pass). Review round: c10 values changed from true,false,true to true,true,false (expect sw1 false) because the old values could not distinguish latest-wins from first-wins (approved by me); mutation f (no latest-wins update) passed c10 before the edit and failed it after; mutation g (dispose() creates the remote) failed c14.
- **Task 1.6b — `src/store/telemetryStore.ts` + Phase 1 blink integration test** (Status: Done)
  - Files created: `src/store/telemetryStore.ts`, `src/store/telemetryStore.test.ts`, `src/test/phase1Blink.integration.test.ts`.
  - Tests: 26 new tests passing (`s1`–`s20` in `telemetryStore.test.ts`, `i1`–`i6` in `phase1Blink.integration.test.ts`; 338 total across 16 test files).
  - Scope: Non-reactive `createTelemetryStore(options?)` + `telemetryStore` singleton importing only types from `../types/circuit`, epoch-checked latest-wins frame storage, same-epoch no-op vs. new-epoch clearing, per-net circular ring buffers (`SCOPE_RING_CAPACITY = 512`) with `(tickCount, simTimeSec)` deduplication, `Number.isFinite` voltage guard (`0` V + `floating = 1` on missing/`NaN`/`Infinity`), defensive copy `getSamples()`, `RangeError` bounds checks, isolated listener notifications, and headless blink-LED integration test over a real `MessageChannel` (`createWorkerApi` + fixture `getDef` + test-only `blink` stub + `createEngineClient`).
  - Decisions: `BI`–`BN` (with `BK` amended to record missing/`NaN`/non-finite voltage as `0` V with `floating = 1`, preserve samples on re-watching an already-watched net, and keep same-epoch `setTopology` as a complete no-op).
  - Approved test edits/additions: `s3` (`getTopology()` reference identity), `i5(b)` (client-side raw frame collection + smoke-test comment), `i6` (`waitUntil` polling replacing `settle()`), `s10` (derived expected times `t(i) = i * 0.1` because `Float64Array` stores the pushed double exactly and literal `0.3` was wrong), `i1` (sorted `componentOrder`), `afterEach` async cleanup + latch array copy; additions `s17`, `s18`, `s19`, `s20`.
  - Verification: Red phase verified (`21` failed, `313` passed on stub; `2` failed `s17`/`s18`, `334` passed before `Number.isFinite` guard); `s19` and `s20` had no red run (they pass against the implementation); they are proven by `m13`–`m15`. Mutations `m1`–`m15` all failed their expected tests (`m1`: `s4,s6,s13,i5`; `m2`: `s5,i2`; `m3`: `s10`; `m4`: `s10`; `m5`: `s11`; `m6`: `s6,i5`; `m7`: `s12,s17,s18`; `m8`: `s7`; `m9`: `s13`; `m10`: `i2,i4`; `m11`: `s17`; `m12`: `s17,s18`; `m13`: `s19`; `m14`: `s20`; `m15`: `s6,s20`) (each mutation run failed only its expected tests; the agent's reported restore proofs were wrong at the end of the m1-m12 run and the m13-m15 run, see the process failures below; the final state was verified by the reviewer's own hashes); final `npm run build`, `npm run lint`, `npm run typecheck`, and `npm run test` all pass (`338` in `16` files).
  - Process failure: mutation m15 was left applied in telemetryStore.ts after the reported final restore proof (2 tests red: s6, s20); found by the reviewer's own run, restored from the verified backup (hash E36E99B8...). Final restore proof must be taken from the workspace file immediately before the last test run.
  - Process failure 2: after the m1-m12 run reported a matching final restore proof and 336 green, adding s19/s20 gave 4 failures (s17, s18, i2, i4): telemetryStore.ts still contained m12 (200 lines) and phase1Blink.integration.test.ts still contained m10 (544 lines). The agent's stated cause (edit and Copy-Item calls executed out of order within one turn) is unverified; it did not say whether the proof was taken from the workspace or from the backup. Both files were restored from backup. Process rule from now on: one tool call per step, restore proofs taken from the workspace file immediately before the final test run, and the reviewer re-checks the hashes.
- **Task 2.1a — Pure pin calibrator logic (`src/components/devtools/pinExport.ts`)** (Status: Done)
  - Files created: `src/components/devtools/pinExport.ts`, `src/test/pinExport.test.ts`.
  - Docs updated: `src/docs/sandbox/TASKS.md`, `src/docs/sandbox/ANTIGRAVITY_GUIDE.md`, `src/docs/sandbox/ARCHITECTURE.md`, `src/docs/sandbox/PROGRESS.md`.
  - Scope: Pure functions with no `react` or `three` imports: `snapToNearestVertex` (lowest-index tie break, throws on empty list), `nudge` (non-mutating), `normalizeNormal` (throws on zero-length or non-finite input), `toLocalPosition` (requires finite `modelScale > 0`), `exportPinsJson`, and `exportPinsTs` (deterministic key order, keeps pin order and all fields of each pin type, rounds `localPosition` to 6 decimals with `-0` normalized to `0`, leaves `normal` unrounded).
  - Decisions: Split Task 2.1 into 2.1a (pure logic) and 2.1b (`PinCalibrator.tsx` UI). Exported TS uses `import type { PinDefinition } from "@/types/circuit";` and `export const PINS: PinDefinition[] = [...];`.
  - Approved test edit: In the first `exportPinsTs` test in `src/test/pinExport.test.ts`, added `ts.transpileModule` + `new Function("exports", js)(mod)` check asserting `mod.PINS` equals `EXPECTED_ROUNDED_PINS`. Re-verified red against the throwing stubs (13 failed, 1 passed) before implementing.
  - Open issues: None.
  - Verification: Red phase verified (`13` failed, `1` passed in `pinExport.test.ts` on `"not implemented"` stubs both before and after the approved test edit); green phase verified (`14/14` in `pinExport.test.ts`, full `test`, `typecheck`, `lint`, and `build` run below).
- **Task 2.0d — Adopt cartoon Uno model** (Status: Done)
  - Files updated: `src/test/assets.test.ts` (approved test edits: `r3` renamed/updated for `arduino_uno` -> `uno_cartoon.glb`, `r4` added for `arduino_uno_generated` -> `arduino_uno.glb`), `public/models/ASSETS.md` (first table only: renamed existing `arduino_uno` row to `arduino_uno_generated`, added `arduino_uno` row for `uno_cartoon.glb` `CC-BY-4.0`), `src/docs/sandbox/TASKS.md`, `src/docs/sandbox/ANTIGRAVITY_GUIDE.md`, `src/docs/sandbox/ARCHITECTURE.md`, `src/docs/sandbox/PROGRESS.md`. `public/models/uno_cartoon.glb` was added by the user and not modified.
  - Scope: `arduino_uno` now maps to `uno_cartoon.glb` (77734 triangles, 3276524 bytes, 1024 px texture; budgets 4194304 / 80000 / 2048; total `public/models/` cap 8 MiB respected). Task 2.1 calibrates `uno_cartoon.glb`; pin positions come from the manifest.
  - Approved test edits/additions: `r3` updated to check `arduino_uno` -> `uno_cartoon.glb` (`CC-BY-4.0`, 77734 triangles, 3276524 bytes, 1024 texturePx); `r4` added to check `arduino_uno_generated` -> `arduino_uno.glb` (`project-owned`, 0 texturePx).
  - Open issue: ownership of the board artwork in the cartoon model is not confirmed; check with supervisor before public release.
  - Verification: Red phase verified (409 tests, 406 pass, only `r1`, `r3`, `r4` failed before `ASSETS.md` edits); green phase verified (`npm run test`, `npm run typecheck`, `npm run lint`, `npm run build`).
- **Task 2.0c — Uno visual realism** (Status: Done)
  - Files updated: `src/tools/uno/unoLayout.ts`, `src/tools/uno/buildUno.ts`, `src/test/unoModel.test.ts`, `public/models/arduino_uno.glb`, `public/models/ASSETS.md`, `src/docs/sandbox/TASKS.md`, `src/docs/sandbox/ANTIGRAVITY_GUIDE.md`, `src/docs/sandbox/PROGRESS.md`.
  - Scope: 23 named parts procedurally modelled at reference positions from the official Arduino Uno R3 Rev3e board file (CC BY-SA 4.0, reference only; no CAD files, footprint outlines, silkscreen art, traces, textures or logos copied): USB-B hollow metal shell with -X opening, barrel jack with round socket, reset button, both ICSP headers, chips with legs and pin-1 dots, crystal, capacitors, LEDs and small passives. Pins, headers, mounting holes, board size, bbox `[0.07508, 0.0125, 0.05334]` m and USB-B overhang/top height unchanged; board colour `0x00878f`.
  - Decisions: positions from the board file, pins exact, body sizes approximate and labelled in code; top-row labels only use 0.8 mm char height and +0.00182 m z offset (bottom-row labels unchanged); `icsp1_header` base depth 4.4 mm to clear top-row labels without moving pins or its centre; measured output 5126 triangles / 611248 bytes (budgets 20000 / 1572864). Mutation testing skipped for cosmetic geometry (my decision).
  - Approved test edits/additions: test 7 now raycasts `board_pcb` only (same hole/rim/3 mm beside checks); test 12 added (23 named parts exist; bbox centre x,z within 0.5 mm, `usb_b` z only; ICSP header orientation checks); test 13 added (23 parts exist; no `label_<id>` bbox overlaps any part or `header_<group>_shell` in x-z).
  - Verification: `npm run build`, `npm run lint`, `npm run typecheck`, and `npm run test` all pass; 13/13 in `src/test/unoModel.test.ts`; `public/models/ASSETS.md` updated with measured 5126 triangles and 611248 bytes.
- **Task 2.0b — Generated Uno R3 model** (Status: Done)
  - Files created: `src/tools/uno/unoLayout.ts`, `src/tools/uno/buildUno.ts`, `src/tools/uno/exportUno.ts`, `scripts/generate-uno.ts`, `src/test/unoModel.test.ts`, `public/models/arduino_uno.glb`.
  - Files updated: `public/models/ASSETS.md`, `src/test/assets.test.ts` (test edit approved by user: `r2` defId changed to `legacy_fig_01`, `r3` added for `arduino_uno`), `src/docs/sandbox/TASKS.md`, `src/docs/sandbox/ARCHITECTURE.md`, `src/docs/sandbox/ANTIGRAVITY_GUIDE.md`, `src/docs/sandbox/PROGRESS.md`.
  - Decisions: Route B (generated procedural Uno R3, user's decision); Uno is generated, not calibrated by hand (calibrator checks it in Task 2.1); `scripts/generate-uno.ts` kept as a thin wrapper (not covered by `tsconfig.json` or `eslint.config.js`); `exportUno.ts` provides `exportUnoGlb()` with Node `FileReader` polyfill; `fig-01.glb` kept on disk under `legacy_fig_01`.
  - Extras beyond prompt spec (7 items): 3x5 vector stroke font (`GLYPHS` / `buildFlatTextGeometry`), gold `contact_<id>` boxes inside header recesses, gold `hole_<n>_pad` annular rings around mounting holes, `silkscreen_uno_r3` mesh name, `reset_button_plunger` cylinder, `header_<group>_base` and `header_<group>_shell` child meshes, and `NodeFileReaderPolyfill` (FileReader polyfill in `exportUno.ts`).
  - Open issues: `CC-BY-4.0` credits line for legacy `fig-01.glb` still open. Pins and holes were checked against the official Arduino Uno Rev3e board file during Task 2.0c.
  - Test edits approved by user: test 11 added (label x within 1.27 mm of pin, z offset 1.5 to 4 mm); test 7 strengthened (rays at hole centre +-1.4 mm in x and z must miss).
  - Mutations re-run by user with scripted hash-checked restore: all killed. Earlier agent restore reports for M16 and M17 were false.
  - FileReader polyfill in exportUno.ts is never restored (follow-up).
  - Tests: 11 passing in `src/test/unoModel.test.ts` (11/11), 57 passing in `src/test/assets.test.ts`.
- **Task 2.0 — Asset intake (`public/models/ASSETS.md` + checker)** (Status: Done)
  - Files created: `public/models/ASSETS.md`, `src/test/assetCheck.ts`, `src/test/assets.test.ts`. Docs updated: `src/docs/sandbox/TASKS.md`, `src/docs/sandbox/ANTIGRAVITY_GUIDE.md`, `src/docs/sandbox/ARCHITECTURE.md`, `src/docs/sandbox/RULES.md` (new section 7, rule 21), `src/docs/sandbox/PROGRESS.md`.
  - Prior-agent note: the three new files were written by the previous agent before plan approval after its quota ran out, and were adopted after review.
  - Scope: `ASSETS.md` holds one real row, `arduino_uno` → `fig-01.glb` (`present`, `CC-BY-4.0`, attribution + Sketchfab source, measured 8136 triangles / 4491236 bytes / 2048 texturePx, budgets 5242880 / 12000 / 2048), plus license allowlist, default budgets, total cap `8 MiB`, planned names, and documented gltf-transform/meshopt commands (not run; no package installs, no `gltf-transform` in `package.json`). `fig-01.glb` has 34 primitives (all 34 have both `indices` and `POSITION`) and 11 PNGs (ten 2048², one 8×8).
  - Checker: `src/test/assetCheck.ts` exports only `AssetIssueCode` (18 codes), `AssetIssue`, `parseAssetsMd`, `readGlbStats`, `checkAssets`, and `checkModelUrl`; pure, never throws, no console. Parses only the first Markdown table of `ASSETS.md`; scans `public/models` for `.glb` case-insensitively; validates GLB v2 header/chunks/JSON, triangle counts (`indices` preferred over `POSITION`; mode 4 `floor(n/3)`; mode 5/6 `max(n-2, 0)`), PNG signature + IHDR dimensions, license allowlist, attribution/https source for CC-BY-*, doc-vs-measured equality, per-row budgets, default `8 MiB` total cap, uppercase `.GLB` files, and `modelUrl` resolution via `checkModelUrl`.
  - Decisions: strict license regex `/^(CC0-1\.0|CC-BY-3\.0|CC-BY-4\.0|project-owned)$/`; duplicate `file` names across different `defId`s are allowed; an empty budget cell counts as over budget; an unknown status yields `STATUS_MISMATCH`; `DOC_MISMATCH` row numbers must equal measured values; uppercase `.GLB` scanning added after review (case-sensitive `.glb` was a real gap) so uppercase `.GLB` files on disk count toward budgets and fail `NO_ROW` unless matched (row `file` cells stay lowercase `.glb`); c17/c18 cover uppercase `.GLB`; `fig-01.glb` mapped from `arduino_uno`.
  - Tests: 56 passing in `src/test/assets.test.ts` (33 original spec tests + 21 added = 54, then `c18` +1 = 55, then the g6 1-index case +1 = 56). Extra tests beyond the spec list include p1–p4 table parser cases, c17/c18 uppercase `.GLB`, g1–g8 GLB/PNG stats, u1–u4 `checkModelUrl`, and r1/r2 real-repo checks. Red phase verified on a stub: 49 failed / 6 passed; the 6 stub-passing tests were p4, g6 mode 5 with 2 indices, c1, c14, u1, and r1.
  - Approved test edits/additions (test strengthened with approval): p4 asserts `rows` length 1 and explicit `arduino_uno` row fields (`defId`, `file`, `triangles: 8136`, `bytes: 4491236`) for both LF and CRLF; g6 adds `[5, 1, 0]` (mode 5, 1 index → 0 triangles); g5 adds valid-control fixtures for wrong magic, version 1, and malformed JSON; g8 adds valid-control fixtures for wrong PNG signature and wrong IHDR chunk type.
  - Mutation testing M1–M25: all killed their expected test IDs except M18 (remove magic-byte check) initially did not fail g5 because its wrong-magic fixture had no JSON chunk; after the approved g5/g8 strengthening, M18 kills g5's wrong-magic case. M22 (`src/test/assetCheck.ts:97` `text.split(/\r?\n/)` split on CRLF only) was caught by p4; a CRLF-only split regression is harmless in other tests because cells are trimmed, but p4 catches the LF break. Re-run mutations M26 (remove `version !== 2` check), M27 (swallow malformed-JSON parse error), M28 (remove PNG signature check), and M29 (remove IHDR chunk-type check) all killed their target g5/g8 cases. The g6 mode 5 two-index case is redundant (survives M19 and M25) and is kept, not removed.
  - Verification: 56 tests in `assets.test.ts`, 394 tests in 17 files, `npm run build` / `npm run lint` / `npm run typecheck` pass, lint has 1 old warning at `App.tsx:397` (0 errors).

## Blocked / needs my input

_(none)_

---

## Full task list

### Phase 1 — Core types, pure solver, worker bridge

| ID     | Task                                                             | Status      | Tests | Notes                                                                            |
| ------ | ---------------------------------------------------------------- | ----------- | ----- | -------------------------------------------------------------------------------- |
| 0      | Repo audit (read-only)                                           | **Done**    | n/a   | See audit section                                                                |
| 1.1    | Deps, folders, ESLint import guards                              | **Done**    | 1/1   | `trivial.test.ts` + a/b/c boundary proofs                                        |
| 1.2a   | `types/circuit.ts`                                               | Done        | 27/27 | circuit.test.ts                                                                  |
| 1.2b   | `types/program.ts`, `types/persistence.ts`, `engineInterface.ts` | **Done**    | 26/26 | `program.test.ts` (4), `persistence.test.ts` (18), `engineInterface.test.ts` (4) |
| 1.2c   | `utils/breadboardGrid.ts`                                        | **Done**    | 52/52 | breadboardGrid.test.ts (1.2c-i, 1.2c-ii, 1.2c-iii all complete)                  |
| 1.2d   | `utils/manifestValidation.ts`, `test/fixtures.ts`                | **Done**    | 48/48 | `manifestValidation.test.ts` (36), `fixtures.test.ts` (12)                       |
| 1.3a   | `utils/breadboardGrid.ts` (`getStripId`)                         | **Done**    | 24/24 | breadboardGrid.test.ts (76 total across file)                                    |
| 1.3b   | `unionFindNetlist.ts` (DSU nets + net-graph edges)               | **Done**    | 17/17 | `unionFindNetlist.test.ts` (12) + `breadboardGrid.test.ts` (+5)                  |
| 1.3c   | `unionFindNetlist.ts` (conductor graph)                          | **Done**    | 6/6   | `unionFindNetlist.test.ts` (18 total across file)                                |
| 1.4a   | `dcNodalSolver.ts` (solver core, criteria a–f, i, j)             | **Done**    | 10/10 | `dcNodalSolver.test.ts` (10)                                                     |
| 1.4b   | `dcNodalSolver.ts` (conductor flow, shorts, criteria g–h)        | **Done**    | 6/6   | `dcNodalSolver.test.ts` (16 total across file)                                   |
| 1.5a   | `faultValidator.ts`                                              | **Done**    | 18/18 | `dcNodalSolver.test.ts` (+4 Step 0) + `faultValidator.test.ts` (14)              |
| 1.5b-0 | `dcNodalSolver.ts`, `faultValidator.ts` (tripped MCU rails-off)  | **Done**    | 4/4   | `dcNodalSolver.test.ts` (+1 `y1`) + `faultValidator.test.ts` (+3 `y2`–`y4`)      |
| 1.5b-0b| `faultValidator.ts` (MCU rail flash re-arm fix)                  | **Done**    | 1/1   | `faultValidator.test.ts` (+1 `(l2)`)                                             |
| 1.5b-1 | `behavioralEngine.ts` (engine core)                              | **Done**    | 13/13 | `behavioralEngine.test.ts` (13)                                                  |
| 1.5b-2a| `faultValidator.ts` (export `pinI2tLimitA2s`)                    | **Done**    | 2/2   | `faultValidator.test.ts` (+2 `i2t-1`, `i2t-2`)                                   |
| 1.5b-2 | `behavioralEngine.ts` (timer, dt clamp, speed, accumulator, frame)| **Done**    | 26/26 | `behavioralEngine.test.ts` (39 total: 13 + 26)                                 |
| 1.6a-i | `workerApi.ts`, `worker.ts` (worker RPC half of 1.6a)            | **Done**    | 13/13 | `workerApi.test.ts` (13)                                                         |
| 1.6a-ii| `engineClient.ts` (main-thread Comlink client half of 1.6a)      | **Done**    | 18/18 | `engineClient.test.ts` (18)                                                      |
| 1.6b   | `telemetryStore.ts` + blink-LED integration test                 | **Done**    | 26/26 | `telemetryStore.test.ts` (20) + `phase1Blink.integration.test.ts` (6)            |

**Phase 1 gate:** all Phase 1 tests green and I can explain commit → worker → frame flow. `[x]` Explain-flow passed 2026-12-21; `npm run test` 406/406 run by user 2026-12-22.

### Phase 2 — Calibrator and vertical slice

| ID  | Task                                      | Status      | Notes                     |
| --- | ----------------------------------------- | ----------- | ------------------------- |
| 2.0 | Asset intake (`.glb` files + `ASSETS.md`) | **Done**    | 57/57 in `assets.test.ts`; `fig-01.glb` logged as `legacy_fig_01` |
| 2.0b | Generated Uno R3 model                   | **Done**    | 11/11 in `unoModel.test.ts`; `arduino_uno.glb` generated (route B) |
| 2.0c | Uno visual realism                       | **Done**    | 13/13 in `unoModel.test.ts`; 5126 tris / 611248 bytes              |
| 2.0d | Adopt cartoon Uno model                  | **Done**    | 58/58 in `assets.test.ts`; `arduino_uno` -> `uno_cartoon.glb`      |
| 2.1a | `pinExport.ts` (pure pin calibrator logic) | **Done**    | 14/14 in `pinExport.test.ts`; no `react`/`three` imports           |
| 2.1b | `PinCalibrator.tsx`                       | Not started | Calibrates `uno_cartoon.glb` (reuses `pinExport.ts`)               |
| 2.2 | Vertical-slice manifests                  | Not started | Uno needs calibrated pins |

### Phase 3 — Workbench scene, wires, current flow

| ID   | Task                                            | Status      | Notes |
| ---- | ----------------------------------------------- | ----------- | ----- |
| 3.1a | Stores + `engineBridge.ts`                      | Not started |       |
| 3.1b | `persistenceCodec.ts`                           | Not started |       |
| 3.2a | `SandboxCanvas.tsx`, `WorkbenchDesk.tsx`        | Not started |       |
| 3.2b | Breadboard snapping + occupancy preview         | Not started |       |
| 3.2c | `ComponentDrawer.tsx`, `PlacedModule.tsx` shell | Not started |       |
| 3.3  | Wire validation + `JumperWireLayer.tsx`         | Not started |       |
| 3.4  | `CurrentFlowOverlay.tsx`                        | Not started |       |

### Phase 4 — Hardware, VFX, HUD, sharing

| ID   | Task                                       | Status      | Notes |
| ---- | ------------------------------------------ | ----------- | ----- |
| 4.1a | H-bridge, ultrasonic, servo models (tests) | Not started |       |
| 4.1b | Remaining component manifests              | Not started |       |
| 4.1c | Programs + manual pin driver UI            | Not started |       |
| 4.2a | Smoke VFX, scorch materials, reset button  | Not started |       |
| 4.2b | Probe/fault panel + share/export modal     | Not started |       |
| 4.2c | Frame-budget check + Playwright flows      | Not started |       |

---

## Repo audit (Task 0)

### Package versions (`package.json`)

| Package                  | Version (from package.json)                  |
| ------------------------ | -------------------------------------------- |
| `react` / `react-dom`    | `19.2.6`                                     |
| `typescript`             | `5.9.3`                                      |
| `vite`                   | `7.3.7`                                      |
| `three`                  | `^0.187.0`                                   |
| `@react-three/fiber`     | `^9.8.2` ✅ matches ARCHITECTURE §2 (R3F v9) |
| `@react-three/drei`      | `^10.7.9` ✅                                 |
| `@types/three`           | `^0.187.0`                                   |
| `clsx`                   | `2.1.1`                                      |
| `tailwind-merge`         | `3.4.0`                                      |
| `lucide-react`           | `^1.73.0`                                    |
| `tailwindcss`            | `4.1.17`                                     |
| `vite-plugin-singlefile` | `2.3.0`                                      |

**Missing for sandbox tasks (need Task 1.1):** `zustand`, `zundo`, `immer`, `comlink`, `idb-keyval`, `lz-string`, `zod`, `vitest`, `fast-check`.

**Existing scripts:**

```json
"dev":     "vite"
"build":   "vite build"
"preview": "vite preview"
```

No `lint`, `test`, or `typecheck` scripts exist yet.

---

### TypeScript configuration (`tsconfig.json`)

- **`strict: true`** ✅ — strict mode is on.
- **Additional checks:** `noUnusedLocals`, `noUnusedParameters`, `noFallthroughCasesInSwitch` — all `true`.
- **Target:** `ES2020`, module `ESNext`, `moduleResolution: "bundler"`.
- **Path alias:** `"@/*" → ["src/*"]` configured in both `tsconfig.json` and `vite.config.ts`. ✅

---

### ESLint configuration

**None found in the project root.** There is no `eslint.config.*` or `.eslintrc.*` at the repo root (the only ESLint file found is inside `node_modules/tunnel-rat/.eslintrc.json`).

**Implication for Task 1.1:** The `no-restricted-imports` boundary rules required by ARCHITECTURE §8 must be set up from scratch. Need to pick a format (flat `eslint.config.ts` recommended for Vite + TS stacks) and add `@typescript-eslint/eslint-plugin`, `eslint-plugin-react-hooks`, and an import-boundary plugin.

---

### Test setup

**No Vitest or Jest config found** (`vitest.config.*` and `jest.config.*` absent at project root). Vitest is not in `devDependencies`. No `test` script exists.

**Implication:** Vitest must be installed and configured in Task 1.1 before any test-first tasks can run.

---

### Existing `src/` folder collision check

| Sandbox target folder       | Exists?       | Notes                                                  |
| --------------------------- | ------------- | ------------------------------------------------------ |
| `src/types/`                | ✅ **EXISTS** | Contains `simulator.ts` — the existing app's type file |
| `src/utils/`                | ✅ **EXISTS** | Contains `cn.ts` — a Tailwind class helper             |
| `src/registry/`             | ❌ absent     | Safe to create                                         |
| `src/simulation/`           | ❌ absent     | Safe to create                                         |
| `src/store/`                | ❌ absent     | Safe to create                                         |
| `src/components/workbench/` | ❌ absent     | Safe to create                                         |
| `src/components/hud/`       | ❌ absent     | Safe to create                                         |
| `src/components/devtools/`  | ❌ absent     | Safe to create                                         |

**`src/types/simulator.ts` name-conflict risk:** The sandbox needs `src/types/circuit.ts`, `program.ts`, and `persistence.ts` (new files), but `simulator.ts` already occupies the folder. The existing file uses completely different types (`Kind`, `Part`, `BoardSpec`, `FaultRule`, `SimStatus`). No naming collision on the files themselves — but the folder must be shared carefully. Task 1.2a must NOT modify `simulator.ts`.

**`src/utils/cn.ts`:** No conflict — sandbox adds separate files (`breadboardGrid.ts`, `manifestValidation.ts`, `wireValidation.ts`, `wireRouter.ts`).

---

### Zustand / state usage

**None.** There is no zustand or any external state library in the existing codebase. All state lives in `App.tsx` via `useState`/`useRef`/`useEffect`. The sandbox store will be additive.

---

### Existing R3F `<Canvas>` and `OrbitControls`

Two `<Canvas>` setups exist:

1. **`src/components/Viewport3D.tsx`** — the main per-board 3D viewer.
   - Imports `Canvas`, `useFrame` from `@react-three/fiber`; `OrbitControls`, `ContactShadows`, `Environment`, `Lightformer`, `useGLTF` from `@react-three/drei`.
   - **Camera:** not configured in JSX — appears to use R3F default perspective camera.
   - **Depth buffer:** no explicit `gl` props for `logarithmicDepthBuffer` or `near`/`far` on the Canvas. The existing renderer default may differ from ARCHITECTURE requirements (`near=0.002`, `far≤20`, 24-bit depth).
   - **OrbitControls:** present and unlocked (no drag-lock logic).
   - **No `<Html>` or `<Text>` from drei** ✅ (project rule is already followed).

2. **`src/customLab/CustomViewport.tsx`** — an existing sandbox prototype.
   - Imports `Canvas`, `useFrame` from `@react-three/fiber`; `OrbitControls` from `@react-three/drei`.
   - Uses `THREE` directly for geometry.
   - Has a hand-rolled 2D breadboard with `COL_SPACING`, `BOARD_TOP` layout constants (scene unit = ~0.8 arbitrary units, NOT meters).
   - **No `<Html>` or `<Text>`** ✅.

**Reuse potential:** The `OrbitControls` and `Canvas` import patterns in both files are reusable. The `CustomViewport.tsx` prototype has breadboard layout logic that is **not** compatible with the architecture's 1 unit = 1 m convention or `breadboardGrid.ts`, but it demonstrates that the project already enforces the no-`<Html>`/no-`<Text>` rule.

---

### `src/customLab/` — existing sandbox prototype

The `src/customLab/` folder contains a **hand-built prototype** sandbox:

- `CustomLabWorkspace.tsx` — UI shell with tool modes (`place`, `wire`, `probe`, `remove`)
- `CustomViewport.tsx` — 3D breadboard render (procedural geometry, no `.glb`)
- `customTypes.ts` — defines `PlacedCustomPart`, `CustomWire`, `CustomSimResult`
- `netlistSolver.ts` — a simple netlist solver
- `presetData.ts` — starter preset circuits

This prototype is **independent** of the sandbox architecture described in `ARCHITECTURE.md`. Its types (`CustomComponentType`, `PlacedCustomPart`) are **not** the same as the architecture's (`ComponentDef`, `PlacedComponent`, `ComponentPlacement`). It uses a simplified `gridCol`/`gridRow: "top"|"bottom"` placement model, not `HoleCoord`. Its `CustomSimResult` is not the architecture's `SimulationFrameOutput`.

**Risk:** Future tasks must decide whether to delete, replace, or coexist with this prototype. It is currently wired into `App.tsx` via `showCustomLab` toggle. Task 1.1 should not touch it, but Tasks 3.x that add `SandboxCanvas.tsx` will need to swap it out or route around it.

---

### Conflicts with ARCHITECTURE §2 (React 19, R3F v9)

| Item                                   | Status                                                                                                                                                                                                                                                                                                                                                                                 |
| -------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| React 19                               | ✅ already on 19.2.6                                                                                                                                                                                                                                                                                                                                                                   |
| R3F v9                                 | ✅ already on 9.8.2                                                                                                                                                                                                                                                                                                                                                                    |
| `@react-three/drei` v10                | ✅ already on 10.7.9                                                                                                                                                                                                                                                                                                                                                                   |
| `viteSingleFile` plugin                | ⚠️ **May conflict** — this plugin inlines all assets into a single HTML file. The sandbox architecture loads `.glb` from `public/models/` at runtime and uses a Web Worker (`src/simulation/worker.ts`). Both are incompatible with `vite-plugin-singlefile` (workers and large binary assets cannot be inlined). Task 1.1 must decide if this plugin stays or is removed/conditioned. |
| No ESLint config                       | ⚠️ All `no-restricted-imports` boundary rules are absent. Must be created in Task 1.1.                                                                                                                                                                                                                                                                                                 |
| No test runner                         | ⚠️ Vitest not installed. Must be installed in Task 1.1.                                                                                                                                                                                                                                                                                                                                |
| Camera/depth settings                  | ⚠️ Existing `Viewport3D.tsx` doesn't set `near=0.002`/`far≤20`. Sandbox's `SandboxCanvas.tsx` must set these explicitly.                                                                                                                                                                                                                                                               |
| `vite-plugin-singlefile` + Web Workers | ⚠️ See above. Sandbox worker (`worker.ts`) requires Vite's native worker bundling (`?worker` suffix or `Worker` constructor with `type: 'module'`).                                                                                                                                                                                                                                    |

---

### Risks and questions for you

**Risks:**

1. **`vite-plugin-singlefile` incompatibility** — the existing build plugin inlines everything into one HTML file, which is incompatible with Web Workers (required for `src/simulation/worker.ts`) and runtime-fetched `.glb` assets. Options: (a) remove the plugin, (b) add a Vite `build.rollupOptions` condition to disable it for the sandbox entry point, (c) keep it for the existing app and use a separate Vite entry/config for the sandbox.

2. **`src/customLab/` prototype coexistence** — the existing prototype is already wired into `App.tsx`. Will the new sandbox **replace** it or **coexist** alongside it? This affects whether `CustomLabWorkspace.tsx` and `CustomViewport.tsx` are deleted during Phase 3.

3. **No `lint` or `typecheck` scripts** — TASKS.md acceptance criteria all say "ESLint passes". There is no `npm run lint` script. Task 1.1 must add it; I need to confirm the ESLint version and flat-config vs. `.eslintrc` preference.

4. **`src/types/simulator.ts` shared folder** — existing app types live here. New sandbox types go in the same folder. This is safe as long as new files are named correctly, but the ESLint import-boundary rule for `src/types/**` (no `react`/`three` imports) must not reject the existing `simulator.ts` which does not import either — ✅ no problem, but needs confirming before writing the ESLint rule.

5. **`noUnusedLocals` / `noUnusedParameters`** — strict TS flags will reject stub files with unused parameters or placeholder types. All new files in Phase 1 must be complete enough to pass the compiler.

**Questions for you:**

1. **`vite-plugin-singlefile`:** Should I remove it, disable it conditionally, or keep it for the existing boards and add a separate sandbox dev/build path?
2. **`src/customLab/` prototype:** Delete it, freeze it in place, or migrate it to the new architecture as we go?
3. **ESLint:** Flat config (`eslint.config.ts`) or legacy (`.eslintrc.js`)? Any preferred ESLint version?
4. **`npm run lint` script:** Should I add it in Task 1.1 (pointing to `eslint src`)?
5. **`npm run typecheck` script:** Should I add `tsc --noEmit` as a separate script, or is `npm run build` (which does `vite build`, which uses esbuild and skips type checking) sufficient?
6. **Docs location:** The sandbox docs live at `src/docs/sandbox/` (inside `src/`), not `docs/sandbox/`. Should they stay there, or should I move them to a top-level `docs/` folder? (Affects the initial task prompt paths but can be ignored if you are happy with `src/docs/`.)

## Decisions log

| Date       | Decision                                                                                                                                                                                                                                                                                                                                    | Why                                                                                                          | Docs affected                                                |
| ---------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------ | ----------------------------------------------------------------------- | ------------------------- |
|            |                                                                                                                                                                                                                                                                                                                                             |                                                                                                              |                                                              |
| 2026-11-27 | singlefile plugin conditional via mode flag, default off                                                                                                                                                                                                                                                                                    | workers/.glb need separate assets                                                                            | vite.config                                                  |
| 2026-11-27 | delete src/customLab (own commit)                                                                                                                                                                                                                                                                                                           | replaced by new sandbox                                                                                      | App.tsx                                                      |
| 2026-11-27 | ESLint flat config eslint.config.js; baseline must pass; no mass edits                                                                                                                                                                                                                                                                      | no ESLint existed                                                                                            | Task 1.1                                                     |
| 2026-11-27 | scripts: lint, typecheck, test                                                                                                                                                                                                                                                                                                              |                                                                                                              | package.json                                                 |
| 2026-11-27 | docs stay in src/docs/sandbox/                                                                                                                                                                                                                                                                                                              |                                                                                                              | all prompts                                                  |
| 2026-11-27 | Scope 3 lint rules on legacy files only (`Batch23Geometry.tsx`, `PartGeometry.tsx`, `src/customLab/**`)                                                                                                                                                                                                                                     | Baseline must pass without editing existing app files                                                        | `eslint.config.js`                                           |
| 2026-11-27 | Save envelope shape `{ schemaVersion, components, wires }` with `SCHEMA_VERSION = 1`                                                                                                                                                                                                                                                        | Strict top-level persistence contract; no extra fields                                                       | `src/types/persistence.ts`                                   |
| 2026-11-27 | Export `SAFE_ID_REGEX = /^[a-zA-Z0-9_-]+$/` from `src/types/persistence.ts`                                                                                                                                                                                                                                                                 | Reused by Task 1.2d (`manifestValidation.ts`)                                                                | `src/types/persistence.ts`                                   |
| 2026-11-27 | Export `DESK_POSITION_LIMIT_M = 5` from `src/types/persistence.ts`                                                                                                                                                                                                                                                                          | Named constant for `±5 m` desk position bound (§5.6.10)                                                      | `src/types/persistence.ts`                                   |
| 2026-11-27 | `zod@4.6.7`: use plain `z.number()` instead of `.finite()`                                                                                                                                                                                                                                                                                  | `.finite()` is `@deprecated` (no-op) in Zod v4; `z.number()` rejects `NaN`/`Infinity`/`-Infinity` by default | `src/types/persistence.ts`                                   |
| 2026-11-27 | persistence.ts exports: SCHEMA_VERSION, SAFE_ID_REGEX, MAX_COMPONENTS, MAX_WIRES, MAX_COMPRESSED_CHARS, MAX_JSON_CHARS, DESK_POSITION_LIMIT_M, safeIdSchema, holeCoordSchema, pinRefSchema, placementSchema, placedComponentSchema, jumperWireSchema, saveFileSchema, type SaveFile                                                         | Later tasks (1.2d, 3.1b) reuse these names; do not redefine                                                  | src/types/persistence.ts                                     |
| 2026-11-27 | schemaVersion is z.number().int() (not a literal) so old saves still parse; version handling belongs to persistenceCodec (3.1b)                                                                                                                                                                                                             | Migrations need to read old versions                                                                         | src/types/persistence.ts                                     |
| 2026-11-27 | Four anchorHole mounting rules: (1) anchor pin = smallest unrotated x, ties to smallest z, then id (< / > code unit); (2) snap tolerance = 0.25 pitch (SNAP_TOLERANCE_PITCHES); (3) rotation table matches Three.js (k=0 (x,z), k=1 (z,-x), k=2 (-x,-z), k=3 (-z,x)); (4) board frame (origin at centre, +x along cols, +z along rows, y=0) | no new type fields (RULES)                                                                                   | breadboardGrid.ts                                            |
| 2026-11-27 | uncalibrated: true in validateManifest skips ONLY PIN_OUT_OF_BOUNDS                                                                                                                                                                                                                                                                         | All other structural and identifier invariants must hold even before pin calibration                         | manifestValidation.ts                                        |
| 2026-11-27 | Component boundingBox is centered on model local origin; pin half-extents checked with BOUNDS_EPSILON_M (1e-6 m)                                                                                                                                                                                                                            | Standard symmetric bounds box centered at (0,0,0) in part space                                              | manifestValidation.ts                                        |
| 2026-11-27 | Extra non-negative/finite guard on internalOhm, rdOhm, loadOhm, inputOhm, pullupOhm in manifestValidation                                                                                                                                                                                                                                   | Prevents negative resistance or NaN floating into nodal solver equations                                     | manifestValidation.ts                                        |
| 2026-11-27 | Canonical fixture numbers locked (LED: vf 2.0, rdOhm 20, imaxMa 20; Supply: 5V, 0.1 ohm, 1000 mA; GPIO: 25 ohm, 5V, 5.5V, 40 mA; MCU rails: 5V/0.1/500, 3.3V/0.1/150; Pushbutton: 0.1 ohm; Pot: 10k; Resistor: 220)                                                                                                                         | Protects solver, fault, and behavior tests against numerical drift                                           | fixtures.ts                                                  |
| 2026-11-27 | SOURCE.internalOhm vs POWER_OUT.internalOhm duplicated on supply, both set to 0.1 ohm                                                                                                                                                                                                                                                       | Both fields exist in circuit types; solver task 1.4 will clarify precedence                                  | fixtures.ts                                                  |
| 2026-11-29 | Strip ID format: strip:<boardId>:MAIN:<col>:A/B (or :ALL without gap) and strip:<boardId>:<region>:<segIndex>, produced by breadboardGrid.getStripId (single source of truth)                                                                                                                                                               | Single source of truth for conductor graph and current flow strip identification (ARCHITECTURE §5.5, §5.6.1) | breadboardGrid.ts                                            |
| 2026-12-02 | `buildNets(snapshot, getDef, topologyEpoch)` returns `NetBuildResult`, never throws, and records `NetBuildIssue[]` while skipping offending items                                                                                                                                                                                           | Pure Tier 1 net builder must be resilient to partial/invalid snapshots                                       | unionFindNetlist.ts                                          |
| 2026-12-02 | Net ordering: addresses inside each net sorted ascending via plain code-unit `<` / `>`, nets sorted by smallest address, contiguous `netIndex` from 0, `netId = "net_<index>"`                                                                                                                                                              | Deterministic cross-locale ordering and stable net IDs                                                       | unionFindNetlist.ts                                          |
| 2026-12-02 | Net graph edge set and roles: `TWO_TERMINAL`, `LED_FORWARD`, `SWITCH_CONTACT`, `POT_A_WIPER`, `POT_WIPER_B`, `SOURCE`, `MOTOR`, `LOAD_VCC_GND`; self-loop edges (`netA === netB`) kept; edges sorted ascending by `edgeId`                                                                                                                  | Preserves component direction and shorted-part edges for DC solver                                           | unionFindNetlist.ts                                          |
| 2026-12-02 | `NetEdgeRole`, `NetGraphEdge`, `NetBuildIssueCode`, `NetBuildIssue`, `NetBuildResult` live in `unionFindNetlist.ts` (zero changes to `src/types/**`)                                                                                                                                                                                        | Keeps `src/types/**` frozen to core contracts                                                                | unionFindNetlist.ts                                          |
| 2026-12-02 | `formatPinAddress` and `pinRefToAddress` live in `breadboardGrid.ts`                                                                                                                                                                                                                                                                        | Single canonical module for pin and hole address formatting                                                  | breadboardGrid.ts                                            |
| 2026-12-02 | `buildNets` takes no switch-state input; `SWITCH` terminals stay unmerged in DSU and emit `SWITCH_CONTACT` edges                                                                                                                                                                                                                            | Tier 2 `setInputState` updates re-solve without rebuilding DSU nets (RULES #10)                              | unionFindNetlist.ts                                          |
| 2026-12-02 | "Hole order" for strip chains = numeric `(col, row)` order, never address-string order                                                                                                                                                                                                                                                      | Prevents lexicographic misordering (e.g. `10` before `2`)                                                    | unionFindNetlist.ts                                          |
| 2026-12-02 | A strip with fewer than 2 occupied holes emits no conductor edge                                                                                                                                                                                                                                                                            | Single-hole or empty strips have no two occupied endpoints to connect                                        | unionFindNetlist.ts                                          |
| 2026-12-02 | A strip with `k` occupied holes emits `k - 1` chain edges, each carrying `stripId` (§5.6.1 says "one edge per strip", and this is the chosen interpretation of "a chain through occupied holes"; Task 1.4's spanning-tree step must not assume exactly one edge per strip)                                                                  | Preserves all occupied holes along a strip in BFS spanning tree construction                                 | unionFindNetlist.ts                                          |
| 2026-12-02 | Conductor graph is a flat `conductorEdges` array on `NetBuildResult`, with each edge carrying `netIndex` so Task 1.4 can group them per net                                                                                                                                                                                                 | Consistent with `edges: NetGraphEdge[]` and ready for per-net BFS in 1.4                                     | unionFindNetlist.ts                                          |
| 2026-12-02 | Power-off (`powerEnabled = false`): `netVoltages` all `0`, `netFloatingMask` all `0`, `branchCurrentsMa` all `0`, `ledStates` all `false`, `converged = true`                                                                                                                                                                               | §5.6.7 "zeroes net states and outputs"; `null` is used only for floating islands while powered               | `dcNodalSolver.ts`                                           |
| 2026-12-02 | Potentiometer fallback convention applied: `f` = fraction of `totalOhms` between `pinA` and wiper (`0%` at `A`, `100%` at `B`), clamped to `[0.001, 0.999]`                                                                                                                                                                                 | Neither `src/types/circuit.ts` nor `src/test/fixtures.ts` defines a wiper-fraction convention                | `dcNodalSolver.ts`                                           |
| 2026-12-02 | Source resistance precedence: `SOURCE.model.internalOhm` takes precedence over `POWER_OUT.internalOhm` (clamped to `MIN_OHM`)                                                                                                                                                                                                               | Clarifies duplicate field precedence noted in Task 1.2d                                                      | `dcNodalSolver.ts`                                           |
| 2026-12-02 | Task 1.4 split into 1.4a (solver core + tests a–f, i, j, fast-check) and 1.4b (conductor distribution, `flowSegments`, `pinInjectionsMa`, short classification, tests g–h)                                                                                                                                                                  | Keeps pure nodal solver core separate from conductor-graph flow distribution                                 | `PROGRESS.md`                                                |
| 2026-12-02 | Test (c) uses a test-only second LED (`vf = 3.0 V`, `rdOhm = 20 Ω`) defined inside `dcNodalSolver.test.ts`                                                                                                                                                                                                                                  | Preserves locked canonical fixture numbers in `src/test/fixtures.ts`                                         | `dcNodalSolver.test.ts`                                      |
| 2026-12-02 | `normalizedSpeed` formula approved for 1.4b: `0` below `0.05 mA`, else `min(1, log10(1 +                                                                                                                                                                                                                                                    | I                                                                                                            | / 0.05) / log10(1 + 1000 / 0.05))` (not implemented in 1.4a) | Explicit log-scaled `[0, 1]` speed curve for 1.4b current-flow segments | `dcNodalSolver.ts` (1.4b) |
| 2026-12-02 | `segmentId` formats: wire edges use `wireId`, strip chain edges use `"<stripId>#<chainIndex>"`, component segments use `edge.edgeId` (`"<instanceId>:<pinA>-><pinB>"`)                                                                                                                                                                      | Matches `CurrentFlowSegment` / `CurrentFlowDescriptor` contracts and disambiguates strip chain edges         | `dcNodalSolver.ts`                                           |
| 2026-12-02 | `CurrentFlowRole` rule in solver: default `"POWER"`; a net is `"SIGNAL"` if it contains any `GPIO`, `ANALOG_IN`, or `SIGNAL_IN` pin; wire/strip segments take their net's role; component segments are `"SIGNAL"` if either end net is `"SIGNAL"`, else `"POWER"` (never `"FAULT"`)                                                         | `"FAULT"` role assignment belongs to Task 1.5 (`faultValidator.ts`)                                          | `dcNodalSolver.ts`                                           |
| 2026-12-02 | Short classification scope & field: `shortedSourceIds: Set<SafeId>` on `DcSolveResult`; evaluates active `SOURCE` instances only (MCU rails deferred to 1.5a) using forward `iSourceMa > maxMa` and `rEqOhm = V_terminal / (iSourceMa / 1000) <= SHORT_OHM`                                                                                 | Plain solver output without `CircuitFault`, latching, or DSU pre-check (Task 1.5a)                           | `dcNodalSolver.ts`                                           |
| 2026-12-02 | Deterministic BFS spanning forest & root residual: per conductor component, root = smallest `PinAddress` (code-unit order), incident edges visited sorted (`WIRE < STRIP`, `wireId`, `stripId`, `chainIndex`); root residual left at root without redistribution                                                                            | Deterministic conductor distribution per §5.6.1 without inventing a redistribution rule                      | `dcNodalSolver.ts`                                           |
| 2026-12-02 | Mounted pin -> hole matching: map `pinAddr` -> `holeAddr` via `mountedPinAddresses(...)` when seeding conductor-node injections if `pinAddr` is not itself a conductor node and `holeAddr` is; `pinInjectionsMa` remains keyed by `pinAddr`                                                                                                 | Bridges `PinAddress` injections to breadboard `HoleCoord` conductor edges                                    | `dcNodalSolver.ts`                                           |
| 2026-12-02 | Pure solver contract: `solveDcNetwork` takes `pinDriveStates` (`HIGH`/`LOW`/`Z`/`PWM`) and no latch sets (`burntInstanceIds`, `damagedPinAddresses`, `latchedOverloadIds`, `trippedSourceIds`)                                                                                                                                              | Keeps DC solver pure; fault latching and damage masking belong to Task 1.5                                   | `dcNodalSolver.ts`                                           |
| 2026-12-03 | `openInstanceIds` contract in `DcSolveInput`: additive non-latch set for burnt/tripped open circuits per §5.6.2 (`BREADBOARD` never opens)                                                                                                                                                                                                  | Separates open-circuit solving from latch ownership in `faultValidator.ts`                                   | `dcNodalSolver.ts`                                           |
| 2026-12-03 | MCU tripped behavior in Step 0: full open (all GPIO `Z`, `5V`/`3V3` rails off) when in `openInstanceIds`                                                                                                                                                                                                                                    | Consistent with burnt MCU behavior in §5.6.2                                                                 | `dcNodalSolver.ts`                                           |
| 2026-12-03 | Rail-contention precedence: a net with two strictly unequal rails (`!==`, no tolerance) reports only `RAIL_CONTENTION`, suppressing post-solve `DEAD_SHORT` for those sources                                                                                                                                                               | Prevents competing power rails from being misclassified as dead shorts                                       | `faultValidator.ts`                                          |
| 2026-12-03 | Test `(l)` timing: `FLASHING` at `0.4 s` (step 24) and `BURNT` at `~0.6 s` (step 36), `±1` step at `dt = 1/60`                                                                                                                                                                                                                              | Accounts for IEEE-754 `1/60` step accumulation at the `0.4 s` / `0.6 s` boundary                             | `faultValidator.test.ts`                                     |
| 2026-12-03 | `noCommonGroundPinAddresses` on `ValidateResult`: surfaces device input pins forced to `Z` by `NO_COMMON_GROUND`                                                                                                                                                                                                                            | Allows Task 1.5b (`behavioralEngine.ts`) to make affected device inputs read `Z`                             | `faultValidator.ts`                                          |
| 2026-12-03 | `pinInjectionsMa` sign convention: positive = injected from pin into external net; negative = sunk from external net into pin                                                                                                                                                                                                               | Matches `dcNodalSolver.ts` nodal injection signs                                                             | `faultValidator.ts`                                          |
| 2026-12-03 | Latched `DEAD_SHORT` is re-emitted while in `latchedOverloadIds` even when post-solve current drops to zero                                                                                                                                                                                                                                 | Keeps `DEAD_SHORT` visible in HUD while source/MCU remains tripped                                           | `faultValidator.ts`                                          |
| 2026-12-03 | Masked faults do not accumulate `I²t` or latch (`burntInstanceIds` / `damagedPinAddresses`)                                                                                                                                                                                                                                                 | Prevents suppressed lower-precedence faults from silently damaging components                                | `faultValidator.ts`                                          |
| 2026-12-03 | GPIO self-loop current (`pinNet === gndNet`) is computed in `faultValidator.ts` as `logicHighV / max(internalOhm, MIN_OHM)` when driven `HIGH`                                                                                                                                                                                              | `dcNodalSolver.ts` reports `0 mA` on `netA === netB` branches                                                | `faultValidator.ts`                                          |
| 2026-12-03 | `DEAD_SHORT` DSU pre-check uses the source's own return (`SOURCE.negPinId` or MCU's `gndPinIds`), replacing "any reference pin"                                                                                                                                                                                                             | Avoids false `DEAD_SHORT` when a polarized device `GND` pin is wired backwards to `POS`                      | `faultValidator.ts`                                          |
| 2026-12-14 | Task 1.5 split: 1.5a = `faultValidator.ts` (criteria a–g, i, j, l); 1.5b = `behavioralEngine.ts` (criteria h, k)                                                                                                                                                                                                                            | Keeps pure fault/I²t validation separate from engine lifecycle and speed/reset behavior                      | `PROGRESS.md`                                                |
| 2026-12-14 | Additive masks `openInstanceIds` + `railsOffInstanceIds` via pure `deriveSolveMasks`; burnt MCU stays open (`openInstanceIds`), tripped MCU loses `5V`/`3.3V` rails only (`railsOffInstanceIds`) while GPIO stays active and protected                                                                                                      | Tripped MCU rails cut off on short without disabling active GPIO pins or bypassing GPIO fault checks         | `dcNodalSolver.ts`, `faultValidator.ts`                      |
| 2026-12-14 | `FLOATING_PIN` applies only while powered on a floating net (`netFloatingMask === 1`) for MCU `ANALOG_IN`/`GPIO` (not driven, not `INPUT_PULLUP`) referenced by active program or `SIGNAL_IN` with `requiredDriven === true`                                                                                                                | Matches RULES #15 without false warnings on unused or pull-up pins                                           | `faultValidator.ts`                                          |
| 2026-12-14 | `DEAD_SHORT` uses `SOURCE.maxMa` (post-solve `shortedSourceIds`); `SOURCE` `PIN_OVERCURRENT` uses each pin's `maxCurrentMa`                                                                                                                                                                                                                 | Distinguishes source dead-short current rating from per-pin overcurrent ratings                              | `dcNodalSolver.ts`, `faultValidator.ts`                      |
| 2026-12-14 | `faultValidator.test.ts` test `(b)` uses `GPIO HIGH -> LED -> GND`; tests `(b)`, `(c)`, `(l)` allow `+1` step at `dt = 1/60`                                                                                                                                                                                                                | Accounts for IEEE-754 `1/60` step accumulation at `I²t` and `0.2 s` flash boundaries                         | `faultValidator.test.ts`                                     |
| 2026-12-14 | A `DEAD_SHORT` for an MCU already in `latchedOverloadIds` when `validate()` is called stays in `faults` but suppresses no other fault                                                                                                                                                                                                       | Ensures `GPIO_CONTENTION` and `PIN_OVERCURRENT` remain active on a tripped MCU's GPIO/GND pins               | `faultValidator.ts`                                          |
| 2026-12-15 | E: device GND = the model's named GND pin, otherwise the FIRST GND-type pin in the part's pin list (not lowest netIndex)                                                                                                                                                                                                                    | Matches the code in both solver and validator; keeps them consistent                                         | `faultValidator.ts`, `dcNodalSolver.ts`                      |
| 2026-12-15 | F: `REVERSE_POLARITY` applies to polarized `POWER_IN` pins and also to SOURCE parts when V(POS) - V(NEG) < -0.3 V                                                                                                                                                                                                                           | Matches RULES 14 (reversed polarized supplies)                                                               | `faultValidator.ts`                                          |
| 2026-12-15 | L: a SOURCE or MCU rail `POWER_OUT` pin whose I²t limit expires flashes 0.2 s then `BURNT`; only `DEAD_SHORT` latches `OVERLOADED` | Matches test (l) | `faultValidator.ts` |
| 2026-12-15 | P1: `BehavioralSimulationEngine` takes `getProgram(id)` returning a fresh `EngineProgram` on every call (`meta`, `pinBindings`, `step(ctx, pins)` where `pins = role -> PinAddress`, because `ProgramRuntimeContext` cannot resolve roles); `activeProgramPinAddresses` includes only `"INPUT"` roles (`"BIDIRECTIONAL"` excluded) | Enables deterministic program reset on power cycle and keeps `ProgramRuntimeContext` pure | `behavioralEngine.ts` |
| 2026-12-15 | P2: `OUTPUT_PWM`, `INPUT`, and `INPUT_PULLUP` program pin modes map to `"Z"` for the DC solver (`pulseInUs` returns `null`) | PWM averaging and pull-up/ultrasonic models are deferred to Phase 4 | `behavioralEngine.ts` |
| 2026-12-15 | P3–P4: Task 1.5b split into 1.5b-1 (pure synchronous engine core, no `getFrame()`/timers) and 1.5b-2 (timer wrapper, raw-dt clamp, speed multiplier, fixed-step accumulator, `getFrame()`) | Separates synchronous solver/validator/program integration from timing loop and frame packing | `PROGRESS.md`, `behavioralEngine.ts` |
| 2026-12-15 | P5: Active `EngineProgram` drives only the first `MCU` instance ordered by `instanceId` (code-unit order) | Single-MCU Phase 1 scope | `behavioralEngine.ts` |
| 2026-12-15 | Q: `setPower(true)` sets `powerEnabled=true`, `running=true`, `paused=false`; `setPower(false)` sets `powerEnabled=false`, `running=false`; `start()`/`pause()` have no effect while unpowered | Matches §5.6.7 power/run lifecycle | `behavioralEngine.ts` |
| 2026-12-15 | R–T: `step()` is a no-op unless `powerEnabled && running && !paused`; active `ManualPinOverride` replaces program drive for that pin; `DIGITAL_READ_THRESHOLD_FRACTION = 0.5` (0.5 is a recommendation, not from the docs) (`V_rel >= 0.5 * logicHighV`), `readAnalogIn` returns `V_rel` or `null` when floating/no-common-ground (1-tick latency) | Documents explicit digital threshold and 1-tick sampling order | `behavioralEngine.ts` |
| 2026-12-15 | U–Y: Pass identical `masks.pinDriveStates` to `solveDcNetwork` and `validate`; program reset on `setPower(true)`/`setPower(false)`/`loadProgram` keeps fault latches; Tier 2 setters immediately re-solve and `validate(dtSec = 0)`; `TopologyDescriptor.flows` uses fixed `fromAddress`/`toAddress` from `solveResult.flowSegments`; re-solve only when dirty while `validate()` runs every tick; X: `epoch = previous + 1` per `loadTopology`; `componentOrder` = ALL snapshot `instanceIds` sorted (boards included); `flows` contiguous `flowIndex` | Ensures consistent fault/solver state even while paused and avoids redundant nodal solves | `behavioralEngine.ts` |
| 2026-12-15 | Z: An MCU's non-GPIO pins (rails, GND) do not re-arm an active flash timer; only `GPIO` pins are exempt from the `nextFlashTimers` guard (they set `damagedPinAddresses`, not flash timers) | Prevents `5V`/`GND` overcurrent from resetting the 0.2 s flash timer every tick | `faultValidator.ts` |
| 2026-12-15 | AI: pinI2tLimitA2s exported (no behavior change) so the engine can derive componentHeat from the validator's own limit; recommendation, approved by me | Allows `behavioralEngine.ts` to compute `componentHeat` using the validator's exact `I²t` limit formula | `faultValidator.ts`, `PROGRESS.md` |
| 2026-12-15 | AJ: `startLoop()`/`stopLoop()` separated from `start()`/`pause()` with injectable `EngineScheduler`, `advance(rawDtSec)` invalid-dt guard, `1e-9` epsilon, drop leftover above cap, and accumulator reset on `setPower`; recommendation, approved by me | Separates wall-clock timer lifecycle from power/pause state and prevents spiral-of-death catch-up | `behavioralEngine.ts`, `ARCHITECTURE.md` |
| 2026-12-15 | AK: Optional `maxSubsteps` constructor option (default `MAX_SUBSTEPS = 8`); recommendation, approved by me | Allows deterministic testing of substep cap and leftover drop | `behavioralEngine.ts`, `ARCHITECTURE.md` |
| 2026-12-15 | AL: `setSpeed()` validates `{0.25, 0.5, 1, 2}` and throws on any other value (including `NaN`) without mutating speed; recommendation, approved by me | Enforces valid speed multipliers and preserves state on invalid input | `behavioralEngine.ts`, `ARCHITECTURE.md` |
| 2026-12-15 | AM: `componentHeat` per instance = `1` if `BURNT`, else max `I²t / pinI2tLimitA2s(...)` over instance accumulators clamped `0..1`; recommendation, approved by me | Reuses validator's exact limit calculation for HUD/VFX heat telemetry | `behavioralEngine.ts`, `ARCHITECTURE.md` |
| 2026-12-15 | AN: `flowRoles` upgrades solver `0`/`1` to `2` (`FAULT`) when either endpoint touches an active fault's `affectedInstanceIds` or `affectedPinAddresses`; recommendation, approved by me | Highlights faulted current paths in `CurrentFlowOverlay` | `behavioralEngine.ts`, `ARCHITECTURE.md` |
| 2026-12-15 | AO: `netLogicLevels` precedence (floating -> `0`, PWM -> `3`, HIGH/LOW -> `2`/`1`, first-MCU threshold -> `2`/`1`, else `0`) and `ManualPinOverride`-only `netPwmDuties`/`netFreqHz`; recommendation, approved by me | Deterministic net logic reporting before Task 4.1 program PWM | `behavioralEngine.ts`, `ARCHITECTURE.md` |
| 2026-12-15 | AP: `faultEvents` change-only diff by sorted stable key (emitting `[]` once when cleared) and `componentOutputs` omitted until Task 4.1a; recommendation, approved by me | Avoids redundant fault payload copies on steady-state frames | `behavioralEngine.ts`, `ARCHITECTURE.md` |
| 2026-12-15 | AQ: `subscribeFrames`/`subscribeErrors` on engine, fresh typed arrays per `getFrame()`, and `NaN` suppression raising error subscribers; recommendation, approved by me | Prepares zero-copy Comlink transfers and surfaces solver `NaN` bugs | `behavioralEngine.ts`, `ARCHITECTURE.md` |
| 2026-12-15 | AR: `emitFrame()` skips building/updating fault keys when `frameListeners.size === 0`, and `subscribeFrames()` resets `lastEmittedFaultKeys = []` so a new subscriber's first frame includes current faults; recommendation, approved by me | Avoids wasted frame allocations with no listeners and ensures late subscribers receive active faults | `behavioralEngine.ts`, `ARCHITECTURE.md` |
| 2026-12-16 | AS: Worker owns loop (`init()` calls `engine.startLoop()`, `dispose()` calls `engine.stopLoop()`); recommendation, approved by me | Engine builds frames only while subscribed and power/pause gate stepping | `workerApi.ts`, `ARCHITECTURE.md` |
| 2026-12-16 | AT: One engine subscription per client subscription; each listener gets its own copy of every typed array sent with `Comlink.transfer`; recommendation, approved by me | `Comlink.transfer` detaches buffers and separate engine subscriptions preserve `lastEmittedFaultKeys` reset per subscriber | `workerApi.ts`, `ARCHITECTURE.md` |
| 2026-12-16 | AU: `workerApi.ts` holds `createWorkerApi({ engine })`; `worker.ts` is the thin bootstrap; `getDef` / `getProgram` come only from real repo sources; recommendation, approved by me | Allows `workerApi.test.ts` to test over `MessageChannel` without executing `Comlink.expose` on `globalThis` | `workerApi.ts`, `worker.ts`, `ARCHITECTURE.md` |
| 2026-12-16 | AV: Injectable `FrameScheduler`, lazy `rAF` and lazy `Worker` in `engineClient.ts` (implemented in 1.6a-ii); recommendation, approved by me | Keeps `engineClient.ts` testable without DOM globals and avoids worker creation at import time | `ARCHITECTURE.md` |
| 2026-12-16 | AW: Split Task 1.6a into `1.6a-i` (`workerApi.ts`, `worker.ts`) and `1.6a-ii` (`engineClient.ts`); recommendation, approved by me | Isolates worker RPC contract from main-thread coalescing and epoch filtering | `PROGRESS.md` |
| 2026-12-16 | AX: `engineClient` drops all frames while `loadTopology` is in flight, sets `activeEpoch` on resolve, then accepts only `topologyEpoch === activeEpoch` (implemented in 1.6a-ii); recommendation, approved by me | `Comlink.proxy` callbacks use a separate `MessageChannel` so ordering against the `loadTopology` response is not guaranteed | `ARCHITECTURE.md` |
| 2026-12-16 | AY: `setInputState` returns the promise of the flush carrying its key; pending inputs flush before any other RPC; `dispose()` cancels pending flush (implemented in 1.6a-ii); recommendation, approved by me | Preserves latest-wins coalescing while keeping RPC ordering deterministic | `ARCHITECTURE.md` |
| 2026-12-16 | AZ: `getDiagnostics()` exists on the worker API object only, not on `IWorkerSimulationEngine`; recommendation, approved by me | Exposes subscription counts for tests/diagnostics without widening the public engine contract | `workerApi.ts`, `ARCHITECTURE.md` |
| 2026-12-16 | BA: `subscribeFrames` and `subscribeErrors` after `dispose()` release the incoming proxy and reject with an `Error`; recommendation, approved by me | Prevents leaked `MessagePort` proxies and surfaces post-disposal misuse | `workerApi.ts`, `ARCHITECTURE.md` |
| 2026-12-16 | BB: Listener throws and rejections are isolated so one dead listener never stops delivery to others; recommendation, approved by me | Prevents one failed/stale remote callback from breaking the worker loop or other subscribers | `workerApi.ts`, `ARCHITECTURE.md` |
| 2026-12-16 | BC: `worker.ts` passes `getDef: () => undefined` and no `getProgram`, with a comment pointing to Task 2.2; approved by me | No component or program registry exists in `src/registry/` yet | `worker.ts`, `PROGRESS.md` |
| 2026-12-17 | BD: Post-dispose promise methods (including cached `init()`) reject with `Error`; `onFrame`/`onError` return no-ops and late IDs/old unsubscribes never call the released remote | Prevents post-dispose RPCs or calls on a released Comlink proxy | `engineClient.ts`, `ARCHITECTURE.md` |
| 2026-12-17 | BE: `dispose()` swallows any `remote.dispose()` rejection before calling `remote[Comlink.releaseProxy]()` and `terminate()` | Ensures worker/proxy cleanup always completes without unhandled rejections | `engineClient.ts`, `ARCHITECTURE.md` |
| 2026-12-17 | BF: `subscribeFrames`/`subscribeErrors` rejections are absorbed without unhandled rejections | Keeps synchronous `onFrame`/`onError` safe during concurrent `dispose()` | `engineClient.ts`, `ARCHITECTURE.md` |
| 2026-12-17 | BG: Each `onFrame` subscription owns independent cancellation, subscription ID, and dropped-frame `faultEvents` state | Isolates multiple UI/store subscribers from each other's lifecycle | `engineClient.ts`, `ARCHITECTURE.md` |
| 2026-12-17 | BH: Per `onFrame` subscription, keep only the latest `faultEvents` (including `[]`) from dropped frames regardless of epoch; on an accepted frame, discard kept value if frame already has `faultEvents`, else attach and discard it | Preserves change-only `faultEvents` across dropped pre-commit/in-flight/stale frames without losing clearances (`[]`) | `engineClient.ts`, `ARCHITECTURE.md` |
| 2026-12-18 | BI: `createTelemetryStore(options?)` + `telemetryStore` singleton; no import side effects, no React/zustand/three/DOM globals, imports only types from `../types/circuit` | Keeps transient frame/scope store pure and decoupled from React render cycles | `telemetryStore.ts`, `ARCHITECTURE.md` |
| 2026-12-18 | BJ: Store re-checks `topologyEpoch` on `pushFrame`; new-epoch `setTopology` clears frame/rings/watches; same-epoch `setTopology` neither clears nor notifies | Defense-in-depth epoch gating and avoids losing scope history on duplicate commits | `telemetryStore.ts`, `ARCHITECTURE.md` |
| 2026-12-18 | BK: `SCOPE_RING_CAPACITY = 512`; per-net `Float64Array`/`Float32Array`/`Uint8Array` rings with `(tickCount, simTimeSec)` dedupe, defensive copy `getSamples()`, `RangeError` validation, and `Number.isFinite` guard (missing/`NaN`/non-finite recorded as `0` V with `floating = 1`); re-watching keeps samples | Prevents non-finite values from reaching scope consumers and protects internal ring buffers | `telemetryStore.ts`, `ARCHITECTURE.md` |
| 2026-12-18 | BL: Isolated `() => void` listeners notified over a copy on accepted frame, new-epoch `setTopology`, and `reset()`, with synchronous idempotent unsubscribe | Prevents throwing or self-unsubscribing listeners from breaking other subscribers | `telemetryStore.ts`, `ARCHITECTURE.md` |
| 2026-12-18 | BM: Phase 1 capstone uses `createWorkerApi({ engine })` + fixture `getDef` over real `MessageChannel` + `createEngineClient`, not `worker.ts` | `worker.ts` `getDef` is the `BC` placeholder until Task 2.2 | `phase1Blink.integration.test.ts`, `TASKS.md` |
| 2026-12-18 | BN: Test-only blink `EngineProgram` defined inside `phase1Blink.integration.test.ts` (not `src/registry`) | Real `blink` program belongs to Task 4.1 | `phase1Blink.integration.test.ts`, `ARCHITECTURE.md` |
| 2026-12-21 | BO: Task 2.0 asset intake uses the first Markdown table of `public/models/ASSETS.md` as the ledger and a pure checker `src/test/assetCheck.ts` (18 issue codes, never throws, no console) verified by Vitest `src/test/assets.test.ts`; no `scripts/check-assets.ts` and no dependency/package changes | Keeps asset checks pure, testable with Vitest, and avoids adding `gltf-transform` to the repo | `ASSETS.md`, `assetCheck.ts`, `assets.test.ts`, `TASKS.md`, `ANTIGRAVITY_GUIDE.md` |
| 2026-12-21 | BP: Strict license allowlist with exactly four values: `CC0-1.0`, `CC-BY-3.0`, `CC-BY-4.0`, `project-owned`; `CC-BY-*` rows require non-empty attribution and `https://` source | Prevents NC/ND/SA or marketplace assets from being redistributed in `public/` | `ASSETS.md`, `assetCheck.ts`, `RULES.md` |
| 2026-12-21 | BQ: Per-row `budgetBytes`/`budgetTriangles`/`budgetTexturePx`; empty budget cell counts as over budget; default total cap `8 MiB`; duplicate `file` names across different `defId`s are allowed; `DOC_MISMATCH` requires row numbers to equal measured stats | `fig-01.glb` is shared by one defId today; blank budget cells fail safe instead of silently passing | `assetCheck.ts`, `assets.test.ts`, `RULES.md` |
| 2026-12-21 | BR: Ledger row `file` cells must be lowercase `.glb`; on-disk scan is case-insensitive (`toLowerCase()` at `assetCheck.ts:446`); uppercase `.GLB` counts toward budgets and yields `NO_ROW` unless matched (c17/c18); unknown status yields `STATUS_MISMATCH` | Fixes the real uppercase `.GLB` gap found in review | `assetCheck.ts`, `assets.test.ts`, `RULES.md` |
| 2026-12-21 | BS: Test strengthenings approved by me: p4 explicit row count/fields for LF and CRLF, g6 `[5,1,0]` case, g5 and g8 valid-control fixtures; g6 mode 5 two-index case is redundant and kept; M22 line 97 splitter mutation caught by p4 (CRLF-only regression harmless because cells are trimmed) | Isolates each fixture defect behind a valid control and documents redundant cases | `assets.test.ts`, `PROGRESS.md` |

## Fixture constants (fill in during Task 1.2d, then treat as fixed)

| Constant                | Value |
| ----------------------- | ----- |
| LED `vf`                | 2.0 V |
| LED `rdOhm`             | 20 Ω  |
| Supply `internalOhm`    | 0.1 Ω |
| GPIO `internalOhm`      | 25 Ω  |
| Pushbutton `contactOhm` | 0.1 Ω |

## Measured performance (fill in during Task 4.2c)

| Metric                   | Target                     | Measured |
| ------------------------ | -------------------------- | -------- |
| Sim tick                 | ≤ 2 ms                     |          |
| FPS (12 comps, 60 wires) | 60                         |          |
| Draw calls               | documented ceiling: \_\_\_ |          |
| Geometry/material leaks  | 0                          |          |

## Open issues

- `MCU` rails/GPIOs and `SIGNAL_IN` branches are now modeled in `dcNodalSolver.ts` (1.4a); `ACTUATOR_MOTOR_DRIVER` behavioral driving remains deferred to Task 4.1a.
- PWM average DC modeling deferred to Task 4.1; ARCHITECTURE has no formula; `OUTPUT_PWM` is treated as `Z`.
- Known limitation (1.4b): if both `pinAddr` and `holeAddr` of a breadboard-mounted pin appear as conductor nodes (e.g., one wire targets `PIN` while a strip/wire targets `HOLE`), no conductor edge links them, so injections stay on `pinAddr` and strip edges through `holeAddr` read `0 mA`.
- Known limitation (1.5a): `dcNodalSolver.ts` reports `0 mA` on self-loop branches (`netA === netB`), so `flowSegments` for a directly shorted GPIO (`GPIO HIGH -> GND`) show `0 mA` even though `faultValidator.ts` evaluates `logicHighV / max(internalOhm, MIN_OHM)`.
- Known limitation (1.5b-2): `loadTopology` does not clear `programPinModes`, `programPinDigitalLevels`, or `manualOverrides` of removed pins (stale entries).
- Known limitation (1.5b-2): in `step()`, `sampleInputs()` uses the previous `validate()`'s `noCommonGroundPinAddresses` (1 tick old).
- Known limitation (1.5b-2): `loadProgram()` calls `getProgram` twice (once directly, once inside `resetProgramRuntime()`).
- Known limitation (1.5b-2): only active manual overrides produce `netPwmDuties`/`netFreqHz` in frames; program PWM stays `Z` until Task 4.1.
- Open issue (1.5b-2 / Task 4.2b): after a pin lands in `damagedPinAddresses`, `faultValidator.ts` stops emitting `PIN_OVERCURRENT` for it (line 817), so `FAULT` flow role and `faultEvents` for a shorted GPIO last only about 3 ticks; the frame has no channel for `damagedPinAddresses` — decide before Task 4.2b.
- Known limitation (1.5b-2): a PWM-driven pin with nothing else wired sits on a floating net (`netFloatingMask === 1`) and reads `Z` (`0`) in `netLogicLevels` until Task 4.1.
- Open issue (1.5b-2): engine constructor does not validate `maxSubsteps` (`<= 0` or `NaN` means it never steps) or `tickIntervalMs` (`<= 0`).
- Open issue (1.5b-2): the `NaN` guard in `emitFrame()` uses `Number.isNaN`, so `Infinity`/`-Infinity` passes.
- Open issue (1.5b-2): `m6` and `m7` prove less than their names say (`m7`'s second half cannot fail because `setPower` resets the accumulator; `m6` does not prove the default cap of `8`).
- Open issue (1.5b-2): a `NaN` error is reported every tick while the bad `solveResult` persists.
- Open issue (1.5b-2 / Task 3.4): the `FAULT` flow role is instance-wide (`PIN_OVERCURRENT` on one MCU pin colours every wire that touches any MCU pin red); decide before Task 3.4.
- Note (1.6a-i): `ARCHITECTURE §5.6.7` wording fixed in 1.6a-i; `TASKS 1.5(k)` still says 'stops the loop' (meaning stepping stops).
- Open issue (1.6a-i): `worker.ts` is an untested bootstrap (`Comlink.expose` default endpoint is `globalThis`, not importable in the node test environment; `npm run build` will not bundle it until `engineClient` is imported).
- Open issue (1.6a-i): `worker.ts` `getDef` is a placeholder until Task 2.2, so the real worker builds no nets and `1.6b` must use `createWorkerApi` + fixture `getDef` over a `MessageChannel`.
- Open issue (1.6a-i): no test proves unsubscribe/dispose removes the engine subscription or releases the proxy (w6 would still pass because a released proxy cannot deliver).
- Open issue (1.6a-i): init() after dispose() restarts the loop; behavior not specified, decide in 1.6a-ii.
- Open issue (1.6a-ii): A `loadTopology` that throws after `behavioralEngine.ts` line 260 increments `topologyEpoch` inside the engine, leaving `engineClient` dropping frames until the next successful `loadTopology`.
- Open issue (1.6a-ii): Worker bundling (`new Worker(new URL("./worker.ts", import.meta.url), { type: "module" })`), including `singlefile` mode, is unverified until a built entry imports `engineClient.ts`.
- Open issue (1.6a-ii): `onError` alone never reports `NaN` output, because `BehavioralSimulationEngine.emitFrame()` returns early with no frame subscribers.
- Open issue (1.6a-ii): A rejected init() is cached and cannot be retried; consistent with idempotent init(), recommendation, approved by me.
- Open issue (1.6a-ii): Tests do not assert remote[Comlink.releaseProxy]() is called on dispose(); c17 asserts terminate() only.
- Open issue (1.6b): `onError` reports `NaN` only if a frame subscriber exists (still true; the bridge in 3.1 must subscribe to both).
- Open issue (1.6b): `telemetryStore` keeps no history of `faultEvents` (the bridge/HUD must read them from accepted frames).
- Open issue (1.6b): the scope has no UI until Task 4.2.
- Open issue (1.6b): `i5(b)` is a smoke test; client epoch filtering with a truly in-flight stale frame is proven only by `c16` (`engineClient.test.ts`).
- Open issue (2.0): `fig-01.glb` units/axis are unverified (world bbox about 1.164 × 0.822 × 0.184 model units; thin axis Z, probably needs rotation) — confirm in Task 2.1/2.2.
- Open issue (2.0): `fig-01.glb` remains uncompressed (ten 2048×2048 PNGs ≈ 224 MB GPU memory; target ≤ 1.5 MB and 1024 px). gltf-transform/meshopt commands are documented in `ASSETS.md` only; `@gltf-transform/cli` is not installed and no package scripts changed.
- Open issue (2.0): `CC-BY-4.0` requires a visible credits line in the application UI; not built in this task.
- Open issue (2.0): `public/models/ASSETS.md` is served publicly at `/models/ASSETS.md`; keep private notes out of it.
- Open issue (2.0): the checker only accepts bufferView-based `image/png` textures; WebP/KTX2 yield `UNSUPPORTED_IMAGE` until `readGlbStats` is extended.
- Open issue (2.0): Task 2.2 must feed every manifest `modelUrl` through `checkModelUrl`.
- Open issue (2.0): the file name `fig-01.glb` is load-bearing for the old app (`App.tsx:183`, `Viewport3D.tsx:1156`): never rename or move it.
- Open issue (2.0): the defId `arduino_uno` is my decision.
