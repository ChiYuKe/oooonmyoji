import { defineConfig } from 'vite';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { expandTemplate } = require('./scripts/renderer-templates.cjs') as {
  expandTemplate: (html: string, root: string) => string;
};

function rendererTemplates(root: string) {
  return {
    name: 'renderer-business-templates',
    transformIndexHtml(html: string) {
      return expandTemplate(html, root);
    },
  };
}

export default defineConfig({
  root: path.resolve(import.meta.dirname, 'src/renderer'),
  plugins: [
    rendererTemplates(path.resolve(import.meta.dirname, 'src/renderer')),
    {
      name: 'studio-release-files',
      apply: 'build',
      enforce: 'post',
      // Vite's module manifest does not include every emitted worker asset.
      generateBundle: {
        order: 'post',
        handler(_options, bundle) {
          this.emitFile({
            type: 'asset',
            fileName: '.vite/release.json',
            source: JSON.stringify(Object.keys(bundle).sort()),
          });
        },
      },
    },
  ],
  publicDir: path.resolve(import.meta.dirname, 'public'),
  base: './',
  server: {
    host: '127.0.0.1',
    port: 5173,
    strictPort: true,
  },
  build: {
    outDir: path.resolve(import.meta.dirname, 'dist/renderer'),
    emptyOutDir: true,
    manifest: true,
    rollupOptions: {
      // Shared icons must not pull the main window bootstrap into the lazy editor.
      output: {
        codeSplitting: { groups: [{ name: 'studio-icons', test: /node_modules[\\/]lucide[\\/]/ }] },
      },
      input: {
        index: path.resolve(import.meta.dirname, 'src/renderer/index.html'),
        popout: path.resolve(import.meta.dirname, 'src/renderer/popout.html'),
        'vision-test': path.resolve(import.meta.dirname, 'src/renderer/vision-test.html'),
        'live-view': path.resolve(import.meta.dirname, 'src/renderer/live-view.html'),
        'ui-showcase': path.resolve(import.meta.dirname, 'src/renderer/ui-showcase.html'),
        setup: path.resolve(import.meta.dirname, 'src/renderer/setup.html'),
      },
    },
  },
});
