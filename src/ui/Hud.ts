import { NEBULA_HEIGHT, NEBULA_WIDTH } from '../art/library';
import { WORLD_SIZE, isoToWorld } from '../art/iso';
import {
  BUILDINGS,
  BUILDING_LIST,
  CARGO_SLOT_CAPACITY,
  COLONY_REQUIREMENTS,
  DEMOLISH_REFUND,
  EXCHANGE_PRICES,
  GOODS,
  GOOD_LIST,
  LOCATIONS,
  LOCATION_IDS,
  MODULES,
  MODULE_LIST,
  PLANET_IDS,
  SHIP_SPEED,
  STAR_POSITION,
  TICKS_PER_DAY,
  formatDate,
  locationName,
  type BuildingCategory,
  type BuildingDefinition,
} from '../simulation/content';
import {
  getBuildingInput,
  getBuildingOutput,
  getBuildingUpkeep,
  getDailyUpkeep,
  getPlanetCapacity,
  getPlanetFlowPerDay,
  getPlanetPopulation,
  interpolateShip,
} from '../simulation/Simulation';
import { SIMULATION_SPEEDS, type SimulationSpeed } from '../simulation/SimulationClock';
import type { Building, BuildingId, GoodId, LocationId, ModuleId, Planet, PlanetId, StopAction } from '../simulation/types';
import type { GameContext } from '../game/GameContext';
import { credits, days, escapeHtml, perMonth, quantity, signed } from './format';

interface BoundElement {
  element: HTMLElement;
  kind: 'text' | 'bar' | 'cls';
  name: string;
  last: string;
}

interface Panel {
  element: HTMLElement;
  key: () => string;
  render: () => string;
  lastKey: string | null;
  /** Panels hidden when render returns an empty string. */
  hideWhenEmpty?: boolean;
}

const BUILD_GROUPS: { id: BuildingCategory; label: string }[] = [
  { id: 'habitation', label: 'Habitation' },
  { id: 'extraction', label: 'Extraction' },
  { id: 'industry', label: 'Industry' },
];

const SPEED_LABELS: Record<SimulationSpeed, string> = { 0: '❚❚', 0.5: '½×', 1: '1×', 2: '2×', 3: '3×' };

function isGood(value: string | undefined): value is GoodId {
  return value !== undefined && Object.hasOwn(GOODS, value);
}

function isLocation(value: string | undefined): value is LocationId {
  return value !== undefined && (LOCATION_IDS as string[]).includes(value);
}

function isPlanet(value: string | undefined): value is PlanetId {
  return value !== undefined && (PLANET_IDS as string[]).includes(value);
}

export class Hud {
  private readonly root: HTMLElement;
  private readonly panels: Panel[] = [];
  private bound: BoundElement[] = [];
  private readonly tooltip: HTMLElement;
  private readonly toasts: HTMLElement;
  private tooltipName: string | null = null;
  private minimapCanvas: HTMLCanvasElement | null = null;
  private lastEventId = 0;

  constructor(private readonly context: GameContext) {
    const root = document.querySelector<HTMLElement>('#hud');
    const tooltip = document.querySelector<HTMLElement>('#tooltip');
    const toasts = document.querySelector<HTMLElement>('#toasts');
    if (!root || !tooltip || !toasts) throw new Error('HUD markup missing.');
    this.root = root;
    this.tooltip = tooltip;
    this.toasts = toasts;
    this.lastEventId = context.state.nextEventId - 1;

    const panel = (selector: string, key: () => string, render: () => string, hideWhenEmpty = false) => {
      const element = document.querySelector<HTMLElement>(selector);
      if (!element) throw new Error(`HUD element ${selector} missing.`);
      this.panels.push({ element, key, render, lastKey: null, hideWhenEmpty });
    };
    panel('#top-left', () => 'static', () => this.renderTopLeft());
    panel('#top-center', () => this.topCenterKey(), () => this.renderTopCenter());
    panel('#top-right', () => String(context.clock.speed), () => this.renderTopRight());
    panel('#rail', () => `${context.ui.drawer}|${context.ui.view}`, () => this.renderRail());
    panel('#drawer', () => this.drawerKey(), () => this.renderDrawer(), true);
    panel('#minimap-panel', () => `${context.ui.view}|${context.activePlanet}`, () => this.renderMinimapPanel());
    panel('#build-bar', () => this.buildBarKey(), () => this.renderBuildBar());
    panel('#inspector', () => this.inspectorKey(), () => this.renderInspector(), true);
    panel('#menu', () => String(context.ui.menuOpen), () => this.renderMenu(), true);

    root.addEventListener('click', (event) => this.handleClick(event));
    root.addEventListener('change', (event) => this.handleChange(event));
    root.addEventListener('mouseover', (event) => this.handleHover(event));
    root.addEventListener('mousemove', (event) => this.positionTooltip(event));
    root.addEventListener('mouseout', (event) => {
      const related = event.relatedTarget;
      if (!(related instanceof Element) || !related.closest('[data-tip]')) this.hideTooltip();
    });
    context.onToast((message, kind) => this.showToast(message, kind));
    root.hidden = false;
  }

  /* ------------------------------------------------------------------ */
  /* Frame loop                                                          */
  /* ------------------------------------------------------------------ */

  frame(): void {
    let rescan = false;
    for (const panel of this.panels) {
      const key = panel.key();
      if (key === panel.lastKey) continue;
      panel.lastKey = key;
      const html = panel.render();
      panel.element.innerHTML = html;
      if (panel.hideWhenEmpty) panel.element.hidden = html === '';
      rescan = true;
    }
    if (rescan) this.scanBindings();
    for (const binding of this.bound) {
      const value = this.resolve(binding.name);
      if (value === binding.last) continue;
      binding.last = value;
      if (binding.kind === 'text') binding.element.textContent = value;
      else if (binding.kind === 'bar') binding.element.style.width = value;
      else binding.element.dataset.state = value;
    }
    if (this.tooltipName) this.tooltip.innerHTML = this.tooltipContent(this.tooltipName);
    this.drawMinimap();
    this.announceEvents();
  }

  private scanBindings(): void {
    this.bound = [];
    for (const element of this.root.querySelectorAll<HTMLElement>('[data-bind]')) {
      this.bound.push({ element, kind: 'text', name: element.dataset.bind ?? '', last: '' });
    }
    for (const element of this.root.querySelectorAll<HTMLElement>('[data-bar]')) {
      this.bound.push({ element, kind: 'bar', name: element.dataset.bar ?? '', last: '' });
    }
    for (const element of this.root.querySelectorAll<HTMLElement>('[data-cls]')) {
      this.bound.push({ element, kind: 'cls', name: element.dataset.cls ?? '', last: '' });
    }
    this.minimapCanvas = this.root.querySelector<HTMLCanvasElement>('#minimap');
  }

  /** Live values for bound elements (evaluated every frame). */
  private resolve(name: string): string {
    const state = this.context.state;
    const [kind, a, b] = name.split(':');
    switch (kind) {
      case 'wallet':
        return credits(state.wallet);
      case 'balance':
        return `${signed(perMonth(state.lastDay.taxes - state.lastDay.upkeep))}/mo`;
      case 'balanceState':
        return state.lastDay.taxes - state.lastDay.upkeep >= 0 ? 'pos' : 'neg';
      case 'population':
        return quantity(PLANET_IDS.reduce((sum, id) => sum + getPlanetPopulation(state.planets[id]), 0));
      case 'colonies':
        return `${PLANET_IDS.filter((id) => state.planets[id].settled).length}/${PLANET_IDS.length}`;
      case 'date':
        return formatDate(state.tick);
      case 'dayProgress':
        return `${((this.context.renderTick % TICKS_PER_DAY) / TICKS_PER_DAY) * 100}%`;
      case 'inv':
        return isPlanet(a) && isGood(b) ? quantity(state.planets[a].inventory[b]) : '';
      case 'flow': {
        if (!isPlanet(a) || !isGood(b)) return '';
        return signed(perMonth(getPlanetFlowPerDay(state.planets[a])[b]));
      }
      case 'flowState': {
        if (!isPlanet(a) || !isGood(b)) return '';
        const flow = getPlanetFlowPerDay(state.planets[a])[b];
        const shortage = state.planets[a].shortages.includes(b);
        return shortage ? 'neg' : flow > 0.01 ? 'pos' : flow < -0.01 ? 'neg' : 'zero';
      }
      case 'pop':
        return isPlanet(a) ? quantity(getPlanetPopulation(state.planets[a])) : '';
      case 'cap':
        return isPlanet(a) ? quantity(getPlanetCapacity(state.planets[a])) : '';
      case 'popBar': {
        if (!isPlanet(a)) return '0%';
        const capacity = getPlanetCapacity(state.planets[a]);
        return `${capacity > 0 ? (getPlanetPopulation(state.planets[a]) / capacity) * 100 : 0}%`;
      }
      case 'tax':
        return isPlanet(a) ? `${signed(perMonth(state.planets[a].lastDayTax))}` : '';
      case 'planetUpkeep': {
        if (!isPlanet(a)) return '';
        const planet = state.planets[a];
        const upkeep = planet.settled ? planet.buildings.reduce((sum, building) => sum + getBuildingUpkeep(building), 0) : 0;
        return signed(-perMonth(upkeep));
      }
      case 'taxes':
        return signed(perMonth(state.lastDay.taxes));
      case 'upkeep':
        return signed(-perMonth(getDailyUpkeep(state)));
      case 'trade':
        return signed(state.lastDay.trade + state.today.trade);
      case 'need': {
        if (!isPlanet(a) || !isGood(b)) return '';
        return `${Math.round((state.planets[a].needSatisfaction[b] ?? 1) * 100)}%`;
      }
      case 'needBar':
        return isPlanet(a) && isGood(b) ? `${(state.planets[a].needSatisfaction[b] ?? 1) * 100}%` : '0%';
      case 'needState':
        return isPlanet(a) && isGood(b) && state.planets[a].shortages.includes(b) ? 'neg' : 'pos';
      case 'shipStatus':
        return this.shipStatus();
      case 'cargo':
        return quantity(state.ship.cargoSlots[Number(a)]?.quantity ?? 0);
      case 'cargoBar':
        return `${((state.ship.cargoSlots[Number(a)]?.quantity ?? 0) / CARGO_SLOT_CAPACITY) * 100}%`;
      case 'stopState': {
        const ship = state.ship;
        const index = Number(a);
        if (ship.routeIndex !== index) return '';
        return ship.status === 'docked' ? 'docked' : 'next';
      }
      case 'bstate':
        return this.buildingStatus(a, b);
      case 'bprog':
        return this.buildingProgress(a, b);
      case 'bres': {
        const building = this.findBuilding(a, b);
        return building ? quantity(building.residents) : '';
      }
      case 'logCount': {
        const unread = state.events.filter((event) => event.id > this.context.ui.seenEventId).length;
        return unread > 0 ? String(Math.min(unread, 99)) : '';
      }
      case 'logState':
        return state.events.some((event) => event.id > this.context.ui.seenEventId) ? 'unread' : 'read';
      case 'afford': {
        const definition = BUILDINGS[a as BuildingId];
        if (!definition) return '';
        return this.canAfford(definition) ? 'ok' : 'no';
      }
      default:
        return '';
    }
  }

  /* ------------------------------------------------------------------ */
  /* Helpers                                                             */
  /* ------------------------------------------------------------------ */

  private img(key: string, scale = 2, className = ''): string {
    const { width, height } = this.context.art.size(key);
    return `<img class="px ${className}" src="${this.context.art.url(key)}" width="${width * scale}" height="${height * scale}" alt="" draggable="false" />`;
  }

  private goodIcon(good: GoodId, scale = 2): string {
    return this.img(`good-${good}`, scale, 'good-icon');
  }

  private amounts(amounts: Partial<Record<GoodId, number>>): string {
    const entries = Object.entries(amounts) as [GoodId, number][];
    if (entries.length === 0) return '<span class="muted">—</span>';
    return entries.map(([good, amount]) => `<span class="amount" data-tip="good:${good}">${this.goodIcon(good, 1)}${quantity(amount)}</span>`).join('');
  }

  private canAfford(definition: BuildingDefinition): boolean {
    const planet = this.context.state.planets[this.context.activePlanet];
    if (this.context.state.wallet < definition.cost) return false;
    return (Object.entries(definition.materials) as [GoodId, number][]).every(([good, amount]) => planet.inventory[good] >= amount);
  }

  private findBuilding(planetId: string | undefined, id: string | undefined): Building | undefined {
    if (!isPlanet(planetId)) return undefined;
    return this.context.state.planets[planetId].buildings.find((building) => building.id === id);
  }

  private buildingStatus(planetId: string | undefined, id: string | undefined): string {
    const building = this.findBuilding(planetId, id);
    if (!building) return '';
    const definition = BUILDINGS[building.type];
    if (building.constructionTicks > 0) {
      const done = 1 - building.constructionTicks / definition.buildTicks;
      return `Under construction · ${Math.floor(done * 100)}%`;
    }
    if (definition.housingCapacity) {
      const planet = this.context.state.planets[planetId as PlanetId];
      return planet.shortages.some((good) => GOODS[good].growthNeed) ? 'Growth stalled · needs unmet' : building.residents >= definition.housingCapacity ? 'Fully occupied' : 'Growing';
    }
    if (!definition.recipe) return 'Operational';
    if (building.stalled) {
      const planet = this.context.state.planets[planetId as PlanetId];
      const missing = (Object.keys(definition.recipe.inputs) as GoodId[])
        .filter((good) => planet.inventory[good] < getBuildingInput(building, good))
        .map((good) => GOODS[good].name.toLowerCase());
      return `Missing inputs: ${missing.join(', ')}`;
    }
    return 'Producing';
  }

  private buildingProgress(planetId: string | undefined, id: string | undefined): string {
    const building = this.findBuilding(planetId, id);
    if (!building) return '0%';
    const definition = BUILDINGS[building.type];
    const alpha = this.context.alpha;
    if (building.constructionTicks > 0) {
      return `${Math.min(1, (definition.buildTicks - building.constructionTicks + alpha) / definition.buildTicks) * 100}%`;
    }
    if (definition.housingCapacity) return `${(building.residents / definition.housingCapacity) * 100}%`;
    if (!definition.recipe || !building.cycleActive) return '0%';
    return `${Math.min(1, (building.cycleProgress + alpha) / definition.recipe.cycleTicks) * 100}%`;
  }

  private shipStatus(): string {
    const ship = this.context.state.ship;
    if (ship.status === 'docked' && ship.location) {
      return `Docked at ${locationName(ship.location)} · departs in ${days(Math.max(0, ship.dockTicksRemaining), TICKS_PER_DAY)}`;
    }
    const destination = ship.destination ?? ship.route[ship.routeIndex]?.location;
    if (!destination) return 'Idle';
    const harbor = LOCATIONS[destination].harbor;
    const distance = Math.hypot(harbor.x - ship.position.x, harbor.y - ship.position.y);
    return `En route to ${locationName(destination)} · ETA ${days(Math.ceil(distance / SHIP_SPEED), TICKS_PER_DAY)}`;
  }

  /* ------------------------------------------------------------------ */
  /* Panels                                                              */
  /* ------------------------------------------------------------------ */

  private renderTopLeft(): string {
    return `
      <div class="portrait">${this.img('emblem', 2)}</div>
      <div class="stat-grid">
        <div class="stat" data-tip="credits">${this.img('icon-credits')}<b data-bind="wallet"></b></div>
        <div class="stat" data-tip="balance">${this.img('icon-balance')}<b class="trend" data-bind="balance" data-cls="balanceState"></b></div>
        <div class="stat" data-tip="population">${this.img('icon-population')}<b data-bind="population"></b></div>
        <div class="stat" data-tip="colonies">${this.img('icon-planet')}<b data-bind="colonies"></b></div>
      </div>
    `;
  }

  private topCenterKey(): string {
    const planet = this.context.state.planets[this.context.activePlanet];
    return `${planet.id}|${planet.settled}|${this.context.ui.view}`;
  }

  private renderTopCenter(): string {
    const planet = this.context.state.planets[this.context.activePlanet];
    const location = LOCATIONS[planet.id];
    const goods = GOOD_LIST.map((good) => `
      <div class="good-cell" data-tip="good:${good.id}">
        ${this.goodIcon(good.id)}
        <span class="good-values">
          <b data-bind="inv:${planet.id}:${good.id}"></b>
          <small class="trend" data-bind="flow:${planet.id}:${good.id}" data-cls="flowState:${planet.id}:${good.id}"></small>
        </span>
      </div>
    `).join('');
    const count = (resource: string) => planet.tiles.filter((tile) => tile.resource === resource).length;
    return `
      <div class="goods-strip plate">${goods}</div>
      <button type="button" class="banner" data-action="select-location" data-location="${planet.id}">
        <span class="banner-title">${escapeHtml(location.name.toUpperCase())}</span>
        <span class="banner-sub">${planet.settled ? `<b data-bind="pop:${planet.id}"></b> residents` : 'Uninhabited · awaiting colonists'} · ${escapeHtml(location.subtitle)}</span>
        <span class="banner-flags">
          <span data-tip="flag:ore">${this.img(`ore-${planet.id}`, 1)}${count('ore')}</span>
          <span data-tip="flag:water">${this.img(`aquifer-${planet.id}`, 1)}${count('water')}</span>
          <span data-tip="flag:fertile">${this.goodIcon('grain', 1)}${count('fertile')}</span>
        </span>
      </button>
    `;
  }

  private renderTopRight(): string {
    const speed = this.context.clock.speed;
    const buttons = SIMULATION_SPEEDS.map((value) => `
      <button type="button" class="speed${speed === value ? ' active' : ''}" data-action="speed" data-speed="${value}" title="${value === 0 ? 'Pause (Space)' : `${value}× speed`}">${SPEED_LABELS[value]}</button>
    `).join('');
    return `
      <div class="date-box">
        <b data-bind="date"></b>
        <span class="day-track"><i data-bar="dayProgress"></i></span>
      </div>
      <div class="speed-row">${buttons}</div>
      <button type="button" class="menu-button" data-action="menu" title="Menu">⚙</button>
    `;
  }

  private renderRail(): string {
    const { drawer, view } = this.context.ui;
    const button = (id: string, icon: string, label: string, extra = '') => `
      <button type="button" class="rail-button${drawer === id ? ' active' : ''}" data-action="drawer" data-drawer="${id}" title="${label}">
        ${this.img(icon)}${extra}
      </button>`;
    return `
      <button type="button" class="rail-button view-toggle" data-action="toggle-view" title="${view === 'space' ? 'Enter planet surface (M)' : 'System map (M)'}">
        ${this.img(view === 'space' ? 'icon-surface' : 'icon-planet')}
      </button>
      ${button('fleet', 'icon-ship', 'Freighter & trade route (F)')}
      ${button('needs', 'icon-needs', 'Resident needs')}
      ${button('economy', 'icon-economy', 'Economy')}
      ${button('log', 'icon-log', 'Event log', '<span class="badge" data-bind="logCount" data-cls="logState"></span>')}
    `;
  }

  /* ------------------------------ drawer ------------------------------ */

  private drawerKey(): string {
    const { drawer, focusPlanet } = this.context.ui;
    const state = this.context.state;
    switch (drawer) {
      case 'fleet':
        return `fleet|${JSON.stringify(state.ship.route)}|${state.ship.cargoSlots.map((slot) => `${slot.good}:${slot.quantity > 0}`).join()}|${state.planets.vesper.settled}`;
      case 'needs':
        return `needs|${focusPlanet}|${state.planets[focusPlanet].settled}|${JSON.stringify(state.planets[focusPlanet].consumptionAllowed)}`;
      case 'economy':
        return `economy|${PLANET_IDS.map((id) => state.planets[id].settled).join()}`;
      case 'log':
        return `log|${state.nextEventId}`;
      default:
        return 'none';
    }
  }

  private renderDrawer(): string {
    const drawer = this.context.ui.drawer;
    if (!drawer) return '';
    const titles = { fleet: 'Freighter · Trade route', needs: 'Resident needs', economy: 'Economy', log: 'Event log' };
    const body = drawer === 'fleet'
      ? this.renderFleet()
      : drawer === 'needs'
        ? this.renderNeeds()
        : drawer === 'economy'
          ? this.renderEconomy()
          : this.renderLog();
    return `
      <header class="window-title"><span>${titles[drawer]}</span><button type="button" class="close" data-action="close-drawer" aria-label="Close">×</button></header>
      <div class="window-body">${body}</div>
    `;
  }

  private renderFleet(): string {
    const ship = this.context.state.ship;
    const goodOptions = (selected: GoodId | null) => `<option value="">— empty —</option>${GOOD_LIST.map((good) => `<option value="${good.id}" ${selected === good.id ? 'selected' : ''}>${good.name}</option>`).join('')}`;
    const slots = ship.cargoSlots.map((slot, index) => `
      <div class="cargo-slot">
        <span class="slot-icon">${slot.good ? this.goodIcon(slot.good) : '<i class="empty-slot"></i>'}</span>
        <div class="slot-body">
          <select data-action="slot-good" data-slot="${index}" aria-label="Cargo slot ${index + 1} good" ${slot.quantity > 0 ? 'disabled' : ''}>${goodOptions(slot.good)}</select>
          <span class="meter"><i data-bar="cargoBar:${index}"></i></span>
        </div>
        <span class="slot-count"><b data-bind="cargo:${index}"></b>/${CARGO_SLOT_CAPACITY}</span>
      </div>
    `).join('');

    const stops = ship.route.map((stop, stopIndex) => {
      const orders = ship.cargoSlots.map((slot, slotIndex) => {
        const order = stop.orders[slotIndex];
        const action = (value: StopAction, label: string) => `<button type="button" class="seg${order.action === value ? ' active' : ''}" data-action="order-action" data-stop="${stopIndex}" data-slot="${slotIndex}" data-value="${value}">${label}</button>`;
        return `
          <div class="order-row">
            <span class="order-good">${slot.good ? this.goodIcon(slot.good, 1) : '<i class="empty-slot small"></i>'}</span>
            <span class="segmented">${action('none', '—')}${action('load', stop.location === 'exchange' ? 'Buy' : 'Load')}${action('unload', stop.location === 'exchange' ? 'Sell' : 'Unload')}</span>
            <input type="number" min="1" max="${CARGO_SLOT_CAPACITY}" step="1" value="${order.amount}" data-action="order-amount" data-stop="${stopIndex}" data-slot="${slotIndex}" aria-label="Quantity" ${order.action === 'none' ? 'disabled' : ''} />
          </div>
        `;
      }).join('');
      const location = LOCATIONS[stop.location];
      return `
        <div class="route-stop" data-cls="stopState:${stopIndex}">
          <div class="stop-head">
            <span class="stop-index">${stopIndex + 1}</span>
            ${this.img(location.kind === 'station' ? 'icon-station' : 'icon-planet', 1)}
            <select data-action="stop-location" data-stop="${stopIndex}" aria-label="Stop location">
              ${LOCATION_IDS.map((id) => `<option value="${id}" ${id === stop.location ? 'selected' : ''}>${locationName(id)}</option>`).join('')}
            </select>
            <span class="stop-tools">
              <button type="button" class="icon-btn" data-action="move-stop" data-stop="${stopIndex}" data-direction="-1" ${stopIndex === 0 ? 'disabled' : ''} aria-label="Move up">▲</button>
              <button type="button" class="icon-btn" data-action="move-stop" data-stop="${stopIndex}" data-direction="1" ${stopIndex === ship.route.length - 1 ? 'disabled' : ''} aria-label="Move down">▼</button>
              <button type="button" class="icon-btn danger" data-action="remove-stop" data-stop="${stopIndex}" ${ship.route.length <= 1 ? 'disabled' : ''} aria-label="Remove stop">×</button>
            </span>
          </div>
          <div class="orders">${orders}</div>
        </div>
      `;
    }).join('');

    const vesperSettled = this.context.state.planets.vesper.settled;
    return `
      <div class="ship-header">
        ${this.img('ship', 2)}
        <div><b>${escapeHtml(ship.name)}</b><small data-bind="shipStatus"></small></div>
      </div>
      ${vesperSettled ? '' : `
        <button type="button" class="action primary wide" data-action="prepare-colony" data-tip="colony">Prepare colonization run to Vesper</button>
      `}
      <h4 class="section">Cargo holds <small>3 slots · ${CARGO_SLOT_CAPACITY} units each</small></h4>
      <div class="cargo-slots">${slots}</div>
      <h4 class="section">Route <small>repeats automatically</small></h4>
      <div class="route">${stops}</div>
      <div class="add-stops">
        <span>Add stop:</span>
        ${LOCATION_IDS.map((id) => `<button type="button" class="action small" data-action="add-stop" data-location="${id}">+ ${locationName(id)}</button>`).join('')}
      </div>
      <p class="hint">At planets, <b>Load</b>/<b>Unload</b> moves goods to and from the local inventory. At the Exchange, <b>Buy</b>/<b>Sell</b> trades with the treasury. Missing stock is skipped and retried next pass.</p>
    `;
  }

  private renderNeeds(): string {
    const planetId = this.context.ui.focusPlanet;
    const planet = this.context.state.planets[planetId];
    const tabs = PLANET_IDS.map((id) => `<button type="button" class="tab${id === planetId ? ' active' : ''}" data-action="focus-planet" data-planet="${id}">${locationName(id)}</button>`).join('');
    if (!planet.settled) {
      return `<div class="tabs">${tabs}</div><p class="hint">${locationName(planetId)} has no residents yet. Deliver a colony kit with ${COLONY_REQUIREMENTS.water} water and ${COLONY_REQUIREMENTS.rations} rations to found a settlement.</p>`;
    }
    const needs = GOOD_LIST.filter((good) => good.demandPerResident !== undefined).map((good) => `
      <div class="need-row" data-tip="good:${good.id}">
        ${this.goodIcon(good.id)}
        <div class="need-body">
          <div class="need-head"><b>${good.name}</b><span class="tag ${good.growthNeed ? 'basic' : 'luxury'}">${good.growthNeed ? 'Growth need' : 'Luxury'}</span></div>
          <span class="meter need-meter" data-cls="needState:${planetId}:${good.id}"><i data-bar="needBar:${planetId}:${good.id}"></i></span>
          <small>${quantity(perMonth(good.demandPerResident ?? 0))}/mo per resident · +${(good.taxBonusPerResident ?? 0).toFixed(2)} cr/day tax each · satisfied <b data-bind="need:${planetId}:${good.id}"></b></small>
        </div>
        <label class="toggle"><input type="checkbox" data-action="consumption" data-good="${good.id}" ${planet.consumptionAllowed[good.id] ? 'checked' : ''} /><span>Allow</span></label>
      </div>
    `).join('');
    return `
      <div class="tabs">${tabs}</div>
      <div class="pop-summary">
        ${this.img('icon-population')}
        <div><b><span data-bind="pop:${planetId}"></span> / <span data-bind="cap:${planetId}"></span></b><small>residents / housing</small></div>
        <span class="meter"><i data-bar="popBar:${planetId}"></i></span>
      </div>
      ${needs}
      <p class="hint">Residents grow while all growth needs are met. Luxuries raise taxes but are optional. Disallowed goods are never consumed.</p>
    `;
  }

  private renderEconomy(): string {
    const rows = PLANET_IDS.map((id) => {
      const planet = this.context.state.planets[id];
      return `
        <tr>
          <th>${locationName(id)}</th>
          <td>${planet.settled ? `<span data-bind="pop:${id}"></span>` : '—'}</td>
          <td class="pos">${planet.settled ? `<span data-bind="tax:${id}"></span>` : '—'}</td>
          <td class="neg">${planet.settled ? `<span data-bind="planetUpkeep:${id}"></span>` : '—'}</td>
        </tr>`;
    }).join('');
    return `
      <table class="ledger">
        <thead><tr><th>Planet</th><th>Residents</th><th>Taxes/mo</th><th>Upkeep/mo</th></tr></thead>
        <tbody>${rows}</tbody>
      </table>
      <div class="ledger-totals">
        <div><span>Taxes</span><b class="pos" data-bind="taxes"></b></div>
        <div><span>Upkeep</span><b class="neg" data-bind="upkeep"></b></div>
        <div><span>Balance</span><b class="trend" data-bind="balance" data-cls="balanceState"></b></div>
        <div><span>Trade (today)</span><b data-bind="trade"></b></div>
      </div>
      <p class="hint">All planets pay into one treasury. Upkeep is charged daily for every facility and module. Exchange trades settle immediately.</p>
    `;
  }

  private renderLog(): string {
    const events = [...this.context.state.events].reverse();
    if (events.length === 0) return '<p class="hint">No events yet.</p>';
    return `<ol class="log">${events.map((event) => `
      <li class="log-${event.kind}"><time>${formatDate(event.tick)}</time><span>${escapeHtml(event.message)}</span></li>
    `).join('')}</ol>`;
  }

  /* ------------------------------ minimap ----------------------------- */

  private renderMinimapPanel(): string {
    const { view } = this.context.ui;
    const focusPlanet = this.context.activePlanet;
    const title = view === 'space' ? 'Helios system' : locationName(focusPlanet);
    return `
      <header class="plate-title">${escapeHtml(title)}</header>
      <canvas id="minimap" width="232" height="132" aria-label="Minimap"></canvas>
      <div class="minimap-buttons">
        <button type="button" class="${view === 'space' ? 'active' : ''}" data-action="view-space">${this.img('icon-planet', 1)} System</button>
        ${PLANET_IDS.map((id) => `<button type="button" class="${view === 'surface' && focusPlanet === id ? 'active' : ''}" data-action="enter-surface" data-planet="${id}">${this.img('icon-surface', 1)} ${locationName(id)}</button>`).join('')}
      </div>
    `;
  }

  private drawMinimap(): void {
    const canvas = this.minimapCanvas;
    const context2d = canvas?.getContext('2d');
    if (!canvas || !context2d) return;
    const { width, height } = canvas;
    context2d.imageSmoothingEnabled = false;
    context2d.fillStyle = '#05070d';
    context2d.fillRect(0, 0, width, height);
    const state = this.context.state;

    if (this.context.ui.view === 'surface') {
      // The planet face as a round map, with buildings and the camera's view.
      const planet = state.planets[this.context.activePlanet];
      const image = this.context.art.minimaps[planet.id];
      const offsetX = (width - image.width) / 2;
      const offsetY = (height - image.height) / 2;
      context2d.drawImage(image, offsetX, offsetY);
      const scale = image.width / WORLD_SIZE;
      for (const building of planet.buildings) {
        const size = BUILDINGS[building.type].size;
        const center = isoToWorld(building.x + size / 2, building.y + size / 2);
        context2d.fillStyle = building.type === 'habitat' ? '#ffd36a' : building.type === 'spaceport' ? '#6affd8' : '#f0e4c4';
        context2d.fillRect(Math.round(offsetX + center.x * scale) - 1, Math.round(offsetY + center.y * scale) - 1, 2, 2);
      }
      const view = this.context.view.surfaceView();
      context2d.strokeStyle = '#ffffff';
      context2d.lineWidth = 1;
      context2d.strokeRect(
        Math.round(offsetX + view.x * scale) + 0.5,
        Math.round(offsetY + view.y * scale) + 0.5,
        Math.round(view.width * scale),
        Math.round(view.height * scale),
      );
      return;
    }

    const sx = width / NEBULA_WIDTH;
    const sy = height / NEBULA_HEIGHT;
    const project = (x: number, y: number) => ({ x: (x + NEBULA_WIDTH / 2) * sx, y: (y + NEBULA_HEIGHT / 2) * sy });
    const star = project(STAR_POSITION.x, STAR_POSITION.y);
    context2d.fillStyle = '#ffc35a';
    context2d.fillRect(Math.round(star.x) - 2, Math.round(star.y) - 2, 4, 4);
    context2d.strokeStyle = 'rgba(255, 211, 138, 0.5)';
    context2d.beginPath();
    state.ship.route.forEach((stop, index) => {
      const point = project(LOCATIONS[stop.location].harbor.x, LOCATIONS[stop.location].harbor.y);
      if (index === 0) context2d.moveTo(point.x, point.y);
      else context2d.lineTo(point.x, point.y);
    });
    context2d.closePath();
    context2d.stroke();
    for (const id of LOCATION_IDS) {
      const point = project(LOCATIONS[id].position.x, LOCATIONS[id].position.y);
      context2d.fillStyle = id === 'aster' ? '#5ab0c8' : id === 'vesper' ? '#d88a5a' : '#e8c070';
      const r = id === 'exchange' ? 2 : 3;
      context2d.fillRect(Math.round(point.x) - r, Math.round(point.y) - r, r * 2, r * 2);
    }
    const ship = interpolateShip(state, this.context.alpha).position;
    const shipPoint = project(ship.x, ship.y);
    context2d.fillStyle = '#ffffff';
    context2d.fillRect(Math.round(shipPoint.x) - 1, Math.round(shipPoint.y) - 1, 2, 2);
    const view = this.context.view.spaceView();
    const topLeft = project(view.x, view.y);
    context2d.strokeStyle = 'rgba(255,255,255,0.8)';
    context2d.strokeRect(Math.round(topLeft.x) + 0.5, Math.round(topLeft.y) + 0.5, Math.round(view.width * sx), Math.round(view.height * sy));
  }

  private minimapClick(event: MouseEvent): void {
    const canvas = this.minimapCanvas;
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    const mx = ((event.clientX - rect.left) / rect.width) * canvas.width;
    const my = ((event.clientY - rect.top) / rect.height) * canvas.height;
    const view = this.context.view;
    if (this.context.ui.view === 'surface') {
      const image = this.context.art.minimaps[this.context.activePlanet];
      const scale = image.width / WORLD_SIZE;
      const local = { x: (mx - (canvas.width - image.width) / 2) / scale, y: (my - (canvas.height - image.height) / 2) / scale };
      view.panTo(view.localToSpace(local));
    } else {
      view.panTo({
        x: (mx / canvas.width) * NEBULA_WIDTH - NEBULA_WIDTH / 2,
        y: (my / canvas.height) * NEBULA_HEIGHT - NEBULA_HEIGHT / 2,
      });
    }
  }

  /* ----------------------------- build bar ---------------------------- */

  private buildBarKey(): string {
    const { view, placing, demolishing } = this.context.ui;
    const focusPlanet = this.context.activePlanet;
    const planet = this.context.state.planets[focusPlanet];
    const afford = BUILDING_LIST.map((definition) => (this.canAfford(definition) ? 1 : 0)).join('');
    return `${view}|${focusPlanet}|${planet.settled}|${placing}|${demolishing}|${afford}|${this.context.ui.selection?.kind === 'location' ? this.context.ui.selection.id : ''}`;
  }

  private renderBuildBar(): string {
    const ui = this.context.ui;
    if (ui.view === 'space') {
      const cards = LOCATION_IDS.map((id) => {
        const location = LOCATIONS[id];
        const settled = id !== 'exchange' && this.context.state.planets[id].settled;
        const selected = ui.selection?.kind === 'location' && ui.selection.id === id;
        return `
          <div class="location-card${selected ? ' active' : ''}">
            <button type="button" class="location-main" data-action="select-location" data-location="${id}">
              ${this.img(location.kind === 'station' ? 'icon-station' : 'icon-planet')}
              <span><b>${escapeHtml(location.name)}</b><small>${id === 'exchange' ? 'NPC market' : settled ? `<span data-bind="pop:${id}"></span> residents` : 'Unsettled frontier'}</small></span>
            </button>
            ${id !== 'exchange' ? `<button type="button" class="action small" data-action="enter-surface" data-planet="${id}">Surface ›</button>` : ''}
          </div>`;
      }).join('');
      return `
        <div class="build-frame plate">
          <div class="build-tools"><span class="tool-label">Helios system</span><span class="tool-hint">Scroll into a planet to descend to its surface · drag to pan · double-click to land</span></div>
          <div class="location-row">
            ${cards}
            <div class="location-card${ui.selection?.kind === 'ship' ? ' active' : ''}">
              <button type="button" class="location-main" data-action="select-ship">${this.img('icon-ship')}<span><b>${escapeHtml(this.context.state.ship.name)}</b><small>Freighter · 3 holds</small></span></button>
              <button type="button" class="action small" data-action="drawer" data-drawer="fleet">Route ›</button>
            </div>
          </div>
        </div>
      `;
    }

    const planet = this.context.state.planets[this.context.activePlanet];
    const slot = (definition: BuildingDefinition) => `
      <button type="button" class="build-slot${ui.placing === definition.id ? ' active' : ''}${this.canAfford(definition) ? '' : ' unaffordable'}" data-action="place" data-building="${definition.id}" data-tip="build:${definition.id}" ${planet.settled ? '' : 'disabled'}>
        <span class="build-art">${this.img(definition.id === 'habitat' ? 'building-habitat-2' : `building-${definition.id}`, 1)}</span>
        <span class="build-name">${escapeHtml(definition.name)}</span>
        <span class="build-cost">${this.img('icon-credits', 1)}${definition.cost}${Object.entries(definition.materials).map(([good, amount]) => ` ${this.goodIcon(good as GoodId, 1)}${amount}`).join('')}</span>
      </button>`;
    const groups = BUILD_GROUPS.map((group) => `
      <div class="build-group">
        <span class="group-label">${group.label}</span>
        <div class="group-slots">${BUILDING_LIST.filter((definition) => definition.playerBuildable && definition.category === group.id).map(slot).join('')}</div>
      </div>`).join('');
    return `
      <div class="build-frame plate">
        <div class="build-tools">
          <span class="tool-label">${escapeHtml(planet.name)} construction</span>
          <span class="tool-hint">${!planet.settled ? `Uninhabited · deliver a colony kit to ${escapeHtml(planet.name)} to build here` : ui.placing ? 'Click a highlighted site to build · right-click or Esc to cancel' : ui.demolishing ? 'Click a building to demolish (50% refund) · Esc to cancel' : 'Select a facility, then a site · scroll out to leave orbit'}</span>
          <button type="button" class="tool${ui.demolishing ? ' active' : ''}" data-action="demolish-tool" title="Demolish">${this.img('icon-demolish', 1)} Demolish</button>
        </div>
        <div class="build-row">${groups}</div>
      </div>
    `;
  }

  /* ----------------------------- inspector ---------------------------- */

  private inspectorKey(): string {
    const selection = this.context.ui.selection;
    const state = this.context.state;
    if (!selection) return 'none';
    if (selection.kind === 'building') {
      const building = this.findBuilding(selection.planet, selection.id);
      if (!building) return 'gone';
      return `b|${building.id}|${building.modules.join()}|${building.constructionTicks > 0}|${state.wallet >= MODULE_LIST[0].cost}`;
    }
    if (selection.kind === 'location') {
      if (selection.id === 'exchange') return 'exchange';
      return `loc|${selection.id}|${state.planets[selection.id].settled}|${this.context.ui.view}`;
    }
    return 'ship';
  }

  private renderInspector(): string {
    const selection = this.context.ui.selection;
    if (!selection) return '';
    let title = '';
    let body = '';
    if (selection.kind === 'building') {
      const building = this.findBuilding(selection.planet, selection.id);
      if (!building) return '';
      title = BUILDINGS[building.type].name;
      body = this.renderBuildingInspector(selection.planet, building);
    } else if (selection.kind === 'location') {
      title = LOCATIONS[selection.id].name;
      body = selection.id === 'exchange' ? this.renderExchangeInspector() : this.renderPlanetInspector(this.context.state.planets[selection.id]);
    } else {
      title = this.context.state.ship.name;
      body = this.renderShipInspector();
    }
    return `
      <header class="window-title"><span>${escapeHtml(title)}</span><button type="button" class="close" data-action="deselect" aria-label="Close">×</button></header>
      <div class="window-body">${body}</div>
    `;
  }

  private renderBuildingInspector(planetId: PlanetId, building: Building): string {
    const definition = BUILDINGS[building.type];
    const recipe = definition.recipe;
    const constructing = building.constructionTicks > 0;
    const artKey = building.type === 'habitat' ? 'building-habitat-3' : `building-${building.type}`;
    const artSize = this.context.art.size(artKey);
    const artScale = Math.max(1, Math.floor(Math.min(136 / artSize.width, 156 / artSize.height)));
    const art = `<div class="inspector-art">${this.img(artKey, artScale)}</div>`;
    const status = `
      <div class="status-line"><span data-bind="bstate:${planetId}:${building.id}"></span></div>
      <span class="meter progress"><i data-bar="bprog:${planetId}:${building.id}"></i></span>`;
    let details = '';
    if (definition.housingCapacity) {
      details = `
        <div class="kv"><span>Residents</span><b><span data-bind="bres:${planetId}:${building.id}"></span> / ${definition.housingCapacity}</b></div>
        <div class="kv"><span>Upkeep</span><b class="neg">${signed(-perMonth(getBuildingUpkeep(building)))}/mo</b></div>`;
    } else if (recipe) {
      const outputs = Object.fromEntries((Object.keys(recipe.outputs) as GoodId[]).map((good) => [good, getBuildingOutput(building, good)]));
      const inputs = Object.fromEntries((Object.keys(recipe.inputs) as GoodId[]).map((good) => [good, getBuildingInput(building, good)]));
      const perMonthOut = (Object.keys(recipe.outputs) as GoodId[]).map((good) => `${quantity(perMonth(getBuildingOutput(building, good) * TICKS_PER_DAY / recipe.cycleTicks))} ${GOODS[good].name.toLowerCase()}/mo`).join(', ');
      const slots = Array.from({ length: definition.moduleSlots }, (_, index) => {
        const moduleId = building.modules[index];
        return moduleId
          ? `<span class="module-slot filled" data-tip="module:${moduleId}">${this.img(`module-${moduleId}`, 2)}</span>`
          : '<span class="module-slot"></span>';
      }).join('');
      const full = building.modules.length >= definition.moduleSlots;
      const install = MODULE_LIST.map((module) => `
        <button type="button" class="action module-buy" data-action="install-module" data-module="${module.id}" data-tip="module:${module.id}" ${full || constructing || this.context.state.wallet < module.cost ? 'disabled' : ''}>
          ${this.img(`module-${module.id}`, 1)}<span>${escapeHtml(module.name)}</span><b>${this.img('icon-credits', 1)}${module.cost}</b>
        </button>`).join('');
      details = `
        <div class="recipe">
          <span class="recipe-side">${this.amounts(inputs)}</span>
          <span class="arrow">▶</span>
          <span class="recipe-side">${this.amounts(outputs)}</span>
          <small>per ${days(recipe.cycleTicks, TICKS_PER_DAY)}</small>
        </div>
        <div class="kv"><span>Output</span><b>${perMonthOut}</b></div>
        <div class="kv"><span>Upkeep</span><b class="neg">${signed(-perMonth(getBuildingUpkeep(building)))}/mo</b></div>
        <h4 class="section">Modules <small>${building.modules.length}/${definition.moduleSlots} slots · build tall</small></h4>
        <div class="module-slots">${slots}</div>
        <div class="module-shop">${install}</div>`;
    } else if (building.type === 'spaceport') {
      details = `<p class="hint">Freighters dock here to load and unload ${escapeHtml(locationName(planetId))}'s inventory.</p>
        <button type="button" class="action wide" data-action="drawer" data-drawer="fleet">Open trade route</button>`;
    }
    const demolish = definition.playerBuildable
      ? `<button type="button" class="action danger wide" data-action="demolish" data-building="${building.id}">Demolish (+${Math.floor((definition.cost + building.modules.reduce((sum, id) => sum + MODULES[id].cost, 0)) * DEMOLISH_REFUND)} cr)</button>`
      : '';
    return `
      <div class="inspector-head">${art}<p>${escapeHtml(definition.description)}</p></div>
      ${status}
      ${details}
      ${demolish}
    `;
  }

  private renderPlanetInspector(planet: Planet): string {
    const location = LOCATIONS[planet.id];
    const ship = this.context.state.ship;
    const docked = ship.status === 'docked' && ship.location === planet.id;
    if (!planet.settled) {
      const supplies = (Object.entries(COLONY_REQUIREMENTS) as [GoodId, number][]).map(([good, amount]) => `
        <div class="kv">${this.goodIcon(good, 1)}<span>${GOODS[good].name}</span><b><span data-bind="inv:${planet.id}:${good}"></span> / ${amount}</b></div>`).join('');
      return `
        <p class="subtitle">${escapeHtml(location.subtitle)} · uninhabited</p>
        <p>Deliver colonization supplies to the space harbor to found a settlement.</p>
        ${supplies}
        <button type="button" class="action primary wide" data-action="prepare-colony">Prepare colonization run</button>
        ${this.context.ui.view === 'space' ? `<button type="button" class="action wide" data-action="enter-surface" data-planet="${planet.id}">Survey surface</button>` : ''}
        <p class="hint">Sets the freighter's route to Aster → ${escapeHtml(location.name)} with a colony kit, water and rations.</p>
      `;
    }
    return `
      <p class="subtitle">${escapeHtml(location.subtitle)}</p>
      <div class="kv">${this.img('icon-population', 1)}<span>Residents</span><b><span data-bind="pop:${planet.id}"></span> / <span data-bind="cap:${planet.id}"></span></b></div>
      <div class="kv">${this.img('icon-credits', 1)}<span>Taxes</span><b class="pos"><span data-bind="tax:${planet.id}"></span>/mo</b></div>
      <div class="kv">${this.img('icon-harbor', 1)}<span>Space harbor</span><b>${docked ? `${escapeHtml(ship.name)} docked` : 'No ship docked'}</b></div>
      <div class="button-row">
        ${this.context.ui.view === 'space' ? `<button type="button" class="action primary" data-action="enter-surface" data-planet="${planet.id}">Enter surface</button>` : ''}
        <button type="button" class="action" data-action="add-stop" data-location="${planet.id}">Add to route</button>
        <button type="button" class="action" data-action="drawer" data-drawer="needs">Needs</button>
      </div>
    `;
  }

  private renderExchangeInspector(): string {
    const rows = GOOD_LIST.map((good) => `
      <tr data-tip="good:${good.id}"><th>${this.goodIcon(good.id, 1)} ${good.name}</th><td class="neg">${EXCHANGE_PRICES[good.id].buy}</td><td class="pos">${EXCHANGE_PRICES[good.id].sell}</td></tr>`).join('');
    return `
      <p class="subtitle">${escapeHtml(LOCATIONS.exchange.subtitle)}</p>
      <table class="ledger prices"><thead><tr><th>Good</th><th>You buy</th><th>You sell</th></tr></thead><tbody>${rows}</tbody></table>
      <button type="button" class="action wide" data-action="add-stop" data-location="exchange">Add Exchange to route</button>
    `;
  }

  private renderShipInspector(): string {
    const ship = this.context.state.ship;
    const cargo = ship.cargoSlots.map((slot, index) => `
      <div class="kv">${slot.good ? this.goodIcon(slot.good, 1) : '<i class="empty-slot small"></i>'}<span>${slot.good ? GOODS[slot.good].name : 'Empty hold'}</span><b><span data-bind="cargo:${index}"></span>/${CARGO_SLOT_CAPACITY}</b></div>`).join('');
    return `
      <div class="ship-header">${this.img('ship', 2)}<div><small data-bind="shipStatus"></small></div></div>
      ${cargo}
      <div class="kv"><span>Route</span><b>${ship.route.map((stop) => escapeHtml(locationName(stop.location))).join(' → ')}</b></div>
      <button type="button" class="action primary wide" data-action="drawer" data-drawer="fleet">Edit cargo & route</button>
    `;
  }

  private renderMenu(): string {
    if (!this.context.ui.menuOpen) return '';
    return `
      <div class="modal window">
        <header class="window-title"><span>Orbital Frontier</span><button type="button" class="close" data-action="menu" aria-label="Close">×</button></header>
        <div class="window-body">
          <p>An endless frontier settlement. Grow your colonies, keep residents supplied, and run freight across the Helios system.</p>
          <h4 class="section">Controls</h4>
          <dl class="controls">
            <dt>Drag / WASD</dt><dd>Pan the camera</dd>
            <dt>Mouse wheel</dt><dd>Zoom · scroll into a planet to reach its surface</dd>
            <dt>Right click</dt><dd>Cancel tool / deselect</dd>
            <dt>Space</dt><dd>Pause / resume</dd>
            <dt>1 – 4</dt><dd>Speed ½× · 1× · 2× · 3×</dd>
            <dt>M</dt><dd>Fly to the surface / back to the system</dd>
            <dt>F</dt><dd>Freighter route editor</dd>
            <dt>Esc</dt><dd>Cancel tool / close panels</dd>
            <dt>Delete</dt><dd>Demolish selected building</dd>
          </dl>
          <div class="button-row">
            <button type="button" class="action primary" data-action="menu">Resume</button>
            <button type="button" class="action danger" data-action="restart">Restart colony</button>
          </div>
        </div>
      </div>
    `;
  }

  /* ------------------------------------------------------------------ */
  /* Tooltips & toasts                                                   */
  /* ------------------------------------------------------------------ */

  private tooltipContent(name: string): string {
    const state = this.context.state;
    const [kind, id] = name.split(':');
    const planetId = this.context.ui.focusPlanet;
    switch (kind) {
      case 'credits':
        return `<b>Treasury</b><p>Shared by all colonies. Taxes and exchange sales add credits; upkeep, construction and purchases spend them.</p>`;
      case 'balance':
        return `<b>Monthly balance</b>
          <div class="kv"><span>Taxes</span><b class="pos">${signed(perMonth(state.lastDay.taxes))}</b></div>
          <div class="kv"><span>Upkeep</span><b class="neg">${signed(-perMonth(state.lastDay.upkeep))}</b></div>
          <p>Projected from the last day. Trade income is not included.</p>`;
      case 'population':
        return `<b>Population</b><p>Residents across all settlements.</p>`;
      case 'colonies':
        return `<b>Colonies</b><p>Settled planets in the Helios system.</p>`;
      case 'colony':
        return `<b>Colonization</b><p>Loads ${COLONY_REQUIREMENTS.colonyKit} colony kit, ${COLONY_REQUIREMENTS.water} water and ${COLONY_REQUIREMENTS.rations} rations on Aster and delivers them to Vesper.</p>`;
      case 'flag':
        return id === 'ore'
          ? '<b>Ore deposits</b><p>Tiles where an ore extractor can be built.</p>'
          : id === 'water'
            ? '<b>Aquifers</b><p>Tiles where an aquifer rig can be built.</p>'
            : '<b>Fertile ground</b><p>Agri-domes need at least 4 fertile tiles in their footprint.</p>';
      case 'good': {
        if (!isGood(id)) return '';
        const good = GOODS[id];
        const planet = state.planets[planetId];
        const flow = getPlanetFlowPerDay(planet)[id];
        return `<b>${good.name}</b><span class="tag ${good.category}">${good.category}</span>
          <div class="kv"><span>${escapeHtml(planet.name)} stock</span><b>${quantity(planet.inventory[id])}</b></div>
          <div class="kv"><span>Net flow</span><b class="${flow >= 0 ? 'pos' : 'neg'}">${signed(perMonth(flow), 1)}/mo</b></div>
          <div class="kv"><span>Exchange buy / sell</span><b>${EXCHANGE_PRICES[id].buy} / ${EXCHANGE_PRICES[id].sell}</b></div>
          ${good.demandPerResident ? `<div class="kv"><span>Resident demand</span><b>${quantity(perMonth(good.demandPerResident))}/mo each</b></div>` : ''}`;
      }
      case 'build': {
        const definition = BUILDINGS[id as BuildingId];
        if (!definition) return '';
        const recipe = definition.recipe;
        const requirement = definition.requiredResource
          ? definition.requiredResource === 'fertile' ? `${definition.requiredResourceTiles} fertile tiles` : definition.requiredResource === 'ore' ? 'Ore deposit' : 'Aquifer'
          : 'Any buildable land';
        return `<b>${definition.name}</b><p>${escapeHtml(definition.description)}</p>
          <div class="kv"><span>Cost</span><b>${definition.cost} cr ${Object.entries(definition.materials).map(([good, amount]) => `+ ${amount} ${GOODS[good as GoodId].name.toLowerCase()}`).join(' ')}</b></div>
          <div class="kv"><span>Upkeep</span><b class="neg">${signed(-perMonth(definition.upkeep))}/mo</b></div>
          <div class="kv"><span>Footprint</span><b>${definition.size}×${definition.size} · ${requirement}</b></div>
          <div class="kv"><span>Build time</span><b>${days(definition.buildTicks, TICKS_PER_DAY)}</b></div>
          ${definition.housingCapacity ? `<div class="kv"><span>Housing</span><b>${definition.housingCapacity} residents</b></div>` : ''}
          ${recipe ? `<div class="recipe">${this.amounts(recipe.inputs)}<span class="arrow">▶</span>${this.amounts(recipe.outputs)}<small>per ${days(recipe.cycleTicks, TICKS_PER_DAY)}</small></div>` : ''}`;
      }
      case 'module': {
        const module = MODULES[id as ModuleId];
        if (!module) return '';
        return `<b>${module.name}</b><p>${escapeHtml(module.description)}</p>
          <div class="kv"><span>Cost</span><b>${module.cost} cr</b></div>
          <div class="kv"><span>Upkeep</span><b class="neg">${signed(-perMonth(module.upkeep))}/mo</b></div>`;
      }
      default:
        return '';
    }
  }

  private handleHover(event: MouseEvent): void {
    const target = event.target instanceof Element ? event.target.closest<HTMLElement>('[data-tip]') : null;
    if (!target?.dataset.tip) return;
    this.tooltipName = target.dataset.tip;
    this.tooltip.innerHTML = this.tooltipContent(this.tooltipName);
    this.tooltip.hidden = this.tooltip.innerHTML === '';
    this.positionTooltip(event);
  }

  private positionTooltip(event: MouseEvent): void {
    if (this.tooltip.hidden) return;
    const margin = 16;
    const rect = this.tooltip.getBoundingClientRect();
    let x = event.clientX + margin;
    let y = event.clientY + margin;
    if (x + rect.width > window.innerWidth - 8) x = event.clientX - rect.width - margin;
    if (y + rect.height > window.innerHeight - 8) y = event.clientY - rect.height - margin;
    this.tooltip.style.transform = `translate(${Math.max(8, x)}px, ${Math.max(8, y)}px)`;
  }

  private hideTooltip(): void {
    this.tooltipName = null;
    this.tooltip.hidden = true;
  }

  private showToast(message: string, kind: 'info' | 'error' | 'success'): void {
    const toast = document.createElement('div');
    toast.className = `toast ${kind}`;
    toast.textContent = message;
    this.toasts.prepend(toast);
    while (this.toasts.children.length > 4) this.toasts.lastElementChild?.remove();
    window.setTimeout(() => toast.classList.add('leaving'), 3600);
    window.setTimeout(() => toast.remove(), 4000);
  }

  private announceEvents(): void {
    const state = this.context.state;
    for (const event of state.events) {
      if (event.id <= this.lastEventId) continue;
      if (event.kind === 'colonization') this.showToast(event.message, 'success');
      else if (event.kind === 'construction' && event.message.includes('completed')) this.showToast(event.message, 'info');
    }
    this.lastEventId = state.nextEventId - 1;
    if (this.context.ui.drawer === 'log') this.context.ui.seenEventId = this.lastEventId;
  }

  /* ------------------------------------------------------------------ */
  /* Input                                                               */
  /* ------------------------------------------------------------------ */

  private handleClick(event: MouseEvent): void {
    if (!(event.target instanceof Element)) return;
    if (event.target.id === 'minimap') {
      this.minimapClick(event);
      return;
    }
    const control = event.target.closest<HTMLElement>('[data-action]');
    if (!control || control instanceof HTMLSelectElement || control instanceof HTMLInputElement) return;
    if (control instanceof HTMLButtonElement && control.disabled) return;
    // Keep keyboard shortcuts (Space = pause) from re-activating the last clicked button.
    if (control instanceof HTMLButtonElement) control.blur();
    const context = this.context;
    const simulation = context.simulation;
    const data = control.dataset;
    switch (data.action) {
      case 'speed': {
        const speed = SIMULATION_SPEEDS.find((value) => value === Number(data.speed));
        if (speed !== undefined) context.setSpeed(speed);
        break;
      }
      case 'menu':
        context.ui.menuOpen = !context.ui.menuOpen;
        context.changed();
        break;
      case 'restart':
        if (window.confirm('Restart the colony? All progress will be lost.')) window.location.reload();
        break;
      case 'drawer':
        if (data.drawer === 'fleet' || data.drawer === 'needs' || data.drawer === 'economy' || data.drawer === 'log') {
          if (context.ui.drawer !== data.drawer) context.toggleDrawer(data.drawer);
        }
        break;
      case 'close-drawer':
        context.ui.drawer = null;
        context.changed();
        break;
      case 'toggle-view':
        if (context.ui.view === 'space') context.enterSurface(context.ui.focusPlanet);
        else context.showSpace();
        break;
      case 'view-space':
        context.showSpace();
        break;
      case 'enter-surface':
        if (isPlanet(data.planet)) context.enterSurface(data.planet);
        break;
      case 'select-location':
        if (isLocation(data.location)) {
          if (context.ui.view === 'space') context.focusLocation(data.location);
          else context.select({ kind: 'location', id: data.location });
        }
        break;
      case 'select-ship':
        context.select({ kind: 'ship' });
        break;
      case 'focus-planet':
        if (isPlanet(data.planet)) {
          context.ui.focusPlanet = data.planet;
          context.changed();
        }
        break;
      case 'deselect':
        context.select(null);
        break;
      case 'place':
        if (data.building && Object.hasOwn(BUILDINGS, data.building)) context.startPlacing(data.building as BuildingId);
        break;
      case 'demolish-tool':
        context.toggleDemolish();
        break;
      case 'demolish':
        if (data.building) context.demolish(data.building);
        break;
      case 'install-module': {
        const selection = context.ui.selection;
        const moduleId = data.module as ModuleId;
        if (selection?.kind === 'building' && Object.hasOwn(MODULES, moduleId)) {
          context.command(() => simulation.installModule(selection.planet, selection.id, moduleId));
        }
        break;
      }
      case 'prepare-colony':
        if (context.command(() => simulation.prepareColonizationRoute('vesper'))) {
          context.toast('Colonization run prepared: Aster → Vesper.', 'success');
          if (context.ui.drawer !== 'fleet') context.toggleDrawer('fleet');
        }
        break;
      case 'add-stop':
        if (isLocation(data.location)) {
          const location = data.location;
          context.command(() => simulation.addRouteStop(location));
          if (context.ui.drawer !== 'fleet') context.toggleDrawer('fleet');
        }
        break;
      case 'remove-stop':
        context.command(() => simulation.removeRouteStop(Number(data.stop)));
        break;
      case 'move-stop': {
        const direction = Number(data.direction);
        if (direction === 1 || direction === -1) context.command(() => simulation.moveRouteStop(Number(data.stop), direction));
        break;
      }
      case 'order-action': {
        const stop = Number(data.stop);
        const slot = Number(data.slot);
        const value = data.value as StopAction;
        const amount = context.state.ship.route[stop]?.orders[slot]?.amount ?? 10;
        context.command(() => simulation.setStopOrder(stop, slot, value, amount));
        break;
      }
      default:
        break;
    }
  }

  private handleChange(event: Event): void {
    const target = event.target;
    if (!(target instanceof HTMLInputElement || target instanceof HTMLSelectElement)) return;
    const context = this.context;
    const simulation = context.simulation;
    const data = target.dataset;
    switch (data.action) {
      case 'slot-good': {
        const good = target.value === '' ? null : isGood(target.value) ? target.value : undefined;
        if (good !== undefined) context.command(() => simulation.setShipSlotGood(Number(data.slot), good));
        break;
      }
      case 'stop-location':
        if (isLocation(target.value)) {
          const location = target.value;
          context.command(() => simulation.setRouteStopLocation(Number(data.stop), location));
        }
        break;
      case 'order-amount': {
        const stop = Number(data.stop);
        const slot = Number(data.slot);
        const order = context.state.ship.route[stop]?.orders[slot];
        const amount = Math.max(1, Math.min(CARGO_SLOT_CAPACITY, Math.round(Number(target.value) || 1)));
        if (order) context.command(() => simulation.setStopOrder(stop, slot, order.action, amount));
        break;
      }
      case 'consumption':
        if (target instanceof HTMLInputElement && isGood(data.good)) {
          const good = data.good;
          context.command(() => simulation.setConsumptionAllowed(context.ui.focusPlanet, good, target.checked));
        }
        break;
      default:
        break;
    }
  }
}
