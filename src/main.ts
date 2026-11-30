import './style.css';

async function boot(): Promise<void> {
  const canvas = document.querySelector<HTMLCanvasElement>('#scene');
  const hudRoot = document.querySelector<HTMLElement>('#hud');
  const bootEl = document.querySelector<HTMLElement>('#boot');
  if (!canvas || !hudRoot || !bootEl) {
    throw new Error('Missing #scene, #hud or #boot in index.html');
  }

  // Keep the shell light: Three.js and Rapier are only needed once the arcade
  // is ready, so load them behind the first paint.
  const [{ App }, { Simulation }, { default: RAPIER }, { SaveStore }] = await Promise.all([
    import('./app/App'),
    import('./sim/Simulation'),
    import('@dimforge/rapier3d-compat'),
    import('./save/SaveStore'),
  ]);

  await RAPIER.init();

  // Load and validate the profile before building the sim, so a bad save can
  // never block boot and the restored wallet is in place for the setup pass.
  const saves = new SaveStore();
  const loaded = saves.load();
  const sim = new Simulation({
    profile: loaded.profile,
    mode: loaded.profile.mode.selected,
  });
  const app = new App(canvas, sim, hudRoot, saves, loaded);
  app.start();

  bootEl.classList.add('boot--hidden');
  window.setTimeout(() => bootEl.remove(), 300);

  import.meta.hot?.dispose(() => {
    app.dispose();
    sim.dispose();
    saves.dispose();
  });
}

boot().catch((error: unknown) => {
  const bootEl = document.querySelector<HTMLElement>('#boot');
  const message = error instanceof Error ? error.message : String(error);
  if (bootEl) {
    bootEl.classList.add('boot--error');
    bootEl.textContent = `Failed to start: ${message}`;
  }
  console.error(error);
});
