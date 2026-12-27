import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  MAX_EXISTING_TRANSLATIONS,
  classifyGeminiFailure,
  isGeminiResponseBlocked,
  raceGeminiRequestWithTimeout,
  validateGeminiResponse,
} from '../services/geminiResponse.js';
import {
  buildTranslationPrompt,
  getToneInstruction,
} from '../services/translationPrompt.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const THREE_VALID = '[{"translation":"The blocks have a spot on the shelf."},{"translation":"The shelf is ready for the blocks."},{"translation":"The blocks can head to their shelf."}]';
const FOUR_VALID = '[{"translation":"The blocks have a spot on the shelf."},{"translation":"The shelf is ready for the blocks."},{"translation":"The blocks can head to their shelf."},{"translation":"The basket is open for blocks."}]';
const TWO_VARIATIONS = '[{"translation":"The shelf is ready for the blocks."},{"translation":"The blocks can head to their shelf."}]';

const RESPONSE_CASES = [
  {
    name: 'accepts a complete plain JSON initial response',
    input: { responseText: THREE_VALID, mode: 'translate' },
    want: { code: 'success', suggestions: [
      { translation: 'The blocks have a spot on the shelf.' },
      { translation: 'The shelf is ready for the blocks.' },
      { translation: 'The blocks can head to their shelf.' },
    ] },
  },
  {
    name: 'accepts a complete fenced JSON More Ideas response',
    input: { responseText: `\`\`\`json\n${FOUR_VALID}\n\`\`\``, mode: 'moreIdeas' },
    want: { code: 'success', suggestions: [
      { translation: 'The blocks have a spot on the shelf.' },
      { translation: 'The shelf is ready for the blocks.' },
      { translation: 'The blocks can head to their shelf.' },
      { translation: 'The basket is open for blocks.' },
    ] },
  },
  {
    name: 'rejects malformed provider JSON instead of returning a partial response',
    input: { responseText: '[{"translation":"Almost complete"}', mode: 'translate' },
    want: { code: 'json_parse_failure' },
  },
  {
    name: 'classifies blank provider text as an empty response',
    input: { responseText: '   ', mode: 'translate' },
    want: { code: 'empty_response' },
  },
  {
    name: 'rejects provider JSON objects that are not arrays',
    input: { responseText: '{"translation":"One item"}', mode: 'translate' },
    want: { code: 'schema_failure' },
  },
  {
    name: 'rejects an item with no translation field',
    input: { responseText: '[{}, {"translation":"A"}, {"translation":"B"}]', mode: 'translate' },
    want: { code: 'schema_failure' },
  },
  {
    name: 'rejects an item with a non-string translation',
    input: { responseText: '[{"translation":12}, {"translation":"A"}, {"translation":"B"}]', mode: 'translate' },
    want: { code: 'schema_failure' },
  },
  {
    name: 'rejects an item with a whitespace-only translation',
    input: { responseText: '[{"translation":"   "}, {"translation":"A"}, {"translation":"B"}]', mode: 'translate' },
    want: { code: 'schema_failure' },
  },
  {
    name: 'rejects only exact normalized provider duplicates before returning an otherwise complete initial set',
    input: { responseText: '[{"translation":"The shelf is ready."}, {"translation":" the shelf is ready. "}, {"translation":"The blocks can head over."}, {"translation":"The basket is open."}]', mode: 'translate' },
    want: { code: 'success', suggestions: [
      { translation: 'The shelf is ready.' },
      { translation: 'The blocks can head over.' },
      { translation: 'The basket is open.' },
    ] },
  },
  {
    name: 'rejects More Ideas history duplicates before returning a complete set',
    input: {
      responseText: FOUR_VALID,
      mode: 'moreIdeas',
      existingTranslations: [{ translation: ' the blocks have a spot on the shelf. ' }],
    },
    want: { code: 'success', suggestions: [
      { translation: 'The shelf is ready for the blocks.' },
      { translation: 'The blocks can head to their shelf.' },
      { translation: 'The basket is open for blocks.' },
    ] },
  },
  {
    name: 'rejects variation source duplicates before returning exactly two variations',
    input: {
      responseText: '[{"translation":" the blocks have a spot on the shelf. "}, {"translation":"The shelf is ready for the blocks."}, {"translation":"The blocks can head to their shelf."}]',
      mode: 'variation',
      sourceTranslation: { translation: 'The blocks have a spot on the shelf.' },
    },
    want: { code: 'success', suggestions: [
      { translation: 'The shelf is ready for the blocks.' },
      { translation: 'The blocks can head to their shelf.' },
    ] },
  },
  {
    name: 'rejects double-space and trailing-punctuation duplicates in translate mode while preserving original trimmed text',
    input: {
      responseText: '[{"translation":"The shelf is ready."}, {"translation":"The  shelf   is ready!"}, {"translation":"The shelf is ready?"}, {"translation":"The blocks can head over."}, {"translation":"The basket is open!"}]',
      mode: 'translate',
    },
    want: { code: 'success', suggestions: [
      { translation: 'The shelf is ready.' },
      { translation: 'The blocks can head over.' },
      { translation: 'The basket is open!' },
    ] },
  },
  {
    name: 'rejects double-space and trailing-punctuation history duplicates in More Ideas mode',
    input: {
      responseText: '[{"translation":"The  blocks  have a spot on the shelf!"}, {"translation":"The shelf is ready for the blocks?"}, {"translation":"The blocks can head to their shelf."}, {"translation":"The basket is open for blocks."}]',
      mode: 'moreIdeas',
      existingTranslations: [
        { translation: 'The blocks have a spot on the shelf.' },
        { translation: 'The shelf is ready for the blocks' },
      ],
    },
    want: { code: 'partial_success', suggestions: [
      { translation: 'The blocks can head to their shelf.' },
      { translation: 'The basket is open for blocks.' },
    ] },
  },
  {
    name: 'rejects double-space and trailing-punctuation variation source duplicates',
    input: {
      responseText: '[{"translation":"The  blocks  have a spot on the shelf!"}, {"translation":"The shelf is ready for the blocks."}, {"translation":"The blocks can head to their shelf."}]',
      mode: 'variation',
      sourceTranslation: { translation: 'The blocks have a spot on the shelf.' },
    },
    want: { code: 'success', suggestions: [
      { translation: 'The shelf is ready for the blocks.' },
      { translation: 'The blocks can head to their shelf.' },
    ] },
  },
  {
    name: 'falls back to whitespace-collapsed text when stripping trailing punctuation yields an empty string',
    input: {
      responseText: '[{"translation":"..."}, {"translation":"!!!"}, {"translation":"The shelf is ready."}]',
      mode: 'translate',
    },
    want: { code: 'success', suggestions: [
      { translation: '...' },
      { translation: '!!!' },
      { translation: 'The shelf is ready.' },
    ] },
  },
  {
    name: 'accepts three and four distinct initial or More Ideas suggestions',
    input: { responseText: FOUR_VALID, mode: 'translate' },
    want: { code: 'success', suggestions: [
      { translation: 'The blocks have a spot on the shelf.' },
      { translation: 'The shelf is ready for the blocks.' },
      { translation: 'The blocks can head to their shelf.' },
      { translation: 'The basket is open for blocks.' },
    ] },
  },
  {
    name: 'rejects fewer than three initial suggestions after duplicate rejection',
    input: { responseText: '[{"translation":"One."}, {"translation":" one. "}, {"translation":"Two."}]', mode: 'translate' },
    want: { code: 'output_count_failure' },
  },
  {
    name: 'rejects more than four initial translate suggestions',
    input: { responseText: '[{"translation":"One."}, {"translation":"Two."}, {"translation":"Three."}, {"translation":"Four."}, {"translation":"Five."}]', mode: 'translate' },
    want: { code: 'output_count_failure' },
  },
  {
    name: 'trims more than four unique More Ideas suggestions to the first four',
    input: {
      responseText: '[{"translation":"One."}, {"translation":"Two."}, {"translation":"Three."}, {"translation":"Four."}, {"translation":"Five."}]',
      mode: 'moreIdeas',
    },
    want: {
      code: 'success',
      suggestions: [
        { translation: 'One.' },
        { translation: 'Two.' },
        { translation: 'Three.' },
        { translation: 'Four.' },
      ],
    },
  },
  {
    name: 'salvages two unique More Ideas suggestions with partial_success after deduplication',
    input: {
      responseText: THREE_VALID,
      mode: 'moreIdeas',
      existingTranslations: [{ translation: 'The blocks have a spot on the shelf.' }],
    },
    want: {
      code: 'partial_success',
      suggestions: [
        { translation: 'The shelf is ready for the blocks.' },
        { translation: 'The blocks can head to their shelf.' },
      ],
    },
  },
  {
    name: 'salvages one unique More Ideas suggestion with partial_success after deduplication',
    input: {
      responseText: THREE_VALID,
      mode: 'moreIdeas',
      existingTranslations: [
        { translation: 'The blocks have a spot on the shelf.' },
        { translation: 'The shelf is ready for the blocks.' },
      ],
    },
    want: {
      code: 'partial_success',
      suggestions: [
        { translation: 'The blocks can head to their shelf.' },
      ],
    },
  },
  {
    name: 'rejects More Ideas when deduplication leaves zero unique suggestions',
    input: {
      responseText: THREE_VALID,
      mode: 'moreIdeas',
      existingTranslations: [
        { translation: 'The blocks have a spot on the shelf.' },
        { translation: 'The shelf is ready for the blocks.' },
        { translation: 'The blocks can head to their shelf.' },
      ],
    },
    want: { code: 'output_count_failure' },
  },
  {
    name: 'accepts exactly two distinct variation suggestions',
    input: { responseText: TWO_VARIATIONS, mode: 'variation', sourceTranslation: { translation: 'The blocks have a spot on the shelf.' } },
    want: { code: 'success', suggestions: [
      { translation: 'The shelf is ready for the blocks.' },
      { translation: 'The blocks can head to their shelf.' },
    ] },
  },
  {
    name: 'rejects a variation response with fewer than exactly two suggestions',
    input: { responseText: '[{"translation":"The shelf is ready for the blocks."}]', mode: 'variation', sourceTranslation: { translation: 'The blocks have a spot on the shelf.' } },
    want: { code: 'output_count_failure' },
  },
  {
    name: 'rejects a variation response with more than exactly two suggestions',
    input: { responseText: '[{"translation":"The shelf is ready for the blocks."}, {"translation":"The blocks can head to their shelf."}, {"translation":"The basket is open for blocks."}]', mode: 'variation', sourceTranslation: { translation: 'The blocks have a spot on the shelf.' } },
    want: { code: 'output_count_failure' },
  },
  {
    name: 'classifies a provider-blocked response without attempting to parse it',
    input: { responseText: '', mode: 'translate', blocked: true },
    want: { code: 'blocked_response' },
  },
];

for (const scenario of RESPONSE_CASES) {
  test(scenario.name, () => {
    const result = validateGeminiResponse(scenario.input);

    assert.equal(result.code, scenario.want.code);
    if (scenario.want.suggestions) {
      assert.deepEqual(result.suggestions, scenario.want.suggestions);
    } else {
      assert.equal(result.suggestions, undefined, 'a rejected provider response must not leak a partial list');
    }
  });
}

const VALID_COUNT_CASES = [
  { name: 'translate accepts three valid suggestions', mode: 'translate', responseText: THREE_VALID, wantCount: 3 },
  { name: 'translate accepts four valid suggestions', mode: 'translate', responseText: FOUR_VALID, wantCount: 4 },
  { name: 'More Ideas accepts three valid suggestions', mode: 'moreIdeas', responseText: THREE_VALID, wantCount: 3 },
  { name: 'More Ideas accepts four valid suggestions', mode: 'moreIdeas', responseText: FOUR_VALID, wantCount: 4 },
];

for (const scenario of VALID_COUNT_CASES) {
  test(scenario.name, () => {
    const result = validateGeminiResponse({ mode: scenario.mode, responseText: scenario.responseText });

    assert.equal(result.code, 'success');
    assert.equal(result.suggestions.length, scenario.wantCount);
  });
}

const BLOCKED_FINISH_REASON_CASES = [
  'SAFETY',
  'RECITATION',
  'BLOCKLIST',
  'PROHIBITED_CONTENT',
  'SPII',
  'IMAGE_SAFETY',
  'IMAGE_PROHIBITED_CONTENT',
  'IMAGE_RECITATION',
];

for (const finishReason of BLOCKED_FINISH_REASON_CASES) {
  test(`classifies the SDK's ${finishReason} finish reason as blocked before an empty response escapes`, () => {
    const response = { candidates: [{ finishReason }] };
    const blocked = isGeminiResponseBlocked(response);
    const result = validateGeminiResponse({ responseText: '', mode: 'translate', blocked });

    assert.equal(blocked, true);
    assert.equal(result.code, 'blocked_response');
  });
}

test('normalizes finish-reason casing before classifying a blocked response', () => {
  assert.equal(isGeminiResponseBlocked({ candidates: [{ finishReason: ' safety ' }] }), true);
});

const NON_BLOCKED_FINISH_REASON_CASES = [
  'FINISH_REASON_UNSPECIFIED',
  'STOP',
  'MAX_TOKENS',
  'LANGUAGE',
  'OTHER',
  'MALFORMED_FUNCTION_CALL',
  'UNEXPECTED_TOOL_CALL',
  'NO_IMAGE',
  'IMAGE_OTHER',
];

for (const finishReason of NON_BLOCKED_FINISH_REASON_CASES) {
  test(`does not treat the SDK's ${finishReason} finish reason as content-blocked`, () => {
    assert.equal(isGeminiResponseBlocked({ candidates: [{ finishReason }] }), false);
  });
}

const FAILURE_CASES = [
  { name: 'classifies a timed-out provider request', error: new Error('Request timed out.'), want: 'timeout' },
  { name: 'classifies an ordinary provider request failure', error: new Error('403 provider credential detail'), want: 'api_error' },
];

for (const scenario of FAILURE_CASES) {
  test(scenario.name, () => {
    assert.equal(classifyGeminiFailure(scenario.error), scenario.want);
  });
}

function createTimerHarness() {
  const scheduled = [];
  const cleared = [];

  return {
    clearTimeout(timer) {
      timer.cleared = true;
      cleared.push(timer);
    },
    setTimeout(callback, delayMs) {
      const timer = { callback, cleared: false, delayMs };
      scheduled.push(timer);
      return timer;
    },
    fireNext() {
      const timer = scheduled.find((candidate) => !candidate.cleared);
      assert.ok(timer, 'a timeout must be scheduled before it can win the race');
      timer.callback();
    },
    get cleared() {
      return cleared;
    },
  };
}

const TIMEOUT_CLEANUP_CASES = [
  {
    name: 'clears the timeout after a successful Gemini request settles',
    request: () => Promise.resolve({ text: 'provider response' }),
    verify: async (result) => assert.deepEqual(await result, { text: 'provider response' }),
  },
  {
    name: 'clears the timeout after a failed Gemini request settles',
    request: () => Promise.reject(new Error('provider rejected the request')),
    verify: async (result) => assert.rejects(result, /provider rejected the request/),
  },
];

for (const scenario of TIMEOUT_CLEANUP_CASES) {
  test(scenario.name, async () => {
    const timers = createTimerHarness();
    const result = raceGeminiRequestWithTimeout(scenario.request(), {
      timeoutMs: 30_000,
      setTimeoutFn: timers.setTimeout,
      clearTimeoutFn: timers.clearTimeout,
    });

    await scenario.verify(result);
    assert.equal(timers.cleared.length, 1, 'the settled request must clear its scheduled timeout');
  });
}

test('clears the timeout after the timeout wins the Gemini request race', async () => {
  const timers = createTimerHarness();
  const result = raceGeminiRequestWithTimeout(new Promise(() => {}), {
    timeoutMs: 30_000,
    setTimeoutFn: timers.setTimeout,
    clearTimeoutFn: timers.clearTimeout,
  });

  timers.fireNext();
  await assert.rejects(result, /Request timed out/);
  assert.equal(timers.cleared.length, 1, 'the timeout winner must still be cleared in finally');
});

test('deduplicates More Ideas responses against all 60 provided existingTranslations', () => {
  const existingTranslations = Array.from({ length: MAX_EXISTING_TRANSLATIONS }, (_, index) => ({
    translation: `Prior idea number ${index + 1}.`,
  }));

  const result = validateGeminiResponse({
    mode: 'moreIdeas',
    existingTranslations,
    responseText: JSON.stringify([
      { translation: 'Prior idea number 1.' },
      { translation: 'Prior idea number 35.' },
      { translation: 'Brand new idea alpha.' },
      { translation: 'Brand new idea beta.' },
    ]),
  });

  assert.equal(result.ok, true);
  assert.equal(result.code, 'partial_success');
  assert.deepEqual(result.suggestions, [
    { translation: 'Brand new idea alpha.' },
    { translation: 'Brand new idea beta.' },
  ]);
});

test('buildTranslationPrompt includes bounded verbatim recent suggestions (latest 16) alongside follow-up coverage', () => {
  const existingTranslations = Array.from({ length: 20 }, (_, index) => ({
    translation: `Earlier suggestion ${index + 1} for getting shoes on.`,
  }));

  const prompt = buildTranslationPrompt({
    text: 'Get your shoes on and come to the car.',
    existingTranslations,
    tone: 'Default',
    useFewerWords: false,
  });

  assert.match(prompt, /Already shown suggestions/);
  assert.match(prompt, /Covered angles:/);
  assert.match(prompt, /Used openings:/);
  assert.match(prompt, /Underused angles to lean on next:/);
  // Latest 16 (items 5..20) are included verbatim; oldest 4 (items 1..4) are excluded from the verbatim list.
  assert.equal(prompt.includes('"Earlier suggestion 5 for getting shoes on."'), true);
  assert.equal(prompt.includes('"Earlier suggestion 20 for getting shoes on."'), true);
  assert.equal(prompt.includes('"Earlier suggestion 1 for getting shoes on."'), false);
  assert.equal(prompt.includes('"Earlier suggestion 4 for getting shoes on."'), false);
});

test('Interest Based follow-up prompts request 4 candidates instead of preferring exactly 3', () => {
  const followUpTone = getToneInstruction('Interest Based', 'Dinosaurs', { isFollowUp: true });
  assert.match(followUpTone, /aim to generate 4 distinct interest-grounded candidates/i);

  const followUpPrompt = buildTranslationPrompt({
    text: 'Please come to the bathroom, brush your teeth, and bring your dinosaur to bed.',
    existingTranslations: [
      { translation: 'The bathroom is the next stop, and the dinosaur can head to bed after teeth are done.' },
    ],
    tone: 'Interest Based',
    interest: 'Dinosaurs',
    useFewerWords: false,
  });

  assert.match(followUpPrompt, /"The bathroom is the next stop, and the dinosaur can head to bed after teeth are done\."/);
  assert.match(followUpPrompt, /Write 4 genuinely new alternatives/);
  assert.doesNotMatch(followUpPrompt, /prefer returning exactly 3 strong suggestions/i);
});

test('all cases in evals/get-more-ideas-prompt-set.json include verbatim prior suggestions in follow-up prompts', () => {
  const promptSetPath = path.resolve(__dirname, '..', 'evals', 'get-more-ideas-prompt-set.json');
  const promptSet = JSON.parse(fs.readFileSync(promptSetPath, 'utf8'));

  for (const promptCase of promptSet) {
    const prompt = buildTranslationPrompt({
      text: promptCase.text,
      existingTranslations: promptCase.existingTranslations,
      tone: promptCase.tone,
      interest: promptCase.interest,
      useFewerWords: promptCase.useFewerWords,
    });

    for (const prior of promptCase.existingTranslations) {
      assert.equal(
        prompt.includes(JSON.stringify(prior.translation)),
        true,
        `Expected ${promptCase.id} follow-up prompt to include verbatim prior suggestion: ${prior.translation}`
      );
    }

    if (promptCase.tone === 'Interest Based' && promptCase.interest) {
      assert.doesNotMatch(prompt, /prefer returning exactly 3 strong suggestions/i);
      assert.match(prompt, /Write 4 genuinely new alternatives/);
    }
  }
});

test('buildTranslationPrompt caps oversized verbatim items without affecting full-length deduplication', () => {
  const longText = `A very long earlier suggestion ${'word '.repeat(260)}tail-marker.`;
  assert.ok(longText.length > 1000);

  const prompt = buildTranslationPrompt({
    text: 'Please put the blocks away.',
    existingTranslations: [{ translation: longText }],
    tone: 'Default',
    useFewerWords: false,
  });

  assert.equal(prompt.includes('tail-marker.'), false, 'oversized verbatim text should be truncated in the prompt');
  assert.match(prompt, /Already shown suggestions[\s\S]*1\. "A very long earlier suggestion .*…"/);

  const validation = validateGeminiResponse({
    mode: 'moreIdeas',
    existingTranslations: [{ translation: longText }],
    responseText: JSON.stringify([
      { translation: longText },
      { translation: 'Fresh short suggestion.' },
    ]),
  });

  assert.equal(validation.ok, true);
  assert.equal(validation.code, 'partial_success');
  assert.deepEqual(validation.suggestions, [{ translation: 'Fresh short suggestion.' }]);
});

test('buildTranslationPrompt tolerates non-array existingTranslations and whitespace-only Interest Based interest', () => {
  assert.doesNotThrow(() => {
    const prompt = buildTranslationPrompt({
      text: 'Please put the blocks away.',
      existingTranslations: null,
      tone: 'Default',
      useFewerWords: false,
    });
    assert.doesNotMatch(prompt, /Already shown suggestions/);
  });

  const whitespaceTone = getToneInstruction('Interest Based', '   ', { isFollowUp: true });
  assert.match(whitespaceTone, /Fall back to natural, warm, low-pressure Default wording/i);
  assert.doesNotMatch(whitespaceTone, /aim to generate 4 distinct interest-grounded candidates/i);

  const followUpPrompt = buildTranslationPrompt({
    text: 'Please put the blocks away.',
    existingTranslations: [{ translation: 'The blocks have a spot on the shelf.' }],
    tone: 'Interest Based',
    interest: '   ',
    useFewerWords: false,
  });
  assert.match(followUpPrompt, /Write 3-4 genuinely new alternatives/);
  assert.doesNotMatch(followUpPrompt, /Write 4 genuinely new alternatives/);
});

test('validateGeminiResponse rejects German and French drift when expectedLanguage is english', () => {
  const germanDrift = JSON.stringify([
    { translation: 'Das Essen steht auf dem Tisch, und der Nachtisch wartet danach im Kühlschrank.' },
    { translation: 'Wir können überlegen, wie viel von dem Essen für dich heute passt.' },
    { translation: 'Erst einmal ist das warme Essen dran, und nachher schauen wir nach dem Nachtisch.' },
  ]);
  const frenchDrift = JSON.stringify([
    { translation: 'The coat is right by the door.' },
    { translation: "Le manteau va sur le corps un peu comme les grosses briques qui s'emboîtent." },
    { translation: 'Whenever you are ready to step outside, your coat is waiting.' },
  ]);

  assert.deepEqual(
    validateGeminiResponse({
      responseText: germanDrift,
      mode: 'translate',
      expectedLanguage: 'english',
    }),
    { ok: false, code: 'language_mismatch' }
  );

  assert.deepEqual(
    validateGeminiResponse({
      responseText: frenchDrift,
      mode: 'translate',
      expectedLanguage: 'english',
    }),
    { ok: false, code: 'language_mismatch' }
  );

  // Genuine non-English or unknown/omitted expectedLanguage must still pass
  assert.equal(
    validateGeminiResponse({
      responseText: germanDrift,
      mode: 'translate',
      expectedLanguage: 'non_english',
    }).ok,
    true
  );
  assert.equal(
    validateGeminiResponse({
      responseText: germanDrift,
      mode: 'translate',
      expectedLanguage: 'unknown',
    }).ok,
    true
  );
  assert.equal(
    validateGeminiResponse({
      responseText: germanDrift,
      mode: 'translate',
    }).ok,
    true
  );

  // English outputs containing loanwords or diacritics must pass
  const englishWithLoanwords = JSON.stringify([
    { translation: 'Put your Pokémon cards on the shelf when ready.' },
    { translation: 'Søren, the shoes are waiting by the front door.' },
    { translation: 'We can stop by the café after school today.' },
  ]);
  assert.equal(
    validateGeminiResponse({
      responseText: englishWithLoanwords,
      mode: 'translate',
      expectedLanguage: 'english',
    }).ok,
    true
  );
});


