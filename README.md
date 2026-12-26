# Fracture

**See where your 3D print will break. Then make it stronger with the least plastic.**

Drop in a part, say how it is held and how much it carries. Fracture tests it in your browser, shows the spot that breaks, and designs a fix you can copy into your CAD.

![Fracture's opening: a 3D printer printing a drive arm](docs/1-print.jpg)

| It breaks at 10.2 kg | 1.7 g of plastic later, it holds 28.1 kg |
| --- | --- |
| ![The drive arm snapped at its weak spot](docs/2-snap.jpg) | ![The same arm with a truss added in orange](docs/3-fixed.jpg) |

*Every picture here is the running site. The numbers come from its own test of the arm with 14 kg on it, and they are estimates.*

## The problem
3D prints break at one weak spot, and it is hard to see before it happens. So people guess: more infill, thicker walls, a rib at the crack. That costs plastic and time, and the best place for new plastic is often somewhere else. Professional strength software can answer this, but it is slow to learn.

## How Fracture solves it
Each result says **what was wrong** and **how it was solved** in plain words, with the numbers from that test.

![A result: the arm now holds 28.1 kg, with what was wrong and how it was solved](docs/4-result.jpg)

- **It finds fixes you would not guess.** It compares thousands of trusses and solves the best ones in full 3D. On this arm, the piece that works hardest sits 62 mm away from the crack.
- **It uses little plastic.** Pick the lightest fix that holds twice your weight, or the strongest one.
- **It fits your CAD.** A truss fix is one sketch and one extrude. Get the steps, a DXF sketch or an STL.
- **It respects your space.** Fixes stay inside the part's outer size, and away from the sides you mark, unless you say otherwise.
- **It keeps your file private.** The model is opened, solved and changed on your own computer. It is never uploaded.
- **It tells you when something is wrong** with a file: damaged, too big, in the wrong unit, or several parts in one.

### Simple first, every tool when you want it
Everyone starts in a simple view with three steps. **Advanced** opens all the tools: stress, limit, polarized light and bending views, a before and after slider, a break test, and STL, DXF and PDF export.

![The Advanced view with the before and after slider](docs/5-advanced.jpg)

## Try it
```bash
npm install
npm run dev
```
Open the address it prints. No file? Press **Try this arm**.

1. **Use:** pick how the part is used, and its sides are chosen for you. Or click them yourself.
2. **Weight:** say how much it carries.
3. **Result:** see if it holds, pick a fix, then download it or draw it in your CAD.

You can also see how much the part holds printed on its side, upright or on its back, and which ways need supports. If nothing reaches twice the weight, Fracture shows the best it found and says so.

Built for ForgeHacks December 2026. Work started December 22, 2026. Made with TypeScript, three.js, Manifold and Claude.

## How it finds the best fix
**It draws trusses, not patches.** The best place for new plastic is often far from where the part breaks, and several thin arms that share the load beat one thick rib.

1. The part is flattened along the way it prints and solved for a small push at every place an arm could end. After that, a drawing with any number of arms is one small calculation, about a tenth of a millisecond.
2. So thousands of drawings are compared for each height: arms are moved, added, dropped, widened and thinned. Each arm counts with its bending, its buckling and what it does to the wall it lands on. An arm that would hang past an edge, close a screw's way in or fill a clip is refused.
3. The best drawings are built as exact solids, with every end cut flush to the part and every inside corner rounded, and solved in full 3D. What the 3D answer says corrects the next round of drawings.
4. The fixes most people would try first are solved too, and shown next to it on one scale.

The result is **one sketch and one extrude**. "Draw it in your CAD" lists every arm as a line with its width, and exports the sketch as a DXF with the part's own outline on a second layer to line it up.

The examples were searched ahead of time (`npm run examples`). Only their drawings are saved. Your browser still solves each one, so the numbers are real.

Parts are laid down the way they need the least support, like in a slicer. New plastic must print that way without supports, and must leave the way in for every screw, and the mouth of every cable clip, clear. A part that already holds twice the load gets no plastic; you can take some away instead.

Every fix is solved again on the real part, never guessed. Ribs, pairs of curved ribs, rounded corners, thicker faces and extra printed walls are tried large, then shrunk until they only just hold twice the load. The one with the fewest grams wins. If none is enough, a second piece can be added, or a smooth layer that is thickest where the part works hardest. The search is wide but not endless, so a still lighter shape may exist.

The opening screen is the same tool with its panels away: the drive arm is solved live, so its numbers are real. Add `#tool` to the address to skip it.

Parts are drawn in their true shape. Press Bending to see the bending made larger.

## The assistant
Claude (`claude-opus-5-6`) reads what you type and a list of the part's faces. It can set up the study, solve, test a change, make the part lighter, work every other control on the page (`use_site`), and guide someone by hand (`guide`). A guide points at the real buttons one step at a time and moves on when the person has done it. You can type during a guide to change your mind. The tools run the real solver in your browser, and Claude is told to use only numbers that come back from them.

- Your message, the study settings and the face sizes are sent to Claude. The model file is not.
- The key stays on the server (`server/ask.mjs`). The model, instructions and tools are fixed there, with limits on message size and on messages per visitor and per day.
- If Claude's safety system declines a message, the API may retry it on another Claude model (the `fallbacks` setting).
- Claude Opus 5.6 needs 30-day data retention on the Anthropic account.

## How it works
- `src/engine/check.ts` looks at every file first: wrong type, cut off, too big, holes, wrong unit, separate parts, thin walls. It says what is wrong and what to do.
- `src/engine/voxel.ts` cuts the part into cubes and measures how full each one is.
- `src/engine/solve.ts` solves how the part bends and where stress builds up (finite element method, multigrid).
- `src/engine/analyze.ts` finds the weak points, then tests each change by solving again. Walls are solid and the inside gets the stiffness of the infill.
- `src/engine/truss.ts` draws and compares the trusses. `src/sketch.ts` writes them as DXF for CAD. `tools/find.ts` searches the examples ahead of time.
- `src/engine/brace.ts` is the fallback for parts no truss can help: it ranks every brace between two places on the part and builds the chosen ones. Each comes with its end points, thickness and height, so it can be drawn again in CAD.
- `src/engine/design.ts` makes the ribs, corners and thicker faces. `src/engine/skin.ts` makes the smooth layer.
- `src/helper.ts` lets several processor cores test shapes at the same time.
- `src/engine/cut.ts` cuts the lighter version cleanly out of the original mesh (Manifold).
- `src/faces.ts` describes the faces for the assistant. `src/assistant.ts` runs the conversation and its tools. `src/coach.ts` draws the frame and note that point at a button. `server/spots.json` lists the places it can point at, and a test checks that the list and the server agree.
- `src/viewer.ts` draws the part, the plots, the split view and the animations. `src/rise.ts` works out where new plastic grows from, so a rib swells out of its corner and a brace reaches from one wall to the other instead of appearing.
- `src/printer.ts` and `src/studio.ts` build the 3D printer and its light.
- `src/engine/slice.ts` cuts the part into layers and plans the nozzle's route. The same plan decides where plastic appears, so the two always match.
- `src/engine/ways.ts` compares the three ways to lay the part down. The stress is the same in each one, so a single solve is read three times, each time with the layers in that direction. `src/laid.ts` draws the small pictures.
- `src/report.ts` makes the PDF.
- `src/main.ts` runs the workspace: steps, space limits, fixes and load bar.
- `src/reader.ts` reads and prepares a file beside the page (`src/engine/ready.ts`), so nothing on screen stops while a part opens.
- `src/engine/snap.ts` splits the part at its weak spot. `src/tumble.ts` lets the loose piece fall, land and lean on the other one without passing through it.
- `fusion/Fracture` is the Fusion add-in.

## Limits
Made for one part at a time, not for a whole project with many parts.
Estimates for parts printed without defects, with small bends. Use them to compare designs, not as a safe load. Infill strength is not modeled, only its stiffness and weight. Nylon values are for dry plastic. For TPU, trust the movement more than the breaking load.

Material values: Bambu Lab PETG Basic, ABS and TPU 95A data sheets, UltiMaker ABS, Polymaker PolyMide CoPA, and typical published values for PLA. Infill stiffness: Bean, Lopez-Anido and Vel, Applied Sciences 2022, 12, 2180.

## Tests, assistant and hosting
Run all the tests with `./runtests.sh`.

Everything except the assistant works without a key. For the assistant, sign in or set a key first:
```bash
ant auth login   # or set ANTHROPIC_API_KEY, ant CLI: https://platform.claude.com/docs/en/cli-sdks-libraries/cli/quickstart
```
A key can also go in `.env` (copy `.env.example`). `.env` is ignored by git.

To run the real server: `npm run build && npm start`, then open http://localhost:8080. When hosting, put the key in the host's secret settings, and set `TRUST_PROXY=1` if the host puts a proxy in front.

## Fusion add-in
1. Start Fracture with `npm run build && npm start`.
2. In Fusion, press Shift+S, choose Add-Ins, then the plus sign, and pick the `fusion/Fracture` folder. Run it.
3. In Utilities, open Add-Ins and choose Check strength. Pick the held and pushed faces and the load.
4. Fracture opens beside your design and solves. "Put in Fusion" adds the version you are looking at as a mesh body.

The site address is `SITE` at the top of `fusion/Fracture/Fracture.py`.
