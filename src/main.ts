import Phaser from 'phaser';
import '@fontsource/pixelify-sans/400.css';
import '@fontsource/pixelify-sans/600.css';
import '@fontsource/silkscreen/400.css';
import './styles.css';
import { ArtLibrary } from './art/library';
import { BackgroundScene } from './game/BackgroundScene';
import { GameContext } from './game/GameContext';
import { InputRouter } from './game/InputRouter';
import { SpaceScene } from './game/SpaceScene';
import { SurfaceScene } from './game/SurfaceScene';
import { Simulation } from './simulation/Simulation';
import { SimulationClock, type SimulationSpeed } from './simulation/SimulationClock';
import { Hud } from './ui/Hud';

const PAN_KEYS = new Set(['w', 'a', 's', 'd', 'arrowup', 'arrowdown', 'arrowleft', 'arrowright']);

function isTyping(target: EventTarget | null): boolean {
  return target instanceof HTMLInputElement || target instanceof HTMLSelectElement || target instanceof HTMLTextAreaElement;
}

async function boot(): Promise<void> {
  await Promise.all([
    document.fonts.load('8px Silkscreen'),
    document.fonts.load('16px "Pixelify Sans"'),
  ]).catch(() => undefined);
  // Let the loading screen paint before the (synchronous) art bake.
  await new Promise((resolve) => requestAnimationFrame(() => setTimeout(resolve, 0)));

  const art = new ArtLibrary();
  document.querySelector<HTMLLinkElement>('link[rel="icon"]')?.setAttribute('href', art.url('emblem'));
  const context = new GameContext(new Simulation(), new SimulationClock(), art);
  const background = new BackgroundScene(context);
  const space = new SpaceScene(context);
  const surface = new SurfaceScene(context);

  const game = new Phaser.Game({
    type: Phaser.AUTO,
    parent: 'game-root',
    backgroundColor: '#05070d',
    // Rendered back to front: starfield, system map, planet surface (fades in when zooming into a planet).
    scene: [background, space, surface],
    scale: { mode: Phaser.Scale.RESIZE, width: window.innerWidth, height: window.innerHeight },
    render: { antialias: false, pixelArt: true, roundPixels: true },
    // Input is handled by the InputRouter for the shared camera.
    input: { keyboard: false, mouse: false, touch: false, gamepad: false },
  });

  const hud = new Hud(context);
  new InputRouter(game.canvas, context, {
    space: (x, y) => space.handleClick(x, y),
    surface: (x, y) => surface.handleClick(x, y),
  });

  // Fixed-step simulation and the shared camera advance before the scenes
  // update, so interpolation `alpha` and the view are current for this frame.
  game.events.on(Phaser.Core.Events.PRE_STEP, (_time: number, delta: number) => {
    context.clock.advance(delta, () => context.simulation.tick());
    context.view.viewport = { width: game.scale.width, height: game.scale.height };
    context.view.update(delta);
  });
  game.events.on(Phaser.Core.Events.POST_STEP, () => hud.frame());

  const speedKeys: Record<string, SimulationSpeed> = { '1': 0.5, '2': 1, '3': 2, '4': 3 };
  window.addEventListener('keydown', (event) => {
    if (isTyping(event.target)) return;
    const key = event.key.toLowerCase();
    if (PAN_KEYS.has(key)) {
      context.view.heldKeys.add(key);
      if (key.startsWith('arrow')) event.preventDefault();
      return;
    }
    if (event.key === ' ') {
      event.preventDefault();
      context.togglePause();
    } else if (speedKeys[event.key] !== undefined) {
      context.setSpeed(speedKeys[event.key]);
    } else if (event.key === 'Escape') {
      if (context.ui.menuOpen) context.ui.menuOpen = false;
      else if (context.ui.placing || context.ui.demolishing) context.cancelTools();
      else if (context.ui.drawer) context.ui.drawer = null;
      else context.ui.selection = null;
      context.changed();
    } else if (key === 'm') {
      if (context.ui.view === 'space') context.enterSurface(context.ui.focusPlanet);
      else context.showSpace();
    } else if (key === 'f') {
      context.toggleDrawer('fleet');
    } else if (event.key === 'Delete') {
      const selection = context.ui.selection;
      if (selection?.kind === 'building') context.demolish(selection.id);
    }
  });
  window.addEventListener('keyup', (event) => context.view.heldKeys.delete(event.key.toLowerCase()));
  window.addEventListener('blur', () => context.view.heldKeys.clear());

  document.querySelector('#loading')?.remove();
}

void boot();
