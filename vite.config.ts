import { resolve } from 'node:path';
import { defineConfig } from 'vite';
import { outputWillBeEmptied, pruneCopiedAuthoringLeftovers, writeOfflinePrecache } from './scripts/offline-assets.mjs';
import { RELEASES_IN_GAME, buildInfo } from './scripts/releases.mjs';

// The version this build is (its commit and that commit's day) and the
// latest release notes (scripts/releases.mjs).
const { builtAt, ...build } = buildInfo({ root: __dirname });
const inGame = { ...build, releases: build.releases.slice(0, RELEASES_IN_GAME) };
let pruneBuild: { projectRoot: string; publicDir: string; outDir: string; emptiesOutput: boolean } | undefined;

export default defineConfig({
  // Relative base keeps the build deployable anywhere (itch.io, subpaths, Capacitor).
  base: './',
  // The game knows its own version, even offline (src/three/gameVersion.ts).
  // Only the commit and its day go in, so a rebuilt commit is the same game.
  define: { __UPLANDIN_BUILD__: JSON.stringify(inGame) },
  plugins: [{
    // What production is running, for anyone to check, and what an update brings.
    // Never cached: the worker passes it through and _headers revalidates it.
    name: 'game-version',
    apply: 'build',
    generateBundle() {
      const { version, commit, releases } = inGame;
      const published = { label: `Version ${version} · ${commit}`, version, commit, builtAt, releases };
      this.emitFile({ type: 'asset', fileName: 'version.json', source: `${JSON.stringify(published, null, 2)}\n` });
    },
  }, {
    name: 'prune-authoring-leftovers',
    apply: 'build',
    configResolved(config) {
      const projectRoot = resolve(config.root);
      const outDir = resolve(projectRoot, config.build.outDir);
      pruneBuild = {
        projectRoot,
        publicDir: config.publicDir ? resolve(config.publicDir) : '',
        outDir,
        emptiesOutput: outputWillBeEmptied({ emptyOutDir: config.build.emptyOutDir, root: projectRoot, outDir }),
      };
    },
    writeBundle(options) {
      if (!pruneBuild?.publicDir) return;
      pruneCopiedAuthoringLeftovers({
        ...pruneBuild,
        directory: resolve(options.dir ?? pruneBuild.outDir),
      });
    },
  }, {
    name: 'offline-hunt-assets',
    apply: 'build',
    writeBundle(options, bundle) {
      writeOfflinePrecache({
        root: __dirname,
        directory: resolve(options.dir ?? 'dist'),
        bundleFiles: Object.keys(bundle),
      });
    },
  }],
  build: {
    rollupOptions: {
      input: {
        main: resolve(__dirname, 'index.html'),
        home: resolve(__dirname, 'home3d.html'),
        // classic.html (the retired 2D hunt) stays in the repo but is no longer built.
        three: resolve(__dirname, 'index3d.html'),
        preparation: resolve(__dirname, 'prepare3d.html'),
        training: resolve(__dirname, 'training3d.html'),
        shotguns: resolve(__dirname, 'shotguns3d.html'),
        poc: resolve(__dirname, 'frame-poc.html'),
      },
    },
  },
});
