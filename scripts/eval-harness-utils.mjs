import { fileURLToPath } from 'node:url';
import { Type } from '@google/genai';

export const TRANSLATION_ARRAY_RESPONSE_SCHEMA = Object.freeze({
  type: Type.ARRAY,
  items: Object.freeze({
    type: Type.OBJECT,
    properties: Object.freeze({
      translation: Object.freeze({ type: Type.STRING }),
    }),
    required: Object.freeze(['translation']),
  }),
});

export function buildTranslationGenerationConfig({
  systemInstruction,
  thinkingConfig = { thinkingLevel: 'minimal' },
  maxOutputTokens,
  responseSchema = TRANSLATION_ARRAY_RESPONSE_SCHEMA,
} = {}) {
  return {
    ...(maxOutputTokens !== undefined ? { maxOutputTokens } : {}),
    thinkingConfig,
    systemInstruction,
    responseMimeType: 'application/json',
    responseSchema,
  };
}

export function buildTranslationGenerationRequest({
  model,
  contents,
  systemInstruction,
  thinkingConfig = { thinkingLevel: 'minimal' },
  maxOutputTokens,
  responseSchema = TRANSLATION_ARRAY_RESPONSE_SCHEMA,
}) {
  return {
    model,
    contents,
    config: buildTranslationGenerationConfig({
      systemInstruction,
      thinkingConfig,
      maxOutputTokens,
      responseSchema,
    }),
  };
}

export function serializeGeminiResult(value) {
  return {
    text: value.text,
    usageMetadata: value.usageMetadata,
    candidates: value.candidates,
  };
}

export function formatUsage(usageMetadata) {
  if (!usageMetadata) return 'No usage metadata returned.';
  return [
    `promptTokenCount: ${usageMetadata.promptTokenCount ?? 'n/a'}`,
    `candidatesTokenCount: ${usageMetadata.candidatesTokenCount ?? 'n/a'}`,
    `thoughtsTokenCount: ${usageMetadata.thoughtsTokenCount ?? 'n/a'}`,
    `totalTokenCount: ${usageMetadata.totalTokenCount ?? 'n/a'}`,
    `cachedContentTokenCount: ${usageMetadata.cachedContentTokenCount ?? 'n/a'}`,
  ].join(' | ');
}

export function parseJsonArray(text) {
  try {
    const trimmed = String(text ?? '').trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/i, '');
    const parsed = JSON.parse(trimmed);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function parseTranslationJson(text) {
  try {
    return JSON.parse(text.trim());
  } catch {
    return [];
  }
}

export function getNumericArg(name, fallback, argv = process.argv) {
  const prefix = `--${name}=`;
  const value = argv.find((arg) => arg.startsWith(prefix));
  if (!value) return fallback;
  const parsed = Number(value.slice(prefix.length));
  return Number.isFinite(parsed) && parsed > 0 ? Math.floor(parsed) : fallback;
}

export function logArtifactPaths(artifactPaths, {
  startedAt,
  markdownLabel = 'Markdown review report',
  log = console.log,
  now = Date.now,
} = {}) {
  log('');
  log(`Wrote JSON results to ${artifactPaths.json}`);
  log(`Wrote ${markdownLabel} to ${artifactPaths.markdown}`);
  log(`Updated latest JSON at ${artifactPaths.latestJson}`);
  log(`Updated latest Markdown at ${artifactPaths.latestMarkdown}`);
  if (typeof startedAt === 'number') {
    log(`Completed in ${now() - startedAt} ms`);
  }
}

export function runCliEntrypoint({
  metaUrl,
  helpText,
  failureMessage,
  run,
  argv = process.argv,
  log = console.log,
  errorLog = console.error,
  exit = process.exit,
}) {
  if (argv[1] !== fileURLToPath(metaUrl)) {
    return null;
  }
  if (argv.includes('--help')) {
    log(helpText);
    exit(0);
    return null;
  }
  return Promise.resolve()
    .then(() => run())
    .catch((error) => {
      errorLog(failureMessage, error);
      exit(1);
    });
}
