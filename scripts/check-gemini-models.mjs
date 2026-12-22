import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { GoogleGenAI } from '@google/genai';
import { buildThinkingConfig } from '../services/geminiConfig.js';
import { buildTranslationPrompt, systemInstruction } from '../services/translationPrompt.js';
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
const evalPath = path.join(repoRoot, 'evals', 'gemini-translation-prompt-set.json');
const resultsDir = path.join(repoRoot, 'evals', 'results', 'gemini-migration');
let options;
let ledgerPath;
let promptSet;
let ai;
let models;

async function runCase(promptCase) {
  const prompt = buildTranslationPrompt({
    text: promptCase.text,
    existingTranslations: promptCase.existingTranslations ?? [],
    tone: promptCase.tone,
    interest: promptCase.interest,
    useFewerWords: promptCase.useFewerWords,
  });

  const outputs = [];
  for (const model of models) {
    const response = await runBudgetedCall({
      repoRoot,
      ledgerPath,
      budgetUsd: options.budgetUsd,
      type: 'generation',
      runId: `${model.id}:${promptCase.id}`,
      configuration: model,
      tokenLimits: MIGRATION_TOKEN_LIMITS.generation,
      request: buildTranslationGenerationRequest({
        model: model.model,
        contents: prompt,
        maxOutputTokens: MIGRATION_TOKEN_LIMITS.generation.maxOutputTokens,
        thinkingConfig: buildThinkingConfig(model),
        systemInstruction,
      }),
      requestContext: {
        harnessVersion: 'task-6-request-v1',
        schemaVersion: 'translation-array-v1',
        corpusSourceIdentity: 'evals/gemini-translation-prompt-set.json',
        caseId: promptCase.id,
        repeat: 1,
        direction: null,
        moreIdeasRound: null,
        operation: 'translation',
      },
      call: (request) => ai.models.generateContent(request),
      serializeResult: serializeGeminiResult,
    });

    const translations = parseTranslationJson(response.text);

    outputs.push({
      configurationId: model.id,
      model: model.model,
      label: model.id,
      effectiveConfiguration: captureConfigurationMetadata(model),
      durationMs: getProviderDurationMs(response),
      usageMetadata: response.usageMetadata ?? null,
      generationUsd: calculateUsageCost(model, response.usageMetadata),
      translations,
    });
  }

  return {
    ...promptCase,
    prompt,
    outputs,
  };
}

function buildMarkdown(results, timestamp) {
  const lines = [];
  lines.push('# Gemini Model Comparison Report');
  lines.push('');
  lines.push(`Generated: ${timestamp}`);
  lines.push('');
  lines.push('This report is designed for human review. Use it alongside `evals/gemini-quality-rubric.md` and be critical of any output that becomes less authentic, less complete, less safe, or less useful even if it is cheaper.');
  lines.push('');
  lines.push('Review instructions:');
  lines.push('- Read each prompt pair side by side before deciding.');
  lines.push('- Check the blocking criteria in the rubric first.');
  lines.push('- Treat any regression in safety, authenticity, or multi-part coverage as a blocker.');
  lines.push('- Add your own notes directly under each prompt section or in a copied review document.');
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
    if (result.existingTranslations?.length) {
      lines.push(`- Existing translations in prompt: ${result.existingTranslations.length}`);
    }
    lines.push(`- Review focus: ${result.reviewFocus.join('; ')}`);
    lines.push('');

    for (const output of result.outputs) {
      lines.push(`### ${output.label}`);
      lines.push('');
      lines.push(`- Duration: ${output.durationMs} ms`);
      lines.push(`- Usage: ${formatUsage(output.usageMetadata)}`);
      lines.push('');
      if (output.translations.length === 0) {
        lines.push('_No valid JSON translations parsed from the response._');
        lines.push('');
      } else {
        output.translations.forEach((item, index) => {
          lines.push(`${index + 1}. ${item.translation}`);
        });
        lines.push('');
      }
    }

    lines.push('### Human Review Notes');
    lines.push('');
    lines.push('```txt');
    lines.push('Prompt verdict:');
    lines.push('- Flash: ');
    lines.push('- Flash-Lite: ');
    lines.push('');
    lines.push('What Flash did better:');
    lines.push('- ');
    lines.push('');
    lines.push('What Flash-Lite did better:');
    lines.push('- ');
    lines.push('');
    lines.push('Risks or regressions:');
    lines.push('- ');
    lines.push('');
    lines.push('Decision for this prompt:');
    lines.push('- ');
    lines.push('```');
    lines.push('');
  }

  return `${lines.join('\n')}\n`;
}

export async function writeGeminiModelComparisonArtifacts({ artifactPaths, payload, markdown }) {
  await writePrivateMigrationArtifactSet({ artifactPaths, payload, markdown });
}

async function main() {
  options = parseCliOptions(process.argv.slice(2));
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
  if (!apiKey) throw new Error('Missing GEMINI_API_KEY. Set it in .env.local or the environment before running the model comparison.');
  promptSet = JSON.parse(fs.readFileSync(evalPath, 'utf8'))
    .filter((item) => !(item.tone === 'Interest Based' && !item.interest));
  ai = new GoogleGenAI({ apiKey });
  models = options.configurations;

  const startedAt = Date.now();
  console.log(`Running ${promptSet.length} evaluation cases across ${models.length} models...`);

  const results = [];
  for (const promptCase of promptSet) {
    console.log(`- ${promptCase.id}`);
    results.push(await runCase(promptCase));
  }

  const artifactPaths = buildArtifactPaths({ resultsDir, baseName: 'gemini-model-comparison' });

  const timestamp = new Date().toISOString();
  await writeGeminiModelComparisonArtifacts({
    artifactPaths,
    payload: results,
    markdown: buildMarkdown(results, timestamp),
  });

  logArtifactPaths(artifactPaths, { startedAt });
}

runCliEntrypoint({
  metaUrl: import.meta.url,
  helpText: `Gemini model comparison

Usage:
  node scripts/check-gemini-models.mjs --configurations=<id,id|all> [options]

Use an explicit allow-listed configuration selection. This help path does not load credentials or call Gemini.`,
  failureMessage: 'Gemini model comparison failed:',
  run: main,
});
