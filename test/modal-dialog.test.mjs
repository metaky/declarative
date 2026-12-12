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

async function loadModalDialogModule() {
  const vite = await createServer({
    root: ROOT_DIR,
    logLevel: 'silent',
    server: { middlewareMode: true },
    appType: 'custom',
  });

  try {
    const mod = await vite.ssrLoadModule('/components/ModalDialog.tsx');
    return {
      mod,
      close: () => vite.close(),
    };
  } catch (error) {
    await vite.close();
    throw error;
  }
}

async function renderModalDialog(props, children) {
  const { mod, close } = await loadModalDialogModule();
  try {
    return renderToStaticMarkup(React.createElement(mod.ModalDialog, props, children));
  } finally {
    await close();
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

test('ModalDialog renders native <dialog> semantics with aria-labelledby, aria-describedby, fallback positioning, and Tailwind backdrop tokens', async () => {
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
  assert.match(dialogTag, /\bfixed\b/);
  assert.match(dialogTag, /\binset-0\b/);
  assert.match(dialogTag, /\bz-50\b/);
  assert.match(dialogTag, /\bmax-h-none\b/);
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

test('lockBackgroundScroll reference-counts stacked modals and restores previous overflow idempotently', async () => {
  const { mod, close } = await loadModalDialogModule();

  try {
    mod.__resetScrollLockForTests();

    const doc = {
      body: { style: { overflow: 'auto' } },
      documentElement: { style: { overflow: '' } },
    };

    const releaseOuter = mod.lockBackgroundScroll(doc);
    assert.equal(doc.body.style.overflow, 'hidden');
    assert.equal(doc.documentElement.style.overflow, 'hidden');

    const releaseInner = mod.lockBackgroundScroll(doc);
    assert.equal(doc.body.style.overflow, 'hidden');
    assert.equal(doc.documentElement.style.overflow, 'hidden');

    // Closing the stacked modal keeps scroll locked while the outer modal remains open
    releaseInner();
    releaseInner(); // Idempotent second call must not decrement twice
    assert.equal(doc.body.style.overflow, 'hidden');
    assert.equal(doc.documentElement.style.overflow, 'hidden');

    // Closing the last modal restores original inline overflow values
    releaseOuter();
    assert.equal(doc.body.style.overflow, 'auto');
    assert.equal(doc.documentElement.style.overflow, '');

    // Safe no-op when document is unavailable (SSR)
    const releaseNoop = mod.lockBackgroundScroll(undefined);
    assert.doesNotThrow(() => releaseNoop());
  } finally {
    mod.__resetScrollLockForTests();
    await close();
  }
});

test('shouldDismissOnBackdropClick blocks drag-out selections, inside clicks, and synthetic clicks', async () => {
  const { mod, close } = await loadModalDialogModule();

  try {
    const rect = { left: 100, right: 500, top: 80, bottom: 480 };

    // Real pointer-down + click outside the dialog rect dismisses
    assert.equal(
      mod.shouldDismissOnBackdropClick({
        closeOnBackdropClick: true,
        startedOnBackdrop: true,
        isTargetDialog: true,
        detail: 1,
        clientX: 40,
        clientY: 120,
        rect,
      }),
      true
    );

    // Dragging text selection from inside panel and releasing on backdrop must NOT dismiss
    assert.equal(
      mod.shouldDismissOnBackdropClick({
        closeOnBackdropClick: true,
        startedOnBackdrop: false,
        isTargetDialog: true,
        detail: 1,
        clientX: 40,
        clientY: 120,
        rect,
      }),
      false
    );

    // Synthetic/keyboard click (detail === 0 at 0,0) must NOT dismiss
    assert.equal(
      mod.shouldDismissOnBackdropClick({
        closeOnBackdropClick: true,
        startedOnBackdrop: true,
        isTargetDialog: true,
        detail: 0,
        clientX: 0,
        clientY: 0,
        rect,
      }),
      false
    );

    // Click inside dialog bounds must NOT dismiss
    assert.equal(
      mod.shouldDismissOnBackdropClick({
        closeOnBackdropClick: true,
        startedOnBackdrop: true,
        isTargetDialog: true,
        detail: 1,
        clientX: 250,
        clientY: 200,
        rect,
      }),
      false
    );

    // Disabled backdrop close must NOT dismiss
    assert.equal(
      mod.shouldDismissOnBackdropClick({
        closeOnBackdropClick: false,
        startedOnBackdrop: true,
        isTargetDialog: true,
        detail: 1,
        clientX: 20,
        clientY: 20,
        rect,
      }),
      false
    );
  } finally {
    await close();
  }
});

test('canReceiveFocus rejects disconnected, disabled, hidden, and closed-dialog descendants', async () => {
  const { mod, close } = await loadModalDialogModule();

  try {
    const makeElement = (overrides = {}) => ({
      isConnected: true,
      closest: () => null,
      hasAttribute: () => false,
      getClientRects: () => [{ width: 10, height: 10 }],
      ...overrides,
    });

    assert.equal(mod.canReceiveFocus(null), false);
    assert.equal(mod.canReceiveFocus(makeElement({ isConnected: false })), false);
    assert.equal(mod.canReceiveFocus(makeElement({ closest: () => ({}) })), false);
    assert.equal(mod.canReceiveFocus(makeElement({ hasAttribute: (attr) => attr === 'disabled' })), false);
    assert.equal(mod.canReceiveFocus(makeElement({ getClientRects: () => [] })), false);
    assert.equal(mod.canReceiveFocus(makeElement()), true);
  } finally {
    await close();
  }
});

test('ModalDialog implements guarded showModal(), legacy fallback, cancel/close event sync, and stable effect deps', async () => {
  const source = await fs.readFile(path.join(ROOT_DIR, 'components/ModalDialog.tsx'), 'utf8');

  assert.match(source, /typeof dialog\.showModal === 'function'/);
  assert.match(source, /dialog\.showModal\(\)/);
  assert.match(source, /dialog\.setAttribute\('open', ''\)/);
  assert.match(source, /dialog\.setAttribute\('aria-modal', 'true'\)/);
  assert.match(source, /dialog\.addEventListener\('cancel', handleCancel\)/);
  assert.match(source, /dialog\.addEventListener\('close', handleClose\)/);
  assert.match(source, /event\.preventDefault\(\)/);
  assert.match(source, /onPointerDown=\{handlePointerDown\}/);
  assert.match(source, /\}, \[isOpen\]\);/);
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
  assert.match(source, /initialFocusRef=\{historyCloseButtonRef\}/);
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
