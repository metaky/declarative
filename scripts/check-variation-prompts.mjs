import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { GoogleGenAI } from '@google/genai';
import { buildThinkingConfig } from '../services/geminiConfig.js';
import { buildVariationPrompt, systemInstruction } from '../services/translationPrompt.js';
import {
  buildTranslationGenerationRequest,
  formatUsage,
  logArtifactPaths,
  parseTranslationJson,
  runCliEntrypoint,
  serializeGeminiResult,
} from './eval-harness-utils.mjs';
import {
  CANONICAL_SPEND_LEDGER_RELATIVE_PATH,
  MIGRATION_TOKEN_LIMITS,
  buildArtifactPaths,
  calculateUsageCost,
  captureConfigurationMetadata,
  getProviderDurationMs,
  parseCliOptions,
  resolveCanonicalSpendLedgerPath,
  runBudgetedCall,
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

function computeHeuristics(sourceTranslation, translations) {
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

function computePairHeuristics(translations) {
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

async function runVariation(promptCase, variationKind) {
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
    request: buildTranslationGenerationRequest({
      model: configuration.model,
      contents: prompt,
      maxOutputTokens: MIGRATION_TOKEN_LIMITS.generation.maxOutputTokens,
      thinkingConfig: buildThinkingConfig(configuration),
      systemInstruction,
    }),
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
    serializeResult: serializeGeminiResult,
  });

  const translations = parseTranslationJson(response.text);

  const heuristics = computeHeuristics(promptCase.sourceTranslation, translations);
  const pairHeuristics = computePairHeuristics(translations);

  return {
    variationKind,
    label: VARIATION_KIND_LABELS[variationKind],
    durationMs: getProviderDurationMs(response),
    prompt,
    effectiveConfiguration: captureConfigurationMetadata(configuration),
    usageMetadata: response.usageMetadata ?? null,
    generationUsd: calculateUsageCost(configuration, response.usageMetadata),
    translations,
    heuristics,
    pairHeuristics,
  };
}

function buildMarkdown(results, timestamp) {
  const lines = [];
  lines.push('# Variation Prompt Review');
  lines.push('');
  lines.push(`Generated: ${timestamp}`);
  lines.push('');
  lines.push('This report reviews one-tap variation prompt quality using **Gemini 2.5 Flash**. It is designed for human review before shipping the feature.');
  lines.push('');
  lines.push('## Review Guidance');
  lines.push('');
  lines.push('- Use [variation-quality-rubric.md](/Users/kyle.wegner/Dev%20Projects/declarative/evals/variation-quality-rubric.md) while reviewing.');
  lines.push('- A variation only earns its place if it gives the user a meaningfully different and still usable line.');
  lines.push('- Treat task loss, tonal drift, or near-duplicates as blockers.');
  lines.push('');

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
      lines.push(`- Duration: ${output.durationMs} ms`);
      lines.push(`- Usage: ${formatUsage(output.usageMetadata)}`);
      if (output.pairHeuristics.pairSimilarity !== null) {
        lines.push(`- Pair similarity: ${output.pairHeuristics.pairSimilarity}`);
        lines.push(`- Same opening: ${output.pairHeuristics.sameOpening ? 'Yes' : 'No'}`);
        lines.push(`- Exact duplicate pair: ${output.pairHeuristics.exactDuplicatePair ? 'Yes' : 'No'}`);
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
      lines.push('```txt');
      lines.push(`Variation kind verdict (${output.label}): Pass / Borderline / Fail`);
      lines.push('What worked:');
      lines.push('- ');
      lines.push('What felt too close to the source:');
      lines.push('- ');
      lines.push('What drifted or felt risky:');
      lines.push('- ');
      lines.push('Ship judgment for this case:');
      lines.push('- Accept / Borderline / Needs another prompt iteration');
      lines.push('```');
      lines.push('');
    }
  }

  return `${lines.join('\n')}\n`;
}

export async function writeVariationArtifacts({ artifactPaths, payload, markdown }) {
  await writePrivateMigrationArtifactSet({ artifactPaths, payload, markdown });
}

async function main() {
  options = parseCliOptions(process.argv.slice(2));
  if (options.configurations.length !== 1) {
    throw new Error('Variation migration checks require exactly one explicit --configuration.');
  }
  configuration = options.configurations[0];
  ledgerPath = await resolveCanonicalSpendLedgerPath({
    repoRoot,
    requestedPath: options.ledgerPath ?? CANONICAL_SPEND_LEDGER_RELATIVE_PATH,
  });
  if (fs.existsSync(envPath)) {
    const envContent = fs.readFileSync(envPath, 'utf-8');
    for (const line of envContent.split('\n')) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith('#')) continue;
      const [key, ...valueParts] = trimmed.split('=');
      if (key && !process.env[key]) {
        process.env[key] = valueParts.join('=').replace(/^"|"$/g, '').replace(/^'|'$/g, '');
      }
    }
  }
  const apiKey = process.env.GEMINI_API_KEY?.replace(/^"|"$/g, '')?.replace(/^'|'$/g, '');
  if (!apiKey) throw new Error('Missing GEMINI_API_KEY. Set it in .env.local or the environment before running the variation prompt comparison.');
  promptSet = JSON.parse(fs.readFileSync(evalPath, 'utf8'))
    .filter((item) => !(item.tone === 'Interest Based' && !item.interest));
  ai = new GoogleGenAI({ apiKey });

  const startedAt = Date.now();
  console.log(`Running ${promptSet.length} variation prompt cases...`);

  const results = [];
  for (const promptCase of promptSet) {
    console.log(`- ${promptCase.id}`);
    const variationKinds = getVariationKinds(promptCase.useFewerWords);
    const outputs = [];

    for (const variationKind of variationKinds) {
      outputs.push(await runVariation(promptCase, variationKind));
    }

    results.push({
      ...promptCase,
      outputs,
    });
  }

  const artifactPaths = buildArtifactPaths({ resultsDir, baseName: 'variation-prompt-review' });
  const timestamp = new Date().toISOString();

  await writeVariationArtifacts({
    artifactPaths,
    payload: results,
    markdown: buildMarkdown(results, timestamp),
  });

  logArtifactPaths(artifactPaths, { startedAt });
}

runCliEntrypoint({
  metaUrl: import.meta.url,
  helpText: `Gemini variation prompt comparison

Usage:
  node scripts/check-variation-prompts.mjs --configuration=<id> [options]

Use one explicit allow-listed configuration. This help path does not load credentials or call Gemini.`,
  failureMessage: 'Variation prompt review failed:',
  run: main,
});
