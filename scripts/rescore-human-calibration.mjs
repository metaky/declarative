import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { GoogleGenAI } from '@google/genai';
import { buildThinkingConfig } from '../services/geminiConfig.js';
import {
  VALID_VERDICTS,
  applyCalibratedDecision,
  normalizeVerdict,
} from './evaluator-calibration-utils.mjs';
import {
  DEFAULT_EVALUATOR_CONFIG_ID,
  buildTranslationEvaluationPrompt,
  evaluateTranslationSet,
  resolveEvaluatorConfiguration,
  translationEvaluationResponseSchema,
} from './translation-set-evaluator.mjs';
import {
  CANONICAL_SPEND_LEDGER_RELATIVE_PATH,
  MIGRATION_TOKEN_LIMITS,
  calculateUsageCost,
  loadEnvFile,
  readSpendLedger,
  resolveCanonicalSpendLedgerPath,
  runBudgetedCall,
  summarizeSpendLedger,
} from './gemini-migration-eval-utils.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const repoRoot = path.resolve(__dirname, '..');
const envPath = path.join(repoRoot, '.env.local');
const inputPath = path.join(repoRoot, 'evals', 'human-calibration-set.json');
const resultsDir = path.join(repoRoot, 'evals', 'results');

const HELP = `Calibrated evaluator rescore against human-labeled calibration sets

Usage:
  node scripts/rescore-human-calibration.mjs [options]

Options:
  --evaluator-model=<id|model>  Evaluator configuration ID or model (default: ${DEFAULT_EVALUATOR_CONFIG_ID})
  --model=<id|model>            Alias for --evaluator-model
  --configuration=<id>          Alias for --evaluator-model
  --phase-budget-usd=<n>        Cumulative Phase 3 cap, maximum 10 (default: 10)
  --spend-ledger=<path>         Persistent cumulative spend ledger (default: ${CANONICAL_SPEND_LEDGER_RELATIVE_PATH})
  --rebuild-latest              Rebuild latest Markdown report from latest JSON without calling Gemini
  --help                        Show this help without loading credentials or calling Gemini
`;

export function parseRescoreCliOptions(argv = []) {
  const option = (name) => {
    const prefix = `--${name}=`;
    return argv.find((argument) => argument.startsWith(prefix))?.slice(prefix.length);
  };
  const requestedEvaluator = option('evaluator-model')
    ?? option('model')
    ?? option('configuration')
    ?? DEFAULT_EVALUATOR_CONFIG_ID;
  const evaluatorConfiguration = resolveEvaluatorConfiguration(requestedEvaluator);
  const budgetUsd = Number(option('phase-budget-usd') ?? 10);
  if (!Number.isFinite(budgetUsd) || budgetUsd <= 0 || budgetUsd > 10) {
    throw new Error('--phase-budget-usd must be greater than zero and no more than 10.');
  }
  return {
    evaluatorConfiguration,
    budgetUsd,
    ledgerPath: option('spend-ledger') ?? CANONICAL_SPEND_LEDGER_RELATIVE_PATH,
    rebuildLatest: argv.includes('--rebuild-latest'),
    help: argv.includes('--help'),
  };
}

function loadCalibration() {
  if (!fs.existsSync(inputPath)) {
    throw new Error(`Missing ${inputPath}. Run npm run quality:calibration-set first.`);
  }
  return JSON.parse(fs.readFileSync(inputPath, 'utf8'));
}

function formatCounts(items, selector) {
  const counts = items.reduce((memo, item) => {
    const verdict = normalizeVerdict(selector(item)) ?? 'Unknown';
    memo[verdict] = (memo[verdict] ?? 0) + 1;
    return memo;
  }, {});
  return `Pass ${counts.Pass ?? 0}, Borderline ${counts.Borderline ?? 0}, Fail ${counts.Fail ?? 0}, Unknown ${counts.Unknown ?? 0}`;
}

export function renderMarkdown(rows, timestamp, {
  evaluatorConfiguration = resolveEvaluatorConfiguration(DEFAULT_EVALUATOR_CONFIG_ID),
  cumulativeSpend = null,
} = {}) {
  const comparable = rows.filter((row) => VALID_VERDICTS.has(row.humanVerdict) && VALID_VERDICTS.has(row.calibratedVerdict));
  const agreements = comparable.filter((row) => row.humanVerdict === row.calibratedVerdict);
  const exactAgreement = comparable.length ? Math.round((agreements.length / comparable.length) * 100) : 0;
  const postprocessedComparable = rows.filter((row) => VALID_VERDICTS.has(row.humanVerdict) && VALID_VERDICTS.has(row.postprocessedVerdict));
  const postprocessedAgreements = postprocessedComparable.filter((row) => row.humanVerdict === row.postprocessedVerdict);
  const postprocessedDisagreements = postprocessedComparable.filter((row) => row.humanVerdict !== row.postprocessedVerdict);
  const postprocessedAgreement = postprocessedComparable.length ? Math.round((postprocessedAgreements.length / postprocessedComparable.length) * 100) : 0;
  const priorComparable = rows.filter((row) => VALID_VERDICTS.has(row.humanVerdict) && VALID_VERDICTS.has(row.priorAutomatedVerdict));
  const priorAgreements = priorComparable.filter((row) => row.humanVerdict === row.priorAutomatedVerdict);
  const priorAgreement = priorComparable.length ? Math.round((priorAgreements.length / priorComparable.length) * 100) : 0;
  const totalInputTokens = rows.reduce((sum, row) => sum + (row.usageMetadata?.promptTokenCount ?? 0), 0);
  const totalOutputTokens = rows.reduce((sum, row) => sum + (row.usageMetadata?.candidatesTokenCount ?? 0), 0);
  const totalThoughtTokens = rows.reduce((sum, row) => sum + (row.usageMetadata?.thoughtsTokenCount ?? 0), 0);
  const totalEvaluatorUsd = Number(rows.reduce((sum, row) => sum + (row.evaluatorUsd ?? 0), 0).toFixed(6));

  const lines = [];
  lines.push('# Calibrated Evaluator Check');
  lines.push('');
  lines.push(`Generated: ${timestamp}`);
  lines.push('');
  lines.push('This check re-scores the 40 human-labeled calibration sets without regenerating translations.');
  lines.push('');
  lines.push('## Summary');
  lines.push('');
  lines.push(`- Configuration: ${evaluatorConfiguration.id}`);
  lines.push(`- Model: ${evaluatorConfiguration.model}`);
  lines.push(`- Thinking: ${JSON.stringify(buildThinkingConfig(evaluatorConfiguration))}`);
  lines.push(`- Sets re-scored: ${rows.length}`);
  lines.push(`- Prior automated agreement on comparable rows: ${priorAgreements.length}/${priorComparable.length} (${priorAgreement}%)`);
  lines.push(`- Raw calibrated evaluator agreement: ${agreements.length}/${comparable.length} (${exactAgreement}%)`);
  lines.push(`- Postprocessed calibrated agreement: ${postprocessedAgreements.length}/${postprocessedComparable.length} (${postprocessedAgreement}%)`);
  lines.push(`- Calibrated verdicts: ${formatCounts(rows, (row) => row.calibratedVerdict)}`);
  lines.push(`- Postprocessed verdicts: ${formatCounts(rows, (row) => row.postprocessedVerdict)}`);
  lines.push(`- Human verdicts: ${formatCounts(rows, (row) => row.humanVerdict)}`);
  lines.push(`- Token use for this evaluator check: prompt ${totalInputTokens}, output ${totalOutputTokens}, thoughts ${totalThoughtTokens}`);
  lines.push(`- Estimated evaluator USD for this check: $${totalEvaluatorUsd}`);
  if (cumulativeSpend) {
    lines.push(`- Cumulative ledger spend: $${cumulativeSpend.settledUsd} of $${cumulativeSpend.budgetUsd} (remaining $${cumulativeSpend.remainingCapacityUsd})`);
  }
  lines.push('');
  lines.push('## Remaining Disagreements');
  lines.push('');
  if (!postprocessedDisagreements.length) {
    lines.push('No remaining disagreements.');
  } else {
    for (const row of postprocessedDisagreements.slice(0, 20)) {
      lines.push(`### ${row.id}`);
      lines.push('');
      lines.push(`- Human: ${row.humanVerdict}`);
      lines.push(`- Raw calibrated evaluator: ${row.calibratedVerdict}`);
      lines.push(`- Postprocessed calibrated evaluator: ${row.postprocessedVerdict}`);
      lines.push(`- Prior automated: ${row.priorAutomatedVerdict ?? 'n/a'}`);
      lines.push(`- Tone: ${row.tone}; Fewer Words: ${row.useFewerWords ? 'On' : 'Off'}`);
      lines.push(`- Human note: ${row.humanNote || '(none)'}`);
      lines.push(`- Evaluator recommendation: ${row.evaluation?.recommendation || '(none)'}`);
      if (row.postprocessReasons?.length) lines.push(`- Postprocess reasons: ${row.postprocessReasons.join('; ')}`);
      lines.push('');
    }
  }
  lines.push('');
  lines.push('## All Re-Scored Rows');
  lines.push('');
  lines.push('| Item | Human | Raw Calibrated | Postprocessed | Prior Automated | Best Options | Excellent | Should-Not-Show | Serious Mismatch |');
  lines.push('|---|---|---|---|---|---:|---:|---:|---:|');
  for (const row of rows) {
    const summary = row.evaluation?.setSummary ?? {};
    lines.push(`| ${row.id} | ${row.humanVerdict ?? 'n/a'} | ${row.calibratedVerdict ?? 'n/a'} | ${row.postprocessedVerdict ?? 'n/a'} | ${row.priorAutomatedVerdict ?? 'n/a'} | ${summary.bestOptionCount ?? 'n/a'} | ${summary.excellentOptionCount ?? 'n/a'} | ${summary.shouldNotShowOptionCount ?? 'n/a'} | ${summary.seriousMismatchOptionCount ?? 'n/a'} |`);
  }
  lines.push('');
  return `${lines.join('\n')}\n`;
}

async function main() {
  const cliOptions = parseRescoreCliOptions(process.argv.slice(2));
  if (cliOptions.help) {
    console.log(HELP);
    return;
  }

  fs.mkdirSync(resultsDir, { recursive: true });
  const { evaluatorConfiguration, budgetUsd } = cliOptions;

  if (cliOptions.rebuildLatest) {
    const latestJsonPath = path.join(resultsDir, 'latest-calibrated-evaluator-check.json');
    const rows = JSON.parse(fs.readFileSync(latestJsonPath, 'utf8')).map((row) => {
      const postprocess = applyCalibratedDecision(row);
      return {
        ...row,
        postprocessedVerdict: postprocess.verdict,
        postprocessReasons: postprocess.reasons,
      };
    });
    const timestamp = new Date().toISOString().replace(/[:.]/g, '-');
    const markdown = renderMarkdown(rows, timestamp, { evaluatorConfiguration });
    const markdownPath = path.join(resultsDir, `calibrated-evaluator-check-${timestamp}.md`);
    const latestMarkdownPath = path.join(resultsDir, 'latest-calibrated-evaluator-check.md');
    fs.writeFileSync(latestJsonPath, JSON.stringify(rows, null, 2));
    fs.writeFileSync(markdownPath, markdown);
    fs.writeFileSync(latestMarkdownPath, markdown);
    console.log(`Rebuilt Markdown report at ${markdownPath}`);
    console.log(`Updated latest JSON at ${latestJsonPath}`);
    console.log(`Updated latest Markdown at ${latestMarkdownPath}`);
    return;
  }

  loadEnvFile(envPath);
  const apiKey = process.env.GEMINI_API_KEY?.replace(/^"|"$/g, '')?.replace(/^'|'$/g, '');
  if (!apiKey) {
    console.error('Missing GEMINI_API_KEY. Set it in .env.local or the environment before running this evaluation.');
    process.exit(1);
  }

  const ledgerPath = await resolveCanonicalSpendLedgerPath({
    repoRoot,
    requestedPath: cliOptions.ledgerPath,
  });
  const ai = new GoogleGenAI({ apiKey });
  const calibration = loadCalibration();
  const items = (calibration.items ?? []).filter((item) => VALID_VERDICTS.has(normalizeVerdict(item.review?.setVerdict)));
  const thinkingConfig = buildThinkingConfig(evaluatorConfiguration);
  const rows = [];

  console.log(`Re-scoring ${items.length} human calibration sets with ${evaluatorConfiguration.id} (${evaluatorConfiguration.model})...`);
  for (const item of items) {
    console.log(`- ${item.id}`);
    const evaluatorRequest = {
      model: evaluatorConfiguration.model,
      contents: buildTranslationEvaluationPrompt(item),
      config: {
        thinkingConfig,
        maxOutputTokens: MIGRATION_TOKEN_LIMITS.evaluation.maxOutputTokens,
        responseMimeType: 'application/json',
        responseSchema: translationEvaluationResponseSchema(),
      },
    };
    const { evaluation, usageMetadata, evaluatorModel } = await runBudgetedCall({
      repoRoot,
      ledgerPath,
      budgetUsd,
      type: 'evaluation',
      runId: `calibration-rescore:${evaluatorConfiguration.id}:${item.id}`,
      configuration: evaluatorConfiguration,
      tokenLimits: MIGRATION_TOKEN_LIMITS.evaluation,
      request: evaluatorRequest,
      requestContext: {
        harnessVersion: 'calibration-rescore-v2',
        evaluatorVersion: 'translation-set-evaluator-v2',
        schemaVersion: 'translation-evaluation-response-v1',
        corpusSourceIdentity: 'evals/human-calibration-set.json',
        caseId: item.id,
        repeat: 1,
        direction: null,
        moreIdeasRound: null,
        operation: 'evaluation',
      },
      call: (request) => evaluateTranslationSet(ai, item, {
        model: request.model,
        thinkingConfig: request.config.thinkingConfig,
        maxOutputTokens: request.config.maxOutputTokens,
      }),
      serializeResult: (value) => value,
      actualUsd: (value) => calculateUsageCost(evaluatorConfiguration, value.usageMetadata),
    });

    const calibratedVerdict = normalizeVerdict(evaluation?.setSummary?.setVerdict ?? evaluation?.verdict);
    const evaluatorUsd = calculateUsageCost(evaluatorConfiguration, usageMetadata);
    const baseRow = {
      id: item.id,
      text: item.text,
      tone: item.tone,
      interest: item.interest,
      interestMissing: item.tone === 'Interest Based' && !item.interest,
      useFewerWords: item.useFewerWords,
      humanVerdict: normalizeVerdict(item.review?.setVerdict),
      priorAutomatedVerdict: normalizeVerdict(item.automatedVerdict),
      humanNote: item.review?.why ?? '',
      translations: item.translations,
      evaluation,
      calibratedVerdict,
      evaluatorModel,
      evaluatorConfigurationId: evaluatorConfiguration.id,
      evaluatorUsd,
      usageMetadata,
    };
    const postprocess = applyCalibratedDecision(baseRow);
    rows.push({
      ...baseRow,
      postprocessedVerdict: postprocess.verdict,
      postprocessReasons: postprocess.reasons,
    });
  }

  const cumulativeSpend = summarizeSpendLedger(await readSpendLedger({
    repoRoot,
    ledgerPath,
    budgetUsd,
  }));
  const timestamp = new Date().toISOString().replace(/[:.]/g, '-');
  const jsonPath = path.join(resultsDir, `calibrated-evaluator-check-${timestamp}.json`);
  const markdownPath = path.join(resultsDir, `calibrated-evaluator-check-${timestamp}.md`);
  const latestJsonPath = path.join(resultsDir, 'latest-calibrated-evaluator-check.json');
  const latestMarkdownPath = path.join(resultsDir, 'latest-calibrated-evaluator-check.md');
  const markdown = renderMarkdown(rows, timestamp, { evaluatorConfiguration, cumulativeSpend });

  fs.writeFileSync(jsonPath, JSON.stringify(rows, null, 2));
  fs.writeFileSync(markdownPath, markdown);
  fs.writeFileSync(latestJsonPath, JSON.stringify(rows, null, 2));
  fs.writeFileSync(latestMarkdownPath, markdown);

  console.log(`Wrote JSON results to ${jsonPath}`);
  console.log(`Wrote Markdown report to ${markdownPath}`);
  console.log(`Updated latest JSON at ${latestJsonPath}`);
  console.log(`Updated latest Markdown at ${latestMarkdownPath}`);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  main().catch((error) => {
    console.error(error);
    process.exit(1);
  });
}
