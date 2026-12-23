import assert from 'node:assert/strict';
import test from 'node:test';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';

import { HOMEPAGE_EXAMPLES } from '../constants/homepageExamples.ts';
import { NAMED_TONE_GUIDES } from '../constants/tones.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');

const ALL_DEMAND_CATEGORIES = [
  'imperative',
  'urgency',
  'absolute',
  'threat',
  'negative',
  'rhetorical',
];

async function withViteSsr(fn) {
  const vite = await createServer({
    root: ROOT_DIR,
    logLevel: 'silent',
    server: { middlewareMode: true },
    appType: 'custom',
  });

  try {
    return await fn(vite);
  } finally {
    await vite.close();
  }
}

function reconstructSentence(tokens) {
  return tokens
    .map((token, index) => {
      const addSpace = index < tokens.length - 1 && token.spaceAfter !== false;
      return addSpace ? `${token.text} ` : token.text;
    })
    .join('');
}

test('learnContent integrity: prompts, four-tone scenarios, capacity ladder, 6 patterns, and zero homepage overlap', async () => {
  await withViteSsr(async (vite) => {
    const {
      HIDDEN_DEMAND_PROMPTS,
      FOUR_TONES_SCENARIOS,
      CAPACITY_LADDER_TIERS,
      HIDDEN_DEMAND_PATTERNS,
    } = await vite.ssrLoadModule('/constants/learnContent.ts');

    // 1. Spot the Hidden Demand prompts
    assert.equal(HIDDEN_DEMAND_PROMPTS.length, 6);
    const seenPromptCategories = new Set();
    const seenPromptIds = new Set();

    for (const prompt of HIDDEN_DEMAND_PROMPTS) {
      assert.ok(prompt.id && !seenPromptIds.has(prompt.id), `Duplicate or empty prompt id: ${prompt.id}`);
      seenPromptIds.add(prompt.id);
      assert.equal(
        reconstructSentence(prompt.tokens),
        prompt.fullSentence,
        `Tokens do not reconstruct fullSentence for prompt "${prompt.id}"`
      );
      assert.ok(prompt.swapText.trim().length > 0, `Empty swapText for "${prompt.id}"`);
      assert.ok(prompt.whyItWorks.trim().length > 0, `Empty whyItWorks for "${prompt.id}"`);

      const seenTokenIds = new Set();
      let demandCount = 0;
      for (const token of prompt.tokens) {
        assert.ok(token.id && !seenTokenIds.has(token.id), `Duplicate token id in "${prompt.id}"`);
        seenTokenIds.add(token.id);
        if (token.isDemand) {
          demandCount += 1;
          assert.ok(
            ALL_DEMAND_CATEGORIES.includes(token.category),
            `Invalid demand category "${token.category}" in "${prompt.id}:${token.id}"`
          );
          assert.ok(token.tagLabel?.trim().length > 0, `Missing tagLabel in "${prompt.id}:${token.id}"`);
          assert.ok(
            token.coachingNote?.trim().length > 0,
            `Missing coachingNote in "${prompt.id}:${token.id}"`
          );
          seenPromptCategories.add(token.category);
        } else {
          assert.ok(
            token.neutralHint?.trim().length > 0,
            `Missing neutralHint in "${prompt.id}:${token.id}"`
          );
          assert.doesNotMatch(token.neutralHint, /\b(wrong|incorrect)\b/i);
        }
      }
      assert.ok(demandCount >= 2, `Expected at least 2 demand tokens in "${prompt.id}"`);
    }

    for (const category of ALL_DEMAND_CATEGORIES) {
      assert.ok(
        seenPromptCategories.has(category),
        `Expected demand category "${category}" to appear in HIDDEN_DEMAND_PROMPTS`
      );
    }

    // 2. Four Tones scenarios
    assert.equal(FOUR_TONES_SCENARIOS.length, 4);
    const toneNames = NAMED_TONE_GUIDES.map((t) => t.name);
    for (const scenario of FOUR_TONES_SCENARIOS) {
      assert.ok(scenario.id && scenario.label && scenario.imperativePrompt && scenario.sampleInterest);
      for (const toneName of toneNames) {
        const phrase = scenario.phrases[toneName];
        assert.ok(phrase, `Missing tone "${toneName}" for scenario "${scenario.id}"`);
        assert.ok(phrase.standard.trim().length > 0);
        assert.ok(phrase.fewerWords.trim().length > 0);
        assert.ok(phrase.whyItHelps.trim().length > 0);
        assert.ok(
          phrase.fewerWords.length < phrase.standard.length,
          `Expected fewerWords to be shorter than standard for "${scenario.id}" / "${toneName}"`
        );
      }
    }

    // 3. Capacity Ladder tiers
    assert.deepEqual(
      CAPACITY_LADDER_TIERS.map((tier) => tier.id),
      ['steady', 'stressed', 'meltdown']
    );
    for (const tier of CAPACITY_LADDER_TIERS) {
      assert.ok(tier.badge && tier.title && tier.description && tier.example && tier.whenToUse);
    }

    // 4. 6 Hidden Demand Patterns
    assert.equal(HIDDEN_DEMAND_PATTERNS.length, 6);
    const patternCategories = new Set(HIDDEN_DEMAND_PATTERNS.map((p) => p.category));
    assert.equal(patternCategories.size, 6);
    for (const category of ALL_DEMAND_CATEGORIES) {
      assert.ok(patternCategories.has(category), `Missing pattern for category "${category}"`);
    }

    // 5. Zero verbatim overlap with homepage HOMEPAGE_EXAMPLES after strings
    const homepageAfterStrings = HOMEPAGE_EXAMPLES.map((ex) => ex.after);
    const learnReferenceStrings = [
      ...HIDDEN_DEMAND_PROMPTS.map((p) => p.swapText),
      ...HIDDEN_DEMAND_PATTERNS.map((p) => p.tryInstead),
      ...CAPACITY_LADDER_TIERS.map((t) => t.example),
    ];
    for (const afterText of homepageAfterStrings) {
      for (const learnText of learnReferenceStrings) {
        assert.equal(
          learnText.includes(afterText),
          false,
          `Learn content should not duplicate homepage example "${afterText}" (found in "${learnText}")`
        );
      }
    }
  });
});

test('hiddenDemandQuiz state machine handles token hits, idempotency, distractors, reveal, wrapping, completion, and reset', async () => {
  await withViteSsr(async (vite) => {
    const {
      createHiddenDemandQuizState,
      selectQuizToken,
      revealCurrentPrompt,
      nextQuizPrompt,
      prevQuizPrompt,
      resetQuizState,
      getQuizPromptViewModel,
    } = await vite.ssrLoadModule('/services/hiddenDemandQuiz.ts');

    // Initial state
    let state = createHiddenDemandQuizState();
    let vm = getQuizPromptViewModel(state);
    assert.equal(state.currentIndex, 0);
    assert.equal(vm.foundDemandCount, 0);
    assert.equal(vm.totalDemandCount, 3);
    assert.equal(vm.isPromptComplete, false);
    assert.equal(vm.isAllPromptsComplete, false);
    assert.equal(vm.progressText, 'Prompt 1 of 6');
    assert.equal(vm.signalStatusText, 'Found 0 of 3 signals');

    // Unknown or empty tokenId returns safely without throwing
    assert.equal(selectQuizToken(state, 'missing-id'), state);
    assert.equal(selectQuizToken(state, ''), state);

    // Unfound demand hit
    state = selectQuizToken(state, 't1');
    vm = getQuizPromptViewModel(state);
    assert.equal(vm.foundDemandCount, 1);
    assert.equal(state.lastFeedback?.isDemand, true);
    assert.equal(state.lastFeedback?.category, 'rhetorical');
    assert.equal(state.lastFeedback?.tagLabel, 'Disguised question');
    assert.ok(state.lastFeedback?.message.length > 0);
    assert.equal(vm.isPromptComplete, false);

    // Re-selecting already-found demand token does not double-count
    state = selectQuizToken(state, 't1');
    vm = getQuizPromptViewModel(state);
    assert.equal(vm.foundDemandCount, 1);
    assert.equal(state.lastFeedback?.tokenId, 't1');
    assert.equal(state.lastFeedback?.isDemand, true);

    // Neutral distractor gives warm feedback without incrementing
    state = selectQuizToken(state, 't3');
    vm = getQuizPromptViewModel(state);
    assert.equal(vm.foundDemandCount, 1);
    assert.equal(state.lastFeedback?.isDemand, false);
    assert.ok(state.lastFeedback?.message.length > 0);
    assert.doesNotMatch(state.lastFeedback.message, /\b(wrong|incorrect)\b/i);

    // Reveal all marks prompt complete and clears single-token feedback
    state = revealCurrentPrompt(state);
    vm = getQuizPromptViewModel(state);
    assert.equal(vm.foundDemandCount, vm.totalDemandCount);
    assert.equal(vm.isPromptComplete, true);
    assert.equal(vm.wasRevealed, true);
    assert.equal(vm.signalStatusText, 'All 3 signals spotted');
    assert.equal(state.lastFeedback, null);

    // Tapping a neutral token after Reveal all keeps completion intact and count bounded
    state = selectQuizToken(state, 't3');
    vm = getQuizPromptViewModel(state);
    assert.equal(vm.isPromptComplete, true);
    assert.equal(vm.foundDemandCount, vm.totalDemandCount);
    assert.equal(state.lastFeedback?.isDemand, false);

    // Next / Prev wrap around and preserve per-prompt progress, clearing lastFeedback
    state = nextQuizPrompt(state);
    assert.equal(state.currentIndex, 1);
    assert.equal(state.lastFeedback, null);
    assert.equal(getQuizPromptViewModel(state).isPromptComplete, false);

    state = prevQuizPrompt(state);
    assert.equal(state.currentIndex, 0);
    assert.equal(getQuizPromptViewModel(state).isPromptComplete, true);

    state = prevQuizPrompt(state);
    assert.equal(state.currentIndex, 5);
    assert.equal(getQuizPromptViewModel(state).progressText, 'Prompt 6 of 6');

    state = nextQuizPrompt(state);
    assert.equal(state.currentIndex, 0);

    // Complete all 6 prompts
    for (let i = 0; i < 6; i += 1) {
      state = revealCurrentPrompt(state);
      if (i < 5) state = nextQuizPrompt(state);
    }
    vm = getQuizPromptViewModel(state);
    assert.equal(vm.completedPromptCount, 6);
    assert.equal(vm.isAllPromptsComplete, true);

    // Reset clears all progress and returns to prompt 0
    state = resetQuizState(state);
    vm = getQuizPromptViewModel(state);
    assert.equal(state.currentIndex, 0);
    assert.equal(vm.completedPromptCount, 0);
    assert.equal(vm.foundDemandCount, 0);
    assert.equal(vm.isAllPromptsComplete, false);
    assert.equal(state.lastFeedback, null);

    // Empty prompts guard: never throws or produces NaN
    const emptyState = createHiddenDemandQuizState([]);
    assert.equal(selectQuizToken(emptyState, 't1'), emptyState);
    assert.equal(revealCurrentPrompt(emptyState), emptyState);
    assert.equal(nextQuizPrompt(emptyState), emptyState);
    assert.equal(prevQuizPrompt(emptyState), emptyState);
    const emptyVm = getQuizPromptViewModel(emptyState);
    assert.equal(emptyVm.currentPrompt, null);
    assert.equal(emptyVm.progressText, 'Prompt 0 of 0');
    assert.equal(Number.isNaN(emptyVm.foundDemandCount), false);
    assert.equal(Number.isNaN(emptyVm.totalDemandCount), false);
    assert.equal(emptyVm.isAllPromptsComplete, false);
  });
});
