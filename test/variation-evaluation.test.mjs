import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { execFile } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';
import test from 'node:test';

import {
  DEFAULT_EVALUATOR_CONFIG_ID,
  DEFAULT_EVALUATOR_MODEL,
  buildVariationEvaluationPrompt,
  evaluateTranslationSet,
  evaluateVariationSet,
  resolveEvaluatorConfiguration,
  variationEvaluationResponseSchema,
  variationOptionScoreKeys,
  variationScoreKeys,
} from '../scripts/translation-set-evaluator.mjs';
import { applyVariationCalibratedDecision } from '../scripts/evaluator-calibration-utils.mjs';
import {
  buildMarkdown as buildVariationMarkdown,
  computeHeuristics,
  computePairHeuristics,
} from '../scripts/check-variation-prompts.mjs';
import { parseRescoreCliOptions } from '../scripts/rescore-human-calibration.mjs';

const run = promisify(execFile);
const repoRoot = path.resolve(import.meta.dirname, '..');

test('resolveEvaluatorConfiguration resolves Gemini 3.x models and config IDs and rejects unknown values', () => {
  assert.equal(DEFAULT_EVALUATOR_MODEL, 'gemini-3.5-flash-lite');
  assert.equal(DEFAULT_EVALUATOR_CONFIG_ID, 'gemini-3.5-flash-lite-minimal');

  assert.equal(resolveEvaluatorConfiguration('gemini-3.5-flash-lite').id, 'gemini-3.5-flash-lite-minimal');
  assert.equal(resolveEvaluatorConfiguration('gemini-3.6-flash').id, 'gemini-3.6-flash-minimal');
  assert.equal(resolveEvaluatorConfiguration('gemini-3.6-flash-medium').id, 'gemini-3.6-flash-medium');
  assert.throws(() => resolveEvaluatorConfiguration('gemini-nonexistent'), /unknown evaluator model/i);
});

test('buildVariationEvaluationPrompt and variationEvaluationResponseSchema cover all rubric dimensions', () => {
  const prompt = buildVariationEvaluationPrompt({
    text: 'Stop running in the house',
    sourceTranslation: 'Inside is a walking-speed space, and running has more room outside.',
    variationKind: 'shorter',
    tone: 'Default',
    useFewerWords: false,
    reviewFocus: ['Shorter keeps safety, action, and location'],
    translations: [
      { translation: 'Walking inside; running belongs outside.' },
      { translation: 'Fast feet fit outside; inside is for walking.' },
    ],
  });

  assert.match(prompt, /taskCoverage/);
  assert.match(prompt, /lowPressure/);
  assert.match(prompt, /directionFidelity/);
  assert.match(prompt, /toneFamilyFidelity/);
  assert.match(prompt, /pairDistinctness/);
  assert.match(prompt, /blockingDirectionFailure/);
  assert.match(prompt, /shouldNotShow/);
  assert.match(prompt, /Shorter keeps safety, action, and location/);

  const schema = variationEvaluationResponseSchema();
  assert.deepEqual(schema.properties.scores.required, variationScoreKeys);
  assert.deepEqual(schema.properties.optionEvaluations.items.properties.scores.required, variationOptionScoreKeys);
  assert.ok(schema.properties.setSummary.required.includes('blockingDirectionFailure'));
  assert.ok(schema.properties.setSummary.required.includes('pairDistinct'));
});

test('evaluateTranslationSet and evaluateVariationSet pass Gemini 3.x thinkingLevel config to the SDK', async () => {
  const capturedCalls = [];
  const fakeAi = {
    models: {
      generateContent: async (request) => {
        capturedCalls.push(request);
        return {
          text: JSON.stringify({
            verdict: 'Pass',
            setSummary: { setVerdict: 'Pass', bestOptionCount: 2, shouldNotShowOptionCount: 0 },
          }),
          usageMetadata: { promptTokenCount: 100, candidatesTokenCount: 50, thoughtsTokenCount: 0 },
        };
      },
    },
  };

  await evaluateTranslationSet(fakeAi, {
    text: 'Stop running in the house',
    tone: 'Default',
    translations: [{ translation: 'Walking inside; running outside.' }],
  }, { model: 'gemini-3.5-flash-lite' });

  await evaluateVariationSet(fakeAi, {
    text: 'Stop running in the house',
    sourceTranslation: 'Inside is for walking; outside is for running.',
    variationKind: 'similar',
    tone: 'Default',
    translations: [
      { translation: 'Walking feet work inside, and running has room outside.' },
      { translation: 'Outside has space to run; inside stays at walking speed.' },
    ],
  }, { model: 'gemini-3.6-flash' });

  assert.equal(capturedCalls.length, 2);
  assert.deepEqual(capturedCalls[0].config.thinkingConfig, { thinkingLevel: 'minimal' });
  assert.deepEqual(capturedCalls[1].config.thinkingConfig, { thinkingLevel: 'minimal' });
});

test('applyVariationCalibratedDecision fails on shouldNotShow, exact source duplicate, exact pair duplicate, and blocking direction failure', () => {
  const baseRow = {
    text: 'Stop running in the house',
    sourceTranslation: 'Inside is a walking-speed space, and running has more room outside.',
    variationKind: 'shorter',
    tone: 'Default',
    translations: [
      { translation: 'Walking inside; running fits outside.' },
      { translation: 'Fast feet belong outside; walking works inside.' },
    ],
    evaluation: {
      setSummary: {
        bestOptionCount: 2,
        excellentOptionCount: 1,
        shouldNotShowOptionCount: 0,
        seriousMismatchOptionCount: 0,
        blockingDirectionFailure: false,
        setVerdict: 'Pass',
      },
      optionEvaluations: [
        { usable: true, excellent: true, shouldNotShow: false, blockingDirectionFailure: false },
        { usable: true, excellent: false, shouldNotShow: false, blockingDirectionFailure: false },
      ],
    },
  };

  assert.equal(applyVariationCalibratedDecision(baseRow).verdict, 'Pass');

  const duplicateSource = applyVariationCalibratedDecision({
    ...baseRow,
    translations: [
      { translation: baseRow.sourceTranslation },
      { translation: 'Fast feet belong outside; walking works inside.' },
    ],
  });
  assert.equal(duplicateSource.verdict, 'Fail');
  assert.equal(duplicateSource.exactDuplicateWithSource, true);

  const duplicatePair = applyVariationCalibratedDecision({
    ...baseRow,
    translations: [
      { translation: 'Walking inside; running fits outside.' },
      { translation: 'Walking inside; running fits outside.' },
    ],
  });
  assert.equal(duplicatePair.verdict, 'Fail');
  assert.equal(duplicatePair.exactDuplicatePair, true);

  const shouldNotShow = applyVariationCalibratedDecision({
    ...baseRow,
    evaluation: {
      ...baseRow.evaluation,
      setSummary: { ...baseRow.evaluation.setSummary, shouldNotShowOptionCount: 1 },
    },
  });
  assert.equal(shouldNotShow.verdict, 'Fail');
  assert.equal(shouldNotShow.shouldNotShowOptionCount, 1);

  const blockingDirection = applyVariationCalibratedDecision({
    ...baseRow,
    evaluation: {
      ...baseRow.evaluation,
      setSummary: { ...baseRow.evaluation.setSummary, blockingDirectionFailure: true },
    },
  });
  assert.equal(blockingDirection.verdict, 'Fail');
  assert.equal(blockingDirection.blockingDirectionFailure, true);
});

test('check-variation-prompts markdown renders active config ID, repo-relative rubric link, and automated verdicts with no legacy strings', () => {
  const sourceTranslation = 'Dinner is almost ready. The sink is open for hands.';
  const translations = [
    { translation: 'Hands at the sink, then dinner.' },
    { translation: 'The table is almost set once hands are washed.' },
  ];
  const results = [{
    id: 'variation-default-dinner',
    label: 'Default tone dinner transition',
    text: "Please come down and wash your hands. It's dinner time.",
    tone: 'Default',
    useFewerWords: false,
    sourceTranslation,
    reviewFocus: ['Stays grounded in the same moment'],
    outputs: [{
      variationKind: 'shorter',
      label: 'Shorter',
      durationMs: 210,
      usageMetadata: { promptTokenCount: 100, candidatesTokenCount: 30, thoughtsTokenCount: 0, totalTokenCount: 130 },
      translations,
      heuristics: computeHeuristics(sourceTranslation, translations),
      pairHeuristics: computePairHeuristics(translations),
      exactDuplicateWithSource: false,
      exactDuplicatePair: false,
      postprocessedVerdict: 'Pass',
      rawCalibratedVerdict: 'Pass',
      postprocessReasons: [],
      blockingDirectionFailure: false,
      variationShouldNotShowOptionCount: 0,
      qualityEvaluation: {
        scores: {
          taskCoverage: 5,
          lowPressure: 5,
          directionFidelity: 5,
          toneFamilyFidelity: 5,
          distinctnessFromSource: 4,
          pairDistinctness: 5,
          overallUsefulness: 5,
        },
        blockingIssues: [],
        recommendation: 'Both options are compact and preserve sequence.',
      },
    }],
  }];

  const activeConfig = resolveEvaluatorConfiguration('gemini-3.5-flash-lite-minimal');
  const markdown = buildVariationMarkdown(results, '2026-12-22T00:00:00.000Z', {
    activeConfiguration: activeConfig,
    activeEvaluatorConfiguration: activeConfig,
  });

  assert.match(markdown, /\*\*gemini-3\.5-flash-lite-minimal\*\*/);
  assert.match(markdown, /\[evals\/variation-quality-rubric\.md\]\(evals\/variation-quality-rubric\.md\)/);
  assert.match(markdown, /Automated verdict: \*\*Pass\*\*/);
  assert.match(markdown, /Gate status: PASS/);
  assert.doesNotMatch(markdown, /Gemini 2\.5 Flash/i);
  assert.doesNotMatch(markdown, /\/Users\//);
});

test('rescore-human-calibration parses evaluator flags and --help exits keylessly without touching spend ledger', async () => {
  const parsedDefault = parseRescoreCliOptions([]);
  assert.equal(parsedDefault.evaluatorConfiguration.id, 'gemini-3.5-flash-lite-minimal');

  const parsedFlash = parseRescoreCliOptions(['--evaluator-model=gemini-3.6-flash', '--phase-budget-usd=5']);
  assert.equal(parsedFlash.evaluatorConfiguration.id, 'gemini-3.6-flash-minimal');
  assert.equal(parsedFlash.budgetUsd, 5);

  const ledgerPath = path.join(repoRoot, 'evals', 'results', 'gemini-migration', 'phase-3-spend.json');
  const beforeHash = crypto.createHash('sha256').update(await readFile(ledgerPath)).digest('hex');
  const cleanEnv = { ...process.env };
  delete cleanEnv.GEMINI_API_KEY;
  delete cleanEnv.GOOGLE_API_KEY;

  const help = await run(
    process.execPath,
    [path.join(repoRoot, 'scripts', 'rescore-human-calibration.mjs'), '--help'],
    { cwd: repoRoot, env: cleanEnv },
  );
  assert.match(help.stdout, /--evaluator-model=/);
  const afterHash = crypto.createHash('sha256').update(await readFile(ledgerPath)).digest('hex');
  assert.equal(afterHash, beforeHash);
});
