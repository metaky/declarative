import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import test from 'node:test';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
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
      ...FOUR_TONES_SCENARIOS.flatMap((s) =>
        toneNames.flatMap((t) => [s.phrases[t].standard, s.phrases[t].fewerWords])
      ),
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

    // 6. Zero em dashes or en dashes in learnContent.ts source and exact updated copy
    const learnContentSource = await fs.readFile(
      path.join(ROOT_DIR, 'constants/learnContent.ts'),
      'utf8'
    );
    assert.equal(learnContentSource.includes('\u2014'), false, 'Found em dash in constants/learnContent.ts');
    assert.equal(learnContentSource.includes('\u2013'), false, 'Found en dash in constants/learnContent.ts');
    assert.ok(
      learnContentSource.includes(
        'I think the sugar bugs are throwing a disco party in there - wonder if toothpaste is invited.'
      )
    );
    assert.ok(
      learnContentSource.includes(
        'We could think about which LEGO build we want to do on our drive to school today.'
      )
    );
    assert.ok(
      learnContentSource.includes(
        'I bet you know the fastest way to get to school today - faster than me at least!'
      )
    );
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

test('HiddenDemandQuiz SSR renders accessible prompt tokens, controls, collapsed answer key drawer, and uses single announcePolite channel', async () => {
  await withViteSsr(async (vite) => {
    const [{ HiddenDemandQuiz }, { LiveAnnouncerProvider }, { HIDDEN_DEMAND_PROMPTS }] =
      await Promise.all([
        vite.ssrLoadModule('/components/HiddenDemandQuiz.tsx'),
        vite.ssrLoadModule('/components/LiveAnnouncer.tsx'),
        vite.ssrLoadModule('/constants/learnContent.ts'),
      ]);

    const html = renderToStaticMarkup(
      React.createElement(LiveAnnouncerProvider, null, React.createElement(HiddenDemandQuiz))
    );

    assert.match(
      html,
      /<section\b[^>]*\bid="hidden-demand-quiz"[^>]*\baria-labelledby="hidden-demand-quiz-heading"[^>]*\btabindex="-1"/
    );
    assert.match(html, /\bscroll-mt-32\b/);
    assert.match(html, /\bmd:scroll-mt-24\b/);
    assert.match(html, /<h2\b[^>]*id="hidden-demand-quiz-heading"[^>]*>Spot the Hidden Demand<\/h2>/);
    const decodedQuiz = html.replace(/&#x27;/g, "'").replace(/&quot;/g, '"').replace(/&amp;/g, '&');
    assert.ok(decodedQuiz.includes("What you're practicing:"));
    assert.ok(decodedQuiz.includes('even if they sound polite.'));
    assert.ok(html.includes('Interactive Quiz • Prompt 1 of 6'));
    assert.ok(html.includes('Found 0 of 3 signals'));
    assert.ok(html.includes('Can you get your coat on'));
    assert.ok(html.includes('right now?'));
    assert.ok(html.includes('First coat, then tablet.'));
    assert.ok(html.includes('Reveal all'));
    assert.ok(html.includes('Previous'));
    assert.ok(html.includes('Next'));

    // Collapsed native <details> answer key drawer with all 6 prompts, 6 swaps, and 15 coaching notes
    const detailsMatch = decodedQuiz.match(/<details\b([^>]*)>([\s\S]*?)<\/details>/);
    assert.ok(detailsMatch, 'Expected native <details> answer key drawer in HiddenDemandQuiz');
    assert.doesNotMatch(detailsMatch[1], /\bopen\b/, 'HiddenDemandQuiz <details> drawer must be collapsed by default');
    assert.match(
      detailsMatch[2],
      /<summary\b[^>]*>[\s\S]*?View full answer key and swaps for all 6 prompts[\s\S]*?<\/summary>/
    );
    const drawerHtml = detailsMatch[2];
    const interactiveQuizHtml = decodedQuiz.slice(0, decodedQuiz.indexOf('<details'));
    assert.equal(
      interactiveQuizHtml.includes(HIDDEN_DEMAND_PROMPTS[0].swapText),
      false,
      'Interactive quiz must not show Prompt 1 swap spoiler outside the collapsed drawer on initial render'
    );

    let totalCoachingNotes = 0;
    for (const prompt of HIDDEN_DEMAND_PROMPTS) {
      assert.ok(drawerHtml.includes(prompt.contextLabel), `Drawer missing contextLabel "${prompt.contextLabel}"`);
      assert.ok(drawerHtml.includes(prompt.fullSentence), `Drawer missing fullSentence for "${prompt.id}"`);
      assert.ok(drawerHtml.includes(prompt.swapText), `Drawer missing swapText for "${prompt.id}"`);
      assert.ok(drawerHtml.includes(prompt.whyItWorks), `Drawer missing whyItWorks for "${prompt.id}"`);
      for (const token of prompt.tokens.filter((t) => t.isDemand)) {
        totalCoachingNotes += 1;
        assert.ok(drawerHtml.includes(token.tagLabel), `Drawer missing tagLabel "${token.tagLabel}"`);
        assert.ok(drawerHtml.includes(token.coachingNote), `Drawer missing coachingNote for "${prompt.id}:${token.id}"`);
      }
    }
    assert.equal(totalCoachingNotes, 15, 'Expected 15 demand-token coaching notes across all 6 prompts');

    // Single live-announcement channel via useLiveAnnouncement (check quiz <section>, excluding LiveAnnouncerProvider siblings)
    const sectionEnd = html.indexOf('</section>');
    assert.ok(sectionEnd !== -1);
    const quizSectionHtml = html.slice(0, sectionEnd + '</section>'.length);
    assert.doesNotMatch(quizSectionHtml, /role="status"/);
    assert.doesNotMatch(quizSectionHtml, /aria-live=/);
    const quizSource = await fs.readFile(
      path.join(ROOT_DIR, 'components/HiddenDemandQuiz.tsx'),
      'utf8'
    );
    assert.doesNotMatch(quizSource, /role="status"|aria-live=/);
    assert.match(quizSource, /announcePolite\(/);
  });
});

test('FourTonesExplorer SSR renders scenario/tone groups, Equalizing default, forced-colors switch, and collapsed 32-phrase reference drawer', async () => {
  await withViteSsr(async (vite) => {
    const [{ FourTonesExplorer }, { LiveAnnouncerProvider }, { FOUR_TONES_SCENARIOS }] =
      await Promise.all([
        vite.ssrLoadModule('/components/FourTonesExplorer.tsx'),
        vite.ssrLoadModule('/components/LiveAnnouncer.tsx'),
        vite.ssrLoadModule('/constants/learnContent.ts'),
      ]);

    const html = renderToStaticMarkup(
      React.createElement(LiveAnnouncerProvider, null, React.createElement(FourTonesExplorer))
    );
    const decoded = html.replace(/&#x27;/g, "'").replace(/&quot;/g, '"').replace(/&amp;/g, '&');

    assert.match(
      html,
      /<section\b[^>]*\bid="four-tones"[^>]*\baria-labelledby="four-tones-heading"[^>]*\btabindex="-1"/
    );
    assert.match(html, /\bscroll-mt-32\b/);
    assert.match(html, /\bmd:scroll-mt-24\b/);
    assert.match(html, /<h2\b[^>]*id="four-tones-heading"[^>]*>Same Moment, Four Tones<\/h2>/);
    assert.ok(decoded.includes("What you're practicing:"));
    assert.equal(decoded.includes('no API call needed'), false);
    assert.match(html, /role="group"[^>]*aria-label="Choose an everyday moment"/);
    assert.match(html, /role="group"[^>]*aria-label="Compare declarative tones"/);
    assert.ok(html.includes('Leaving the park'));
    assert.ok(html.includes('I bet you know the fastest shortcut back to the car - lead the way.'));
    for (const tone of NAMED_TONE_GUIDES) {
      assert.ok(html.includes(tone.name), `Missing tone "${tone.name}" in FourTonesExplorer`);
    }
    assert.ok(html.includes('Try this tone in Translator'));

    const switchMatch = html.match(/<button\b[^>]*role="switch"[^>]*>[\s\S]*?<\/button>/);
    assert.ok(switchMatch, 'Expected Fewer Words role="switch" button');
    assert.match(switchMatch[0], /\baria-checked="false"/);
    assert.match(switchMatch[0], /\bborder\s+border-transparent\b/);
    assert.match(switchMatch[0], /forced-colors:border-\[ButtonText\]/);
    assert.match(switchMatch[0], /<span[^>]*aria-hidden="true"[^>]*><\/span>/);

    // Collapsed native <details> reference drawer with all 32 tone phrases and 16 explanations
    const detailsMatch = decoded.match(/<details\b([^>]*)>([\s\S]*?)<\/details>/);
    assert.ok(detailsMatch, 'Expected native <details> reference drawer in FourTonesExplorer');
    assert.doesNotMatch(detailsMatch[1], /\bopen\b/, 'FourTonesExplorer <details> drawer must be collapsed by default');
    assert.match(
      detailsMatch[2],
      /<summary\b[^>]*>[\s\S]*?Browse all 32 tone phrases across 4 everyday moments[\s\S]*?<\/summary>/
    );
    const drawerHtml = detailsMatch[2];
    let phraseCount = 0;
    let explanationCount = 0;
    for (const scenario of FOUR_TONES_SCENARIOS) {
      assert.ok(drawerHtml.includes(scenario.label), `Drawer missing scenario label "${scenario.label}"`);
      assert.ok(
        drawerHtml.includes(scenario.imperativePrompt),
        `Drawer missing imperativePrompt for "${scenario.id}"`
      );
      for (const tone of NAMED_TONE_GUIDES) {
        const phrase = scenario.phrases[tone.name];
        assert.ok(drawerHtml.includes(phrase.standard), `Drawer missing standard phrase for "${scenario.id}:${tone.name}"`);
        assert.ok(drawerHtml.includes(phrase.fewerWords), `Drawer missing fewerWords phrase for "${scenario.id}:${tone.name}"`);
        assert.ok(drawerHtml.includes(phrase.whyItHelps), `Drawer missing whyItHelps for "${scenario.id}:${tone.name}"`);
        phraseCount += 2;
        explanationCount += 1;
      }
    }
    assert.equal(phraseCount, 32, 'Expected 32 total tone phrases across 4 scenarios');
    assert.equal(explanationCount, 16, 'Expected 16 total whyItHelps explanations across 4 scenarios');
  });
});

test('CapacityLadder SSR renders structured matrix headers, 3 semantic tiers, examples, and When to use cues', async () => {
  await withViteSsr(async (vite) => {
    const [{ CapacityLadder }, { CAPACITY_LADDER_TIERS }] = await Promise.all([
      vite.ssrLoadModule('/components/CapacityLadder.tsx'),
      vite.ssrLoadModule('/constants/learnContent.ts'),
    ]);

    const html = renderToStaticMarkup(React.createElement(CapacityLadder));

    assert.match(
      html,
      /<section\b[^>]*\bid="capacity-ladder"[^>]*\baria-labelledby="capacity-ladder-heading"[^>]*\btabindex="-1"/
    );
    assert.match(html, /\bscroll-mt-32\b/);
    assert.match(html, /\bmd:scroll-mt-24\b/);
    assert.match(html, /<h2\b[^>]*id="capacity-ladder-heading"[^>]*>The Capacity Ladder<\/h2>/);
    const decoded = html.replace(/&#x27;/g, "'").replace(/&quot;/g, '"').replace(/&amp;/g, '&');
    assert.ok(decoded.includes("What you're practicing:"));
    assert.ok(decoded.includes('Capacity State'));
    assert.ok(decoded.includes('Communication Approach'));
    assert.ok(decoded.includes('Example Phrase'));
    assert.equal(decoded.includes('Reference Guide'), false);
    assert.equal(html.includes('rounded-full'), false, 'CapacityLadder should not render colored dots');
    for (const removedStep of ['>01<', '>02<', '>03<']) {
      assert.equal(html.includes(removedStep), false, `CapacityLadder should not render step ${removedStep}`);
    }
    for (const regulationCue of [
      'Regulated and grounded',
      'Early dysregulation',
      'Acute overwhelm',
    ]) {
      assert.ok(decoded.includes(regulationCue), `Missing regulation cue "${regulationCue}"`);
    }
    for (const tier of CAPACITY_LADDER_TIERS) {
      assert.ok(decoded.includes(tier.badge), `Missing tier badge "${tier.badge}"`);
      assert.match(decoded, new RegExp(`<h3\\b[^>]*>${tier.title}</h3>`));
      assert.ok(decoded.includes(tier.example), `Missing tier example for "${tier.id}"`);
      assert.ok(decoded.includes(tier.whenToUse), `Missing whenToUse for "${tier.id}"`);
    }
    assert.ok(decoded.includes('When to use:'));
  });
});

test('HiddenDemandPatterns SSR renders 6 clean article cards without colored label pills', async () => {
  await withViteSsr(async (vite) => {
    const [{ HiddenDemandPatterns }, { HIDDEN_DEMAND_PATTERNS }] = await Promise.all([
      vite.ssrLoadModule('/components/HiddenDemandPatterns.tsx'),
      vite.ssrLoadModule('/constants/learnContent.ts'),
    ]);

    const html = renderToStaticMarkup(React.createElement(HiddenDemandPatterns));

    assert.match(
      html,
      /<section\b[^>]*\bid="demand-patterns"[^>]*\baria-labelledby="demand-patterns-heading"[^>]*\btabindex="-1"/
    );
    assert.match(html, /\bscroll-mt-32\b/);
    assert.match(html, /\bmd:scroll-mt-24\b/);
    assert.match(html, /<h2\b[^>]*id="demand-patterns-heading"[^>]*>6 Hidden Demand Patterns<\/h2>/);

    const articleMatches = html.match(/<article\b/g) || [];
    assert.equal(articleMatches.length, 6);
    assert.match(html, /\btext-status-negative\b[^>]*>Sounds like</);
    assert.match(html, /\btext-status-positive\b[^>]*>Try instead</);

    const decoded = html.replace(/&#x27;/g, "'").replace(/&quot;/g, '"').replace(/&amp;/g, '&');
    assert.ok(decoded.includes("What you're practicing:"));
    assert.equal(decoded.includes('Demand Radar Field Guide'), false);
    for (const removedPill of [
      'Question trap',
      'Time pressure',
      'Hidden directive',
      'All-or-nothing',
      'Conditional',
      'Shame / comparison',
    ]) {
      assert.equal(
        decoded.includes(removedPill),
        false,
        `Removed pill label "${removedPill}" should not appear in HiddenDemandPatterns`
      );
    }
    for (const pattern of HIDDEN_DEMAND_PATTERNS) {
      assert.match(decoded, new RegExp(`<h3\\b[^>]*>${pattern.title}</h3>`));
      assert.ok(decoded.includes(pattern.soundsLike), `Missing soundsLike for "${pattern.id}"`);
      assert.ok(decoded.includes(pattern.tryInstead), `Missing tryInstead for "${pattern.id}"`);
    }
  });
});

test('LearningHub SSR integration renders explainer-first outline, 6 sections without flip cards, no em dashes, and Practice route metadata', async () => {
  await withViteSsr(async (vite) => {
    const [
      { LearningHub },
      { Header },
      { LiveAnnouncerProvider },
      { TranslatorStateProvider },
      { ROUTES_BY_ID },
      { ROUTE_JSON_LD_BY_ID },
    ] = await Promise.all([
      vite.ssrLoadModule('/components/LearningHub.tsx'),
      vite.ssrLoadModule('/components/Header.tsx'),
      vite.ssrLoadModule('/components/LiveAnnouncer.tsx'),
      vite.ssrLoadModule('/hooks/useTranslatorState.tsx'),
      vite.ssrLoadModule('/constants/routeManifest.js'),
      vite.ssrLoadModule('/constants/routeSeoSchemas.js'),
    ]);

    const html = renderToStaticMarkup(
      React.createElement(
        LiveAnnouncerProvider,
        null,
        React.createElement(
          TranslatorStateProvider,
          null,
          React.createElement(LearningHub)
        )
      )
    );

    const headerHtml = renderToStaticMarkup(React.createElement(Header));
    assert.ok(headerHtml.includes('>Practice</a>'), 'Expected Header nav link to read "Practice"');
    assert.equal(headerHtml.includes('>Learn</a>'), false, 'Header nav link should no longer read "Learn"');

    const decoded = html.replace(/&#x27;/g, "'").replace(/&quot;/g, '"').replace(/&amp;/g, '&');
    assert.equal(decoded.includes('\u2014'), false, 'Rendered /learn HTML should contain zero em dashes');
    assert.equal(decoded.includes('\u2013'), false, 'Rendered /learn HTML should contain zero en dashes');
    assert.ok(
      decoded.includes('Pathological Demand Avoidance (PDA)'),
      'Rendered /learn HTML should naturally mention Pathological Demand Avoidance (PDA)'
    );
    assert.ok(
      decoded.includes('examples'),
      'Rendered /learn HTML should naturally mention declarative language examples'
    );

    // Exactly one h1 with approved copy
    const h1Matches = [...decoded.matchAll(/<h1\b[^>]*>([\s\S]*?)<\/h1>/gi)];
    assert.equal(h1Matches.length, 1, `Expected 1 <h1>, got ${h1Matches.length}`);
    assert.equal(h1Matches[0][1].replace(/<[^>]+>/g, '').trim(), 'Building Good Declarative Language Habits');

    // Strict heading outline (no skipped levels) and all major sections are h2
    const headings = [...decoded.matchAll(/<h([1-6])\b[^>]*>([\s\S]*?)<\/h\1>/gi)].map((m) => ({
      level: Number(m[1]),
      text: m[2].replace(/<[^>]+>/g, '').trim(),
    }));
    for (let i = 1; i < headings.length; i += 1) {
      assert.ok(
        headings[i].level <= headings[i - 1].level + 1,
        `Skipped heading level from h${headings[i - 1].level} ("${headings[i - 1].text}") to h${headings[i].level} ("${headings[i].text}")`
      );
    }

    const h2Texts = headings.filter((h) => h.level === 2).map((h) => h.text);
    for (const expectedH2 of [
      'Why Direct Demands Trigger Pushback',
      'Spot the Hidden Demand',
      'Same Moment, Four Tones',
      'The Capacity Ladder',
      '6 Hidden Demand Patterns',
      'Why I Built This',
    ]) {
      assert.ok(h2Texts.includes(expectedH2), `Missing h2 "${expectedH2}". Got: ${h2Texts.join(' | ')}`);
    }

    // Explainer-first DOM order without flip cards
    const sectionOrder = [
      'core-science',
      'hidden-demand-quiz',
      'four-tones',
      'capacity-ladder',
      'demand-patterns',
      'why-i-built-this',
    ];
    let prevPos = -1;
    for (const id of sectionOrder) {
      const pos = html.indexOf(`id="${id}"`);
      assert.ok(pos !== -1, `Missing section id="${id}"`);
      assert.ok(pos > prevPos, `Section id="${id}" is out of expected order`);
      prevPos = pos;
    }

    // Quick-jump nav anchors match section targets with tabindex="-1" and scroll-mt classes
    const navMatch = html.match(/<nav\b[^>]*aria-label="On this page"[^>]*>([\s\S]*?)<\/nav>/);
    assert.ok(navMatch, 'Missing <nav aria-label="On this page">');
    const quickJumpAnchors = [...navMatch[1].matchAll(/<a\b([^>]*href="#([^"]+)"[^>]*)>/g)];
    assert.equal(quickJumpAnchors.length, 6, `Expected 6 quick-jump links, got ${quickJumpAnchors.length}`);
    for (const [, attrs, targetId] of quickJumpAnchors) {
      assert.match(attrs, /\bfocus-visible:outline-2\b/, `Quick-jump link #${targetId} missing focus-visible:outline-2`);
      assert.match(attrs, /\bfocus-visible:outline-offset-2\b/, `Quick-jump link #${targetId} missing focus-visible:outline-offset-2`);
      assert.match(attrs, /\bfocus-visible:outline-transparent\b/, `Quick-jump link #${targetId} missing focus-visible:outline-transparent`);
      const secMatch = html.match(new RegExp(`<section\\b[^>]*\\bid="${targetId}"[^>]*>`));
      assert.ok(secMatch, `Quick-jump link #${targetId} has no matching <section id="${targetId}">`);
      assert.match(secMatch[0], /\btabindex="-1"/, `Section #${targetId} missing tabindex="-1"`);
      assert.match(secMatch[0], /\bscroll-mt-32\b/, `Section #${targetId} missing scroll-mt-32`);
      assert.match(secMatch[0], /\bmd:scroll-mt-24\b/, `Section #${targetId} missing md:scroll-mt-24`);
    }

    // Exactly 6 top-level <section> landmarks
    const sectionTags = html.match(/<section\b/g) || [];
    assert.equal(sectionTags.length, 6, `Expected 6 top-level <section> landmarks, found ${sectionTags.length}`);

    // Duplicate intro, old coat comparison, and removed flip cards deck are absent
    assert.equal(decoded.includes('What is Declarative Language?'), false);
    assert.equal(decoded.includes('Put on your coat right now.'), false);
    assert.equal(decoded.includes('See the Shift in Everyday Moments'), false);
    assert.equal(decoded.includes('Before & After'), false);

    // Preserved navigation links
    assert.ok(html.includes('href="/"'), 'Missing link to /');
    assert.ok(html.includes('href="/support"'), 'Missing link to /support');
    assert.ok(html.includes('href="mailto:declarativeapp@gmail.com"'), 'Missing mailto link');

    // Route manifest metadata
    const learnRoute = ROUTES_BY_ID.learn;
    assert.equal(learnRoute.title, 'Practice Declarative Language | PDA Support & Education');
    const expectedDesc =
      'Practice spotting hidden demands and compare declarative language examples across four tones for Pathological Demand Avoidance (PDA) communication.';
    assert.equal(learnRoute.description, expectedDesc);
    assert.ok(learnRoute.description.includes('Pathological Demand Avoidance (PDA)'));
    assert.ok(learnRoute.description.includes('examples'));
    const article = ROUTE_JSON_LD_BY_ID.learn['@graph'][0];
    assert.equal(
      article.headline,
      'Building Good Declarative Language Habits: Practice & Field Guide for PDA Communication'
    );
    assert.equal(article.description, expectedDesc);
  });
});


