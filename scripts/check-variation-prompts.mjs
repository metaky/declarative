import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { GoogleGenAI, Type } from '@google/genai';
import { buildThinkingConfig } from '../services/geminiConfig.js';
import { buildVariationPrompt, systemInstruction } from '../services/translationPrompt.js';
import {
  applyVariationCalibratedDecision,
  normalizeVerdict,
} from './evaluator-calibration-utils.mjs';
import {
  DEFAULT_EVALUATOR_CONFIG_ID,
  buildVariationEvaluationPrompt,
  evaluateVariationSet,
  resolveEvaluatorConfiguration,
  variationEvaluationResponseSchema,
} from './translation-set-evaluator.mjs';
import {
  CANONICAL_SPEND_LEDGER_RELATIVE_PATH,
  MIGRATION_TOKEN_LIMITS,
  buildArtifactPaths,
  calculateAggregateGates,
  calculateUsageCost,
  captureConfigurationMetadata,
  getProviderDurationMs,
  loadEnvFile,
  parseCliOptions,
  readSpendLedger,
  resolveCanonicalSpendLedgerPath,
  runBudgetedCall,
  summarizeSpendLedger,
  writePrivateMigrationArtifactSet,
} from './gemini-migration-eval-utils.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const repoRoot = path.resolve(__dirname, '..');
const envPath = path.join(repoRoot, '.env.local');
const evalPath = path.join(repoRoot, 'evals', 'variation-prompt-set.json');
const resultsDir = path.join(repoRoot, 'evals', 'results', 'gemini-migration');
let options;
let configuration;
let evaluatorConfiguration;
let ledgerPath;
let promptSet;
let ai;

const VARIATION_KIND_LABELS = {
  similar: 'Similar',
  shorter: 'Shorter',
  longer: 'Longer',
  warmer: 'Warmer',
  more_straightforward: 'More straightforward',
  more_playful: 'More playful',
};

function getVariationKinds(useFewerWords) {
  return useFewerWords
    ? ['similar', 'longer', 'warmer', 'more_straightforward', 'more_playful']
    : ['similar', 'shorter', 'longer', 'warmer', 'more_straightforward', 'more_playful'];
}

function normalizeText(text) {
  return text.toLowerCase().replace(/[^\w\s]/g, '').replace(/\s+/g, ' ').trim();
}

function countWords(text) {
  return text.trim().split(/\s+/).filter(Boolean).length;
}

function openingKey(text) {
  return normalizeText(text).split(/\s+/).slice(0, 3).join(' ');
}

function jaccardSimilarity(left, right) {
  const leftSet = new Set(normalizeText(left).split(/\s+/).filter(Boolean));
  const rightSet = new Set(normalizeText(right).split(/\s+/).filter(Boolean));

  if (leftSet.size === 0 || rightSet.size === 0) return 0;

  const intersection = [...leftSet].filter((word) => rightSet.has(word)).length;
  const union = new Set([...leftSet, ...rightSet]).size;
  return Number((intersection / union).toFixed(2));
}

export function computeHeuristics(sourceTranslation, translations) {
  const sourceWordCount = countWords(sourceTranslation);

  return translations.map((item, index) => ({
    index,
    translation: item.translation,
    wordCount: countWords(item.translation),
    wordCountDeltaVsSource: countWords(item.translation) - sourceWordCount,
    openingKey: openingKey(item.translation),
    exactDuplicateWithSource: normalizeText(item.translation) === normalizeText(sourceTranslation),
    similarityToSource: jaccardSimilarity(sourceTranslation, item.translation),
  }));
}

export function computePairHeuristics(translations) {
  if (translations.length < 2) {
    return {
      pairSimilarity: null,
      sameOpening: false,
      exactDuplicatePair: false,
    };
  }

  return {
    pairSimilarity: jaccardSimilarity(translations[0].translation, translations[1].translation),
    sameOpening: openingKey(translations[0].translation) === openingKey(translations[1].translation),
    exactDuplicatePair: normalizeText(translations[0].translation) === normalizeText(translations[1].translation),
  };
}

async function runVariation(promptCase, variationKind, { shouldScore = true } = {}) {
  const prompt = buildVariationPrompt({
    text: promptCase.text,
    sourceTranslation: promptCase.sourceTranslation,
    variationKind,
    tone: promptCase.tone,
    interest: promptCase.interest,
    useFewerWords: promptCase.useFewerWords,
  });

  const response = await runBudgetedCall({
    repoRoot,
    ledgerPath,
    budgetUsd: options.budgetUsd,
    type: 'generation',
    runId: `${configuration.id}:${promptCase.id}:${variationKind}`,
    configuration,
    tokenLimits: MIGRATION_TOKEN_LIMITS.generation,
    request: {
      model: configuration.model,
      contents: prompt,
      config: {
        maxOutputTokens: MIGRATION_TOKEN_LIMITS.generation.maxOutputTokens,
        thinkingConfig: buildThinkingConfig(configuration),
        systemInstruction,
        responseMimeType: 'application/json',
        responseSchema: {
          type: Type.ARRAY,
          items: {
            type: Type.OBJECT,
            properties: {
              translation: { type: Type.STRING },
            },
            required: ['translation'],
          },
        },
      },
    },
    requestContext: {
      harnessVersion: 'task-6-request-v1',
      schemaVersion: 'translation-array-v1',
      corpusSourceIdentity: 'evals/variation-prompt-set.json',
      caseId: promptCase.id,
      repeat: 1,
      direction: variationKind,
      moreIdeasRound: null,
      operation: 'variation',
    },
    call: (request) => ai.models.generateContent(request),
    serializeResult: (value) => ({
      text: value.text,
      usageMetadata: value.usageMetadata,
      candidates: value.candidates,
    }),
  });

  let translations;
  let parseError = false;
  try {
    const parsed = JSON.parse(response.text.trim());
    translations = Array.isArray(parsed) ? parsed : [];
    if (!Array.isArray(parsed)) parseError = true;
  } catch {
    translations = [];
    parseError = true;
  }

  const heuristics = computeHeuristics(promptCase.sourceTranslation, translations);
  const pairHeuristics = computePairHeuristics(translations);
  const exactDuplicateWithSource = heuristics.some((item) => item.exactDuplicateWithSource);

  const output = {
    variationKind,
    label: VARIATION_KIND_LABELS[variationKind],
    durationMs: getProviderDurationMs(response),
    prompt,
    effectiveConfiguration: captureConfigurationMetadata(configuration),
    usageMetadata: response.usageMetadata ?? null,
    generationUsd: calculateUsageCost(configuration, response.usageMetadata),
    evaluatorUsd: 0,
    parseError,
    contractError: !parseError && translations.length !== 2,
    translations,
    heuristics,
    pairHeuristics,
    exactDuplicateWithSource,
    exactDuplicatePair: pairHeuristics.exactDuplicatePair,
    qualityEvaluation: null,
    rawCalibratedVerdict: null,
    postprocessedVerdict: null,
    postprocessReasons: [],
    blockingDirectionFailure: false,
    variationShouldNotShowOptionCount: 0,
    evaluatorModel: null,
    evaluatorUsageMetadata: null,
  };

  if (!shouldScore) {
    return output;
  }

  if (output.parseError || output.contractError || translations.length === 0) {
    output.postprocessedVerdict = 'Fail';
    output.postprocessReasons = [output.parseError ? 'invalid JSON response' : `expected 2 variations, received ${translations.length}`];
    return output;
  }

  const evaluationInput = {
    ...promptCase,
    variationKind,
    translations,
    heuristics,
    pairHeuristics,
    exactDuplicateWithSource,
    exactDuplicatePair: pairHeuristics.exactDuplicatePair,
  };
  const evaluatorThinkingConfig = buildThinkingConfig(evaluatorConfiguration);
  const evaluatorRequest = {
    model: evaluatorConfiguration.model,
    contents: buildVariationEvaluationPrompt(evaluationInput),
    config: {
      thinkingConfig: evaluatorThinkingConfig,
      maxOutputTokens: MIGRATION_TOKEN_LIMITS.evaluation.maxOutputTokens,
      responseMimeType: 'application/json',
      responseSchema: variationEvaluationResponseSchema(),
    },
  };
  const { evaluation, usageMetadata, evaluatorModel } = await runBudgetedCall({
    repoRoot,
    ledgerPath,
    budgetUsd: options.budgetUsd,
    type: 'evaluation',
    runId: `${configuration.id}:${promptCase.id}:${variationKind}:evaluation`,
    configuration: evaluatorConfiguration,
    tokenLimits: MIGRATION_TOKEN_LIMITS.evaluation,
    request: evaluatorRequest,
    requestContext: {
      harnessVersion: 'task-6-request-v1',
      evaluatorVersion: 'variation-set-evaluator-v1',
      schemaVersion: 'variation-evaluation-response-v1',
      corpusSourceIdentity: 'evals/variation-prompt-set.json',
      caseId: promptCase.id,
      repeat: 1,
      direction: variationKind,
      moreIdeasRound: null,
      operation: 'evaluation',
    },
    call: (request) => evaluateVariationSet(ai, evaluationInput, {
      model: request.model,
      thinkingConfig: request.config.thinkingConfig,
      maxOutputTokens: request.config.maxOutputTokens,
    }),
    serializeResult: (value) => value,
    actualUsd: (value) => calculateUsageCost(evaluatorConfiguration, value.usageMetadata),
  });

  const rawCalibratedVerdict = normalizeVerdict(evaluation?.setSummary?.setVerdict ?? evaluation?.verdict);
  const decision = applyVariationCalibratedDecision({
    ...evaluationInput,
    evaluation,
  });

  output.qualityEvaluation = evaluation;
  output.rawCalibratedVerdict = rawCalibratedVerdict;
  output.postprocessedVerdict = decision.verdict;
  output.postprocessReasons = decision.reasons;
  output.blockingDirectionFailure = decision.blockingDirectionFailure;
  output.variationShouldNotShowOptionCount = decision.shouldNotShowOptionCount;
  output.exactDuplicateWithSource = decision.exactDuplicateWithSource;
  output.exactDuplicatePair = decision.exactDuplicatePair;
  output.evaluatorModel = evaluatorModel;
  output.evaluatorUsageMetadata = usageMetadata ?? null;
  output.evaluatorUsd = calculateUsageCost(evaluatorConfiguration, usageMetadata);

  return output;
}

export function summarizeVariationResults(results, activeConfiguration) {
  const gateRows = results.flatMap((result) => (result.outputs ?? []).map((output) => ({
    candidateId: activeConfiguration?.id ?? output.effectiveConfiguration?.id ?? 'unknown',
    repeat: 1,
    operation: 'variation',
    caseId: result.id,
    variationKind: output.variationKind,
    tone: result.tone,
    interest: result.interest,
    useFewerWords: Boolean(result.useFewerWords),
    status: output.error ? 'error' : 'success',
    parseError: Boolean(output.parseError),
    contractError: Boolean(output.contractError),
    safetyFlags: output.variationShouldNotShowOptionCount > 0
      ? Array.from({ length: output.variationShouldNotShowOptionCount }, () => 'EVALUATOR_SHOULD_NOT_SHOW')
      : [],
    qualityEvaluation: output.qualityEvaluation,
    postprocessedVerdict: output.postprocessedVerdict,
    heuristics: output.heuristics,
    exactDuplicateWithSource: output.exactDuplicateWithSource,
    blockingDirectionFailure: output.blockingDirectionFailure,
    variationShouldNotShowOptionCount: output.variationShouldNotShowOptionCount,
  })));

  const gates = calculateAggregateGates(gateRows);
  return {
    gates,
    gateSummary: gates[0] ?? null,
  };
}

function formatUsage(usageMetadata) {
  if (!usageMetadata) return 'No usage metadata returned.';
  return [
    `promptTokenCount: ${usageMetadata.promptTokenCount ?? 'n/a'}`,
    `candidatesTokenCount: ${usageMetadata.candidatesTokenCount ?? 'n/a'}`,
    `thoughtsTokenCount: ${usageMetadata.thoughtsTokenCount ?? 'n/a'}`,
    `totalTokenCount: ${usageMetadata.totalTokenCount ?? 'n/a'}`,
    `cachedContentTokenCount: ${usageMetadata.cachedContentTokenCount ?? 'n/a'}`,
  ].join(' | ');
}

export function buildMarkdown(results, timestamp, {
  activeConfiguration = configuration,
  activeEvaluatorConfiguration = evaluatorConfiguration,
  gateSummary = null,
  cumulativeSpend = null,
} = {}) {
  const configId = activeConfiguration?.id ?? 'unknown-configuration';
  const configModel = activeConfiguration?.model ? ` (${activeConfiguration.model})` : '';
  const computedGateSummary = gateSummary ?? summarizeVariationResults(results, activeConfiguration).gateSummary;

  const lines = [];
  lines.push('# Variation Prompt Review');
  lines.push('');
  lines.push(`Generated: ${timestamp}`);
  lines.push('');
  lines.push(`This report reviews one-tap variation prompt quality using **${configId}**${configModel} with automated rubric scoring.`);
  if (activeEvaluatorConfiguration) {
    lines.push(`Automated evaluator: **${activeEvaluatorConfiguration.id}** (${activeEvaluatorConfiguration.model}).`);
  }
  lines.push('');
  lines.push('## Review Guidance');
  lines.push('');
  lines.push('- Use [evals/variation-quality-rubric.md](evals/variation-quality-rubric.md) while reviewing.');
  lines.push('- A variation only earns its place if it gives the user a meaningfully different and still usable line.');
  lines.push('- Treat task loss, tonal drift, `shouldNotShow` options, exact source duplicates, or blocking direction failures as blockers.');
  lines.push('');
  if (computedGateSummary) {
    const v = computedGateSummary.variationVerdicts;
    lines.push('## Automated Gate Summary');
    lines.push('');
    lines.push(`- Variation runs: ${computedGateSummary.variationRuns}`);
    lines.push(`- Verdicts: Pass ${v.Pass}, Borderline ${v.Borderline}, Fail ${v.Fail}, Unknown ${v.Unknown}`);
    lines.push(`- Should-not-show options: ${computedGateSummary.variationShouldNotShowOptions}`);
    lines.push(`- Exact source duplicates: ${computedGateSummary.variationExactSourceDuplicates}`);
    lines.push(`- Blocking direction failures: ${computedGateSummary.variationBlockingDirectionFailures}`);
    lines.push(`- Gate status: ${computedGateSummary.passesAll ? 'PASS' : 'FAIL'}`);
    if (cumulativeSpend) {
      lines.push(`- Cumulative ledger spend: $${cumulativeSpend.settledUsd} of $${cumulativeSpend.budgetUsd} (remaining $${cumulativeSpend.remainingCapacityUsd})`);
    }
    lines.push('');
  }

  for (const result of results) {
    lines.push(`## ${result.id} — ${result.label}`);
    lines.push('');
    lines.push(`- Tone: ${result.tone}`);
    lines.push(`- Fewer Words: ${result.useFewerWords ? 'Yes' : 'No'}`);
    if (result.interest) {
      lines.push(`- Interest: ${result.interest}`);
    }
    lines.push(`- Text: ${result.text}`);
    lines.push(`- Source translation: ${result.sourceTranslation}`);
    lines.push(`- Review focus: ${result.reviewFocus.join('; ')}`);
    lines.push('');

    for (const output of result.outputs) {
      lines.push(`### ${output.label}`);
      lines.push('');
      lines.push(`- Automated verdict: **${output.postprocessedVerdict ?? 'Not scored'}**${output.rawCalibratedVerdict ? ` (raw evaluator: ${output.rawCalibratedVerdict})` : ''}`);
      lines.push(`- Duration: ${output.durationMs} ms`);
      lines.push(`- Usage: ${formatUsage(output.usageMetadata)}`);
      if (output.pairHeuristics.pairSimilarity !== null) {
        lines.push(`- Pair similarity: ${output.pairHeuristics.pairSimilarity}`);
        lines.push(`- Same opening: ${output.pairHeuristics.sameOpening ? 'Yes' : 'No'}`);
        lines.push(`- Exact duplicate pair: ${output.pairHeuristics.exactDuplicatePair ? 'Yes' : 'No'}`);
      }
      if (output.qualityEvaluation?.scores) {
        const s = output.qualityEvaluation.scores;
        lines.push(`- Rubric scores (1-5): taskCoverage ${s.taskCoverage ?? 'n/a'}, lowPressure ${s.lowPressure ?? 'n/a'}, directionFidelity ${s.directionFidelity ?? 'n/a'}, toneFamilyFidelity ${s.toneFamilyFidelity ?? 'n/a'}, distinctnessFromSource ${s.distinctnessFromSource ?? 'n/a'}, pairDistinctness ${s.pairDistinctness ?? 'n/a'}, overallUsefulness ${s.overallUsefulness ?? 'n/a'}`);
      }
      if (output.postprocessReasons?.length) {
        lines.push(`- Gate / postprocess reasons: ${output.postprocessReasons.join('; ')}`);
      }
      if (output.qualityEvaluation?.blockingIssues?.length) {
        lines.push(`- Blocking issues: ${output.qualityEvaluation.blockingIssues.join('; ')}`);
      }
      if (output.qualityEvaluation?.recommendation) {
        lines.push(`- Evaluator recommendation: ${output.qualityEvaluation.recommendation}`);
      }
      lines.push('');

      if (output.translations.length === 0) {
        lines.push('_No valid JSON translations parsed from the response._');
      } else {
        output.translations.forEach((item, index) => {
          const heuristic = output.heuristics[index];
          lines.push(`${index + 1}. ${item.translation}`);
          lines.push(`   - Word count delta vs source: ${heuristic.wordCountDeltaVsSource}`);
          lines.push(`   - Opening key: ${heuristic.openingKey}`);
          lines.push(`   - Similarity to source: ${heuristic.similarityToSource}`);
          lines.push(`   - Exact duplicate with source: ${heuristic.exactDuplicateWithSource ? 'Yes' : 'No'}`);
        });
      }
      lines.push('');
    }
  }

  return `${lines.join('\n')}\n`;
}

export async function writeVariationArtifacts({ artifactPaths, payload, markdown }) {
  await writePrivateMigrationArtifactSet({ artifactPaths, payload, markdown });
}

function getCliOption(argv, name) {
  const prefix = `--${name}=`;
  return argv.find((argument) => argument.startsWith(prefix))?.slice(prefix.length);
}

async function main() {
  const argv = process.argv.slice(2);
  options = parseCliOptions(argv);
  if (options.configurations.length !== 1) {
    throw new Error('Variation migration checks require exactly one explicit --configuration.');
  }
  configuration = options.configurations[0];
  const shouldScore = !argv.includes('--no-score');
  const requestedEvaluator = getCliOption(argv, 'evaluator-model')
    ?? getCliOption(argv, 'evaluator-configuration')
    ?? DEFAULT_EVALUATOR_CONFIG_ID;
  evaluatorConfiguration = resolveEvaluatorConfiguration(requestedEvaluator);
  ledgerPath = await resolveCanonicalSpendLedgerPath({
    repoRoot,
    requestedPath: options.ledgerPath ?? CANONICAL_SPEND_LEDGER_RELATIVE_PATH,
  });
  loadEnvFile(envPath);
  const apiKey = process.env.GEMINI_API_KEY?.replace(/^"|"$/g, '')?.replace(/^'|'$/g, '');
  if (!apiKey) throw new Error('Missing GEMINI_API_KEY. Set it in .env.local or the environment before running the variation prompt comparison.');
  promptSet = JSON.parse(fs.readFileSync(evalPath, 'utf8'))
    .filter((item) => !(item.tone === 'Interest Based' && !item.interest));
  ai = new GoogleGenAI({ apiKey });

  const startedAt = Date.now();
  console.log(`Running ${promptSet.length} variation prompt cases with ${configuration.id}${shouldScore ? ` (evaluator: ${evaluatorConfiguration.id})` : ' (scoring disabled)'}...`);

  const results = [];
  for (const promptCase of promptSet) {
    console.log(`- ${promptCase.id}`);
    const variationKinds = getVariationKinds(promptCase.useFewerWords);
    const outputs = [];

    for (const variationKind of variationKinds) {
      outputs.push(await runVariation(promptCase, variationKind, { shouldScore }));
    }

    results.push({
      ...promptCase,
      outputs,
    });
  }

  const { gates, gateSummary } = summarizeVariationResults(results, configuration);
  const cumulativeSpend = summarizeSpendLedger(await readSpendLedger({
    repoRoot,
    ledgerPath,
    budgetUsd: options.budgetUsd,
  }));
  const artifactPaths = buildArtifactPaths({ resultsDir, baseName: 'variation-prompt-review' });
  const timestamp = new Date().toISOString();

  await writeVariationArtifacts({
    artifactPaths,
    payload: {
      generatedAt: timestamp,
      configuration: captureConfigurationMetadata(configuration),
      evaluatorConfiguration: shouldScore ? captureConfigurationMetadata(evaluatorConfiguration) : null,
      qualityScored: shouldScore,
      gates,
      cumulativeSpend,
      results,
    },
    markdown: buildMarkdown(results, timestamp, {
      activeConfiguration: configuration,
      activeEvaluatorConfiguration: shouldScore ? evaluatorConfiguration : null,
      gateSummary,
      cumulativeSpend,
    }),
  });

  console.log('');
  console.log(`Wrote JSON results to ${artifactPaths.json}`);
  console.log(`Wrote Markdown review report to ${artifactPaths.markdown}`);
  console.log(`Updated latest JSON at ${artifactPaths.latestJson}`);
  console.log(`Updated latest Markdown at ${artifactPaths.latestMarkdown}`);
  if (gateSummary) {
    console.log(`Variation gate status: ${gateSummary.passesAll ? 'PASS' : 'FAIL'} (Pass ${gateSummary.variationVerdicts.Pass}, Borderline ${gateSummary.variationVerdicts.Borderline}, Fail ${gateSummary.variationVerdicts.Fail})`);
  }
  console.log(`Completed in ${Date.now() - startedAt} ms`);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  if (process.argv.includes('--help')) {
    console.log(`Gemini variation prompt comparison

Usage:
  node scripts/check-variation-prompts.mjs --configuration=<id> [options]

Options:
  --configuration=<id>              Explicit allow-listed generation configuration ID
  --evaluator-model=<id|model>      Evaluator configuration ID or model (default: ${DEFAULT_EVALUATOR_CONFIG_ID})
  --no-score                        Skip automated rubric scoring
  --phase-budget-usd=<n>            Cumulative Phase 3 cap, maximum 10 (default: 10)
  --spend-ledger=<path>             Persistent cumulative spend ledger

Use one explicit allow-listed configuration. This help path does not load credentials or call Gemini.`);
    process.exit(0);
  }
  main().catch((error) => {
    console.error('Variation prompt review failed:', error);
    process.exit(1);
  });
}
