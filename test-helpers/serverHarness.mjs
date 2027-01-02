import { spawn } from 'node:child_process';
import { once } from 'node:events';
import fs from 'node:fs/promises';
import http from 'node:http';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');

export const DEFAULT_SERVER_STARTUP_TIMEOUT_MS = 10_000;

export async function fileExists(targetPath) {
  try {
    await fs.access(targetPath);
    return true;
  } catch {
    return false;
  }
}

export async function findAvailablePort() {
  const listener = net.createServer();
  listener.listen(0, '127.0.0.1');
  await once(listener, 'listening');
  const { port } = listener.address();
  await new Promise((resolve, reject) => listener.close((error) => (error ? reject(error) : resolve())));
  return port;
}

export function requestHttp(port, pathnameOrOptions, headers = {}, method = 'GET') {
  const isOptionsObject = pathnameOrOptions !== null && typeof pathnameOrOptions === 'object';
  const pathname = isOptionsObject ? pathnameOrOptions.pathname : pathnameOrOptions;
  const reqMethod = isOptionsObject ? (pathnameOrOptions.method ?? 'GET') : method;
  const rawHeaders = (isOptionsObject ? pathnameOrOptions.headers : headers) ?? {};
  const body = isOptionsObject ? (pathnameOrOptions.body ?? null) : null;

  return new Promise((resolve, reject) => {
    const requestHeaders = { ...rawHeaders };
    const hasContentLength = Object.keys(requestHeaders).some(
      (key) => key.toLowerCase() === 'content-length'
    );
    if (body !== null && body !== undefined && !hasContentLength) {
      requestHeaders['Content-Length'] = Buffer.byteLength(body);
    }

    const req = http.request(
      { host: '127.0.0.1', port, path: pathname, method: reqMethod, headers: requestHeaders },
      (res) => {
        const chunks = [];
        res.on('data', (chunk) => chunks.push(chunk));
        res.on('error', reject);
        res.on('end', () => {
          const buffer = Buffer.concat(chunks);
          resolve({
            statusCode: res.statusCode,
            headers: res.headers,
            buffer,
            body: buffer.toString('utf8'),
          });
        });
      }
    );
    req.on('error', reject);
    if (body !== null && body !== undefined) {
      req.write(body);
    }
    req.end();
  });
}

export async function startMockServer(options = {}) {
  const {
    timeoutMs = DEFAULT_SERVER_STARTUP_TIMEOUT_MS,
    env = {},
    cwd = ROOT_DIR,
    port: requestedPort,
  } = options;
  const port =
    requestedPort ?? (env.PORT !== undefined ? Number(env.PORT) : await findAvailablePort());
  const child = spawn(process.execPath, ['server.js'], {
    cwd,
    env: {
      ...process.env,
      NODE_ENV: 'development',
      DEV_USE_MOCK_TRANSLATIONS: 'true',
      DEV_BYPASS_CHALLENGE: 'true',
      ...env,
      PORT: String(port),
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let output = '';
  child.stdout.on('data', (chunk) => { output += chunk; });
  child.stderr.on('data', (chunk) => { output += chunk; });

  await new Promise((resolve, reject) => {
    const cleanup = () => {
      clearTimeout(timeout);
      child.stdout.off('data', onStdout);
      child.off('exit', onExit);
      child.off('error', onError);
    };
    const onStdout = () => {
      if (output.includes(`Server listening on port ${port}`)) {
        cleanup();
        resolve();
      }
    };
    const onExit = (exitCode, signal) => {
      cleanup();
      reject(new Error(`mock server exited before accepting traffic (${exitCode ?? signal}): ${output}`));
    };
    const onError = (error) => {
      cleanup();
      reject(new Error(`mock server failed to spawn: ${error.message}`));
    };
    const timeout = setTimeout(() => {
      cleanup();
      if (child.exitCode === null && child.signalCode === null) {
        child.kill('SIGTERM');
      }
      reject(new Error(`mock server did not start within ${timeoutMs}ms: ${output}`));
    }, timeoutMs);

    child.stdout.on('data', onStdout);
    child.once('exit', onExit);
    child.once('error', onError);
  });

  return { child, port };
}

export async function stopServer(child) {
  if (!child || child.exitCode !== null || child.signalCode !== null) return;
  const stopped = once(child, 'exit');
  child.kill('SIGTERM');
  await stopped;
}
