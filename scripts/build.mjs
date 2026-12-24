import { spawnSync } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { prerenderSite } from './prerender.mjs';
import { buildServiceWorker } from './build-sw.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');
const DIST_DIR = path.join(ROOT_DIR, 'dist');
const SSR_DIR = path.join(ROOT_DIR, 'dist-ssr');
const VITE_BIN = path.join(ROOT_DIR, 'node_modules', 'vite', 'bin', 'vite.js');

function runVite(args) {
  const result = spawnSync(process.execPath, [VITE_BIN, ...args], {
    cwd: ROOT_DIR,
    stdio: 'inherit',
  });
  if (result.status !== 0) {
    throw new Error(`Vite failed for args: ${args.join(' ')} (exit ${result.status})`);
  }
}

async function main() {
  // 1. Client bundle -> dist/
  runVite(['build']);

  try {
    // 2. SSR bundle -> dist-ssr/entry-server.js
    runVite(['build', '--ssr', 'entry-server.tsx', '--outDir', 'dist-ssr']);

    // 3. Prerender all static routes + 404.html + sitemap.xml + llms.txt + llms-full.txt into dist/
    const { writtenFiles } = await prerenderSite({
      distDir: DIST_DIR,
      ssrEntryPath: path.join(SSR_DIR, 'entry-server.js'),
    });
    console.log(`Prerendered ${writtenFiles.length} HTML files, sitemap.xml, llms.txt, and llms-full.txt`);
  } finally {
    await Promise.all([
      fs.rm(SSR_DIR, { recursive: true, force: true }),
      fs.rm(path.join(DIST_DIR, '.vite'), { recursive: true, force: true }),
    ]);
  }

  // 4. Generate sw.js last so it hashes and precaches all prerendered route HTMLs
  const swResult = await buildServiceWorker(DIST_DIR);
  console.log(`Generated sw.js (${swResult.cacheName}, ${swResult.precacheUrls.length} precached URLs)`);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
