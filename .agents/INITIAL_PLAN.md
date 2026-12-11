# Initial Plan: Hard-Sci-Fi Planetary City-Builder POC

## Goal

Build an original, endless city-builder and logistics sandbox in a human industrial frontier. It should combine planet-based settlement, local production, population needs, global taxation, and interplanetary shipping. The POC is a playable vertical slice, not a complete game.

## Recommended technology

- **Phaser + TypeScript + Vite** for a browser-first application that can run on Windows, Linux, and macOS.
- Keep simulation rules in plain TypeScript, separate from Phaser rendering and input. This makes the game state deterministic and straightforward to test.
- Use Phaser scenes for the space map, planetary views, and HUD. Render the isometric grid with a custom projection; use a WebGL shader or equivalent effect for planet lighting and atmosphere.
- Define goods, recipes, buildings, modules, resident needs, and prices as data so balance can be tuned without changing simulation code.
- Use focused unit tests for the simulation and browser-based checks for the integrated slice.

## POC scenario

Start with:

- One inhabited home planet with a limited buildable area.
- One nearby uninhabited planet that can be colonized.
- One NPC trading location.
- One ship with three cargo slots.
- A small set of raw, processed, basic-consumption, and higher-value goods, with enough production steps to demonstrate local supply chains and tax bonuses.

The scenario has no mandatory victory or defeat condition. Player milestones—such as satisfying resident needs, establishing a trade route, or founding a second colony—demonstrate the systems without ending the endless game.

## Core gameplay loop

1. Select a planet and place housing and production buildings on its buildable tiles.
2. Produce goods into that planet's inventory.
3. Residents consume locally available goods; population and consumed goods determine tax revenue.
4. Invest in facility modules or build additional facilities to meet demand.
5. Configure ships to move goods between planets or trade with the NPC.
6. Use a ship and colony supplies to settle another planet, then repeat.

## Simulation and economy

### Time

The game is presented in real time (like Stellaris), but all calculations, coordinates and state changes happen on fixed simulation ticks, independently of the render frame rate. The renderer interpolates everything between the last two ticks (ship positions and headings, production and construction progress, animations). Start with 10 ticks per real-time second at 1x (10 ticks = one in-game day), with the interval controlled by the selected speed:

- 0.5x
- 1x
- 2x
- 3x
- Pause

Keep the base tick duration configurable. A tick resolves ship arrivals and stop orders, planet production, resident consumption, population changes, taxes, operating costs, and wallet updates in a deterministic order.

### Planet economies and residents

- Each planet has its own inventory and production. Goods never transfer between planets automatically.
- Houses track resident count and capacity. Resident demand scales with population and is served from the local planet's inventory.
- The player can allow or disallow consumption of individual goods. Disallowed goods are not consumed.
- Residents generate automatic base tax. Consumed, higher-value goods add a larger per-resident tax bonus. Tax policy is fixed; there is no tax-rate slider.
- Satisfied basic needs enable population growth toward available housing capacity. Shortages stall growth and remove the applicable consumption bonus.
- Taxes from every planet go into one global wallet. Building upkeep and NPC purchases reduce it; NPC sales increase it.
- Keep rates and bonuses data-driven, and prevent inventories from going below zero.

## Planets, building, and production

The space map is the equivalent of Anno's water: ships travel between planet space harbors. There are no separate planet views: one continuous camera zooms (mouse wheel) from the space map into a planet until its surface fills the screen.

- **From space:** a planet is a lit sphere with atmosphere and clouds, plus its space harbor as the ship interaction point.
- **On the surface:** the face of the planet that looks at the camera is the colony: a limited isometric building grid in its centre over continuous-looking terrain (continents, seas, rivers, ranges), curving away towards the planet's limb.

For the POC, use a hand-authored terrain layout. A buildable-tile mask should follow coastlines, rivers, mountains, and other obstacles while keeping the environment visually fluid. Terrain and resource placement can block or permit building.

Production buildings use recipes and the planet's local inventory. Start with a small number of chains so residents, production, taxes, and shipping can be exercised without requiring a large content set.

## Building tall as well as wide

Facilities have a limited number of installable module slots. Modules improve or specialize their host facility—for example, by reducing input requirements or improving output efficiency—and can be shown as visual attachments. They do not need a separate building footprint.

Modules should offer better efficiency per investment at ordinary demand, while a duplicate facility remains a valid way to add total capacity. Do not impose a hard limit or artificial diminishing-return penalty on duplicate facilities. Tune construction costs, module costs, output, and upkeep to preserve that tradeoff.

## Ships, trade, and colonization

- A ship has **three cargo slots**. Each slot carries one selected good, up to **50 units**.
- At each ordered route stop, configure a slot to load or unload **1–50 units** of its selected good.
- Ships follow their configured stops indefinitely and travel through space on a timer. Route travel time can depend on distance.
- A planet stop transfers goods to or from that planet's inventory. The NPC trading location buys and sells goods using a simple, configurable price list.
- Proposed shortage behavior: transfer what is available, then continue the route rather than leaving the ship stuck; it can try again on a later pass.
- Colonization requires a ship to deliver a colony kit and supplies to the uninhabited planet. On arrival, the planet becomes available for settlement and gains its own local economy.

## HUD and interaction layout

- **Top left:** player/profile information, wallet, tax, and income/expense summary.
- **Top center:** selected planet information and flagged local resources.
- **Top right:** speed controls, pause, and menu.
- **Bottom row:** building palette and selected-building controls.
- **Bottom left:** minimap.
- **Space (zoomed out):** select a planet or its harbor to inspect it and access ship interactions.
- **Planet surface (zoomed in):** place buildings on the isometric grid and manage local production and consumption.

## Implementation milestones

1. **Foundation and rendering spike**
   - Set up the TypeScript, Phaser, and Vite application.
   - Prototype the isometric tile projection and spherical planet rendering.
   - Establish the data model and simulation-test setup.
2. **Single-planet economic loop**
   - Implement fixed ticks, speed controls, local inventories, recipes, residents, consumption policies, taxes, upkeep, and the global wallet.
   - Verify the economy without depending on Phaser rendering.
3. **Planet construction and upgrades**
   - Add terrain-aware grid placement, housing, production buildings, and slot-limited modules.
   - Tune modules and duplicate facilities against the tall-versus-wide goal.
4. **Space map and logistics**
   - Add planet macro views, ship movement, route editing, cargo-slot instructions, NPC trades, and colonization.
5. **Vertical-slice integration**
   - Complete the HUD and feedback for income, shortages, production, and ship activity.
   - Play through the full loop and tune the initial scenario.

## Acceptance criteria

- Pause stops simulation changes; each speed setting changes economic tick cadence as expected.
- Production and inventories remain planet-scoped, while tax revenue from all planets reaches the global wallet.
- Resident consumption respects allow/disallow settings and available stock; higher-value consumed goods can increase taxes without causing negative inventory.
- A module improves its host facility's efficiency, while an additional facility can still increase total output.
- A ship can repeatedly follow a multi-stop route, carry up to 50 units in each of three slots, and transfer configured amounts between planets.
- The ship can trade with the NPC and deliver colonization supplies to establish a second settlement.
- The macro and micro planet views and requested HUD layout are usable in a desktop browser.

## Balance approach and scope boundaries

Keep tick duration, starting funds, recipes, tax bonuses, module costs, ship speed, and trade prices as tuning data. Check that modules are the more efficient choice at typical demand, but that duplicate facilities remain useful when more total production is needed. Use playtesting to adjust exact values.

Keep the POC focused on settlement, production, taxation, and shipping. Defer combat, multiplayer, procedural planet generation, advanced NPC behavior, native desktop packaging, and a deep progression campaign. Persistent save/load can follow after the vertical slice is validated.

## Art Style
Retro-pixel style graphics, iso-metric view, like Anno 1503.