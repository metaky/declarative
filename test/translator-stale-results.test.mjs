import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');

async function loadTranslationUtils() {
  const vite = await createServer({
    root: ROOT_DIR,
    logLevel: 'silent',
    server: { middlewareMode: true },
    appType: 'custom',
  });

  try {
    return await vite.ssrLoadModule('/services/translationUtils.ts');
  } finally {
    await vite.close();
  }
}

const BASE_SNAPSHOT = Object.freeze({
  runId: 'run-1',
  imperativeText: 'Get your backpack and get your shoes on',
  tone: 'Default',
  interest: undefined,
  useFewerWords: false,
  demandSignals: Object.freeze(['imperative']),
});

test('isTranslatorRunStale returns false when no results or no snapshot or normalized inputs match', async () => {
  const { isTranslatorRunStale } = await loadTranslationUtils();

  assert.equal(
    isTranslatorRunStale(null, { imperativeText: 'Test', tone: 'Default', useFewerWords: false }, 3),
    false
  );
  assert.equal(
    isTranslatorRunStale(BASE_SNAPSHOT, { imperativeText: 'Edited', tone: 'Humorous', useFewerWords: true }, 0),
    false
  );
  assert.equal(
    isTranslatorRunStale(
      BASE_SNAPSHOT,
      {
        imperativeText: '  Get your backpack and get your shoes on  ',
        tone: 'Default',
        interest: 'Minecraft',
        useFewerWords: false,
      },
      3
    ),
    false
  );
});

test('isTranslatorRunStale detects text, tone, interest, and Fewer Words edits', async () => {
  const { isTranslatorRunStale } = await loadTranslationUtils();

  assert.equal(
    isTranslatorRunStale(
      BASE_SNAPSHOT,
      { imperativeText: 'Put your shoes on now', tone: 'Default', useFewerWords: false },
      3
    ),
    true
  );

  assert.equal(
    isTranslatorRunStale(
      BASE_SNAPSHOT,
      { imperativeText: BASE_SNAPSHOT.imperativeText, tone: 'Humorous', useFewerWords: false },
      3
    ),
    true
  );

  assert.equal(
    isTranslatorRunStale(
      BASE_SNAPSHOT,
      { imperativeText: BASE_SNAPSHOT.imperativeText, tone: 'Default', useFewerWords: true },
      3
    ),
    true
  );

  const interestSnapshot = Object.freeze({
    ...BASE_SNAPSHOT,
    tone: 'Interest Based',
    interest: 'Minecraft',
  });

  assert.equal(
    isTranslatorRunStale(
      interestSnapshot,
      { imperativeText: BASE_SNAPSHOT.imperativeText, tone: 'Interest Based', interest: '  Minecraft ', useFewerWords: false },
      3
    ),
    false
  );

  assert.equal(
    isTranslatorRunStale(
      interestSnapshot,
      { imperativeText: BASE_SNAPSHOT.imperativeText, tone: 'Interest Based', interest: 'Lego', useFewerWords: false },
      3
    ),
    true
  );

  assert.equal(
    isTranslatorRunStale(
      interestSnapshot,
      { imperativeText: BASE_SNAPSHOT.imperativeText, tone: 'Interest Based', interest: '   ', useFewerWords: false },
      3
    ),
    true
  );
});

test('formatStaleRunSummary describes active run and changed controls clearly', async () => {
  const { formatStaleRunSummary } = await loadTranslationUtils();

  assert.equal(
    formatStaleRunSummary(BASE_SNAPSHOT, {
      imperativeText: BASE_SNAPSHOT.imperativeText,
      tone: 'Humorous',
      useFewerWords: false,
    }),
    'Showing Default ideas. Controls changed to Humorous.'
  );

  assert.equal(
    formatStaleRunSummary(BASE_SNAPSHOT, {
      imperativeText: BASE_SNAPSHOT.imperativeText,
      tone: 'Default',
      useFewerWords: true,
    }),
    'Showing Default ideas. Fewer Words turned on.'
  );

  assert.equal(
    formatStaleRunSummary(BASE_SNAPSHOT, {
      imperativeText: 'Brush your teeth now',
      tone: 'Default',
      useFewerWords: false,
    }),
    'Showing Default ideas. Statement text edited.'
  );

  assert.equal(
    formatStaleRunSummary(BASE_SNAPSHOT, {
      imperativeText: '   ',
      tone: 'Default',
      useFewerWords: false,
    }),
    'Showing Default ideas. Statement cleared.'
  );

  const interestSnapshot = Object.freeze({
    ...BASE_SNAPSHOT,
    tone: 'Interest Based',
    interest: 'Minecraft',
    useFewerWords: true,
  });

  assert.equal(
    formatStaleRunSummary(interestSnapshot, {
      imperativeText: BASE_SNAPSHOT.imperativeText,
      tone: 'Interest Based',
      interest: 'Lego',
      useFewerWords: true,
    }),
    'Showing Interest Based (Minecraft), Fewer Words ideas. Interest changed to Lego.'
  );

  assert.equal(
    formatStaleRunSummary(BASE_SNAPSHOT, {
      imperativeText: 'New statement',
      tone: 'Equalizing',
      useFewerWords: true,
    }),
    'Showing Default ideas. Statement and controls changed to Equalizing, Fewer Words.'
  );
});

test('Translator wires stale banner, accessible live region, sticky Update Ideas, and clear statement button', async () => {
  const source = await fs.readFile(path.join(ROOT_DIR, 'components/Translator.tsx'), 'utf8');

  // Stale banner region with polite status announcement directly before results heading
  assert.match(source, /role="status"\s+aria-live="polite"\s+aria-atomic="true"/);
  assert.match(source, /data-testid="stale-results-banner"/);
  assert.match(source, /Refinements and Get more ideas apply to the displayed run\./);
  assert.match(source, /disabled=\{!canActivatePrimarySubmit\}[\s\S]*?>\s*\{!isOnline \? 'Offline \(needs connection\)' : isGuidedInterestCta \? 'Pick an interest to get ideas' : 'Update ideas'\}\s*<\/PrimaryButton>/);
  assert.match(source, /onClick=\{handleRevertToActiveRun\}[\s\S]*?>\s*Revert\s*<\/button>/);

  // Sticky submit mounts when results are stale and both buttons switch to Update Ideas
  assert.match(
    source,
    /const shouldMountStickySubmit = Boolean\(inputValue\.trim\(\)\) && \(translations\.length === 0 \|\| isResultsStale\);/
  );
  const updateIdeasMatches = source.match(/\{!isOnline \? 'Offline \(needs connection\)' : isLoading \? 'Translating\.\.\.' : isGuidedInterestCta \? 'Pick an interest to get ideas' : isResultsStale \? 'Update Ideas' : 'Get Ideas'\}/g) || [];
  assert.equal(updateIdeasMatches.length, 2, 'Expected both inline and sticky submit buttons to switch label to Update Ideas');

  // Demand textarea clear button matches accessibility and visibility requirements
  assert.match(source, /\{inputValue\.length > 0 && !isLoading && \(/);
  assert.match(source, /aria-label="Clear statement"/);
  assert.match(source, /demandInputRef\.current\?\.focus\(\)/);
});
