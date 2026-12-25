import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { performance } from 'node:perf_hooks';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  calculateAvgOutputWordCount,
  computeLevenshteinRatio,
  computeTokenJaccard,
  evaluateRephraseTelemetry,
  getWordCountBucket,
} from '../services/rephraseTelemetry.ts';
import { calculateAvgOutputWordCount as serverCalculateAvgOutputWordCount } from '../services/geminiObservability.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');

const ALLOWED_REPHRASE_KEYS = [
  'is_rephrase',
  'rephrase_similarity_bucket',
  'changed_tone',
  'changed_fewer_words',
  'changed_interest',
  'previous_tone',
  'previous_use_fewer_words',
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
  const secretInterest = 'Super Secret Roblox Obby';
  const result = evaluateRephraseTelemetry(null, {
    text: secretPrompt,
    tone: 'Interest Based',
    useFewerWords: false,
    interest: secretInterest,
    submittedAt: 1000,
  });

  assert.deepEqual(Object.keys(result), ALLOWED_REPHRASE_KEYS);
  assert.deepEqual(result, {
    is_rephrase: false,
    rephrase_similarity_bucket: 'none',
    changed_tone: false,
    changed_fewer_words: false,
    changed_interest: false,
    previous_tone: null,
    previous_use_fewer_words: null,
    seconds_since_prev_bucket: 'none',
  });
  assert.doesNotMatch(JSON.stringify(result), /Minecraft|iPad|bedtime|Roblox|Obby/i);
});

test('minimally edited prompt in the same tab sets is_rephrase true and source preset attribution without leaking text', () => {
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
  assert.equal(result.changed_interest, false);
  assert.equal(result.previous_tone, 'Default');
  assert.equal(result.previous_use_fewer_words, false);
  assert.equal(result.seconds_since_prev_bucket, '10s_30s');
  assert.doesNotMatch(JSON.stringify(result), /brush|teeth|bed|please/i);
});

test('identical resubmission with changed tone or Fewer Words produces exact bucket and source preset', () => {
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
  assert.equal(result.changed_interest, false);
  assert.equal(result.previous_tone, 'Default');
  assert.equal(result.previous_use_fewer_words, false);
  assert.equal(result.seconds_since_prev_bucket, 'under_10s');
});

test('changed_interest compares normalized interests and never leaks raw interest text', () => {
  const sameNormalized = evaluateRephraseTelemetry(
    {
      text: 'Wash your hands before dinner',
      tone: 'Interest Based',
      useFewerWords: true,
      interest: '  Pokémon! ',
      submittedAt: 1_000,
    },
    {
      text: 'Wash your hands before dinner',
      tone: 'Interest Based',
      useFewerWords: false,
      interest: 'pokémon',
      submittedAt: 6_000,
    }
  );
  assert.deepEqual(Object.keys(sameNormalized), ALLOWED_REPHRASE_KEYS);
  assert.equal(sameNormalized.changed_interest, false);
  assert.equal(sameNormalized.previous_tone, 'Interest Based');
  assert.equal(sameNormalized.previous_use_fewer_words, true);
  assert.doesNotMatch(JSON.stringify(sameNormalized), /pok[eé]mon|dinner|hands/i);

  const differentInterest = evaluateRephraseTelemetry(
    {
      text: 'Wash your hands before dinner',
      tone: 'Interest Based',
      useFewerWords: false,
      interest: 'Minecraft',
      submittedAt: 1_000,
    },
    {
      text: 'Wash your hands before dinner',
      tone: 'Interest Based',
      useFewerWords: false,
      interest: 'Lego Trains',
      submittedAt: 6_000,
    }
  );
  assert.equal(differentInterest.changed_interest, true);
  assert.equal(differentInterest.previous_tone, 'Interest Based');
  assert.equal(differentInterest.previous_use_fewer_words, false);
  assert.doesNotMatch(JSON.stringify(differentInterest), /minecraft|lego|trains|dinner/i);

  const addedInterest = evaluateRephraseTelemetry(
    {
      text: 'Wash your hands before dinner',
      tone: 'Default',
      useFewerWords: false,
      submittedAt: 1_000,
    },
    {
      text: 'Wash your hands before dinner',
      tone: 'Interest Based',
      useFewerWords: false,
      interest: 'Dinosaurs',
      submittedAt: 6_000,
    }
  );
  assert.equal(addedInterest.changed_interest, true);
  assert.equal(addedInterest.changed_tone, true);
  assert.equal(addedInterest.previous_tone, 'Default');
  assert.doesNotMatch(JSON.stringify(addedInterest), /dinosaurs/i);
});

test('calculateAvgOutputWordCount matches server geminiObservability helper', () => {
  const cases = [
    null,
    undefined,
    [],
    [{ translation: '   ' }, { translation: '' }],
    [{ translation: 'One two three.' }],
    [
      { translation: 'Dinner is ready on the table.' },
      { translation: 'I see warm food waiting downstairs for us.' },
      { translation: 'Hands can rinse whenever you feel ready.' },
    ],
  ];

  for (const sample of cases) {
    assert.equal(calculateAvgOutputWordCount(sample), serverCalculateAvgOutputWordCount(sample));
  }
  assert.equal(
    calculateAvgOutputWordCount([
      { translation: 'One two three' },
      { translation: 'Four five six seven' },
      { translation: 'Eight nine ten eleven' },
    ]),
    3.7
  );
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

test('unrelated short English prompts do not false-positive as rephrases', () => {
  const pairs = [
    ['Brush your teeth', 'Clean your room'],
    ['Brush your teeth', 'Wash your hands'],
    ['Turn off the TV', 'Put away the toys'],
    [
      'You are being way too loud right now. Please stop.',
      'You have a lot of homework tonight, so we need to get started now',
    ],
  ];

  for (const [prevText, nextText] of pairs) {
    const result = evaluateRephraseTelemetry(
      { text: prevText, tone: 'Default', useFewerWords: false, submittedAt: 1_000 },
      { text: nextText, tone: 'Default', useFewerWords: false, submittedAt: 15_000 }
    );
    assert.equal(result.is_rephrase, false, `Expected unrelated pair "${prevText}" -> "${nextText}" not to mark is_rephrase`);
    assert.equal(result.rephrase_similarity_bucket, 'none');
  }
});

test('handles non-Latin, accented Latin, and punctuation-only prompts accurately', () => {
  for (const [prevText, nextText, maxLevenshtein] of [
    ['去刷牙', '穿鞋子', 0],
    ['歯を磨いて', '宿題をして', 0.25],
    ['???', '!!!', 0],
  ]) {
    assert.equal(computeTokenJaccard(prevText, nextText), 0);
    if (maxLevenshtein === 0) {
      assert.equal(computeLevenshteinRatio(prevText, nextText), 0);
    } else {
      assert.ok(computeLevenshteinRatio(prevText, nextText) < maxLevenshtein);
    }
    const result = evaluateRephraseTelemetry(
      { text: prevText, tone: 'Default', useFewerWords: false, submittedAt: 1_000 },
      { text: nextText, tone: 'Default', useFewerWords: false, submittedAt: 5_000 }
    );
    assert.equal(result.is_rephrase, false);
    assert.equal(result.rephrase_similarity_bucket, 'none');
  }

  const nonLatinRephrase = evaluateRephraseTelemetry(
    { text: '去刷牙', tone: 'Default', useFewerWords: false, submittedAt: 1_000 },
    { text: '请去刷牙', tone: 'Default', useFewerWords: false, submittedAt: 5_000 }
  );
  assert.equal(nonLatinRephrase.is_rephrase, true);
  assert.equal(nonLatinRephrase.rephrase_similarity_bucket, 'high');

  const accentedRephrase = evaluateRephraseTelemetry(
    { text: 'Lávate los dientes', tone: 'Default', useFewerWords: false, submittedAt: 1_000 },
    { text: 'Por favor lávate los dientes', tone: 'Default', useFewerWords: false, submittedAt: 5_000 }
  );
  assert.equal(accentedRephrase.is_rephrase, true);
  assert.equal(accentedRephrase.rephrase_similarity_bucket, 'medium');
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

test('Jaccard and Levenshtein helpers stay fast for 1,000-character inputs', () => {
  const longA = 'Please put your backpack and shoes by the front door before we leave. '.repeat(14).slice(0, 1000);
  const longBMinimallyEdited = `${longA.slice(0, 490)}quickly ${longA.slice(498)}`.slice(0, 1000);
  const longCDifferent = 'Dinner is ready on the kitchen counter whenever you finish washing hands. '.repeat(14).slice(0, 1000);

  // Warmup
  evaluateRephraseTelemetry(
    { text: longA, tone: 'Default', useFewerWords: false, submittedAt: 0 },
    { text: longCDifferent, tone: 'Default', useFewerWords: false, submittedAt: 1000 }
  );

  const measureMedianMs = (nextText) => {
    const samples = [];
    let lastResult = null;
    for (let i = 0; i < 5; i += 1) {
      const start = performance.now();
      lastResult = evaluateRephraseTelemetry(
        { text: longA, tone: 'Default', useFewerWords: false, submittedAt: 0 },
        { text: nextText, tone: 'Default', useFewerWords: false, submittedAt: 5000 }
      );
      samples.push(performance.now() - start);
    }
    samples.sort((a, b) => a - b);
    return { medianMs: samples[2], result: lastResult };
  };

  const edited = measureMedianMs(longBMinimallyEdited);
  const different = measureMedianMs(longCDifferent);

  assert.equal(edited.result.is_rephrase, true);
  assert.equal(different.result.is_rephrase, false);
  assert.ok(computeTokenJaccard(longA, longBMinimallyEdited) > 0.7);
  assert.ok(computeLevenshteinRatio(longA, longBMinimallyEdited) > 0.9);
  assert.ok(edited.medianMs < 50, `Expected median minimally edited 1000-char scoring < 50 ms, got ${edited.medianMs.toFixed(2)} ms`);
  assert.ok(different.medianMs < 50, `Expected median different 1000-char scoring < 50 ms, got ${different.medianMs.toFixed(2)} ms`);
});

test('Translator lazy-loads DemandRadarPanel, keeps static core service imports, and passes enter_key on both inputs', async () => {
  const source = await fs.readFile(path.join(ROOT_DIR, 'components/Translator.tsx'), 'utf8');

  assert.doesNotMatch(source, /import \{ DemandRadarPanel \} from '\.\/DemandRadarPanel';/);
  assert.match(source, /import\(['"]\.\/DemandRadarPanel['"]\)/);
  assert.match(source, /createLazyComponent\(|React\.lazy\(/);
  assert.match(source, /import \{ getDeclarativeTranslations \} from '\.\.\/services\/geminiService';/);
  assert.match(source, /from '\.\.\/services\/rephraseTelemetry';/);
  assert.doesNotMatch(source, /import\(\s*['"]\.\.?\/services\/geminiService['"]\s*\)/);
  assert.doesNotMatch(source, /import\(\s*['"]\.\.?\/services\/rephraseTelemetry['"]\s*\)/);

  const enterKeyCalls = source.match(/handleTranslate\('enter_key'\)/g) || [];
  assert.equal(enterKeyCalls.length, 2, 'Expected both demand textarea and interest input to submit with enter_key trigger');
  assert.doesNotMatch(source, /handleTranslate\(\)/, 'Default handleTranslate() call without explicit trigger must not remain on inputs');
});

test('reload-restored and failed-submit previousSubmission preserve non-none timing and rephrase attribution', () => {
  // Simulate a failed first attempt persisted in sessionStorage, followed by a retry 18s later after reload
  const failedAttempt = {
    text: 'Put your shoes on right now or we will be late for school',
    tone: 'Default',
    useFewerWords: false,
    submittedAt: 1_700_000_000_000,
  };
  const retryAfterReload = {
    text: 'Put your shoes on so we can leave for school',
    tone: 'Humorous',
    useFewerWords: true,
    submittedAt: 1_700_000_018_000,
  };

  const rephrase = evaluateRephraseTelemetry(failedAttempt, retryAfterReload);
  assert.deepEqual(Object.keys(rephrase), ALLOWED_REPHRASE_KEYS);
  assert.equal(rephrase.is_rephrase, true);
  assert.notEqual(rephrase.seconds_since_prev_bucket, 'none');
  assert.equal(rephrase.seconds_since_prev_bucket, '10s_30s');
  assert.equal(rephrase.changed_tone, true);
  assert.equal(rephrase.changed_fewer_words, true);
  assert.equal(rephrase.previous_tone, 'Default');
  assert.equal(rephrase.previous_use_fewer_words, false);
  assert.doesNotMatch(JSON.stringify(rephrase), /shoes|school|late/i);
});
