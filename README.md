# Orbital Frontier

A browser-first planetary city-builder and logistics sandbox in a hard-sci-fi
frontier. Settle planets, keep residents supplied, tax them into a shared
treasury, and run freight between worlds and an NPC exchange. Built with
TypeScript, Phaser 3 and Vite. All art is original, procedurally generated
retro pixel art in an isometric view.

## Run locally

```sh
bun install
bun run dev        # http://localhost:5173
bun run test       # simulation and camera unit tests
bun run build      # typecheck + production build
```

## Play

- **One continuous zoom:** Scroll the mouse wheel into a planet. Past the closest system-map zoom the camera dives into it, and the planet's face becomes its surface. Scroll back out to rise into orbit and the system map. Double-click a planet, press **M**, or use the minimap buttons to fly there directly.
- **System map:** Click a planet, the Orbital Exchange or the freighter to inspect it.
- **Surface:** The colony grid sits in the middle of the planet face, and the terrain continues out to the curved limb. Pick a facility in the bottom construction bar and click a highlighted site. Resource facilities need flagged tiles: an ore deposit, an aquifer or fertile ground. Select a facility to see its live production, install modules (build tall) or demolish it. Uncolonized planets can be surveyed but not built on.
- **Freighter:** Press **F** or use the left rail. Assign goods to the three 50-unit holds and set Load/Unload (Buy/Sell at the Exchange) amounts for each stop. The route repeats forever. Missing stock is skipped and retried on the next pass.
- **Colonize Vesper:** Choose *Prepare colonization run* to ship a colony kit, water and rations from Aster. Unloading them founds the settlement.
- **Residents:** The needs panel lets you allow or disallow each consumable. Growth needs (water, rations) must be met for the population to grow. Comfort goods are an optional luxury that raises taxes.

| Input | Action |
|---|---|
| Drag / WASD / arrows | Pan |
| Mouse wheel | Zoom (integer steps); scroll into a planet to reach its surface |
| Right click | Cancel tool / deselect |
| Space | Pause / resume |
| 1 – 4 | Speed ½× · 1× · 2× · 3× |
| M | Fly to the surface / back to the system |
| F | Freighter route editor |
| Esc | Cancel tool, close panels |
| Delete | Demolish the selected building |

## Architecture

```
src/simulation/   Deterministic rules, no rendering dependencies
  content.ts      Data: goods, recipes, buildings, modules, prices, system layout
  terrain.ts      Continuous terrain fields → per-tile buildable/resource mask
  Simulation.ts   Fixed-tick update: ships, construction, production, daily economy
  SimulationClock Fixed-step accumulator exposing an interpolation `alpha`
src/art/          Procedural pixel art (sprites, terrain bake, planet "shader")
src/game/         ViewController (one camera for space + surfaces), InputRouter,
                  Phaser scenes (Background, Space, Surface), UI-state context
src/ui/           DOM HUD (Anno-style layout) with per-frame value bindings
```

**Time model:** The simulation advances in fixed ticks: 10 per second at 1×,
with 10 ticks making one in-game day. Ship coordinates, production cycles and
construction all advance per tick. Residents, taxes and upkeep settle once per
day. The world is presented in real time: every frame the renderer draws the
state at `tick + alpha`, interpolating ship position and heading, cloud
drift, production and construction progress, landing animations and
particles between ticks. Pausing freezes all of these, because they derive from
simulation time.

**Terrain:** Each planet has continents and oceans from low-frequency noise,
plus hand-authored ridges, rivers, seas, lakes, fertile zones and deposits
around the colony, all evaluated as continuous fields. The simulation samples
them per tile to build the buildable mask. The renderer samples them per pixel,
with hill shading and ordered dithering, so coastlines stay fluid while
construction snaps to the grid.

**Zooming into planets:** Each surface is baked as a disc. The colony grid
lies flat at its centre, and towards the edge the terrain is compressed like a
sphere's limb, darkened away from the star, and ringed by atmosphere. The
system-map globe is that same disc scaled down exactly, with drifting clouds
and colony markers on top. A single view controller owns zoom and position in
system units; the space scene renders it directly, and the surface scene maps
it onto the anchored planet's disc and crossfades in as the zoom passes the
globe's resolution. Wheel steps stay on integer pixel scales in both
worlds.

The prototype has no victory condition or save system; the loop is endless.
