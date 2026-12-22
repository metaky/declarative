import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildTranslationPrompt,
  buildVariationPrompt,
  summarizeExistingTranslations,
  systemInstruction,
} from '../services/translationPrompt.js';

test('systemInstruction, buildTranslationPrompt, and buildVariationPrompt include input-language preservation rule', () => {
  assert.match(
    systemInstruction,
    /exact same language as the caregiver's input statement/i,
    'systemInstruction must instruct Gemini to preserve the caregiver input language'
  );

  const translationPrompt = buildTranslationPrompt({
    text: 'Doe je schoenen aan en kom naar beneden',
    tone: 'Default',
    useFewerWords: false,
  });
  assert.match(
    translationPrompt,
    /exact same language as the caregiver's input statement/i,
    'buildTranslationPrompt must include input-language preservation rule'
  );

  const variationPrompt = buildVariationPrompt({
    text: 'Doe je schoenen aan en kom naar beneden',
    sourceTranslation: 'Je schoenen staan al bij de deur klaar.',
    variationKind: 'warmer',
    tone: 'Default',
    useFewerWords: false,
  });
  assert.match(
    variationPrompt,
    /exact same language as the original caregiver request and selected source suggestion/i,
    'buildVariationPrompt must include input-language preservation rule'
  );
});

test('non-English inputs guard English-only context, fewer-words, follow-up, and variation templates', () => {
  const dutchText = 'Stop met rennen in huis en ruim je speelgoed op';

  const dutchFewerWordsPrompt = buildTranslationPrompt({
    text: dutchText,
    tone: 'Equalizing',
    useFewerWords: true,
    existingTranslations: [
      { translation: 'Binnen lopen we rustig, buiten kun je rennen.' },
      { translation: 'De vloer binnen is fijn voor wandelvoeten.' },
    ],
  });

  // Must not include English-only filler quotes, English context examples, or English angle classification
  assert.doesNotMatch(dutchFewerWordsPrompt, /it looks like/i);
  assert.doesNotMatch(dutchFewerWordsPrompt, /Zoom belongs outside/i);
  assert.doesNotMatch(dutchFewerWordsPrompt, /Wait, do toys go upstairs\?/i);
  assert.doesNotMatch(dutchFewerWordsPrompt, /Covered angles:/);
  assert.doesNotMatch(dutchFewerWordsPrompt, /Underused angles to lean on next:/);
  // Must still keep verbatim existing translations for deduplication
  assert.match(dutchFewerWordsPrompt, /Binnen lopen we rustig/);

  const nonEnglishSummaries = summarizeExistingTranslations([
    { translation: 'De schoenen staan bij de deur.' },
    { translation: 'Het is bijna tijd om naar school te gaan.' },
  ]);
  assert.equal(nonEnglishSummaries.some((s) => s.startsWith('angles:')), false);
  assert.equal(nonEnglishSummaries.some((s) => s.startsWith('underused:')), false);
  assert.equal(nonEnglishSummaries.some((s) => s.startsWith('openings:')), true);

  const dutchWarmerVariation = buildVariationPrompt({
    text: 'Kom naar beneden en was je handen voor het eten',
    sourceTranslation: 'Het eten staat bijna klaar zodra je handen schoon zijn.',
    variationKind: 'warmer',
    tone: 'Default',
    useFewerWords: false,
  });
  assert.doesNotMatch(dutchWarmerVariation, /Take your time coming down/);

  const hebrewPlayfulVariation = buildVariationPrompt({
    text: 'בוא לאכול ארוחת ערב ותשטוף ידיים',
    sourceTranslation: 'ארוחת הערב מחכה למטה אחרי שטיפת הידיים.',
    variationKind: 'more_playful',
    tone: 'Default',
    useFewerWords: false,
  });
  assert.doesNotMatch(hebrewPlayfulVariation, /The dinner train has two stops/);
});

test('English inputs retain context, fewer-words, follow-up angle summaries, and variation examples', () => {
  const englishFollowUp = buildTranslationPrompt({
    text: 'Stop running in the house',
    tone: 'Humorous',
    useFewerWords: true,
    existingTranslations: [
      { translation: 'I wonder if fast feet want the backyard.' },
    ],
  });

  assert.match(englishFollowUp, /Zoom belongs outside/);
  assert.match(englishFollowUp, /Covered angles:/);
  assert.match(englishFollowUp, /Underused angles to lean on next:/);

  const englishPlayfulVariation = buildVariationPrompt({
    text: "Please come down and wash your hands. It's dinner time.",
    sourceTranslation: 'Dinner is ready downstairs once hands are washed.',
    variationKind: 'more_playful',
    tone: 'Default',
    useFewerWords: false,
  });
  assert.match(englishPlayfulVariation, /The dinner train has two stops/);
});

test('non-spaced CJK follow-up prompts cap Used openings to 8 characters instead of duplicating full sentences', () => {
  const fullSentences = [
    '鞋子已经放在门口等你啦，准备好就可以出门了。',
    '我们随时可以慢慢穿上鞋子再一起去学校。',
  ];

  const prompt = buildTranslationPrompt({
    text: '快点把鞋子穿上准备去学校',
    tone: 'Default',
    useFewerWords: false,
    existingTranslations: fullSentences.map((translation) => ({ translation })),
  });

  const openingsMatch = prompt.match(/Used openings:\s*([^.]+)\./);
  assert.ok(openingsMatch, 'Expected Used openings summary in follow-up prompt');
  const openings = openingsMatch[1].split(';').map((entry) => entry.trim()).filter(Boolean);
  assert.equal(openings.length, 2);
  for (const opening of openings) {
    assert.ok(
      Array.from(opening).length <= 8,
      `Expected CJK opening pattern to be <= 8 chars, got ${Array.from(opening).length}: "${opening}"`
    );
  }
  assert.deepEqual(openings, ['鞋子已经放在门口', '我们随时可以慢慢']);

  const summaries = summarizeExistingTranslations(
    fullSentences.map((translation) => ({ translation }))
  );
  const openingSummary = summaries.find((s) => s.startsWith('openings:'));
  assert.equal(openingSummary, 'openings: 鞋子已经放在门口; 我们随时可以慢慢');
});

test('buildVariationPrompt enforces anti-gimmick, anti-emotional-loading, and safety guardrails', () => {
  const playfulPrompt = buildVariationPrompt({
    text: 'Stop running in the house',
    sourceTranslation: 'Inside is a walking-speed space, and running has more room outside.',
    variationKind: 'more_playful',
    tone: 'Default',
    useFewerWords: false,
  });
  assert.match(playfulPrompt, /avoid gimmicks, overstimulation, sarcasm/i);
  assert.match(playfulPrompt, /safety or task meaning/i);
  assert.doesNotMatch(playfulPrompt, /overrides any seriousness/i);

  const warmerPrompt = buildVariationPrompt({
    text: "Please come down and wash your hands. It's dinner time.",
    sourceTranslation: 'Dinner is ready downstairs, and hands come before sitting down.',
    variationKind: 'warmer',
    tone: 'Default',
    useFewerWords: false,
  });
  assert.match(warmerPrompt, /emotionally loaded, or praise-as-pressure/i);

  const longerPrompt = buildVariationPrompt({
    text: 'Pick up your toys and put them away upstairs in your room',
    sourceTranslation: 'The toys have an upstairs room spot when this space is reset.',
    variationKind: 'longer',
    tone: 'Default',
    useFewerWords: false,
  });
  assert.match(longerPrompt, /without adding emotional load/i);

  const straightforwardPrompt = buildVariationPrompt({
    text: 'Stop running in the house',
    sourceTranslation: 'Inside is a walking-speed space, and running has more room outside.',
    variationKind: 'more_straightforward',
    tone: 'Default',
    useFewerWords: false,
  });
  assert.match(straightforwardPrompt, /without becoming clipped, bossy, or command-like/i);
});
