import fs from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';
import zlib from 'node:zlib';

const brotliCompressAsync = promisify(zlib.brotliCompress);
const gzipAsync = promisify(zlib.gzip);

export const PRECOMPRESS_EXTENSIONS = new Set(['.js', '.css', '.svg', '.json', '.txt']);

async function collectFiles(dir) {
  let entries;
  try {
    entries = await fs.readdir(dir, { withFileTypes: true });
  } catch (error) {
    if (error && error.code === 'ENOENT') {
      return [];
    }
    throw error;
  }

  const files = [];
  for (const entry of entries) {
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      files.push(...(await collectFiles(fullPath)));
    } else if (entry.isFile()) {
      files.push(fullPath);
    }
  }
  return files;
}

/**
 * Generates .br (Brotli quality 11) and .gz (Gzip level 9) sidecar files
 * for compressible text assets strictly above `threshold` bytes under assetsDir,
 * emitting each sidecar only when it is strictly smaller than the raw asset.
 */
export async function precompressAssetsDir(assetsDir, { threshold = 1024 } = {}) {
  const allFiles = await collectFiles(assetsDir);
  const targets = allFiles.filter((filePath) =>
    PRECOMPRESS_EXTENSIONS.has(path.extname(filePath).toLowerCase())
  );

  const results = [];
  await Promise.all(
    targets.map(async (filePath) => {
      const raw = await fs.readFile(filePath);
      if (raw.length <= threshold) {
        return;
      }

      const [brBuffer, gzBuffer] = await Promise.all([
        brotliCompressAsync(raw, {
          params: {
            [zlib.constants.BROTLI_PARAM_QUALITY]: 11,
            [zlib.constants.BROTLI_PARAM_MODE]: zlib.constants.BROTLI_MODE_TEXT,
            [zlib.constants.BROTLI_PARAM_SIZE_HINT]: raw.length,
          },
        }),
        gzipAsync(raw, { level: 9 }),
      ]);

      const writes = [];
      const emitBr = brBuffer.length < raw.length;
      const emitGz = gzBuffer.length < raw.length;

      if (emitBr) {
        writes.push(fs.writeFile(`${filePath}.br`, brBuffer));
      }
      if (emitGz) {
        writes.push(fs.writeFile(`${filePath}.gz`, gzBuffer));
      }

      await Promise.all(writes);

      if (emitBr || emitGz) {
        results.push({
          filePath,
          rawBytes: raw.length,
          brBytes: emitBr ? brBuffer.length : null,
          gzBytes: emitGz ? gzBuffer.length : null,
        });
      }
    })
  );

  return results;
}

/**
 * Vite plugin that generates .br and .gz sidecar files for text assets in dist/assets/.
 * @returns {import('vite').Plugin}
 */
export function vitePrecompressPlugin() {
  let resolvedOutDir = 'dist';
  let resolvedRoot = process.cwd();

  return {
    name: 'declarative-precompress-assets',
    apply: 'build',
    configResolved(config) {
      resolvedRoot = config.root || process.cwd();
      resolvedOutDir = config.build?.outDir || 'dist';
    },
    async closeBundle() {
      const outDirAbs = path.resolve(resolvedRoot, resolvedOutDir);
      const assetsDir = path.join(outDirAbs, 'assets');
      await precompressAssetsDir(assetsDir);
    },
  };
}
