import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');
const PUBLIC_DIR = path.join(ROOT_DIR, 'public');

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const MAX_OG_IMAGE_BYTES = 300 * 1024;

async function fileExists(targetPath) {
  try {
    await fs.access(targetPath);
    return true;
  } catch {
    return false;
  }
}

async function findBrowserExecutable() {
  const candidates = [
    process.env.CHROME_PATH,
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
    'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/usr/bin/google-chrome',
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
  ].filter(Boolean);

  for (const candidate of candidates) {
    if (await fileExists(candidate)) {
      return candidate;
    }
  }

  throw new Error(
    'No Chromium-based browser executable found. Set CHROME_PATH to Chrome or Edge.'
  );
}

function readPngMetadata(buffer) {
  if (buffer.length < 24) {
    throw new Error(`PNG file is too small (${buffer.length} bytes).`);
  }
  if (!buffer.subarray(0, 8).equals(PNG_SIGNATURE)) {
    throw new Error('File does not begin with a valid PNG signature.');
  }
  const chunkType = buffer.subarray(12, 16).toString('ascii');
  if (chunkType !== 'IHDR') {
    throw new Error(`Expected IHDR chunk first, found "${chunkType}".`);
  }
  return {
    width: buffer.readUInt32BE(16),
    height: buffer.readUInt32BE(20),
    bytes: buffer.length,
  };
}

function runCommand(executable, args, timeoutMs = 20_000) {
  return new Promise((resolve, reject) => {
    const child = spawn(executable, args, {
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
    });
    let stdout = '';
    let stderr = '';
    let settled = false;

    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      child.kill('SIGTERM');
      reject(new Error(`Browser process timed out after ${timeoutMs}ms.\n${stderr}`));
    }, timeoutMs);

    child.stdout.on('data', (chunk) => { stdout += chunk.toString(); });
    child.stderr.on('data', (chunk) => { stderr += chunk.toString(); });
    child.on('error', (error) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      reject(error);
    });
    child.on('close', (code) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (code === 0) {
        resolve({ stdout, stderr });
      } else {
        reject(new Error(`Browser exited with code ${code}.\n${stderr || stdout}`));
      }
    });
  });
}

async function captureViaCdp(browserPath, htmlPath, outPath, width, height, userDataDir) {
  const fileUrl = pathToFileURL(htmlPath).href;
  const child = spawn(
    browserPath,
    [
      '--headless=new',
      `--user-data-dir=${userDataDir}`,
      '--remote-debugging-port=0',
      '--no-first-run',
      '--no-default-browser-check',
      '--disable-gpu',
      '--hide-scrollbars',
      fileUrl,
    ],
    { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true }
  );

  let stderr = '';
  const debugUrl = await new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new Error(`Timed out waiting for CDP endpoint.\n${stderr}`));
    }, 15_000);

    const onData = (chunk) => {
      const text = chunk.toString();
      stderr += text;
      const match = stderr.match(/DevTools listening on (ws:\/\/[^\s]+)/);
      if (match) {
        clearTimeout(timer);
        resolve(match[1]);
      }
    };

    child.stderr.on('data', onData);
    child.on('error', (error) => {
      clearTimeout(timer);
      reject(error);
    });
    child.on('exit', (code) => {
      clearTimeout(timer);
      reject(new Error(`Chrome exited prematurely (${code}).\n${stderr}`));
    });
  });

  try {
    const parsedUrl = new URL(debugUrl);
    const targetsResponse = await fetch(`http://${parsedUrl.host}/json/list`);
    const targets = await targetsResponse.json();
    const pageTarget = targets.find((target) => target.type === 'page') || targets[0];
    if (!pageTarget?.webSocketDebuggerUrl) {
      throw new Error('Could not find a page WebSocket debugger URL in CDP target list.');
    }

    const ws = new WebSocket(pageTarget.webSocketDebuggerUrl);
    await new Promise((resolve, reject) => {
      ws.addEventListener('open', resolve, { once: true });
      ws.addEventListener('error', reject, { once: true });
    });

    let nextId = 1;
    const send = (method, params = {}) =>
      new Promise((resolve, reject) => {
        const id = nextId++;
        const onMessage = (event) => {
          const payload = JSON.parse(event.data);
          if (payload.id !== id) return;
          ws.removeEventListener('message', onMessage);
          if (payload.error) {
            reject(new Error(`CDP ${method} failed: ${payload.error.message}`));
          } else {
            resolve(payload.result);
          }
        };
        ws.addEventListener('message', onMessage);
        ws.send(JSON.stringify({ id, method, params }));
      });

    await send('Page.enable');
    await send('Emulation.setDeviceMetricsOverride', {
      width,
      height,
      deviceScaleFactor: 1,
      mobile: false,
    });
    await send('Runtime.evaluate', {
      expression: 'document.fonts ? document.fonts.ready : Promise.resolve()',
      awaitPromise: true,
    });
    const { data } = await send('Page.captureScreenshot', {
      format: 'png',
      fromSurface: true,
      clip: { x: 0, y: 0, width, height, scale: 1 },
    });
    ws.close();
    await fs.writeFile(outPath, Buffer.from(data, 'base64'));
  } finally {
    child.kill('SIGTERM');
  }
}

async function renderHtmlToPng({ browserPath, html, width, height, outPath }) {
  const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'declarative-social-'));
  const htmlPath = path.join(tempDir, 'render.html');
  const userDataDir = path.join(tempDir, 'chrome-profile');

  try {
    await fs.writeFile(htmlPath, html, 'utf8');
    await fs.mkdir(path.dirname(outPath), { recursive: true });

    await runCommand(browserPath, [
      '--headless=new',
      `--user-data-dir=${userDataDir}`,
      '--force-device-scale-factor=1',
      '--hide-scrollbars',
      '--disable-gpu',
      '--no-first-run',
      '--no-default-browser-check',
      `--window-size=${width},${height}`,
      `--screenshot=${outPath}`,
      pathToFileURL(htmlPath).href,
    ]);

    let metadata = readPngMetadata(await fs.readFile(outPath));
    if (metadata.width !== width || metadata.height !== height) {
      const cdpProfileDir = path.join(tempDir, 'chrome-cdp-profile');
      await captureViaCdp(browserPath, htmlPath, outPath, width, height, cdpProfileDir);
      metadata = readPngMetadata(await fs.readFile(outPath));
    }

    if (metadata.width !== width || metadata.height !== height) {
      throw new Error(
        `Rendered ${path.basename(outPath)} as ${metadata.width}x${metadata.height}, expected ${width}x${height}.`
      );
    }

    return metadata;
  } finally {
    await fs.rm(tempDir, { recursive: true, force: true });
  }
}

function buildOgImageHtml() {
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <style>
    * {
      box-sizing: border-box;
      margin: 0;
      padding: 0;
    }

    html, body {
      width: 1200px;
      height: 630px;
      overflow: hidden;
      font-family: 'Segoe UI', system-ui, -apple-system, BlinkMacSystemFont, sans-serif;
      background-color: #F8FAFC;
      background-image: radial-gradient(circle at 50% 0%, #EFF6FF 0%, #F8FAFC 65%);
      -webkit-font-smoothing: antialiased;
      text-rendering: geometricPrecision;
    }

    .canvas {
      width: 1200px;
      height: 630px;
      display: flex;
      align-items: center;
      justify-content: center;
      padding: 80px;
    }

    .card {
      position: relative;
      width: 1040px;
      height: 470px;
      background: #FFFFFF;
      border: 1.5px solid #DBEAFE;
      border-radius: 24px;
      box-shadow: 0 20px 50px rgba(2, 132, 199, 0.08), 0 2px 8px rgba(15, 23, 42, 0.04);
      overflow: hidden;
      display: flex;
      flex-direction: column;
      align-items: center;
      justify-content: center;
      padding: 54px 64px 48px;
      text-align: center;
    }

    .accent-bar {
      position: absolute;
      top: 0;
      left: 0;
      right: 0;
      height: 6px;
      background: #0284c7;
    }

    .brand-row {
      display: flex;
      align-items: center;
      justify-content: center;
      gap: 24px;
      margin-bottom: 26px;
    }

    .logo {
      width: 76px;
      height: 76px;
      flex-shrink: 0;
      display: block;
    }

    .wordmark {
      font-size: 82px;
      font-weight: 800;
      line-height: 1;
      letter-spacing: -0.03em;
      color: #111827;
    }

    .subtitle {
      font-size: 38px;
      font-weight: 500;
      line-height: 1.35;
      color: #334155;
      max-width: 760px;
      margin-bottom: 30px;
    }

    .pill {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      background: #F0F9FF;
      border: 1px solid #BAE6FD;
      color: #0369A1;
      font-size: 20px;
      font-weight: 600;
      letter-spacing: -0.01em;
      padding: 10px 24px;
      border-radius: 9999px;
      white-space: nowrap;
    }
  </style>
</head>
<body>
  <main class="canvas">
    <section class="card">
      <div class="accent-bar"></div>
      <div class="brand-row">
        <svg class="logo" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" aria-hidden="true">
          <circle cx="12" cy="12" r="12" fill="#0284c7" />
          <path d="M8 12l3 3 5-5" stroke="#ffffff" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" fill="none" />
        </svg>
        <div class="wordmark">Declarative</div>
      </div>
      <p class="subtitle">Turn everyday demands into<br />calm, declarative language.</p>
      <div class="pill">declarativeapp.org &nbsp;·&nbsp; PDA Communication Tool</div>
    </section>
  </main>
</body>
</html>`;
}

function buildAppIconHtml(size, { svgScale = 0.72 } = {}) {
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <style>
    * { box-sizing: border-box; margin: 0; padding: 0; }
    html, body {
      width: ${size}px;
      height: ${size}px;
      overflow: hidden;
      background: #0284c7;
    }
    .icon-frame {
      width: ${size}px;
      height: ${size}px;
      background: #0284c7;
      display: flex;
      align-items: center;
      justify-content: center;
    }
    svg {
      width: ${Math.round(size * svgScale)}px;
      height: ${Math.round(size * svgScale)}px;
      display: block;
    }
  </style>
</head>
<body>
  <div class="icon-frame">
    <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" aria-hidden="true">
      <path d="M6.5 12.2l3.8 3.8 7.4-7.6" stroke="#ffffff" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round" fill="none" />
    </svg>
  </div>
</body>
</html>`;
}

function buildQaSheetHtml(ogBase64, appleBase64) {
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <style>
    * { box-sizing: border-box; margin: 0; padding: 0; }
    body {
      width: 1280px;
      height: 1180px;
      padding: 36px;
      background: #0F172A;
      color: #F8FAFC;
      font-family: 'Segoe UI', system-ui, -apple-system, sans-serif;
    }
    h1 {
      font-size: 24px;
      font-weight: 700;
      margin-bottom: 6px;
    }
    .caption {
      font-size: 13px;
      color: #94A3B8;
      margin-bottom: 24px;
    }
    .panel {
      background: #1E293B;
      border: 1px solid #334155;
      border-radius: 16px;
      padding: 20px;
      margin-bottom: 24px;
    }
    .label {
      font-size: 13px;
      font-weight: 600;
      color: #CBD5E1;
      margin-bottom: 12px;
      text-transform: uppercase;
      letter-spacing: 0.04em;
    }
    .full-preview {
      width: 1168px;
      height: 613px;
      border-radius: 12px;
      overflow: hidden;
      border: 1px solid #475569;
      display: block;
    }
    .row {
      display: grid;
      grid-template-columns: 360px 300px 1fr;
      gap: 24px;
      align-items: start;
    }
    .mobile-card {
      width: 300px;
      background: #FFFFFF;
      border-radius: 14px;
      overflow: hidden;
      color: #0F172A;
      border: 1px solid #CBD5E1;
    }
    .mobile-card img {
      width: 300px;
      height: 157.5px;
      display: block;
    }
    .mobile-meta {
      padding: 10px 12px;
    }
    .mobile-domain {
      font-size: 11px;
      color: #64748B;
      text-transform: uppercase;
      margin-bottom: 3px;
    }
    .mobile-title {
      font-size: 14px;
      font-weight: 700;
      color: #0F172A;
      line-height: 1.25;
    }
    .square-crop {
      width: 240px;
      height: 240px;
      overflow: hidden;
      border-radius: 14px;
      border: 1px solid #475569;
      position: relative;
      background: #FFFFFF;
    }
    .square-crop img {
      position: absolute;
      top: 0;
      left: 50%;
      transform: translateX(-50%);
      height: 240px;
      width: auto;
      max-width: none;
    }
    .icons-row {
      display: flex;
      gap: 28px;
      align-items: center;
    }
    .icon-box {
      text-align: center;
      font-size: 12px;
      color: #CBD5E1;
    }
    .icon-raw {
      width: 140px;
      height: 140px;
      display: block;
      margin-bottom: 8px;
      border: 1px solid #475569;
    }
    .icon-squircle {
      width: 140px;
      height: 140px;
      display: block;
      margin-bottom: 8px;
      border-radius: 32px;
      box-shadow: 0 8px 20px rgba(0, 0, 0, 0.35);
    }
  </style>
</head>
<body>
  <h1>Declarative Social Share Visual QA Contact Sheet</h1>
  <p class="caption">Checks full 1200×630 card, 300px mobile feed preview, 1:1 center crop, and raw + iOS squircle touch icon.</p>

  <div class="panel">
    <div class="label">1. Full 1.91:1 Open Graph Card (1200 × 630 scaled cleanly)</div>
    <img class="full-preview" src="data:image/png;base64,${ogBase64}" alt="Full OG preview" />
  </div>

  <div class="row">
    <div class="panel">
      <div class="label">2. 300px Mobile Thumbnail</div>
      <div class="mobile-card">
        <img src="data:image/png;base64,${ogBase64}" alt="Mobile preview" />
        <div class="mobile-meta">
          <div class="mobile-domain">declarativeapp.org</div>
          <div class="mobile-title">Declarative Language Translator | PDA Communication Tool</div>
        </div>
      </div>
    </div>

    <div class="panel">
      <div class="label">3. 1:1 Center Square Crop</div>
      <div class="square-crop">
        <img src="data:image/png;base64,${ogBase64}" alt="Square crop preview" />
      </div>
    </div>

    <div class="panel">
      <div class="label">4. Apple Touch Icon (180×180 Raw &amp; iOS Mask)</div>
      <div class="icons-row">
        <div class="icon-box">
          <img class="icon-raw" src="data:image/png;base64,${appleBase64}" alt="Raw icon" />
          Raw 180×180
        </div>
        <div class="icon-box">
          <img class="icon-squircle" src="data:image/png;base64,${appleBase64}" alt="Squircle icon" />
          iOS Squircle Mask
        </div>
      </div>
    </div>
  </div>
</body>
</html>`;
}

async function main() {
  const qaSheetArg = process.argv.find((arg) => arg.startsWith('--qa-sheet='));
  const qaSheetPath = qaSheetArg ? path.resolve(qaSheetArg.slice('--qa-sheet='.length)) : null;

  const browserPath = await findBrowserExecutable();
  const targets = [
    {
      name: 'og-image.png',
      outPath: path.join(PUBLIC_DIR, 'og-image.png'),
      width: 1200,
      height: 630,
      html: buildOgImageHtml(),
      maxBytes: MAX_OG_IMAGE_BYTES,
    },
    {
      name: 'apple-touch-icon.png',
      outPath: path.join(PUBLIC_DIR, 'apple-touch-icon.png'),
      width: 180,
      height: 180,
      html: buildAppIconHtml(180),
    },
    {
      name: 'icon-192.png',
      outPath: path.join(PUBLIC_DIR, 'icon-192.png'),
      width: 192,
      height: 192,
      html: buildAppIconHtml(192),
    },
    {
      name: 'icon-512.png',
      outPath: path.join(PUBLIC_DIR, 'icon-512.png'),
      width: 512,
      height: 512,
      html: buildAppIconHtml(512),
    },
    {
      name: 'icon-maskable-192.png',
      outPath: path.join(PUBLIC_DIR, 'icon-maskable-192.png'),
      width: 192,
      height: 192,
      html: buildAppIconHtml(192, { svgScale: 0.6 }),
    },
    {
      name: 'icon-maskable-512.png',
      outPath: path.join(PUBLIC_DIR, 'icon-maskable-512.png'),
      width: 512,
      height: 512,
      html: buildAppIconHtml(512, { svgScale: 0.6 }),
    },
  ];

  const results = [];
  for (const target of targets) {
    const metadata = await renderHtmlToPng({
      browserPath,
      html: target.html,
      width: target.width,
      height: target.height,
      outPath: target.outPath,
    });
    if (target.maxBytes && metadata.bytes > target.maxBytes) {
      throw new Error(
        `${target.name} exceeded size cap (${metadata.bytes} bytes > ${target.maxBytes} bytes).`
      );
    }
    results.push({ name: target.name, ...metadata });
  }

  if (qaSheetPath) {
    const ogBase64 = (await fs.readFile(path.join(PUBLIC_DIR, 'og-image.png'))).toString('base64');
    const appleBase64 = (await fs.readFile(path.join(PUBLIC_DIR, 'apple-touch-icon.png'))).toString('base64');
    const qaMeta = await renderHtmlToPng({
      browserPath,
      html: buildQaSheetHtml(ogBase64, appleBase64),
      width: 1280,
      height: 1180,
      outPath: qaSheetPath,
    });
    results.push({ name: path.basename(qaSheetPath), ...qaMeta });
  }

  for (const item of results) {
    console.log(
      `Generated ${item.name}: ${item.width}x${item.height} (${(item.bytes / 1024).toFixed(1)} KB)`
    );
  }
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
