# Learn Page Redesign Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Transform `/learn` into a distinct, offline-capable skill-building hub with two interactive practice modules (*Spot the Hidden Demand*, *Same Moment, Four Tones*), two static reference guides (*The Capacity Ladder*, *6 Hidden Demand Patterns*), one-click prefill handoffs into `/`, and a clean `h1 → h2 → h3` outline.

**Architecture:** Single-page lazy-loaded route (`components/LearningHub.tsx`) backed by curated typed content (`constants/learnContent.ts`), a pure quiz state machine (`services/hiddenDemandQuiz.ts`), shared Demand Radar and tone primitives, and a `prefillTranslator` action in `hooks/useTranslatorState.tsx`. All new Learn content and UI live strictly inside the lazy `LearningHub` chunk.

**Tech Stack:** React 19, TypeScript 5.8, Tailwind CSS v4 (`@theme` semantic/control tokens), Vite 6 (client + SSR prerender), Node native test runner (`node --test`).

**Spec:** `docs/superpowers/specs/2026-12-22-learn-page-redesign-design.md`

## Global Constraints

- Feature branch only: create `feat/learn-page-redesign` from `main` before the first commit (never commit directly to `main`).
- `h1` is `"Building Good Declarative Language Habits"`; `constants/routeManifest.js` `learn.title` stays `'Learn Declarative Language | PDA Support & Education'`; `Article.headline` is `'Building Good Declarative Language Habits: Practice & Field Guide for PDA Communication'`.
- Strict `h1 → h2 → h3` heading outline on `/learn` (zero skipped levels, including standalone `BeforeAfterFlipCards` and *Why I Built This*).
- Zero verbatim overlap between prerendered `dist/learn/index.html` and the 4 `HOMEPAGE_EXAMPLES` `after` strings (`test/homepage-guide-seo.test.mjs`).
- All new Learn content/UI stays inside the lazy `LearningHub` chunk; `dist/assets/index-*.js <= 355,000 B` raw (`test/route-code-splitting.test.mjs`).
- 100% client-side in `/learn` (zero API calls); do not modify `scanDemand()` in `services/demandRadar.ts` or modify `/`.
- WCAG 2.2 AA & repo guards: no `bg-sky-600`, no `text-amber-800/60`, no `bg-amber-600` + `text-white`, no unguarded `text-gray-400`, no `aria-label`/`aria-labelledby` on unroled `div`/`span`, single `useLiveAnnouncement().announcePolite(...)` channel (no duplicate `role="status"` / `aria-live="polite"` on quiz feedback container), `scroll-mt-32 md:scroll-mt-24` + `tabIndex={-1} focus:outline-none` on hash-target `<section>` elements, forced-colors switch classes, `prefers-reduced-motion` support.
- Never use shaming language (`"Wrong!"`, `"Incorrect"`) or harsh red error styling for neutral quiz token taps.
- Keep `dist/` untracked/uncommitted (build output).
- Use the repo's exact verbatim copy from Spec §7.1–§7.4 (Prompts 2 and 4 already aligned with live `scanDemand()`).

## Review Focus

1. **Unknown/empty `tokenId` or empty `prompts` array passed to `services/hiddenDemandQuiz.ts` helpers** — must return safely without throwing or producing `NaN` indices. *(Pinned in Task 1)*
2. **Re-tapping an already-found demand token or tapping a neutral token after `"Reveal all"`** — must preserve `isPromptComplete === true` and never let `foundDemandCount` exceed `totalDemandCount`. *(Pinned in Task 1)*
3. **Calling `prefillTranslator` with an invalid tone, or a non-`'Interest Based'` tone paired with a non-empty `interest` string, while prior translations/in-flight requests exist** — must fall back to `'Default'`, clear `interest`, abort active controllers, bump translate request ID, clear active results/errors/variations, and leave `localStorage` `translationHistory` untouched. *(Pinned in Task 2)*
4. **Duplicate screen-reader announcements or missing forced-colors switch affordance in interactive Learn components** — `HiddenDemandQuiz` must not attach `role="status"`/`aria-live` to its visible feedback container, and `FourTonesExplorer`'s `Fewer Words` switch must render `role="switch"`, `aria-checked`, `border border-transparent`, `forced-colors:border-[ButtonText]`, and an `aria-hidden="true"` thumb. *(Pinned in Task 3)*
5. **Broken in-page anchor targets or skipped heading levels on `/learn`** — every `<a href="#...">` in `<nav aria-label="On this page">` must resolve to a rendered `<section id="..." tabindex="-1">` with `scroll-mt-32 md:scroll-mt-24`, and `LearningHub` must render exactly 1 `h1`, all major sections as `h2` (including standalone `BeforeAfterFlipCards` and *Why I Built This*), and zero skipped heading levels. *(Pinned in Task 5)*

---

## File Map

- Create: `constants/learnContent.ts` — curated typed data for quiz prompts, 4-tone scenarios (32 phrases), capacity ladder tiers, and 6 hidden demand patterns.
- Create: `services/hiddenDemandQuiz.ts` — pure state machine & view-model helpers for *Spot the Hidden Demand*.
- Create: `components/HiddenDemandQuiz.tsx` — interactive 6-prompt quiz component.
- Create: `components/FourTonesExplorer.tsx` — interactive scenario × tone × `Fewer Words` explorer.
- Create: `components/CapacityLadder.tsx` — static 3-tier nervous system reference guide.
- Create: `components/HiddenDemandPatterns.tsx` — static 2×3 Demand Radar field guide.
- Modify: `hooks/useTranslatorState.tsx` — add `TranslatorPrefillOptions`, pure `normalizeTranslatorPrefill`, and `prefillTranslator` on `TranslatorStateContextValue`.
- Modify: `components/BeforeAfterFlipCards.tsx` — add optional `headingAs?: 'h2' | 'h3' | 'h4'` prop (default `'h2'`).
- Modify: `components/LearningHub.tsx` — compose hero, quick-jump bar, 4 new modules, science cards, standalone flip cards, and *Why I Built This*.
- Modify: `constants/routeManifest.js` — update `learn` route `description`, `Article.headline`, and `Article.description`.
- Create: `test/learn-modules.test.mjs` — unit, content-integrity, and SSR tests for all new Learn modules and `LearningHub`.
- Modify: `test/translator-session-state.test.mjs` — add tests for `normalizeTranslatorPrefill` and `prefillTranslator` contract.
- Modify: `test/routing-seo.test.mjs` — update `/learn` expected body string.
- Modify: `test/route-code-splitting.test.mjs` — update `LearningHub` forbidden marker and `learn/index.html` expected headline.
- Modify: `test/aria-label-roles.test.mjs` — extend SSR ARIA guard to all 4 new Learn components.

---

### Task 1: Curated Learn Content & Pure Quiz State Machine

**Files:**
- Create: `constants/learnContent.ts`
- Create: `services/hiddenDemandQuiz.ts`
- Create: `test/learn-modules.test.mjs`

**Interfaces:**
- Consumes: `DemandCategory` from `services/demandRadar.ts`; `ToneName`, `NAMED_TONE_GUIDES` from `constants/tones.ts`; `HOMEPAGE_EXAMPLES` from `constants/homepageExamples.ts`.
- Produces:
  - `NamedTone`, `HiddenDemandToken`, `HiddenDemandPrompt`, `FourTonesPhrase`, `FourTonesScenario`, `CapacityLadderTier`, `HiddenDemandPattern` types and `HIDDEN_DEMAND_PROMPTS` (6 items), `FOUR_TONES_SCENARIOS` (4 items), `CAPACITY_LADDER_TIERS` (3 items), `HIDDEN_DEMAND_PATTERNS` (6 items) in `constants/learnContent.ts`.
  - `QuizFeedback`, `HiddenDemandQuizState`, `QuizPromptViewModel` types and `createHiddenDemandQuizState`, `selectQuizToken`, `revealCurrentPrompt`, `nextQuizPrompt`, `prevQuizPrompt`, `resetQuizState`, `getQuizPromptViewModel` in `services/hiddenDemandQuiz.ts`.

- [ ] **Step 1: Create feature branch `feat/learn-page-redesign` from `main`**

Run: `git checkout -b feat/learn-page-redesign`
Expected: Switched to a new branch `feat/learn-page-redesign` (with approved spec & plan docs intact).

- [ ] **Step 2: Write failing tests in `test/learn-modules.test.mjs`**

Cover:
- `learnContent.ts` integrity:
  - `HIDDEN_DEMAND_PROMPTS.length === 6`; each prompt's tokens joined with `' '` (respecting `spaceAfter !== false`) equals `prompt.fullSentence`; every demand token has `category`, `tagLabel`, and non-empty `coachingNote`; every neutral token has non-empty `neutralHint`; all 6 `DemandCategory` values appear at least once across all prompts.
  - `FOUR_TONES_SCENARIOS.length === 4`; every scenario has non-empty `standard`, `fewerWords`, and `whyItHelps` for all 4 `NAMED_TONE_GUIDES` tones, with `fewerWords.length < standard.length`.
  - `CAPACITY_LADDER_TIERS.length === 3` (`steady`, `stressed`, `meltdown`).
  - `HIDDEN_DEMAND_PATTERNS.length === 6`, containing each `DemandCategory` exactly once.
  - Zero verbatim overlap: none of `HOMEPAGE_EXAMPLES.map(e => e.after)` appears in any `swapText`, `tryInstead`, or `example` string in `learnContent.ts`.
- `hiddenDemandQuiz.ts` state machine + Review Focus #1 & #2:
  - `createHiddenDemandQuizState()` starts at `currentIndex: 0`, `foundDemandCount: 0`, `isPromptComplete: false`, `isAllPromptsComplete: false`, `progressText: 'Prompt 1 of 6'`.
  - Selecting an unfound demand token adds its ID, increments `foundDemandCount`, sets `lastFeedback.isDemand === true` with matching `category`/`tagLabel`/`message`.
  - Re-selecting an already-found demand token keeps `foundDemandCount` unchanged (no duplicate counting) and refreshes `lastFeedback.message`.
  - Selecting a neutral distractor leaves `foundDemandCount` unchanged, sets `lastFeedback.isDemand === false` with `neutralHint`, and does not contain `"Wrong"` or `"Incorrect"`.
  - `selectQuizToken(state, 'missing-id')` and `selectQuizToken(state, '')` return state unchanged without throwing.
  - `createHiddenDemandQuizState([])` + calling `selectQuizToken`/`revealCurrentPrompt`/`nextQuizPrompt`/`prevQuizPrompt`/`getQuizPromptViewModel` never throws and never produces `NaN`.
  - `revealCurrentPrompt` marks all demand tokens found, adds `prompt.id` to `revealedPromptIds`, sets `isPromptComplete: true` and `wasRevealed: true`, and clears `lastFeedback`.
  - Tapping a neutral token after `revealCurrentPrompt` preserves `isPromptComplete === true` and `foundDemandCount === totalDemandCount`.
  - `nextQuizPrompt` and `prevQuizPrompt` wrap around, preserve per-prompt progress, and clear `lastFeedback`.
  - Completing all 6 prompts sets `isAllPromptsComplete === true`; `resetQuizState` clears all progress and returns to index `0`.

- [ ] **Step 3: Run tests to verify failure**

Run: `node --test test/learn-modules.test.mjs`
Expected: FAIL (modules `constants/learnContent.ts` and `services/hiddenDemandQuiz.ts` not found).

- [ ] **Step 4: Implement `constants/learnContent.ts` and `services/hiddenDemandQuiz.ts`**

- Populate `constants/learnContent.ts` with exact types from Spec §6.2 and exact verbatim content from Spec §7.1–§7.4 (Prompts 2 and 4 aligned with live `scanDemand()`).
- Implement pure helpers in `services/hiddenDemandQuiz.ts` matching Spec §6.3, guarding empty `prompts` arrays (`currentPrompt: null`, `progressText: 'Prompt 0 of 0'`, safe no-op transitions) and unknown `tokenId` values.

- [ ] **Step 5: Run tests to verify pass**

Run: `node --test test/learn-modules.test.mjs`
Expected: PASS (all tests in `test/learn-modules.test.mjs` green).

- [ ] **Step 6: Commit**

```bash
git add docs/superpowers/specs/2026-12-22-learn-page-redesign-design.md docs/superpowers/plans/2026-12-23-learn-page-redesign.md constants/learnContent.ts services/hiddenDemandQuiz.ts test/learn-modules.test.mjs
git commit -m "feat(learn): add curated learn content, quiz state machine, and approved spec/plan"
```

---

### Task 2: `prefillTranslator` Helper & Context Action

**Files:**
- Modify: `hooks/useTranslatorState.tsx`
- Modify: `test/translator-session-state.test.mjs`

**Interfaces:**
- Consumes: `TONE_DEFINITIONS`, `ToneName` from `constants/tones.ts`; `VALID_TONE_NAMES` from `services/translatorSessionStorage.ts`; `createIdleVariationRequest` from `services/translationUtils.ts`.
- Produces:
  - `export interface TranslatorPrefillOptions { inputValue: string; tone?: ToneName; interest?: string; useFewerWords?: boolean; }`
  - `export interface NormalizedTranslatorPrefill { inputValue: string; tone: string; interest: string; useFewerWords: boolean; }`
  - `export function normalizeTranslatorPrefill(options: TranslatorPrefillOptions): NormalizedTranslatorPrefill`
  - `prefillTranslator: (options: TranslatorPrefillOptions) => void` on `TranslatorStateContextValue`.

- [ ] **Step 1: Write failing tests in `test/translator-session-state.test.mjs`**

Add tests covering Review Focus #3:
- `normalizeTranslatorPrefill` keeps valid tones and keeps `interest` only when `tone === 'Interest Based'`.
- Passing an invalid tone (e.g. `'Sarcastic' as ToneName`) falls back to `TONE_DEFINITIONS[0].name` (`'Default'`) and clears `interest` to `''`.
- Passing `tone: 'Straightforward'` with `interest: 'Minecraft'` clears `interest` to `''`.
- `hooks/useTranslatorState.tsx` source contract verifies `prefillTranslator`:
  - Aborts `activeMoreIdeasRequestRef.current.controller` and `activeVariationRequestRef.current.controller` and resets variations with `createIdleVariationRequest`.
  - Increments `activeTranslateRequestRef.current.requestId`.
  - Clears `translations`, `translationsRef.current`, `isLoading`, `isGeneratingMore`, `error`, `activeRunSnapshot`, `activeRunIdRef.current`, `variationCache`, `variationStates`, `submittedRadarText`, and `previousSubmission`.
  - Does not call `clearHistoryEntries` or modify `translationHistory` in `localStorage`.

- [ ] **Step 2: Run test to verify failure**

Run: `node --test test/translator-session-state.test.mjs`
Expected: FAIL (`normalizeTranslatorPrefill` is not exported).

- [ ] **Step 3: Implement `normalizeTranslatorPrefill` and `prefillTranslator` in `hooks/useTranslatorState.tsx`**

Match Spec §6.8 verbatim. Use `VALID_TONE_NAMES` from `services/translatorSessionStorage.ts` and `TONE_DEFINITIONS[0].name` for fallback. Include `prefillTranslator` in `TranslatorStateContextValue` and `translatorValue` memo dependencies.

- [ ] **Step 4: Run test to verify pass**

Run: `node --test test/translator-session-state.test.mjs`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add hooks/useTranslatorState.tsx test/translator-session-state.test.mjs
git commit -m "feat(translator): add prefillTranslator context action for /learn handoffs"
```

---

### Task 3: Interactive Practice Components (`HiddenDemandQuiz` & `FourTonesExplorer`)

**Files:**
- Create: `components/HiddenDemandQuiz.tsx`
- Create: `components/FourTonesExplorer.tsx`
- Modify: `test/learn-modules.test.mjs`

**Interfaces:**
- Consumes: `HIDDEN_DEMAND_PROMPTS`, `FOUR_TONES_SCENARIOS`, `NamedTone` from `constants/learnContent.ts`; quiz helpers from `services/hiddenDemandQuiz.ts`; `CATEGORY_METADATA` from `services/demandRadar.ts`; `CategoryIcon` from `components/DemandRadarIcons.tsx`; `NAMED_TONE_GUIDES` from `constants/tones.ts`; `StatusLabel` from `components/ui/StatusLabel.tsx`; `useTranslatorState` (`prefillTranslator`) from `hooks/useTranslatorState.tsx`; `useRouterContext` (`navigate`) from `hooks/useRouter.ts`; `useLiveAnnouncement` from `hooks/useLiveAnnouncement.ts`; `trackEvent` from `services/analytics.ts`.
- Produces: `export const HiddenDemandQuiz: React.FC` and `export const FourTonesExplorer: React.FC`.

- [ ] **Step 1: Add failing SSR & accessibility tests to `test/learn-modules.test.mjs`**

Cover Review Focus #4:
- `HiddenDemandQuiz` SSR renders `<section id="hidden-demand-quiz" aria-labelledby="hidden-demand-quiz-heading" tabindex="-1">` with `scroll-mt-32 md:scroll-mt-24`, `<h2>Spot the Hidden Demand</h2>`, `"Interactive Quiz • Prompt 1 of 6"`, all 4 token buttons from `coat-and-tablet`, `"Reveal all"`, `"Previous"`, `"Next"`.
- `HiddenDemandQuiz` source and SSR output must **not** include `role="status"` or `aria-live="polite"` on the visible feedback box (single announcement channel via `announcePolite`).
- `FourTonesExplorer` SSR renders `<section id="four-tones" aria-labelledby="four-tones-heading" tabindex="-1">` with `scroll-mt-32 md:scroll-mt-24`, `<h2>Same Moment, Four Tones</h2>`, `role="group" aria-label="Choose an everyday moment"`, `role="group" aria-label="Compare declarative tones"`, default scenario (`Leaving the park`) and default tone (`Equalizing`) phrase, all 4 tone names from `NAMED_TONE_GUIDES`, `"Try this tone in Translator"`, and a `Fewer Words` toggle matching `role="switch"`, `aria-checked="false"`, `border border-transparent`, `forced-colors:border-[ButtonText]`, and an `aria-hidden="true"` knob span.

- [ ] **Step 2: Run test to verify failure**

Run: `node --test test/learn-modules.test.mjs`
Expected: FAIL (component modules not found).

- [ ] **Step 3: Implement `components/HiddenDemandQuiz.tsx` and `components/FourTonesExplorer.tsx`**

- Follow Spec §6.4 and §6.5 exactly, including privacy-safe enum-only `trackEvent()` calls from Spec §6.9 (`learn_quiz_token_selected`, `learn_quiz_prompt_completed`, `learn_tone_explorer_changed`, `learn_open_in_translator`).
- Do **not** use `bg-sky-600`, `text-amber-800/60`, `bg-amber-600` + `text-white`, unguarded `text-gray-400`, or `aria-label`/`aria-labelledby` on plain `div`/`span`.
- Mark all decorative SVGs `aria-hidden="true"`.
- Wrap button rows safely (`flex-wrap`) so `390px` mobile has zero horizontal overflow.

- [ ] **Step 4: Run test to verify pass**

Run: `node --test test/learn-modules.test.mjs`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add components/HiddenDemandQuiz.tsx components/FourTonesExplorer.tsx test/learn-modules.test.mjs
git commit -m "feat(learn): add HiddenDemandQuiz and FourTonesExplorer interactive modules"
```

---

### Task 4: Static Deep-Dive Reference Components (`CapacityLadder` & `HiddenDemandPatterns`)

**Files:**
- Create: `components/CapacityLadder.tsx`
- Create: `components/HiddenDemandPatterns.tsx`
- Modify: `test/learn-modules.test.mjs`

**Interfaces:**
- Consumes: `CAPACITY_LADDER_TIERS`, `HIDDEN_DEMAND_PATTERNS` from `constants/learnContent.ts`; `CATEGORY_METADATA` from `services/demandRadar.ts`; `CategoryIcon` from `components/DemandRadarIcons.tsx`; `StatusLabel` from `components/ui/StatusLabel.tsx`.
- Produces: `export const CapacityLadder: React.FC` and `export const HiddenDemandPatterns: React.FC`.

- [ ] **Step 1: Add failing SSR tests to `test/learn-modules.test.mjs`**

Assert:
- `CapacityLadder` SSR renders `<section id="capacity-ladder" aria-labelledby="capacity-ladder-heading" tabindex="-1">` with `scroll-mt-32 md:scroll-mt-24`, `<h2>The Capacity Ladder</h2>`, all 3 tier `<h3>` titles and badges (`STEADY`, `STRESSED / TRANSITIONING`, `MELTDOWN / SHUTDOWN`), quoted examples, and `"When to use:"` cues.
- `HiddenDemandPatterns` SSR renders `<section id="demand-patterns" aria-labelledby="demand-patterns-heading" tabindex="-1">` with `scroll-mt-32 md:scroll-mt-24`, `<h2>6 Hidden Demand Patterns</h2>`, 6 `<article>` cards with `<h3>` titles, `"Sounds like"` (`text-status-negative`), `"Try instead"` (`text-status-positive`), and exact `soundsLike`/`tryInstead` strings from `HIDDEN_DEMAND_PATTERNS`.

- [ ] **Step 2: Run test to verify failure**

Run: `node --test test/learn-modules.test.mjs`
Expected: FAIL (component modules not found).

- [ ] **Step 3: Implement `components/CapacityLadder.tsx` and `components/HiddenDemandPatterns.tsx`**

Follow Spec §6.6 and §6.7 cleanly. Put `aria-hidden="true"` on the desktop progression arrows between Capacity Ladder columns and on decorative icons.

- [ ] **Step 4: Run test to verify pass**

Run: `node --test test/learn-modules.test.mjs`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add components/CapacityLadder.tsx components/HiddenDemandPatterns.tsx test/learn-modules.test.mjs
git commit -m "feat(learn): add CapacityLadder and HiddenDemandPatterns reference guides"
```

---

### Task 5: `BeforeAfterFlipCards` Heading Prop, `LearningHub` Assembly & Route Metadata

**Files:**
- Modify: `components/BeforeAfterFlipCards.tsx`
- Modify: `components/LearningHub.tsx`
- Modify: `constants/routeManifest.js`
- Modify: `test/learn-modules.test.mjs`

**Interfaces:**
- Consumes: `HiddenDemandQuiz`, `FourTonesExplorer`, `CapacityLadder`, `HiddenDemandPatterns`; `BeforeAfterFlipCards`; `TextLink` from `components/ui/TextLink.tsx`; `AppLink` from `components/AppLink.tsx`; icons from `components/icons/Icons.tsx`.
- Produces:
  - `BeforeAfterFlipCardsProps` extended with optional `headingAs?: 'h2' | 'h3' | 'h4'` (default `'h2'`).
  - Redesigned `LearningHub` with `<h1>Building Good Declarative Language Habits</h1>`, Practice-first section order, `<nav aria-label="On this page">`, standalone `BeforeAfterFlipCards`, preserved science cards (`h2` wrapper + `h3` cards), and *Why I Built This* (`h2`).
  - Updated `learn` route metadata in `constants/routeManifest.js`.

- [ ] **Step 1: Add failing SSR integration tests for `LearningHub` & `routeManifest.js` to `test/learn-modules.test.mjs`**

Cover Review Focus #5:
- Render `<App initialPath="/learn" />` (or `LearningHub` wrapped in `LiveAnnouncerProvider` + `RouterContext.Provider` + `TranslatorStateProvider`):
  - Exactly 1 `<h1>` equal to `'Building Good Declarative Language Habits'`.
  - Heading outline strictly valid (`headings[i].level <= headings[i - 1].level + 1`), all major sections are `<h2>`, including `Spot the Hidden Demand`, `Same Moment, Four Tones`, `The Capacity Ladder`, `6 Hidden Demand Patterns`, `Why Direct Demands Trigger Pushback`, `See the Shift in Everyday Moments`, and `Why I Built This`.
  - Practice-first DOM order: `hidden-demand-quiz` < `four-tones` < `capacity-ladder` < `demand-patterns` < `core-science` < `flip-cards` < `why-i-built-this`.
  - Quick-jump `<nav aria-label="On this page">` exists; every `<a href="#...">` inside it matches an actual `<section id="..." tabindex="-1">` carrying `scroll-mt-32` and `md:scroll-mt-24`.
  - Duplicate intro `"What is Declarative Language?"` and old static coat comparison `"Put on your coat right now."` are absent.
  - Preserved links to `/`, `/support`, and `mailto:declarativeapp@gmail.com` are present.
- `ROUTES_BY_ID.learn` keeps `title === 'Learn Declarative Language | PDA Support & Education'`, updates `description` and `Article.headline` to `'Building Good Declarative Language Habits: Practice & Field Guide for PDA Communication'`, with `Article.description === route.description`.

- [ ] **Step 2: Run test to verify failure**

Run: `node --test test/learn-modules.test.mjs`
Expected: FAIL (`LearningHub` still renders `"Why Language Matters"` and `routeManifest` still has old headline).

- [ ] **Step 3: Update `components/BeforeAfterFlipCards.tsx`, `components/LearningHub.tsx`, and `constants/routeManifest.js`**

- In `components/BeforeAfterFlipCards.tsx`: accept `headingAs?: 'h2' | 'h3' | 'h4'` defaulting to `'h2'` (add `id="flip-cards-heading"` on that heading so the outer standalone card can reference it if desired, or keep `section id="flip-cards"` wrapping `<BeforeAfterFlipCards />` with clean spacing and no redundant top border when standalone). Do not break any `test/flip-cards.test.mjs` structural assertions (keep `role="button"`, `tabIndex={0}`, `onKeyDown={handleCardKeyDown}`, `flip-card-perspective`, no `overflow-y-auto`, no `no-scrollbar`, wrapping bottom hint rows).
- In `components/LearningHub.tsx`: compose Practice-first flow per Spec §5 (Hero with `h1` `"Building Good Declarative Language Habits"`, subtitle, back-link to `/` via `TextLink`; `<nav aria-label="On this page">` with plain `<a href="#...">` pills; Sections 1–7 all with `tabIndex={-1}`, `scroll-mt-32 md:scroll-mt-24`, `focus:outline-none`; wrap `InfoCard` grid in `id="core-science"` with `<h2>Why Direct Demands Trigger Pushback</h2>` and `InfoCard` using `<h3>`; wrap `BeforeAfterFlipCards` inside its standalone rounded-3xl white card with `id="flip-cards"`; promote *Why I Built This* heading to `<h2>` inside `id="why-i-built-this"`).
- In `constants/routeManifest.js`: keep `learn.title` unchanged, update `learn.description`, `Article.headline`, and `Article.description` per Spec §5.

- [ ] **Step 4: Run tests to verify pass**

Run: `node --test test/learn-modules.test.mjs test/flip-cards.test.mjs`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add components/BeforeAfterFlipCards.tsx components/LearningHub.tsx constants/routeManifest.js test/learn-modules.test.mjs
git commit -m "feat(learn): assemble redesigned skill-building LearningHub and update route metadata"
```

---

### Task 6: Update Existing Test Guards, Full Build Verification & Live Dev Preview

**Files:**
- Modify: `test/routing-seo.test.mjs`
- Modify: `test/route-code-splitting.test.mjs`
- Modify: `test/aria-label-roles.test.mjs`

**Interfaces:**
- Consumes: All files from Tasks 1–5.
- Produces: Green CI-equivalent verification (`lint` + `build` + full `test`) and live dev preview server ready for Kyle's visual review.

- [ ] **Step 1: Update existing test guards**

- `test/routing-seo.test.mjs`: change `learn: 'Why Language Matters'` to `learn: 'Building Good Declarative Language Habits'`.
- `test/route-code-splitting.test.mjs`:
  - Update `FORBIDDEN_HOMEPAGE_ENTRY_MARKERS` entry for `LearningHub` from `'For neurodivergent nervous systems—especially those with a PDA profile'` to `'Practice spotting hidden demands, explore all four tones'`.
  - Update `prerenderChecks` entry for `learn/index.html` from `'Why Language Matters: What is Declarative Language?'` to `'Building Good Declarative Language Habits: Practice &amp; Field Guide for PDA Communication'` (matching JSON-LD headline escaped in HTML; verify exact string against built `dist/learn/index.html`).
- `test/aria-label-roles.test.mjs`: import and SSR-render `HiddenDemandQuiz`, `FourTonesExplorer`, `CapacityLadder`, and `HiddenDemandPatterns` inside the SSR guard, asserting `findProhibitedAriaLabelInHtml(...)` returns `[]` for each.

- [ ] **Step 2: Run full CI-equivalent verification (`lint` → `build` → `test`)**

Run: `npm run lint && npm run build && npm run test`
Expected:
- `tsc` exits 0.
- Client bundle, SSR prerender (7 HTML files + `sitemap.xml`), and `sw.js` succeed.
- All tests pass (0 failures), including:
  - `test/route-code-splitting.test.mjs` (`dist/assets/index-*.js <= 355,000 B` raw; new Learn modules stay in `LearningHub-*.js`).
  - `test/homepage-guide-seo.test.mjs` (zero overlap between `HOMEPAGE_EXAMPLES` and `dist/learn/index.html`).
  - `test/semantic-color-tokens.test.mjs`, `test/control-contrast-tokens.test.mjs`, `test/aria-label-roles.test.mjs`.

- [ ] **Step 3: Check `git status`, inspect diff, and commit test guard updates**

```bash
git status
git add test/routing-seo.test.mjs test/route-code-splitting.test.mjs test/aria-label-roles.test.mjs
git commit -m "test(learn): update SEO, code-splitting, and ARIA guards for redesigned /learn page"
```

- [ ] **Step 4: Start live dev preview daemon & verify in browser**

- Start `npm run dev` with `IsDaemon: true` (`WaitMsBeforeAsync: 5000`).
- Create a `UserFacing: true` URL bookmark `Declarative Learn Redesign Preview.url.json` pointing to `http://localhost:3000/learn`.
- Verify `/learn` with the `browser` subagent on desktop (`1280×800`) and mobile (`390×844`):
  - Zero console errors, zero warnings, zero hydration mismatches, zero horizontal overflow.
  - Quiz interaction: tap a neutral distractor (warm slate hint), tap demand phrases (Demand Radar colors + tags), click `"Reveal all"` (shows emerald swap), click `"Next"`/`"Previous"`.
  - Four Tones Explorer: switch scenario, switch tone, toggle `Fewer Words`.
  - Quick-jump `<nav>` anchors scroll cleanly below sticky `<Header />`.
  - Click `"Try this tone in Translator →"` and confirm `/` opens prefilled with the statement, tone, sample interest (when `Interest Based`), and `Fewer Words` state.
- Report exact bundle metrics, test count, and let Kyle visually review the live page before opening a PR or merging.
