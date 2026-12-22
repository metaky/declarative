import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';
import { pathToFileURL } from 'node:url';
import { Type } from '@google/genai';

import {
  TRANSLATION_ARRAY_RESPONSE_SCHEMA,
  buildTranslationGenerationConfig,
  buildTranslationGenerationRequest,
  formatUsage,
  getNumericArg,
  logArtifactPaths,
  parseJsonArray,
  parseTranslationJson,
  runCliEntrypoint,
  serializeGeminiResult,
} from '../scripts/eval-harness-utils.mjs';
import {
  MIGRATION_TOKEN_LIMITS,
  buildRequestIdentityHash,
  selectConfigurations,
} from '../scripts/gemini-migration-eval-utils.mjs';
import { buildThinkingConfig } from '../services/geminiConfig.js';

const repoRoot = path.resolve(import.meta.dirname, '..');

test('TRANSLATION_ARRAY_RESPONSE_SCHEMA matches expected Gemini translation array schema and is frozen', () => {
  assert.deepEqual(TRANSLATION_ARRAY_RESPONSE_SCHEMA, {
    type: Type.ARRAY,
    items: {
      type: Type.OBJECT,
      properties: {
        translation: { type: Type.STRING },
      },
      required: ['translation'],
    },
  });
  assert.equal(Object.isFrozen(TRANSLATION_ARRAY_RESPONSE_SCHEMA), true);
  assert.equal(Object.isFrozen(TRANSLATION_ARRAY_RESPONSE_SCHEMA.items), true);
  assert.equal(Object.isFrozen(TRANSLATION_ARRAY_RESPONSE_SCHEMA.items.properties), true);
  assert.equal(Object.isFrozen(TRANSLATION_ARRAY_RESPONSE_SCHEMA.items.properties.translation), true);
  assert.equal(Object.isFrozen(TRANSLATION_ARRAY_RESPONSE_SCHEMA.items.required), true);
});

test('buildTranslationGenerationConfig and buildTranslationGenerationRequest preserve budgeted and unbudgeted shapes', () => {
  const unbudgeted = buildTranslationGenerationRequest({
    model: 'gemini-3.5-flash-lite',
    contents: 'Stop running in the house',
    systemInstruction: 'sys',
  });
  assert.deepEqual(unbudgeted, {
    model: 'gemini-3.5-flash-lite',
    contents: 'Stop running in the house',
    config: {
      thinkingConfig: { thinkingLevel: 'minimal' },
      systemInstruction: 'sys',
      responseMimeType: 'application/json',
      responseSchema: TRANSLATION_ARRAY_RESPONSE_SCHEMA,
    },
  });
  assert.equal(Object.hasOwn(unbudgeted.config, 'maxOutputTokens'), false);

  const configuration = selectConfigurations('gemini-3.5-flash-lite-minimal')[0];
  const thinkingConfig = buildThinkingConfig(configuration);
  const budgetedConfig = buildTranslationGenerationConfig({
    maxOutputTokens: MIGRATION_TOKEN_LIMITS.generation.maxOutputTokens,
    thinkingConfig,
    systemInstruction: 'sys',
  });
  const budgetedRequest = buildTranslationGenerationRequest({
    model: configuration.model,
    contents: 'Prompt text',
    maxOutputTokens: MIGRATION_TOKEN_LIMITS.generation.maxOutputTokens,
    thinkingConfig,
    systemInstruction: 'sys',
  });

  assert.deepEqual(budgetedRequest.config, budgetedConfig);
  assert.equal(budgetedRequest.config.maxOutputTokens, MIGRATION_TOKEN_LIMITS.generation.maxOutputTokens);
  assert.deepEqual(budgetedRequest.config.thinkingConfig, thinkingConfig);

  const inlineLegacyRequest = {
    model: configuration.model,
    contents: 'Prompt text',
    config: {
      maxOutputTokens: MIGRATION_TOKEN_LIMITS.generation.maxOutputTokens,
      thinkingConfig,
      systemInstruction: 'sys',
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
  };
  const requestContext = {
    harnessVersion: 'task-6-request-v1',
    schemaVersion: 'translation-array-v1',
    corpusSourceIdentity: 'evals/gemini-translation-prompt-set.json',
    caseId: 'case-1',
    repeat: 1,
    direction: null,
    moreIdeasRound: null,
    operation: 'translation',
  };
  assert.equal(
    buildRequestIdentityHash({
      type: 'generation',
      runId: `${configuration.id}:case-1`,
      configuration,
      request: budgetedRequest,
      requestContext,
    }),
    buildRequestIdentityHash({
      type: 'generation',
      runId: `${configuration.id}:case-1`,
      configuration,
      request: inlineLegacyRequest,
      requestContext,
    }),
  );
});

test('serializeGeminiResult picks text, usageMetadata, and candidates', () => {
  const serialized = serializeGeminiResult({
    text: '[{"translation":"Walking feet inside."}]',
    usageMetadata: { promptTokenCount: 10 },
    candidates: [{ finishReason: 'STOP' }],
    extraField: 'ignored',
  });
  assert.deepEqual(serialized, {
    text: '[{"translation":"Walking feet inside."}]',
    usageMetadata: { promptTokenCount: 10 },
    candidates: [{ finishReason: 'STOP' }],
  });
  assert.equal(Object.hasOwn(serialized, 'extraField'), false);
});

test('formatUsage formats missing, partial, and complete usage metadata', () => {
  assert.equal(formatUsage(null), 'No usage metadata returned.');
  assert.equal(formatUsage(undefined), 'No usage metadata returned.');
  assert.equal(
    formatUsage({ promptTokenCount: 12, candidatesTokenCount: 34 }),
    'promptTokenCount: 12 | candidatesTokenCount: 34 | thoughtsTokenCount: n/a | totalTokenCount: n/a | cachedContentTokenCount: n/a',
  );
  assert.equal(
    formatUsage({
      promptTokenCount: 100,
      candidatesTokenCount: 40,
      thoughtsTokenCount: 0,
      totalTokenCount: 140,
      cachedContentTokenCount: 25,
    }),
    'promptTokenCount: 100 | candidatesTokenCount: 40 | thoughtsTokenCount: 0 | totalTokenCount: 140 | cachedContentTokenCount: 25',
  );
});

test('parseJsonArray strips markdown fences, validates arrays, and falls back to []', () => {
  assert.deepEqual(parseJsonArray('[{"translation":"Hi"}]'), [{ translation: 'Hi' }]);
  assert.deepEqual(parseJsonArray('```json\n[{"translation":"Hi"}]\n```'), [{ translation: 'Hi' }]);
  assert.deepEqual(parseJsonArray('```\n[{"translation":"Hi"}]\n```'), [{ translation: 'Hi' }]);
  assert.deepEqual(parseJsonArray('{"translation":"Not an array"}'), []);
  assert.deepEqual(parseJsonArray('not json'), []);
  assert.deepEqual(parseJsonArray(null), []);
  assert.deepEqual(parseJsonArray(undefined), []);
});

test('parseTranslationJson strictly parses trimmed JSON and falls back to [] on error', () => {
  assert.deepEqual(parseTranslationJson('  [{"translation":"Hi"}]  '), [{ translation: 'Hi' }]);
  assert.deepEqual(parseTranslationJson('```json\n[{"translation":"Hi"}]\n```'), []);
  assert.deepEqual(parseTranslationJson('not json'), []);
  assert.deepEqual(parseTranslationJson(null), []);
  assert.deepEqual(parseTranslationJson(undefined), []);
});

test('getNumericArg parses positive numbers and falls back on missing or invalid values', () => {
  assert.equal(getNumericArg('limit', 12, ['node', 'script.mjs', '--limit=5']), 5);
  assert.equal(getNumericArg('limit', 12, ['node', 'script.mjs', '--limit=5.9']), 5);
  assert.equal(getNumericArg('limit', 12, ['node', 'script.mjs', '--limit=0']), 12);
  assert.equal(getNumericArg('limit', 12, ['node', 'script.mjs', '--limit=-3']), 12);
  assert.equal(getNumericArg('limit', 12, ['node', 'script.mjs', '--limit=abc']), 12);
  assert.equal(getNumericArg('limit', 12, ['node', 'script.mjs']), 12);
});

test('logArtifactPaths prints standard artifact footer and optional elapsed time', () => {
  const lines = [];
  logArtifactPaths(
    {
      json: '/tmp/out.json',
      markdown: '/tmp/out.md',
      latestJson: '/tmp/latest.json',
      latestMarkdown: '/tmp/latest.md',
    },
    {
      startedAt: 1000,
      now: () => 1250,
      log: (line) => lines.push(line),
    },
  );
  assert.deepEqual(lines, [
    '',
    'Wrote JSON results to /tmp/out.json',
    'Wrote Markdown review report to /tmp/out.md',
    'Updated latest JSON at /tmp/latest.json',
    'Updated latest Markdown at /tmp/latest.md',
    'Completed in 250 ms',
  ]);

  const noTimerLines = [];
  logArtifactPaths(
    {
      json: '/tmp/a.json',
      markdown: '/tmp/a.md',
      latestJson: '/tmp/la.json',
      latestMarkdown: '/tmp/la.md',
    },
    {
      markdownLabel: 'Markdown report',
      log: (line) => noTimerLines.push(line),
    },
  );
  assert.equal(noTimerLines.length, 5);
  assert.equal(noTimerLines[2], 'Wrote Markdown report to /tmp/a.md');
});

test('runCliEntrypoint handles non-entrypoint imports, --help, success, and failure', async () => {
  const scriptPath = path.join(repoRoot, 'scripts', 'check-gemini-models.mjs');
  const metaUrl = pathToFileURL(scriptPath).href;

  let ran = false;
  const importedResult = runCliEntrypoint({
    metaUrl,
    helpText: 'Usage: test',
    failureMessage: 'Failed:',
    run: async () => { ran = true; },
    argv: ['node', path.join(repoRoot, 'scripts', 'other.mjs')],
  });
  assert.equal(importedResult, null);
  assert.equal(ran, false);

  const logs = [];
  const exitCodes = [];
  const helpResult = runCliEntrypoint({
    metaUrl,
    helpText: 'Usage: test',
    failureMessage: 'Failed:',
    run: async () => { ran = true; },
    argv: ['node', scriptPath, '--help'],
    log: (msg) => logs.push(msg),
    exit: (code) => exitCodes.push(code),
  });
  assert.equal(helpResult, null);
  assert.equal(ran, false);
  assert.deepEqual(logs, ['Usage: test']);
  assert.deepEqual(exitCodes, [0]);

  await runCliEntrypoint({
    metaUrl,
    helpText: 'Usage: test',
    failureMessage: 'Failed:',
    run: async () => { ran = true; },
    argv: ['node', scriptPath],
    exit: (code) => exitCodes.push(code),
  });
  assert.equal(ran, true);
  assert.deepEqual(exitCodes, [0]);

  const errors = [];
  const boom = new Error('boom');
  await runCliEntrypoint({
    metaUrl,
    helpText: 'Usage: test',
    failureMessage: 'Failed:',
    run: async () => { throw boom; },
    argv: ['node', scriptPath],
    errorLog: (msg, err) => errors.push([msg, err]),
    exit: (code) => exitCodes.push(code),
  });
  assert.deepEqual(errors, [['Failed:', boom]]);
  assert.deepEqual(exitCodes, [0, 1]);
});

test('module boundaries keep eval-harness-utils lightweight and gemini-migration-eval-utils SDK-free', async () => {
  const harnessSource = await readFile(path.join(repoRoot, 'scripts', 'eval-harness-utils.mjs'), 'utf8');
  assert.doesNotMatch(harnessSource, /proper-lockfile/);
  assert.doesNotMatch(harnessSource, /gemini-migration-eval-utils/);

  const migrationUtilsSource = await readFile(path.join(repoRoot, 'scripts', 'gemini-migration-eval-utils.mjs'), 'utf8');
  assert.doesNotMatch(migrationUtilsSource, /@google\/genai/);
});
