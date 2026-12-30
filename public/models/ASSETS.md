# 3D Model Assets (`public/models/`)

This file tracks all `.glb` 3D models in `public/models/` along with their source, license, attribution, measured geometry/texture stats, and per-asset budgets.

- **Who edits this file:** Developers adding or updating `.glb` assets in `public/models/`.
- **Automated check:** `src/test/assets.test.ts` (using `src/test/assetCheck.ts`) parses **only the first Markdown table** in this file and verifies every `.glb` file on disk against its row. Prose above and below that first table is ignored.
- **Public hosting note:** Because this file lives in `public/models/`, Vite serves it publicly at `/models/ASSETS.md`. Do not put private notes or secrets here.

| defId | file | status | license | attribution | source | triangles | bytes | texturePx | budgetBytes | budgetTriangles | budgetTexturePx | notes |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| arduino_uno | uno_cartoon.glb | present | CC-BY-4.0 | "Arduino UNO" by Helindu (https://sketchfab.com/Helindu), licensed CC BY 4.0 (https://creativecommons.org/licenses/by/4.0/). Changes: logos and brand text removed, underside simplified, colours flattened, toon shading added, centred. | https://sketchfab.com/3d-models/arduino-uno-51dd4e0cdfad4c4c95354bc5e29dcf1a | 77734 | 3276524 | 1024 | 4194304 | 80000 | 2048 | modelScale 1, metres, origin at bounding box centre, no pin nodes; pin positions come from the manifest. |
| arduino_uno_generated | arduino_uno.glb | present | project-owned | | internal (scripts/generate-uno.ts) | 5126 | 611248 | 0 | 1572864 | 20000 | 2048 | Generated Uno R3 (modelScale 1, bbox [0.07508, 0.0125, 0.05334] m); component centres referenced from the official Arduino Uno Rev3e board file (CC BY-SA 4.0), pins and holes exact, body sizes approximate and labelled; original procedural geometry, no CAD copied. |
| legacy_fig_01 | fig-01.glb | present | CC-BY-4.0 | "Arduino Uno" by kakaeka (https://sketchfab.com/kakaeka), licensed CC BY 4.0 (https://creativecommons.org/licenses/by/4.0/). Changes: none to the file. | https://sketchfab.com/3d-models/arduino-uno-775a2bf901a74fd190f175f5f0dcf2d0 | 8136 | 4491236 | 2048 | 5242880 | 12000 | 2048 | license confirmed on the Sketchfab page 2026-12-21; Sketchfab 8.1k tris matches measured; units NOT verified (world bbox about 1.164 x 0.822 x 0.184 model units, thin axis is Z, probably needs rotation: decide in Task 2.1/2.2); ten 2048x2048 PNGs is about 224 MiB GPU memory; old app loads this name via /models/fig-NN.glb, do not rename; compress later, target 1.5 MiB and 1024 px. |

## Default budgets for new rows (guidance, rows override)

- **Modules:** `<= 60,000` triangles and `<= 1.5 MiB` (`1,572,864` bytes).
- **SG90 servo:** `<= 40,000` triangles and `<= 1 MiB` (`1,048,576` bytes).
- **Total `public/models/` cap:** `<= 8 MiB` (`8,388,608` bytes), enforced in code by `checkAssets`.

## Planned models (names only, no defIds yet)

- ESP32-S3 dev board
- L298N motor driver
- HC-SR04
- SG90 servo

**Licensing rule:** Only `CC0-1.0`, `CC-BY-3.0`, `CC-BY-4.0`, or `project-owned` assets are permitted. No `NC`, `ND`, or `SA` clauses, and no paid "royalty free" marketplace models (CGTrader, RenderHub, TurboSquid), because serving a `.glb` in `public/` is public redistribution.

## Passives and breadboard

Passives and the breadboard are procedural in Three.js with no `.glb` files; pins are generated on the `2.54 mm` pitch.

## Compression (documented, NOT run in this task; run locally with npx; verify each command with --help first)

When ready to compress `fig-01.glb` (target `<= 1.5 MiB` and `1024 px` textures), verify CLI flags with `--help` first and run locally. Put compression intermediates in `$env:TEMP`, never `public/models/`:

1. Resize PNG textures to `1024x1024` (intermediate in `$env:TEMP`):
   ```powershell
   npx @gltf-transform/cli resize --help
   npx @gltf-transform/cli resize public/models/fig-01.glb "$env:TEMP\fig-01.resized.glb" --width 1024 --height 1024
   ```
2. Apply meshopt compression:
   ```powershell
   npx @gltf-transform/cli meshopt --help
   npx @gltf-transform/cli meshopt "$env:TEMP\fig-01.resized.glb" public/models/fig-01.glb
   ```
3. After compressing, update `bytes` and `texturePx` in the table above and verify the old app still loads `fig-01.glb` (meshopt may need a decoder).

> **Warning:** Converting textures to WebP or KTX2 makes the checker report `UNSUPPORTED_IMAGE` until `readGlbStats` is extended. Keep PNG textures for now.

## Attribution follow-up

`CC-BY-4.0` requires a visible credits line in the application UI. Logged as a follow-up task and not built here.
