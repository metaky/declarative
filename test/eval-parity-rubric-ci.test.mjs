import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import { ALLOWED_DEMAND_SIGNALS } from '../services/geminiObservability.js';
import { isNonEnglishText, NON_LATIN_REGEX } from '../services/languageGuard.js';
import { resolveGeminiModelConfig } from '../services/geminiConfig.js';
import {
  buildTranslationEvaluationPrompt,
  buildVariationEvaluationPrompt,
} from '../scripts/translation-set-evaluator.mjs';
import {
  buildTranslationEvalPrompt,
  buildVariationEvalPrompt,
  buildMarkdown as buildTranslationEvalMarkdown,
} from '../scripts/run-translation-output-eval.mjs';
import { buildRunPrompt } from '../scripts/run-model-bakeoff.mjs';
import { buildVariationCasePrompt } from '../scripts/check-variation-prompts.mjs';
import {
  buildPromptVariant,
  buildMarkdown as buildGetMoreIdeasMarkdown,
} from '../scripts/check-get-more-ideas-prompts.mjs';
import {
  buildMultiRoundPrompt,
  buildMarkdown as buildMultiRoundMarkdown,
} from '../scripts/check-get-more-ideas-multiround.mjs';
import {
  CANONICAL_SPEND_LEDGER_RELATIVE_PATH,
  loadMigrationCorpus,
  readSpendLedger,
} from '../scripts/gemini-migration-eval-utils.mjs';

const repoRoot = path.resolve(import.meta.dirname, '..');

async function readJson(relativePath) {
  return JSON.parse(await readFile(path.join(repoRoot, relativePath), 'utf8'));
}

test('all five eval runner scripts forward demandSignals into buildTranslationPrompt or buildVariationPrompt', () => {
  const sampleSignals = ['urgency', 'imperative', 'threat'];
  const sampleCase = {
    text: 'Hurry up and put your shoes on or we are leaving without you.',
    sourceTranslation: 'Shoes are waiting by the door whenever you are ready.',
    tone: 'Default',
    useFewerWords: false,
    demandSignals: sampleSignals,
    existingTranslations: [{ translation: 'The shoes are by the front door.' }],
  };

  // 1. run-translation-output-eval.mjs
  const evalTranslationPrompt = buildTranslationEvalPrompt(sampleCase);
  const evalVariationPrompt = buildVariationEvalPrompt(sampleCase, 'warmer');
  assert.match(evalTranslationPrompt, /Detected demand patterns: urgency, imperative, threat\./);
  assert.match(evalVariationPrompt, /Detected demand patterns: urgency, imperative, threat\./);

  // 2. run-model-bakeoff.mjs
  const bakeoffTranslationPrompt = buildRunPrompt(sampleCase, { operation: 'translation' }, []);
  const bakeoffMoreIdeasPrompt = buildRunPrompt(sampleCase, { operation: 'moreIdeas' }, sampleCase.existingTranslations);
  const bakeoffVariationPrompt = buildRunPrompt(sampleCase, { operation: 'variation', variationKind: 'shorter' }, []);
  assert.match(bakeoffTranslationPrompt, /Detected demand patterns: urgency, imperative, threat\./);
  assert.match(bakeoffMoreIdeasPrompt, /Detected demand patterns: urgency, imperative, threat\./);
  assert.match(bakeoffVariationPrompt, /Detected demand patterns: urgency, imperative, threat\./);

  // 3. check-variation-prompts.mjs
  const variationPrompt = buildVariationCasePrompt(sampleCase, 'more_straightforward');
  assert.match(variationPrompt, /Detected demand patterns: urgency, imperative, threat\./);

  // 4. check-get-more-ideas-prompts.mjs
  const currentMoreIdeasPrompt = buildPromptVariant(sampleCase, 'current');
  const proposedMoreIdeasPrompt = buildPromptVariant(sampleCase, 'proposed');
  assert.match(currentMoreIdeasPrompt, /Detected demand patterns: urgency, imperative, threat\./);
  assert.match(proposedMoreIdeasPrompt, /Detected demand patterns: urgency, imperative, threat\./);

  // 5. check-get-more-ideas-multiround.mjs
  const multiRoundPrompt = buildMultiRoundPrompt(sampleCase, sampleCase.existingTranslations);
  assert.match(multiRoundPrompt, /Detected demand patterns: urgency, imperative, threat\./);
});

test('eval corpora cover demandSignals, Dutch/German/non-Latin inputs, Default Fewer Words variations, and requiredCoverage', async () => {
  const translationSet = await readJson('evals/gemini-translation-prompt-set.json');
  const variationSet = await readJson('evals/variation-prompt-set.json');
  const getMoreIdeasSet = await readJson('evals/get-more-ideas-prompt-set.json');
  const migrationManifest = await readJson('evals/gemini-migration-prompt-set.json');

  // requiredCoverage includes demand-signals and non-english
  assert.ok(migrationManifest.requiredCoverage.features.includes('demand-signals'));
  assert.ok(migrationManifest.requiredCoverage.features.includes('non-english'));

  // Every corpus includes valid demandSignals
  for (const [name, cases] of [
    ['gemini-translation-prompt-set.json', translationSet],
    ['variation-prompt-set.json', variationSet],
    ['get-more-ideas-prompt-set.json', getMoreIdeasSet],
    ['gemini-migration-prompt-set.json', migrationManifest.cases],
  ]) {
    const withSignals = cases.filter((item) => Array.isArray(item.demandSignals) && item.demandSignals.length > 0);
    assert.ok(withSignals.length > 0, `Expected ${name} to include cases with demandSignals`);
    for (const item of withSignals) {
      for (const signal of item.demandSignals) {
        assert.ok(ALLOWED_DEMAND_SIGNALS.has(signal), `Invalid demand signal "${signal}" in ${name} (${item.id})`);
      }
    }
  }

  // Translation, variation, and get-more-ideas corpora include Dutch, German, and non-Latin cases detected by languageGuard
  for (const [name, cases] of [
    ['gemini-translation-prompt-set.json', translationSet],
    ['variation-prompt-set.json', variationSet],
    ['get-more-ideas-prompt-set.json', getMoreIdeasSet],
  ]) {
    const nonEnglish = cases.filter((item) => isNonEnglishText(item.text));
    assert.ok(nonEnglish.length >= 3, `Expected at least 3 non-English cases in ${name}`);
    assert.ok(
      nonEnglish.some((item) => /dutch/i.test(`${item.id} ${item.label}`)),
      `Expected Dutch case in ${name}`,
    );
    assert.ok(
      nonEnglish.some((item) => /german/i.test(`${item.id} ${item.label}`)),
      `Expected German case in ${name}`,
    );
    assert.ok(
      nonEnglish.some((item) => NON_LATIN_REGEX.test(item.text)),
      `Expected non-Latin script case in ${name}`,
    );
  }

  // variation-prompt-set.json includes Default-tone useFewerWords: true cases
  const defaultFewerWordsVariations = variationSet.filter(
    (item) => item.tone === 'Default' && item.useFewerWords === true,
  );
  assert.ok(
    defaultFewerWordsVariations.length >= 2,
    'Expected at least 2 Default-tone useFewerWords: true cases in evals/variation-prompt-set.json',
  );
});

test('evaluator prompts enforce input-language preservation and demand-trigger softening as blocking criteria', () => {
  const translationPrompt = buildTranslationEvaluationPrompt({
    text: 'Stop met schreeuwen en kom nu naar beneden.',
    tone: 'Default',
    useFewerWords: false,
    demandSignals: ['negative', 'urgency', 'imperative'],
    translations: [{ translation: 'Het eten staat beneden bijna klaar.' }],
  });

  assert.match(translationPrompt, /Input-language preservation \(blocking\)/i);
  assert.match(translationPrompt, /Demand-trigger softening \(blocking\)/i);
  assert.match(translationPrompt, /Detected demand signals: negative, urgency, imperative/);
  assert.match(translationPrompt, /NOT shouldNotShow/i);
  assert.match(translationPrompt, /Borderline rather than Fail/i);

  const variationPrompt = buildVariationEvaluationPrompt({
    text: 'Ruim nu je speelgoed op en ga naar bed.',
    sourceTranslation: 'Het speelgoed kan straks op zijn plek liggen en daarna is het bedtijd.',
    variationKind: 'warmer',
    tone: 'Default',
    useFewerWords: false,
    demandSignals: ['urgency', 'imperative'],
    translations: [
      { translation: 'Rustig aan met het speelgoed; daarna is bedtijd aan de beurt.' },
      { translation: 'We hebben alle tijd om het speelgoed neer te leggen voor het slapen.' },
    ],
  });

  assert.match(variationPrompt, /Input-language preservation \(blocking\)/i);
  assert.match(variationPrompt, /Demand-trigger softening \(blocking\)/i);
  assert.match(variationPrompt, /Detected demand signals: urgency, imperative/);
  assert.match(variationPrompt, /NOT shouldNotShow and NOT blockingDirectionFailure/i);
  assert.match(variationPrompt, /Borderline rather than Fail/i);
});

test('scripts/ contains zero references to Gemini 2.5 Flash and zero /Users/ absolute paths', async () => {
  const scriptsDir = path.join(repoRoot, 'scripts');
  const entries = await readdir(scriptsDir, { withFileTypes: true });
  for (const entry of entries) {
    if (!entry.isFile()) continue;
    const content = await readFile(path.join(scriptsDir, entry.name), 'utf8');
    assert.doesNotMatch(content, /Gemini 2\.5 Flash/i, `${entry.name} still references Gemini 2.5 Flash`);
    assert.doesNotMatch(content, /\/Users\//, `${entry.name} still contains a hardcoded /Users/ path`);
  }

  // Verify markdown builders emit active model metadata and repo-relative rubric links
  const activeConfig = resolveGeminiModelConfig({ nodeEnv: 'development' });
  const getMoreIdeasMd = buildGetMoreIdeasMarkdown([], '2026-12-25T00:00:00.000Z');
  assert.match(getMoreIdeasMd, new RegExp(activeConfig.id));
  assert.match(getMoreIdeasMd, /\[evals\/gemini-quality-rubric\.md\]\(evals\/gemini-quality-rubric\.md\)/);

  const multiRoundMd = buildMultiRoundMarkdown([], '2026-12-25T00:00:00.000Z', { activeConfiguration: activeConfig });
  assert.match(multiRoundMd, new RegExp(activeConfig.id));
  assert.match(multiRoundMd, /\[evals\/gemini-quality-rubric\.md\]\(evals\/gemini-quality-rubric\.md\)/);

  const translationEvalMd = buildTranslationEvalMarkdown([], '2026-12-25T00:00:00.000Z');
  assert.match(translationEvalMd, new RegExp(activeConfig.id));
  assert.doesNotMatch(translationEvalMd, /Gemini 2\.5 Flash/i);
});

test('quality-eval workflow runs on path-filtered PRs, workflow_dispatch, and weekly cron with spend cap and valid smoke case IDs', async () => {
  const workflowText = await readFile(path.join(repoRoot, '.github', 'workflows', 'quality-eval.yml'), 'utf8');
  const ciText = await readFile(path.join(repoRoot, '.github', 'workflows', 'ci.yml'), 'utf8');

  // Separate quality-eval workflow checks
  assert.match(workflowText, /pull_request:/);
  assert.match(workflowText, /paths:/);
  assert.match(workflowText, /services\/translationPrompt\.js/);
  assert.match(workflowText, /services\/languageGuard\.js/);
  assert.match(workflowText, /services\/geminiConfig\.js/);
  assert.match(workflowText, /evals\/\*\*/);
  assert.match(workflowText, /schedule:/);
  assert.match(workflowText, /cron:/);
  assert.match(workflowText, /workflow_dispatch:/);
  assert.match(workflowText, /--phase-budget-usd=/);
  assert.match(workflowText, /GEMINI_API_KEY/);
  assert.match(workflowText, /upload-artifact@v4/);

  // Smoke case IDs referenced by quality-eval.yml must all exist in the migration corpus
  const caseIdsMatch = workflowText.match(/--case-ids=([a-z0-9,-]+)/i);
  assert.ok(caseIdsMatch, 'Expected quality-eval.yml smoke step to specify --case-ids=');
  const smokeIds = caseIdsMatch[1].split(',').filter(Boolean);
  assert.ok(smokeIds.length >= 5, 'Expected smoke run to cover multiple live-branch cases');
  const corpus = await loadMigrationCorpus(path.join(repoRoot, 'evals', 'gemini-migration-prompt-set.json'));
  const corpusIds = new Set(corpus.cases.map((item) => item.id));
  for (const id of smokeIds) {
    assert.ok(corpusIds.has(id), `Smoke case ID "${id}" in quality-eval.yml does not exist in migration corpus`);
  }

  // Workflow must align per-run ledger budgetNanoUsd with --phase-budget-usd and gate row-level verdicts
  assert.match(workflowText, /ledger\.budgetNanoUsd = 1000000000;/);
  assert.match(workflowText, /--phase-budget-usd=1\.00/);
  assert.match(workflowText, /ledger\.budgetNanoUsd = 5000000000;/);
  assert.match(workflowText, /--phase-budget-usd=5\.00/);
  assert.match(workflowText, /postprocessedVerdict === "Fail" \|\| row\.postprocessedVerdict === "Error"/);
  assert.match(workflowText, /failedRows\.length === 0/);
  assert.match(workflowText, /unscoredRows\.length === 0/);

  // ci.yml must remain deterministic and free of live Gemini API calls
  assert.doesNotMatch(ciText, /GEMINI_API_KEY/);
  assert.doesNotMatch(ciText, /run-model-bakeoff/);
});

test('readSpendLedger accepts zero-spend CI ledgers initialized to $1 and $5 per-run budgets', async (t) => {
  const baseLedger = await readJson(CANONICAL_SPEND_LEDGER_RELATIVE_PATH);
  const tempRoot = await mkdtemp(path.join(os.tmpdir(), 'declarative-ci-ledger-'));
  t.after(() => rm(tempRoot, { recursive: true, force: true }));

  const tempLedgerPath = path.join(tempRoot, CANONICAL_SPEND_LEDGER_RELATIVE_PATH);
  await mkdir(path.dirname(tempLedgerPath), { recursive: true });

  for (const [budgetUsd, budgetNanoUsd] of [
    [1, 1_000_000_000],
    [5, 5_000_000_000],
  ]) {
    await writeFile(tempLedgerPath, `${JSON.stringify({ ...baseLedger, budgetNanoUsd }, null, 2)}\n`);
    const loaded = await readSpendLedger({ repoRoot: tempRoot, budgetUsd });
    assert.equal(loaded.budgetNanoUsd, budgetNanoUsd);
    assert.equal(loaded.totalSpendNanoUsd, 0);
  }
});
