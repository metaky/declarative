import assert from 'node:assert/strict';
import { performance } from 'node:perf_hooks';
import test from 'node:test';
import {
  computeLevenshteinRatio,
  computeTokenJaccard,
  evaluateRephraseTelemetry,
  getWordCountBucket,
} from '../services/rephraseTelemetry.ts';

const ALLOWED_REPHRASE_KEYS = [
  'is_rephrase',
  'rephrase_similarity_bucket',
  'changed_tone',
  'changed_fewer_words',
  'seconds_since_prev_bucket',
];

test('getWordCountBucket maps word counts to expected categorical buckets', () => {
  assert.equal(getWordCountBucket(''), '0');
  assert.equal(getWordCountBucket('   \n\t '), '0');
  assert.equal(getWordCountBucket('Brush'), '1_5');
  assert.equal(getWordCountBucket('Brush your teeth right now'), '1_5');
  assert.equal(getWordCountBucket('Please brush your teeth right now'), '6_15');
  assert.equal(getWordCountBucket(Array(15).fill('word').join(' ')), '6_15');
  assert.equal(getWordCountBucket(Array(16).fill('word').join(' ')), '16_30');
  assert.equal(getWordCountBucket(Array(30).fill('word').join(' ')), '16_30');
  assert.equal(getWordCountBucket(Array(31).fill('word').join(' ')), '31_plus');
});

test('first submission emits non-rephrase defaults with only categorical keys', () => {
  const secretPrompt = 'Put your Minecraft iPad away immediately before bedtime';
  const result = evaluateRephraseTelemetry(null, {
    text: secretPrompt,
    tone: 'Default',
    useFewerWords: false,
    submittedAt: 1000,
  });

  assert.deepEqual(Object.keys(result), ALLOWED_REPHRASE_KEYS);
  assert.deepEqual(result, {
    is_rephrase: false,
    rephrase_similarity_bucket: 'none',
    changed_tone: false,
    changed_fewer_words: false,
    seconds_since_prev_bucket: 'none',
  });
  assert.doesNotMatch(JSON.stringify(result), /Minecraft|iPad|bedtime/i);
});

test('minimally edited prompt in the same tab sets is_rephrase true and similarity bucket without leaking text', () => {
  const prev = {
    text: 'Please brush your teeth right now before bed',
    tone: 'Default',
    useFewerWords: false,
    submittedAt: 10_000,
  };
  const next = {
    text: 'Brush your teeth right now before bed',
    tone: 'Humorous',
    useFewerWords: true,
    submittedAt: 25_000,
  };

  const result = evaluateRephraseTelemetry(prev, next);
  assert.deepEqual(Object.keys(result), ALLOWED_REPHRASE_KEYS);
  assert.equal(result.is_rephrase, true);
  assert.equal(result.rephrase_similarity_bucket, 'high');
  assert.equal(result.changed_tone, true);
  assert.equal(result.changed_fewer_words, true);
  assert.equal(result.seconds_since_prev_bucket, '10s_30s');
  assert.doesNotMatch(JSON.stringify(result), /brush|teeth|bed|please/i);
});

test('identical resubmission with changed tone or Fewer Words produces exact bucket', () => {
  const prev = {
    text: 'Put your shoes on so we can leave for school!',
    tone: 'Default',
    useFewerWords: false,
    submittedAt: 1_000,
  };
  const next = {
    text: 'put your shoes on so we can leave for school',
    tone: 'Straightforward',
    useFewerWords: false,
    submittedAt: 5_000,
  };

  const result = evaluateRephraseTelemetry(prev, next);
  assert.equal(result.is_rephrase, true);
  assert.equal(result.rephrase_similarity_bucket, 'exact');
  assert.equal(result.changed_tone, true);
  assert.equal(result.changed_fewer_words, false);
  assert.equal(result.seconds_since_prev_bucket, 'under_10s');
});

test('unrelated prompt produces is_rephrase false and similarity bucket none', () => {
  const prev = {
    text: 'Brush your teeth',
    tone: 'Default',
    useFewerWords: false,
    submittedAt: 1_000,
  };
  const next = {
    text: 'Turn off the Nintendo Switch and come eat dinner at the table',
    tone: 'Default',
    useFewerWords: false,
    submittedAt: 90_000,
  };

  const result = evaluateRephraseTelemetry(prev, next);
  assert.equal(result.is_rephrase, false);
  assert.equal(result.rephrase_similarity_bucket, 'none');
  assert.equal(result.changed_tone, false);
  assert.equal(result.changed_fewer_words, false);
  assert.equal(result.seconds_since_prev_bucket, '30s_2m');
});

test('seconds_since_prev_bucket covers all elapsed timing boundaries', () => {
  const base = {
    text: 'Put away the blocks',
    tone: 'Default',
    useFewerWords: false,
    submittedAt: 100_000,
  };

  assert.equal(
    evaluateRephraseTelemetry(base, { ...base, submittedAt: 105_000 }).seconds_since_prev_bucket,
    'under_10s'
  );
  assert.equal(
    evaluateRephraseTelemetry(base, { ...base, submittedAt: 120_000 }).seconds_since_prev_bucket,
    '10s_30s'
  );
  assert.equal(
    evaluateRephraseTelemetry(base, { ...base, submittedAt: 160_000 }).seconds_since_prev_bucket,
    '30s_2m'
  );
  assert.equal(
    evaluateRephraseTelemetry(base, { ...base, submittedAt: 400_000 }).seconds_since_prev_bucket,
    '2m_10m'
  );
  assert.equal(
    evaluateRephraseTelemetry(base, { ...base, submittedAt: 800_000 }).seconds_since_prev_bucket,
    'over_10m'
  );
});

test('Jaccard and Levenshtein helpers stay under 5 ms for 1,000-character inputs', () => {
  const longA = 'Please put your backpack and shoes by the front door before we leave. '.repeat(14).slice(0, 1000);
  const longBMinimallyEdited = `${longA.slice(0, 490)}quickly ${longA.slice(498)}`.slice(0, 1000);
  const longCDifferent = 'Dinner is ready on the kitchen counter whenever you finish washing hands. '.repeat(14).slice(0, 1000);

  // Warmup
  evaluateRephraseTelemetry(
    { text: longA, tone: 'Default', useFewerWords: false, submittedAt: 0 },
    { text: longCDifferent, tone: 'Default', useFewerWords: false, submittedAt: 1000 }
  );

  const startEdited = performance.now();
  const editedResult = evaluateRephraseTelemetry(
    { text: longA, tone: 'Default', useFewerWords: false, submittedAt: 0 },
    { text: longBMinimallyEdited, tone: 'Default', useFewerWords: false, submittedAt: 5000 }
  );
  const editedDurationMs = performance.now() - startEdited;

  const startDifferent = performance.now();
  const differentResult = evaluateRephraseTelemetry(
    { text: longA, tone: 'Default', useFewerWords: false, submittedAt: 0 },
    { text: longCDifferent, tone: 'Default', useFewerWords: false, submittedAt: 5000 }
  );
  const differentDurationMs = performance.now() - startDifferent;

  assert.equal(editedResult.is_rephrase, true);
  assert.equal(differentResult.is_rephrase, false);
  assert.ok(computeTokenJaccard(longA, longBMinimallyEdited) > 0.7);
  assert.ok(computeLevenshteinRatio(longA, longBMinimallyEdited) > 0.9);
  assert.ok(editedDurationMs < 5, `Expected minimally edited 1000-char scoring < 5 ms, got ${editedDurationMs.toFixed(2)} ms`);
  assert.ok(differentDurationMs < 5, `Expected different 1000-char scoring < 5 ms, got ${differentDurationMs.toFixed(2)} ms`);
});
