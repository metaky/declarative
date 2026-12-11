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

async function renderModalDialog(props, children) {
  const vite = await createServer({
    root: ROOT_DIR,
    logLevel: 'silent',
    server: { middlewareMode: true },
    appType: 'custom',
  });

  try {
    const { ModalDialog } = await vite.ssrLoadModule('/components/ModalDialog.tsx');
    return renderToStaticMarkup(React.createElement(ModalDialog, props, children));
  } finally {
    await vite.close();
  }
}

test('ModalDialog renders nothing when closed', async () => {
  const html = await renderModalDialog(
    {
      isOpen: false,
      onClose: () => {},
      labelledBy: 'test-dialog-title',
    },
    React.createElement('h3', { id: 'test-dialog-title' }, 'Hidden Dialog')
  );

  assert.equal(html, '');
});

test('ModalDialog renders native <dialog> semantics with aria-labelledby, aria-describedby, and Tailwind backdrop tokens', async () => {
  const html = await renderModalDialog(
    {
      isOpen: true,
      onClose: () => {},
      labelledBy: 'history-title',
      describedBy: 'history-desc',
      backdropClassName: 'backdrop:bg-gray-900/60 backdrop:backdrop-blur-sm',
    },
    React.createElement(
      React.Fragment,
      null,
      React.createElement('h3', { id: 'history-title' }, 'Recent Translations'),
      React.createElement('p', { id: 'history-desc' }, 'Saved runs')
    )
  );

  const dialogMatch = html.match(/<dialog\b[^>]*>/);
  assert.ok(dialogMatch, 'Expected a native <dialog> element');
  const dialogTag = dialogMatch[0];

  assert.match(dialogTag, /\baria-labelledby="history-title"/);
  assert.match(dialogTag, /\baria-describedby="history-desc"/);
  assert.match(dialogTag, /\btabindex="-1"/);
  assert.doesNotMatch(dialogTag, /\brole=/, 'Standard modal should rely on native <dialog> semantics');
  assert.match(dialogTag, /backdrop:bg-gray-900\/60/);
  assert.match(dialogTag, /backdrop:backdrop-blur-sm/);
  assert.match(dialogTag, /\banimate-fade-in\b/);
  assert.doesNotMatch(html, /\btabindex="[1-9]\d*"/, 'Must not use positive tabindex values');
});

test('ModalDialog renders role="alertdialog" for destructive confirmation dialogs', async () => {
  const html = await renderModalDialog(
    {
      isOpen: true,
      onClose: () => {},
      role: 'alertdialog',
      labelledBy: 'confirm-title',
      describedBy: 'confirm-desc',
      backdropClassName: 'backdrop:bg-gray-900/70 backdrop:backdrop-blur-sm',
    },
    React.createElement(
      React.Fragment,
      null,
      React.createElement('h4', { id: 'confirm-title' }, 'Are you sure?'),
      React.createElement('p', { id: 'confirm-desc' }, 'This will permanently delete your saved translations.')
    )
  );

  const dialogMatch = html.match(/<dialog\b[^>]*>/);
  assert.ok(dialogMatch, 'Expected a native <dialog> element');
  const dialogTag = dialogMatch[0];

  assert.match(dialogTag, /\brole="alertdialog"/);
  assert.match(dialogTag, /\baria-labelledby="confirm-title"/);
  assert.match(dialogTag, /\baria-describedby="confirm-desc"/);
  assert.match(dialogTag, /backdrop:bg-gray-900\/70/);
});

test('ModalDialog implements showModal() with safe legacy fallback and cancel event interception', async () => {
  const source = await fs.readFile(path.join(ROOT_DIR, 'components/ModalDialog.tsx'), 'utf8');

  assert.match(source, /typeof dialog\.showModal === 'function'/);
  assert.match(source, /dialog\.showModal\(\)/);
  assert.match(source, /dialog\.setAttribute\('open', ''\)/);
  assert.match(source, /dialog\.addEventListener\('cancel', handleCancel\)/);
  assert.match(source, /event\.preventDefault\(\)/);
  assert.match(source, /openModalCount/);
});

test('Translator migrates Recent Translations and Are you sure? overlays to ModalDialog with labeled close button', async () => {
  const source = await fs.readFile(path.join(ROOT_DIR, 'components/Translator.tsx'), 'utf8');

  assert.match(source, /import \{ ModalDialog \} from '\.\/ModalDialog';/);
  assert.match(source, /const historyTitleId = useId\(\);/);
  assert.match(source, /const historyDescriptionId = useId\(\);/);
  assert.match(source, /const clearConfirmTitleId = useId\(\);/);
  assert.match(source, /const clearConfirmDescriptionId = useId\(\);/);
  assert.match(source, /aria-label="Close Recent Translations"/);
  assert.match(source, /role="alertdialog"/);
  assert.match(source, /initialFocusRef=\{clearConfirmCancelRef\}/);
  assert.match(source, /returnFocusRef=\{clearHistoryButtonRef\}/);
  assert.match(source, /returnFocusRef=\{recentButtonRef\}/);
  assert.doesNotMatch(
    source,
    /fixed inset-0 bg-gray-900\/(?:60|70)/,
    'Translator should no longer render plain div modal overlays'
  );
});
