import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createServer } from 'vite';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');

async function collectTsxFiles(dir) {
  const entries = await fs.readdir(dir, { withFileTypes: true });
  const files = [];
  for (const entry of entries) {
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      files.push(...(await collectTsxFiles(fullPath)));
    } else if (entry.name.endsWith('.tsx')) {
      files.push(fullPath);
    }
  }
  return files;
}

test('index.css defines all six contrast-verified semantic Tailwind v4 @theme tokens', async () => {
  const css = await fs.readFile(path.join(ROOT_DIR, 'index.css'), 'utf8');

  assert.match(css, /@theme\s*\{/);
  assert.match(css, /--color-action-primary:\s*var\(--color-sky-700\);/);
  assert.match(css, /--color-action-primary-hover:\s*var\(--color-sky-800\);/);
  assert.match(css, /--color-link:\s*var\(--color-sky-700\);/);
  assert.match(css, /--color-status-negative:\s*var\(--color-red-700\);/);
  assert.match(css, /--color-status-positive:\s*var\(--color-green-700\);/);
  assert.match(css, /--color-text-muted:\s*var\(--color-gray-600\);/);
});

test('Shared UI primitives render semantic token classes, Forced Colors border, and focus-visible rings', async () => {
  const vite = await createServer({
    root: ROOT_DIR,
    logLevel: 'silent',
    server: { middlewareMode: true },
    appType: 'custom',
  });

  try {
    const { PrimaryButton, PrimaryButtonLink } = await vite.ssrLoadModule('/components/ui/PrimaryButton.tsx');
    const { TextLink } = await vite.ssrLoadModule('/components/ui/TextLink.tsx');
    const { StatusLabel } = await vite.ssrLoadModule('/components/ui/StatusLabel.tsx');

    const buttonHtml = renderToStaticMarkup(
      React.createElement(PrimaryButton, null, 'Get Ideas')
    );
    assert.match(buttonHtml, /\bbg-action-primary\b/);
    assert.match(buttonHtml, /\btext-white\b/);
    assert.match(buttonHtml, /\bhover:bg-action-primary-hover\b/);
    assert.match(buttonHtml, /\bborder-transparent\b/);
    assert.match(buttonHtml, /\bfocus-visible:ring-2\b/);

    const externalCtaHtml = renderToStaticMarkup(
      React.createElement(PrimaryButtonLink, { href: 'https://example.com' }, 'Analyze')
    );
    assert.match(externalCtaHtml, /^<a\b/);
    assert.match(externalCtaHtml, /\bbg-action-primary\b/);
    assert.match(externalCtaHtml, /\bborder-transparent\b/);

    const linkHtml = renderToStaticMarkup(
      React.createElement(TextLink, { href: 'mailto:declarativeapp@gmail.com' }, 'Contact')
    );
    assert.match(linkHtml, /\btext-link\b/);
    assert.match(linkHtml, /\bunderline\b/);
    assert.match(linkHtml, /\bhover:text-action-primary-hover\b/);
    assert.match(linkHtml, /\bfocus-visible:ring-2\b/);

    const negHtml = renderToStaticMarkup(
      React.createElement(StatusLabel, { tone: 'negative' }, 'Imperative')
    );
    assert.match(negHtml, /\btext-status-negative\b/);

    const posHtml = renderToStaticMarkup(
      React.createElement(StatusLabel, { tone: 'positive' }, 'Declarative')
    );
    assert.match(posHtml, /\btext-status-positive\b/);

    const mutedHtml = renderToStaticMarkup(
      React.createElement(StatusLabel, { tone: 'muted', as: 'p' }, 'Helper copy')
    );
    assert.match(mutedHtml, /^<p\b/);
    assert.match(mutedHtml, /\btext-text-muted\b/);
  } finally {
    await vite.close();
  }
});

test('Codebase removes raw bg-sky-600 usages and restricts text-gray-400 to disabled controls or aria-hidden dividers', async () => {
  const files = [
    ...(await collectTsxFiles(path.join(ROOT_DIR, 'components'))),
    ...(await collectTsxFiles(path.join(ROOT_DIR, 'constants'))),
  ];

  for (const file of files) {
    const rel = path.relative(ROOT_DIR, file);
    const content = await fs.readFile(file, 'utf8');

    assert.doesNotMatch(
      content,
      /\bbg-sky-600\b/,
      `Found raw bg-sky-600 in ${rel}; use PrimaryButton or bg-action-primary instead`
    );

    const lines = content.split('\n');
    for (let i = 0; i < lines.length; i += 1) {
      const line = lines[i];
      if (!line.includes('text-gray-400')) continue;
      const isDisabled = line.includes('disabled:text-gray-400');
      const isAriaHidden = line.includes('aria-hidden="true"');
      assert.ok(
        isDisabled || isAriaHidden,
        `Unexpected text-gray-400 usage at ${rel}:${i + 1}: ${line.trim()}`
      );
    }
  }
});
