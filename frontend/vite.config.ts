import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import fs from 'fs';
import path from 'path';

const configDir = import.meta.dirname;
const rootImagesDir = path.resolve(configDir, '../images');

const MIME_TYPES: Record<string, string> = {
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.ico': 'image/x-icon',
  '.webp': 'image/webp',
  '.wasm': 'application/wasm',
  '.js': 'application/javascript; charset=utf-8'
};

const WASM_ASSET_MAP: Record<string, string> = {
  'libredwg-web.wasm': path.resolve(configDir, 'node_modules/@mlightcad/libredwg-web/wasm/libredwg-web.wasm'),
  'occt-import-js.wasm': path.resolve(configDir, 'node_modules/occt-import-js/dist/occt-import-js.wasm'),
  'occt-import-js.js': path.resolve(configDir, 'node_modules/occt-import-js/dist/occt-import-js.js')
};

function serveWasmAssetsPlugin(): Plugin {
  return {
    name: 'serve-wasm-assets',
    configureServer(server) {
      server.middlewares.use('/wasm', (req, res, next) => {
        const cleanUrl = (req.url || '/').split('?')[0].replace(/^\/+/, '');
        const srcPath = WASM_ASSET_MAP[cleanUrl];
        if (srcPath && fs.existsSync(srcPath)) {
          const ext = path.extname(srcPath).toLowerCase();
          res.setHeader('Content-Type', MIME_TYPES[ext] || 'application/octet-stream');
          fs.createReadStream(srcPath).pipe(res);
          return;
        }
        next();
      });
    },
    writeBundle(options) {
      const outDir = options.dir ? path.resolve(options.dir) : path.resolve(configDir, 'dist');
      const targetWasm = path.join(outDir, 'wasm');
      fs.mkdirSync(targetWasm, { recursive: true });
      for (const [filename, srcPath] of Object.entries(WASM_ASSET_MAP)) {
        if (fs.existsSync(srcPath)) {
          fs.copyFileSync(srcPath, path.join(targetWasm, filename));
        }
      }
    }
  };
}

function serveRootImagesPlugin(): Plugin {
  return {
    name: 'serve-root-images',
    configureServer(server) {
      server.middlewares.use('/images', (req, res, next) => {
        const cleanUrl = (req.url || '/').split('?')[0];
        const safeRel = path.normalize(cleanUrl).replace(/^(\.\.[\\/])+/, '');
        const filePath = path.join(rootImagesDir, safeRel);
        if (fs.existsSync(filePath) && fs.statSync(filePath).isFile()) {
          const ext = path.extname(filePath).toLowerCase();
          res.setHeader('Content-Type', MIME_TYPES[ext] || 'application/octet-stream');
          fs.createReadStream(filePath).pipe(res);
          return;
        }
        next();
      });
    },
    writeBundle(options) {
      const outDir = options.dir ? path.resolve(options.dir) : path.resolve(configDir, 'dist');
      const targetImages = path.join(outDir, 'images');
      if (fs.existsSync(rootImagesDir)) {
        fs.mkdirSync(targetImages, { recursive: true });
        for (const file of fs.readdirSync(rootImagesDir)) {
          const src = path.join(rootImagesDir, file);
          const dst = path.join(targetImages, file);
          if (fs.statSync(src).isFile()) {
            fs.copyFileSync(src, dst);
          }
        }
      }
    }
  };
}

// https://vite.dev/config/
export default defineConfig({
  plugins: [
    react(),
    tailwindcss(),
    serveRootImagesPlugin(),
    serveWasmAssetsPlugin()
  ],
  worker: {
    format: 'es'
  },
  server: {
    port: 5173
  }
});
