# Learn Page Redesign — Skill-Building Hub Design

**Status:** Approved

**Product decision owner:** Kyle Wegner

**Date:** 2026-12-22

---

## 1. Intent & Why

PR #37 moved a concise overview of declarative language, 4 curated before/after examples (`HOMEPAGE_EXAMPLES`), the 4 named tone descriptions (`NAMED_TONE_GUIDES`), and 4 practical FAQs onto the homepage (`/` via `components/HomepageGuide.tsx`). That shift strengthened `/`, but it left `/learn` (`components/LearningHub.tsx`) feeling thinner and partially redundant:

- `/learn` currently opens with a *"What is Declarative Language?"* card that duplicates the topic and heading now on `/`.
- `/learn` currently has a broken heading outline (`h1` → `h3` → `h4`, skipping `h2`).
- Only 1 of the 16 flip cards appears in prerendered `dist/learn/index.html`, leaving most of `/learn`'s practical value hidden inside client-side JS.

This redesign turns `/learn` into a distinct **skill-building hub**—the place parents, caregivers, and educators visit to build real-time phrasing instincts through hands-on practice and deeper, crawlable reference guides.

---

## 2. Goals, Non-Goals, and Anti-Goals

### Goals
- Remove redundant homepage overlap: drop the duplicate *"What is Declarative Language?"* card and the old static coat comparison inside *"The Shift"*, and ensure **zero verbatim overlap** with the 4 homepage `HOMEPAGE_EXAMPLES` `after` strings in prerendered `dist/learn/index.html`.
- Deliver four new modules (all from Sections 1 and 2 of the proposal):
  1. **Spot the Hidden Demand** — interactive 6-prompt quiz covering all 6 Demand Radar categories.
  2. **Same Moment, Four Tones** — interactive scenario × tone × `Fewer Words` explorer.
  3. **The Capacity Ladder** — static 3-tier nervous-system capacity reference guide.
  4. **6 Hidden Demand Patterns** — static 2×3 field guide mapping 1-to-1 to Demand Radar's 6 categories.
- Preserve what makes `/learn` uniquely human and valuable: *The Threat Response / Creating Safety* science cards, the 16-card interactive *Before & After Flip Cards* deck, and Kyle's *Why I Built This* personal story.
- Run **100% client-side, instant, and offline-capable** (zero API calls inside `/learn`).
- Reuse existing shared primitives and single sources of truth: `CATEGORY_METADATA`, `CategoryIcon`, `NAMED_TONE_GUIDES`, `TONE_DEFINITIONS`, `TextLink`, `StatusLabel`, `useTranslatorState`, `useLiveAnnouncement`, and semantic/control contrast CSS tokens in `index.css`.
- Provide seamless one-click **"Open in Translator →"** / **"Try this tone in Translator →"** handoffs to `/` via a new `prefillTranslator(...)` context action without losing saved `localStorage` History (`Recent`).
- Keep all new Learn modules inside the lazy `LearningHub` chunk (adding `0 B` of Learn content/UI to the `/` entry bundle, with only the tiny `prefillTranslator` helper added to `hooks/useTranslatorState.tsx` so `dist/assets/index-*.js` stays well under `355,000 B`).
- Fix `/learn`'s heading hierarchy to strict `h1 → h2 → h3` (zero skipped levels) and satisfy WCAG 2.2 AA (keyboard navigation, polite screen-reader live announcements, forced-colors support, reduced motion, contrast tokens).

### Non-Goals (Explicitly Out of Scope)
- Section 3 proposals: audio *"Hear the Tone"* clips, 1-page printable PDF cheat sheet, and static 16-row Everyday Script Library.
- Live AI grading or free-text quiz input inside `/learn`.
- Changing production `scanDemand()` regexes, span merging, or scoring behavior in `services/demandRadar.ts`.
- Modifying `/` (`components/HomepageGuide.tsx` or `components/Translator.tsx` layout/behavior).
- Persisting quiz progress or tone-explorer selection across page reloads (session/in-memory React state is sufficient for practice).

### Anti-Goals
- Clinical, lecturing, or parent-shaming feedback (never display *"Wrong!"*, *"Incorrect"*, or harsh red error states when a user taps a neutral phrase).
- Artificial phrasing that real parents, caregivers, or teachers wouldn't naturally say.
- Duplicating any of the 4 homepage `HOMEPAGE_EXAMPLES` `after` strings in prerendered `dist/learn/index.html` (which would also fail `test/homepage-guide-seo.test.mjs`).
- Breaking SSR determinism, hydration parity, route prerendering, or existing accessibility/contrast/bundle-budget guards.

---

## 3. Approaches Considered & Decision

| Approach | Summary | Trade-offs | Decision |
|---|---|---|---|
| **Approach A: Single-Page Skill Hub with Curated Phrase-Token Modules + Shared Primitives** | Replace the duplicate intro/coat comparison on `/learn` with a scannable single page plus a compact on-page quick-jump bar. Quiz uses curated clickable phrase segments bound to `CATEGORY_METADATA`. | Longer vertical page (mitigated by quick-jump bar and visual rhythm); quiz prompts are curated rather than arbitrary free-text. Delivers full crawlable SSR HTML for all guides/examples, preserves Demand Radar visual parity without coupling pedagogy to `scanSentence()`, and mirrors the pure-helper architecture of `services/flipCards.ts`. | **Selected by Kyle** |
| **Approach B: Two-Tab Learn Workspace** (*Guides & Patterns* vs. *Practice Lab*) | Splits `/learn` into two client-side tabs so each view is shorter. | Hides half the content from prerendered crawlable HTML and skimmers, directly hurting SEO and discoverability. | Rejected |
| **Approach C: Live `scanDemand()`-Driven Quiz** | Slices clickable spans directly from `scanDemand()` at runtime. | In `services/demandRadar.ts`, disguised questions (`"Can you get your coat on right now?"`) set `isWholeSentenceRhetorical = true` and collapse the whole sentence into one `rhetorical` span, swallowing sub-phrases like `"right now"` (`urgency`). Also provides no clean neutral distractor chunks and couples quiz UX to live regex changes. | Rejected |

---

## 4. Constraints & Codebase Contracts

- **Lazy route bundling:** `scripts/prerender.mjs` maps `learn` to `components/LearningHub.tsx`, and `test/route-code-splitting.test.mjs` enforces:
  - `LearningHub-*.js` stays split out of `index-*.js`.
  - `dist/assets/index-*.js` remains `<= 355,000 B` raw.
  - Unique `LearningHub` / `BeforeAfterFlipCards` markers do not leak into `index-*.js`.
  - Note: `test/route-code-splitting.test.mjs` line 36 currently checks the marker `'For neurodivergent nervous systems—especially those with a PDA profile'` and line 380 checks `'Why Language Matters: What is Declarative Language?'`; both must be updated in lockstep with the new hero and `routeManifest.js` headline.
- **No overlap with `/` prerender:** `test/homepage-guide-seo.test.mjs` asserts that none of `HOMEPAGE_EXAMPLES`'s `after` strings (`"Shoes are waiting by the door."`, `"Sounds like the volume got turned all the way up."`, `"The floor's getting hard to walk across."`, `"Dinner's on the table and getting cold."`) appear in `dist/learn/index.html`.
- **Single source of truth for tones & categories:**
  - `constants/tones.ts` defines `TONE_DEFINITIONS` and `NAMED_TONE_GUIDES` (`Straightforward`, `Humorous`, `Equalizing`, `Interest Based`).
  - `services/demandRadar.ts` defines `DemandCategory` and `CATEGORY_METADATA` (6 categories: `imperative`, `urgency`, `absolute`, `threat`, `negative`, `rhetorical`).
  - `components/DemandRadarIcons.tsx` defines `CategoryIcon` (re-used by both quiz and patterns grid; already code-split into `DemandRadarIcons-*.js` and preloaded on `/learn`).
- **Existing test contracts to keep passing:**
  - `test/routing-seo.test.mjs` — asserts 1 `<h1>`, semantic links, no onboarding banner, and expected body marker on `/learn` (currently `'Why Language Matters'`, to be updated to `'Building Good Declarative Language Habits'`).
  - `test/aria-label-roles.test.mjs` — static AST guard forbidding `aria-label`/`aria-labelledby` on generic `<div>` or `<span>` without a valid ARIA role.
  - `test/semantic-color-tokens.test.mjs` — forbids raw `bg-sky-600`, `text-amber-800/60`, `bg-amber-600` + `text-white`, and restricts `text-gray-400` to `disabled:text-gray-400` or `aria-hidden="true"` elements across `components/**/*.tsx`.
  - `test/control-contrast-tokens.test.mjs` — verifies WCAG 2.2 SC 1.4.11 non-text contrast tokens and `forced-colors` fallbacks.
  - `test/flip-cards.test.mjs` — verifies `BeforeAfterFlipCards` structure (`role="button"`, `tabIndex={0}`, `onKeyDown={handleCardKeyDown}`, intrinsic CSS Grid sizing, no `overflow-y-auto`, no `no-scrollbar`, wrapping bottom hint rows).

---

## 5. Page Structure, Section Order & SEO Contract

### Page Flow *(Practice-first, confirmed)*

1. **Hero (`h1`)**
   - Heading: **`Building Good Declarative Language Habits`** *(Designer's call: replaces `"Why Language Matters"` for clearer action/SEO differentiation from `/`).*
   - Subtitle: `Practice spotting hidden demands, explore all four tones, and match your words to nervous system capacity.`
   - Compact back-reference line *(small muted text)*: `Looking to rephrase something right now?` + `TextLink href="/"` (`Open the Translator →`).
2. **On-Page Quick-Jump Bar**
   - `<nav aria-label="On this page">` with horizontally wrapping pill links using plain `<a href="#...">` (deliberately plain anchors, not `AppLink`, so scrolling within `/learn` does not push extra router history entries or trigger route announcements; `hooks/useRouter.ts` and `App.tsx` already handle in-page hash focus/scroll with reduced-motion respect).
   - Links:
     - `#hidden-demand-quiz` — `Spot the Demand`
     - `#four-tones` — `Four Tones`
     - `#capacity-ladder` — `Capacity Ladder`
     - `#demand-patterns` — `6 Patterns`
     - `#flip-cards` — `16 Flip Cards`
     - `#why-i-built-this` — `Why I Built This`
   - All target `<section>` elements carry `scroll-mt-32 md:scroll-mt-24` (clearing the 2-row sticky `<Header />` on mobile as well as desktop) and `tabIndex={-1} focus:outline-none` so `App.tsx`'s hash-anchor focus effect (`hashTarget.focus({ preventScroll: true })`) focuses cleanly on keyboard/hash navigation.
3. **Section 1 (`#hidden-demand-quiz`, `h2`):** *Spot the Hidden Demand* (Interactive Quiz)
4. **Section 2 (`#four-tones`, `h2`):** *Same Moment, Four Tones* (Interactive Tone + `Fewer Words` Explorer)
5. **Section 3 (`#capacity-ladder`, `h2`):** *The Capacity Ladder* (3-tier nervous system reference)
6. **Section 4 (`#demand-patterns`, `h2`):** *6 Hidden Demand Patterns* (2×3 field guide)
7. **Section 5 (`#core-science`, `h2`):** *Why Direct Demands Trigger Pushback* — wraps the preserved 2-column science cards (*The Threat Response* and *Creating Safety*, using `h3` headings inside `InfoCard`).
8. **Section 6 (`#flip-cards`, `h2`):** Existing `<BeforeAfterFlipCards />` rendered inside its own standalone `rounded-3xl` white card (removing the old static *"The Shift"* coat comparison above it).
   - Add an optional `headingAs?: 'h2' | 'h3' | 'h4'` prop on `BeforeAfterFlipCards` (default `'h2'`) so its *"See the Shift in Everyday Moments"* heading renders as `<h2>` on `/learn` with zero skipped heading levels while staying reusable inside other sections.
9. **Section 7 (`#why-i-built-this`, `h2`):** Preserved dark slate *Why I Built This* personal story card (promoting its heading from `h3` to `h2`; keeping the `/support` `AppLink` and `mailto:declarativeapp@gmail.com` link).

### SEO Metadata (`constants/routeManifest.js` — `learn` route)
- `title`: Keep **`'Learn Declarative Language | PDA Support & Education'`** *(Designer's call: zero SERP title churn while still pairing nicely with the new `h1`).*
- `description`: **`'Practice spotting hidden demands, compare declarative tones, and use the Capacity Ladder and 6 Demand Patterns to support PDA and neurodivergent communication.'`**
- `jsonLd['@graph'][0].headline` (`Article`): **`'Building Good Declarative Language Habits: Practice & Field Guide for PDA Communication'`**
- `jsonLd['@graph'][0].description`: Match the updated `description` verbatim.
- `BreadcrumbList`: Unchanged.

---

## 6. Detailed Component, Data & State Architecture

### 6.1 File Map

| File | Action | Purpose |
|---|---|---|
| `constants/learnContent.ts` | Create | Curated, typed data for quiz prompts, tone scenarios, capacity ladder tiers, and 6 hidden demand patterns (only imported inside lazy `/learn` chunk and tests). |
| `services/hiddenDemandQuiz.ts` | Create | Pure state machine and view-model helpers for *Spot the Hidden Demand* (mirroring `services/flipCards.ts`). |
| `components/HiddenDemandQuiz.tsx` | Create | Interactive 6-prompt quiz UI reusing `CATEGORY_METADATA`, `CategoryIcon`, `StatusLabel`, and `useLiveAnnouncement`. |
| `components/FourTonesExplorer.tsx` | Create | Interactive scenario × tone × `Fewer Words` switcher reusing `NAMED_TONE_GUIDES` and `Translator` switch semantics. |
| `components/CapacityLadder.tsx` | Create | Pure static 3-tier reference card (*Steady*, *Stressed / Transitioning*, *Meltdown / Shutdown*). |
| `components/HiddenDemandPatterns.tsx` | Create | Pure static 2×3 field guide reusing `CATEGORY_METADATA`, `CategoryIcon`, and `StatusLabel`. |
| `components/LearningHub.tsx` | Modify | Replace duplicate intro and static coat comparison; compose hero, quick-jump nav, 4 new modules, preserved science cards, standalone flip cards, and *Why I Built This*. |
| `components/BeforeAfterFlipCards.tsx` | Modify | Support optional `headingAs?: 'h2' | 'h3' | 'h4'` prop (default `'h2'`) so `/learn` has a valid `h1 → h2 → h3` outline; adjust top border/margin when standalone (`className` or clean default). |
| `hooks/useTranslatorState.tsx` | Modify | Add `TranslatorPrefillOptions` and `prefillTranslator(...)` action to `TranslatorStateContextValue`. |
| `constants/routeManifest.js` | Modify | Update `learn` route `description` and `Article.headline` / `Article.description`. |
| `test/learn-modules.test.mjs` | Create | Unit + SSR + content-integrity tests for quiz state machine, tone explorer, capacity ladder, 6 demand patterns, `prefillTranslator`, and zero overlap with homepage examples. |
| `test/routing-seo.test.mjs` | Modify | Update `/learn` body marker assertion from `'Why Language Matters'` to `'Building Good Declarative Language Habits'`. |
| `test/route-code-splitting.test.mjs` | Modify | Update `/learn` forbidden homepage marker and prerendered headline assertion to match the new `LearningHub` copy. |
| `test/aria-label-roles.test.mjs` | Modify | Extend SSR guard to also render and check `HiddenDemandQuiz`, `FourTonesExplorer`, `CapacityLadder`, and `HiddenDemandPatterns`. |

### 6.2 `constants/learnContent.ts` — Data Types

```ts
import type { DemandCategory } from '../services/demandRadar';
import type { ToneName } from './tones';

export type NamedTone = Exclude<ToneName, 'Default'>;

export interface HiddenDemandToken {
  readonly id: string;
  readonly text: string;
  /** Trailing space before the next token defaults to true unless omitted on the last token. */
  readonly spaceAfter?: boolean;
  readonly isDemand: boolean;
  /** Required when isDemand is true; binds color, underline, icon, and legend to CATEGORY_METADATA. */
  readonly category?: DemandCategory;
  /** Short learner-friendly label shown under/inside the revealed token (e.g., "Disguised question"). */
  readonly tagLabel?: string;
  /** Coaching explanation shown when a demand token is tapped or revealed. */
  readonly coachingNote?: string;
  /** Warm, non-shaming explanation shown when a neutral phrase is tapped. */
  readonly neutralHint?: string;
}

export interface HiddenDemandPrompt {
  readonly id: string;
  readonly contextLabel: string;
  /** Exact reconstructed sentence sent to prefillTranslator(). */
  readonly fullSentence: string;
  readonly tokens: readonly HiddenDemandToken[];
  readonly swapText: string;
  readonly whyItWorks: string;
}

export interface FourTonesPhrase {
  readonly standard: string;
  readonly fewerWords: string;
  readonly whyItHelps: string;
}

export interface FourTonesScenario {
  readonly id: string;
  readonly label: string;
  readonly imperativePrompt: string;
  readonly sampleInterest: string;
  readonly phrases: Record<NamedTone, FourTonesPhrase>;
}

export interface CapacityLadderTier {
  readonly id: 'steady' | 'stressed' | 'meltdown';
  readonly badge: string;
  readonly title: string;
  readonly description: string;
  readonly example: string;
  readonly whenToUse: string;
  readonly cardClassName: string;
  readonly badgeClassName: string;
  readonly exampleClassName: string;
}

export interface HiddenDemandPattern {
  readonly id: string;
  readonly category: DemandCategory;
  readonly title: string;
  readonly badgeLabel: string;
  readonly summary: string;
  readonly soundsLike: string;
  readonly tryInstead: string;
}
```

### 6.3 `services/hiddenDemandQuiz.ts` — Pure State Machine

```ts
export interface QuizFeedback {
  readonly tokenId: string;
  readonly isDemand: boolean;
  readonly message: string;
  readonly category?: DemandCategory;
  readonly tagLabel?: string;
}

export interface HiddenDemandQuizState {
  readonly prompts: readonly HiddenDemandPrompt[];
  readonly currentIndex: number;
  readonly foundTokenIdsByPrompt: Readonly<Record<string, readonly string[]>>;
  readonly revealedPromptIds: readonly string[];
  readonly lastFeedback: QuizFeedback | null;
}

export interface QuizPromptViewModel {
  readonly currentPrompt: HiddenDemandPrompt;
  readonly foundTokenIds: readonly string[];
  readonly demandTokens: readonly HiddenDemandToken[];
  readonly totalDemandCount: number;
  readonly foundDemandCount: number;
  readonly isPromptComplete: boolean;
  readonly wasRevealed: boolean;
  readonly completedPromptCount: number;
  readonly totalPromptCount: number;
  readonly isAllPromptsComplete: boolean;
  readonly progressText: string;
  readonly signalStatusText: string;
  readonly liveAnnouncement: string;
}
```

**Exported pure functions:**
- `createHiddenDemandQuizState(prompts = HIDDEN_DEMAND_PROMPTS): HiddenDemandQuizState` — starts at index `0`, empty `foundTokenIdsByPrompt`, empty `revealedPromptIds`, `lastFeedback: null`.
- `selectQuizToken(state, tokenId): HiddenDemandQuizState`
  - Finds `token` in the active prompt; returns `state` unchanged if not found.
  - If `token.isDemand` and not yet in `foundTokenIdsByPrompt[prompt.id]`: appends `token.id`, sets `lastFeedback` (`isDemand: true`, `message: token.coachingNote`, `category: token.category`, `tagLabel: token.tagLabel`).
  - If `token.isDemand` and already found: keeps `foundTokenIdsByPrompt` unchanged (no double-counting) and updates `lastFeedback` so the user can re-read that token's note.
  - If `!token.isDemand`: leaves `foundTokenIdsByPrompt` unchanged and sets `lastFeedback` (`isDemand: false`, `message: token.neutralHint`).
- `revealCurrentPrompt(state): HiddenDemandQuizState` — marks every `isDemand` token ID in the active prompt as found, adds `prompt.id` to `revealedPromptIds` if not already present, and clears single-token `lastFeedback` (the full signal breakdown list renders below the sentence once complete).
- `nextQuizPrompt(state): HiddenDemandQuizState` — wraps `(currentIndex + 1) % prompts.length`, preserves all per-prompt progress, clears `lastFeedback`.
- `prevQuizPrompt(state): HiddenDemandQuizState` — wraps `(currentIndex - 1 + prompts.length) % prompts.length`, preserves all per-prompt progress, clears `lastFeedback`.
- `resetQuizState(state): HiddenDemandQuizState` — resets index to `0` and clears all progress and `lastFeedback`.
- `getQuizPromptViewModel(state): QuizPromptViewModel` — computes all derived counts, `progressText` (`"Prompt X of 6"`), `signalStatusText` (`"Found X of Y signals"` or `"All Y signals spotted"`), completion booleans, and concise `liveAnnouncement`.

### 6.4 `components/HiddenDemandQuiz.tsx`

- **Landmark & heading:** `<section id="hidden-demand-quiz" aria-labelledby="hidden-demand-quiz-heading" tabIndex={-1} className="scroll-mt-32 md:scroll-mt-24 focus:outline-none w-full bg-white border border-gray-200 rounded-3xl p-6 sm:p-8 shadow-subtle">`.
- **Header row:**
  - Badge: `"Interactive Quiz • Prompt X of 6"`
  - Progress status pill: `"Found X of Y signals"` (switches to calm emerald `"All Y signals spotted"` when complete).
  - Heading (`h2`): `Spot the Hidden Demand`
  - Subtitle: `Tap the words or phrases that carry hidden pressure—even when they sound polite.`
- **Interactive sentence box:**
  - Soft neutral surface (`bg-gray-50 border border-gray-200 rounded-2xl p-5 sm:p-6`).
  - Each `HiddenDemandToken` renders as a `<button type="button" aria-pressed={isFound}>` inline in natural wrapping flow (`inline-flex flex-col items-start` or inline button with compact tag pill beneath when found, ensuring readable line-wrap on 390px mobile without horizontal overflow):
    - **Unfound:** crisp text with subtle dashed bottom affordance (`underline decoration-dashed decoration-slate-400 underline-offset-4`), `hover:bg-sky-50 hover:text-sky-900`, `focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-500 rounded-md px-1 py-0.5`.
    - **Found demand token:** styled with `CATEGORY_METADATA[category].bgStyle` and `CATEGORY_METADATA[category].underlineStyle`, inline `<CategoryIcon category={category} className="w-3.5 h-3.5 shrink-0" />`, plus a compact visible tag badge directly attached (`token.tagLabel`, styled with `CATEGORY_METADATA[category].badgeStyle`).
    - **Most recently tapped neutral distractor token:** calm slate highlight (`bg-slate-100 text-slate-800 border border-slate-300/80`—never red, never warning icons).
- **Coaching feedback box:**
  - Visible calm box rendered when `lastFeedback` is present (plain container — **do not** add `role="status"` or `aria-live="polite"` here, avoiding double announcements alongside `announcePolite`):
    - Demand hit: displays `<CategoryIcon />`, bold `token.tagLabel` + `CATEGORY_METADATA[category].name`, and `lastFeedback.message`.
    - Neutral tap: calm slate/sky info box (`bg-slate-50 border-slate-200 text-slate-700`) with `"Good eye — that part is neutral context."` + `lastFeedback.message`.
  - Announcements: use `useLiveAnnouncement().announcePolite(...)` as the **single** live-announcement channel on user token tap, `"Reveal all"`, prompt completion, and reset (so SSR HTML doesn't announce and screen readers never hear duplicate messages).
- **Complete signal breakdown & Lower-pressure swap (shown when `isPromptComplete`):**
  - Compact bulleted list of all demand signals in the prompt with their `<CategoryIcon />`, `tagLabel`, exact phrase, and coaching note so users can review every explanation without re-clicking each token.
  - Emerald reveal card (`bg-emerald-50/70 border border-emerald-200 rounded-2xl p-5`):
    - `StatusLabel tone="positive" as="span"` — `Lower-pressure swap`
    - Bold quoted `prompt.swapText`
    - `StatusLabel tone="muted" as="p"` — `prompt.whyItWorks`
    - Button: `Open in Translator →` — calls `prefillTranslator({ inputValue: prompt.fullSentence, tone: 'Default', interest: '', useFewerWords: false })`, emits `learn_open_in_translator`, and calls `navigate('/')`.
- **Action & navigation footer:**
  - `Previous` / `Next` prompt buttons and `Reveal all` (shown while `!isPromptComplete`, replaced with calm `"All signals found"` indicator or hidden once complete).
- **Quiz completion banner (when `isAllPromptsComplete`):**
  - Calm emerald/sky summary card: `"You spotted hidden demands across all 6 patterns."` + subtle `"Start over"` button calling `resetQuizState`.

### 6.5 `components/FourTonesExplorer.tsx`

- **Landmark & heading:** `<section id="four-tones" aria-labelledby="four-tones-heading" tabIndex={-1} className="scroll-mt-32 md:scroll-mt-24 focus:outline-none w-full bg-white border border-gray-200 rounded-3xl p-6 sm:p-8 shadow-subtle">`.
- **Header:** `h2` `Same Moment, Four Tones` + subtitle `Compare how the exact same demand shifts across tones and word length—no API call needed.`
- **Scenario selector (`role="group" aria-label="Choose an everyday moment"`):**
  - 4 pill buttons (`Leaving the park`, `Ending screen time`, `Bedtime teeth`, `Getting in the car`), default `'leaving-the-park'`, using `aria-pressed={isActive}`.
- **Tone controls row:**
  - 4 tone buttons mapped directly from `NAMED_TONE_GUIDES` (`Straightforward`, `Humorous`, `Equalizing`, `Interest Based`) with matching icons (`AlignLeftIcon`, `LaughingFaceIcon`, `BalanceScaleIcon`, `StarIcon`) and `iconClassName`, inside `role="group" aria-label="Compare declarative tones"`, default `'Equalizing'`, using `aria-pressed={isActive}`. Selected state reuses `bg-sky-50/70 control-tone-selected shadow-sm`.
  - Compact `Fewer Words` toggle matching `Translator.tsx`'s exact accessible switch pattern: `<button type="button" role="switch" aria-checked={useFewerWords} aria-labelledby={...}>` with `bg-action-primary` / `control-switch-off`, `border border-transparent`, and `forced-colors:border-[ButtonText]` / `forced-colors:bg-[ButtonText]`.
- **Output panel (`bg-gray-50 border border-gray-200 rounded-2xl p-5 sm:p-6`):**
  - Muted top line: `Instead of:` `“{scenario.imperativePrompt}”`
  - When `selectedTone === 'Interest Based'`: subtle indigo pill `Sample interest: {scenario.sampleInterest}`.
  - Live-announced quote region: `“{useFewerWords ? phrase.fewerWords : phrase.standard}”` in `text-lg sm:text-xl font-semibold text-gray-900`.
  - Coaching line: **Why {selectedTone} helps here:** `{phrase.whyItHelps}` (plus subtle muted tooltip/note for the general tone description from `NAMED_TONE_GUIDES` or clean inline footnote).
  - CTA button: `Try this tone in Translator →` — calls:
    ```ts
    prefillTranslator({
      inputValue: scenario.imperativePrompt,
      tone: selectedTone,
      interest: selectedTone === 'Interest Based' ? scenario.sampleInterest : '',
      useFewerWords,
    });
    navigate('/');
    ```
- **Announcement:** Call `announcePolite(...)` when switching scenario, tone, or `Fewer Words` so screen-reader users hear the updated phrase immediately.

### 6.6 `components/CapacityLadder.tsx`

- Pure static SSR component inside `<section id="capacity-ladder" aria-labelledby="capacity-ladder-heading" tabIndex={-1} className="scroll-mt-32 md:scroll-mt-24 focus:outline-none w-full bg-white border border-gray-200 rounded-3xl p-6 sm:p-8 shadow-subtle">`.
- `h2`: `The Capacity Ladder` + subtitle `Match how much language you offer to nervous system capacity in the moment.`
- 3 responsive columns (`grid grid-cols-1 md:grid-cols-3 gap-4 items-stretch`), with subtle `aria-hidden="true"` right arrows between cards on desktop (`hidden md:flex`).
- Each column renders:
  - Uppercase semantic badge (`STEADY` emerald, `STRESSED / TRANSITIONING` amber, `MELTDOWN / SHUTDOWN` rose)
  - `h3` title
  - Short description
  - Quoted example box
  - Small `"When to use:"` practical cue.

### 6.7 `components/HiddenDemandPatterns.tsx`

- Pure static SSR component inside `<section id="demand-patterns" aria-labelledby="demand-patterns-heading" tabIndex={-1} className="scroll-mt-32 md:scroll-mt-24 focus:outline-none w-full bg-white border border-gray-200 rounded-3xl p-6 sm:p-8 shadow-subtle">`.
- `h2`: `6 Hidden Demand Patterns` + subtitle `Polite everyday phrases that can still trigger a PDA threat response—mapped to Demand Radar’s six categories.`
- 2×3 responsive grid (`grid grid-cols-1 md:grid-cols-2 gap-4`).
- Each card (`<article>`) renders:
  - Header row: `<CategoryIcon category={pattern.category} className="w-4 h-4 shrink-0" />` + `h3` `pattern.title` + compact pill styled with `CATEGORY_METADATA[pattern.category].badgeStyle` displaying `pattern.badgeLabel`.
  - One-sentence `pattern.summary`.
  - `StatusLabel tone="negative" as="span"` `Sounds like` + quoted `pattern.soundsLike`.
  - Divider + `StatusLabel tone="positive" as="span"` `Try instead` + bold quoted `pattern.tryInstead`.

### 6.8 `hooks/useTranslatorState.tsx` — `prefillTranslator` Action

```ts
export interface TranslatorPrefillOptions {
  inputValue: string;
  tone?: ToneName;
  interest?: string;
  useFewerWords?: boolean;
}
```

Added to `TranslatorStateContextValue`:
```ts
prefillTranslator: (options: TranslatorPrefillOptions) => void;
```

**Exact behavior when called:**
1. Abort any in-flight `activeMoreIdeasRequestRef.current.controller` and `activeVariationRequestRef.current.controller`, resetting both refs cleanly (using `createIdleVariationRequest(nextId)` for variations).
2. Increment `activeTranslateRequestRef.current.requestId` so any pending initial translation response resolves stale and is discarded.
3. Validate `options.tone` against `VALID_TONE_NAMES` (falling back to `TONE_DEFINITIONS[0].name`, i.e., `'Default'`).
4. Set:
   - `inputValue: options.inputValue`
   - `tone: resolvedTone`
   - `interest: resolvedTone === 'Interest Based' ? (options.interest ?? '') : ''`
   - `useFewerWords: Boolean(options.useFewerWords)`
   - `translations: []` (and `translationsRef.current = []`)
   - `isLoading: false`, `isGeneratingMore: false`, `error: null`
   - `activeRunSnapshot: null` (and `activeRunIdRef.current = null`)
   - `variationCache: {}`, `variationStates: {}`
   - `submittedRadarText: ''`, `previousSubmission: null`
5. Does **not** clear or modify `localStorage` History (`Recent`).
6. Automatically persists into `sessionStorage` via the existing `useEffect` in `useCreateTranslatorStore`.

### 6.9 Privacy-Safe Analytics *(Designer's call)*

Lightweight enum-only events via `trackEvent()` from `services/analytics.ts` (never sending free text, PII, or custom user input):
- `learn_quiz_token_selected`: `{ prompt_id, is_demand, category: token.category ?? 'neutral' }`
- `learn_quiz_prompt_completed`: `{ prompt_id, used_reveal_all }`
- `learn_tone_explorer_changed`: `{ scenario_id, tone, use_fewer_words }`
- `learn_open_in_translator`: `{ source_module: 'hidden_demand_quiz' | 'four_tones_explorer', item_id, tone, use_fewer_words }`

---

## 7. Full Verbatim Content Specification

Every word below is curated for warm, non-clinical, PDA-affirming tone, zero overlap with `HOMEPAGE_EXAMPLES`, and accurate alignment with `services/demandRadar.ts`.

### 7.1 *Spot the Hidden Demand* — All 6 Prompts

> *Alignment note:* Prompts 2–6 match live `scanDemand()` categories 1-to-1 when clicked through to `/`. Prompt 1 intentionally splits `"Can you get your coat on"` (`rhetorical`) and `"right now?"` (`urgency`) as distinct learning signals even though live `scanDemand()` groups the whole disguised question into one `rhetorical` span (see §3).

#### Prompt 1: `coat-and-tablet` (*Heading out the door*)
- `fullSentence`: `"Can you get your coat on right now? We're heading to Nana's. First coat, then tablet."`
- Tokens:
  1. `id: 't1'` | `text: "Can you get your coat on"` | `isDemand: true` | `category: 'rhetorical'` | `tagLabel: 'Disguised question'`
     - `coachingNote`: `Questions where "no" isn't really an option often register as covert commands, adding pressure on top of the task.`
  2. `id: 't2'` | `text: "right now?"` | `isDemand: true` | `category: 'urgency'` | `tagLabel: 'Urgency'`
     - `coachingNote`: `Time pressure like "right now" spikes adrenaline and turns a transition into a threat-feeling emergency.`
  3. `id: 't3'` | `text: "We're heading to Nana's."` | `isDemand: false`
     - `neutralHint`: `That sentence simply shares the plan—pure information with no command attached.`
  4. `id: 't4'` | `text: "First coat, then tablet."` | `isDemand: true` | `category: 'threat'` | `tagLabel: 'Ultimatum / First–Then'` | `spaceAfter: false`
     - `coachingNote`: `First/then contingencies feel like external control over privileges, which often triggers instant pushback.`
- `swapText`: `"It looks chilly for the ride to Nana's — coats are on the hooks."`
- `whyItWorks`: `Shares weather and location facts while dropping the disguised question, urgency, and tablet condition.`

#### Prompt 2: `mealtime-hands` (*Before dinner*)
- `fullSentence`: `"Pasta's ready. I need you to wash your hands immediately. There's garlic bread on the counter."`
- Tokens:
  1. `id: 't1'` | `text: "Pasta's ready."` | `isDemand: false`
     - `neutralHint`: `That's a calm observation sharing useful info about dinner.`
  2. `id: 't2'` | `text: "I need you to wash your hands"` | `isDemand: true` | `category: 'imperative'` | `tagLabel: 'Adult-centered demand'`
     - `coachingNote`: `"I need you to..." removes choice and adds emotional weight by making the child feel responsible for the adult's need.`
  3. `id: 't3'` | `text: "immediately."` | `isDemand: true` | `category: 'urgency'` | `tagLabel: 'Urgency'`
     - `coachingNote`: `"Immediately" compresses the window to transition, making the nervous system slam on the brakes.`
  4. `id: 't4'` | `text: "There's garlic bread on the counter."` | `isDemand: false` | `spaceAfter: false`
     - `neutralHint`: `Just a tasty detail—zero expectation or command.`
- `swapText`: `"Pasta and garlic bread are on the counter. The warm soap is by the sink."`
- `whyItWorks`: `Keeps the helpful dinner and sink cues while removing the obligation frame and rush.`

#### Prompt 3: `hallway-legos` (*Picking up a mess*)
- `fullSentence`: `"There are Legos across the hallway. You never put them away. How many times do I have to ask? The big blue bin is empty."`
- Tokens:
  1. `id: 't1'` | `text: "There are Legos across the hallway."` | `isDemand: false`
     - `neutralHint`: `Just naming what's visible—factual and blame-free.`
  2. `id: 't2'` | `text: "You never put them away."` | `isDemand: true` | `category: 'absolute'` | `tagLabel: 'Absolute'`
     - `coachingNote`: `All-or-nothing words like "never" feel accusatory and pull focus toward defending against blame instead of solving the problem.`
  3. `id: 't3'` | `text: "How many times do I have to ask?"` | `isDemand: true` | `category: 'rhetorical'` | `tagLabel: 'Pressure question'`
     - `coachingNote`: `Rhetorical questions act like a trap with no safe answer, putting a PDA nervous system straight into defense.`
  4. `id: 't4'` | `text: "The big blue bin is empty."` | `isDemand: false` | `spaceAfter: false`
     - `neutralHint`: `Quietly points out an option without telling anyone to use it.`
- `swapText`: `"Whoa, barefoot-Lego minefield in the hallway. The big blue bin is open if they need a parking spot."`
- `whyItWorks`: `Drops shame and rhetorical pressure while inviting problem-solving with a light observation.`

#### Prompt 4: `classroom-lineup` (*School transition*)
- `fullSentence`: `"Art time is wrapping up. Good listeners get in line. Don't run in the hall. We're heading to the gym next."`
- Tokens:
  1. `id: 't1'` | `text: "Art time is wrapping up."` | `isDemand: false`
     - `neutralHint`: `Neutral heads-up about a routine shift—no demand aimed at anyone.`
  2. `id: 't2'` | `text: "Good listeners get in line."` | `isDemand: true` | `category: 'negative'` | `tagLabel: 'Praise pressure'`
     - `coachingNote`: `Praise-pressure implies that struggling or needing extra time makes someone "bad," spiking anxiety and pushback.`
  3. `id: 't3'` | `text: "Don't run in the hall."` | `isDemand: true` | `category: 'negative'` | `tagLabel: 'Negative framing'`
     - `coachingNote`: `"Don't..." highlights the forbidden action and adds restriction without showing a safe, clear path.`
  4. `id: 't4'` | `text: "We're heading to the gym next."` | `isDemand: false` | `spaceAfter: false`
     - `neutralHint`: `Helpful predictability about what happens next.`
- `swapText`: `"Art time is wrapping up, and the gym doors open in two minutes. I'm heading toward the hallway."`
- `whyItWorks`: `Replaces praise-pressure and "don't" phrasing with predictable timing and adult modeling.`

#### Prompt 5: `homework-switch` (*After-school routine*)
- `fullSentence`: `"Your math folder is in your backpack. Let's get your homework started before it gets too late, or no Switch tonight."`
- Tokens:
  1. `id: 't1'` | `text: "Your math folder is in your backpack."` | `isDemand: false`
     - `neutralHint`: `Plain, helpful location information with zero pressure.`
  2. `id: 't2'` | `text: "Let's get your homework started"` | `isDemand: true` | `category: 'imperative'` | `tagLabel: "Disguised 'Let's'"`
     - `coachingNote`: `"Let's..." sounds collaborative to adults, but when directing a specific task it still reads as a disguised demand.`
  3. `id: 't3'` | `text: "before it gets too late,"` | `isDemand: true` | `category: 'urgency'` | `tagLabel: 'Urgency'`
     - `coachingNote`: `Vague time pressure adds looming dread without giving a clear, calm anchor.`
  4. `id: 't4'` | `text: "or no Switch tonight."` | `isDemand: true` | `category: 'threat'` | `tagLabel: 'Ultimatum'` | `spaceAfter: false`
     - `coachingNote`: `Ultimatums make safety and downtime feel under attack, shifting the brain into survival mode.`
- `swapText`: `"Your math folder is on the kitchen table whenever you're ready to look at page one together."`
- `whyItWorks`: `Lowers the start barrier to one small step while removing the disguised directive, clock pressure, and threat.`

#### Prompt 6: `sibling-controller` (*Big feelings & conflict*)
- `fullSentence`: `"Both of you wanted the red controller. You're being way too loud. This happens every single time. Apologize to your brother."`
- Tokens:
  1. `id: 't1'` | `text: "Both of you wanted the red controller."` | `isDemand: false`
     - `neutralHint`: `Reflects the situation neutrally without taking sides or assigning blame.`
  2. `id: 't2'` | `text: "You're being way too loud."` | `isDemand: true` | `category: 'negative'` | `tagLabel: 'Evaluative framing'`
     - `coachingNote`: `Commenting on "how you're being" triggers shame and defensiveness instead of helping lower the energy.`
  3. `id: 't3'` | `text: "This happens every single time."` | `isDemand: true` | `category: 'absolute'` | `tagLabel: 'Absolute'`
     - `coachingNote`: `Exaggerations like "every single time" feel permanent and hopeless, making it harder to reset.`
  4. `id: 't4'` | `text: "Apologize to your brother."` | `isDemand: true` | `category: 'imperative'` | `tagLabel: 'Direct demand'` | `spaceAfter: false`
     - `coachingNote`: `Forced apologies demand compliance during dysregulation and usually deepen resentment rather than empathy.`
- `swapText`: `"Both of you wanted the red controller — that's a tough spot. My ears need a quick breather while we figure out a turn plan."`
- `whyItWorks`: `Validates the tension, names your own sensory limit instead of criticizing, and leaves space for repair once everyone is calm.`

### 7.2 *Same Moment, Four Tones* — All 4 Scenarios × 4 Tones × 2 Lengths (32 Phrases)

#### Scenario 1: `leaving-the-park` — Label: `Leaving the park`
- `imperativePrompt`: `"Time to go! Get off the swings right now, we have to leave."`
- `sampleInterest`: `"Minecraft"`
- **Straightforward**
  - `standard`: `"We're heading to the car in five minutes — two more pushes if you want them."`
  - `fewerWords`: `"Five minutes until the car."`
  - `whyItHelps`: `Gives a clear, neutral time anchor without bossiness, urgency, or a surprise transition.`
- **Humorous**
  - `standard`: `"My feet just got a text from the car saying it's lonely in the parking lot."`
  - `fewerWords`: `"The car says it misses us."`
  - `whyItHelps`: `Playful absurdity interrupts transition anxiety so shifting gears feels light instead of forced.`
- **Equalizing**
  - `standard`: `"I bet you know the fastest shortcut back to the car — lead the way."`
  - `fewerWords`: `"You pick our shortcut to the car."`
  - `whyItHelps`: `Handing over leadership lowers the threat of adult authority and restores a sense of agency.`
- **Interest Based** (`Minecraft`)
  - `standard`: `"Feels like sunset in Minecraft — probably time to head back to home base before creepers spawn."`
  - `fewerWords`: `"Sunset soon — back to home base."`
  - `whyItHelps`: `Framing the departure through a favorite world turns leaving into an engaging, familiar mission.`

#### Scenario 2: `ending-screen-time` — Label: `Ending screen time`
- `imperativePrompt`: `"Turn the tablet off now, your timer went off five minutes ago."`
- `sampleInterest`: `"Pokémon"`
- **Straightforward**
  - `standard`: `"The tablet timer wrapped up — the charger is plugged in on the kitchen counter."`
  - `fewerWords`: `"Timer's up. Charger's on the counter."`
  - `whyItHelps`: `States the factual endpoint and where the tablet goes without scolding about the extra five minutes.`
- **Humorous**
  - `standard`: `"Whoa, the tablet looks sleepy — I think it's begging for a nap on the charger."`
  - `fewerWords`: `"Tablet's getting sleepy for its charger."`
  - `whyItHelps`: `Externalizes the transition onto a silly object so ending screen time feels collaborative rather than punitive.`
- **Equalizing**
  - `standard`: `"I'm terrible at spotting good save points — you decide the right spot to pause."`
  - `fewerWords`: `"Your call on the save point."`
  - `whyItHelps`: `Trusts their judgment and expertise, preventing the abrupt loss of control that spikes screen meltdowns.`
- **Interest Based** (`Pokémon`)
  - `standard`: `"Looks like the tablet needs a quick trip to the Pokémon Center to recharge its HP."`
  - `fewerWords`: `"Pokémon Center recharge time for the tablet."`
  - `whyItHelps`: `Turns plugging in the device into a positive in-game ritual instead of a sudden loss.`

#### Scenario 3: `bedtime-teeth` — Label: `Bedtime teeth`
- `imperativePrompt`: `"Go upstairs and brush your teeth right now, it's bedtime."`
- `sampleInterest`: `"Dinosaurs"`
- **Straightforward**
  - `standard`: `"Toothpaste is out on the bathroom sink whenever you're ready to head upstairs."`
  - `fewerWords`: `"Toothpaste is ready upstairs."`
  - `whyItHelps`: `Shows the setup is ready and removes the rush so the routine feels open rather than commanded.`
- **Humorous**
  - `standard`: `"I think the sugar bugs are throwing a disco party in there — wonder if mint foam crashes it."`
  - `fewerWords`: `"Sugar bugs are having a tooth party."`
  - `whyItHelps`: `Breaks late-evening fatigue and resistance with a lighthearted mental picture.`
- **Equalizing**
  - `standard`: `"I always forget which teeth are hardest to reach — you could probably teach me the pro technique."`
  - `fewerWords`: `"Show me the pro brushing trick."`
  - `whyItHelps`: `Positions the child as the capable teacher, softening the end-of-day power struggle.`
- **Interest Based** (`Dinosaurs`)
  - `standard`: `"Even a T-Rex has to keep those giant chompers sharp — the bathroom is open for dino teeth."`
  - `fewerWords`: `"T-Rex chomper tune-up by the sink."`
  - `whyItHelps`: `Connects a boring hygiene demand directly to an exciting passion.`

#### Scenario 4: `car-for-school` — Label: `Getting in the car`
- `imperativePrompt`: `"Get in the car! We are going to be late for school."`
- `sampleInterest`: `"LEGO"`
- **Straightforward**
  - `standard`: `"The car engine is warming up and backpacks are in the back seat."`
  - `fewerWords`: `"Car's warming up. Backpacks are inside."`
  - `whyItHelps`: `Shares readiness facts without transferring morning panic onto a demand-sensitive nervous system.`
- **Humorous**
  - `standard`: `"The minivan spaceship is idling on the launchpad — seatbelts are ready for takeoff."`
  - `fewerWords`: `"Spaceship is idling on the launchpad."`
  - `whyItHelps`: `Lowers morning tension and invites play into one of the hardest daily transitions.`
- **Equalizing**
  - `standard`: `"I haven't picked the morning playlist yet — whoever buckles in first gets DJ duty."`
  - `fewerWords`: `"Front-seat DJ spot is open."`
  - `whyItHelps`: `Offers real control over part of the ride instead of pushing harder on compliance.`
- **Interest Based** (`LEGO`)
  - `standard`: `"I wonder which LEGO build we're designing in our heads on the drive over today."`
  - `fewerWords`: `"Car ride is LEGO idea time."`
  - `whyItHelps`: `Anchors the transition in curiosity and a favorite interest rather than the school demand.`

### 7.3 *The Capacity Ladder* — All 3 Tiers

1. **`steady`**
   - `badge`: `STEADY`
   - `title`: `Invite Curiosity`
   - `description`: `When the nervous system feels safe and regulated, there is room for wondering, playful options, and teamwork.`
   - `example`: `"I wonder which order feels best for our evening routine tonight."`
   - `whenToUse`: `Calm mornings, unhurried weekends, or planning ahead together.`
   - Visual styling: soft emerald tint (`bg-emerald-50/60 border-emerald-200`), emerald badge (`bg-emerald-100 text-emerald-900`), emerald-bordered quote box.

2. **`stressed`**
   - `badge`: `STRESSED / TRANSITIONING`
   - `title`: `Keep It Brief & Factual`
   - `description`: `As stress rises, drop questions, explanations, and follow-up nudges. Offer one calm, concrete fact and give space.`
   - `example`: `"The library closes in ten minutes. Our tote bag is by the bench."`
   - `whenToUse`: `Rushed mornings, screen transitions, hunger, or after-school restraint collapse.`
   - Visual styling: soft amber tint (`bg-amber-50/60 border-amber-200`), amber badge (`bg-amber-100 text-amber-900`), amber-bordered quote box.

3. **`meltdown`**
   - `badge`: `MELTDOWN / SHUTDOWN`
   - `title`: `Minimal Words, Safety First`
   - `description`: `Skip instructions and problem-solving completely. Focus on quiet presence, lowered sensory load, and felt safety.`
   - `example`: `"I'm right here. You're safe."`
   - `whenToUse`: `Acute overwhelm, fight/flight/freeze, yelling, hiding, or shutdown.`
   - Visual styling: soft rose tint (`bg-rose-50/60 border-rose-200`), rose badge (`bg-rose-100 text-rose-900`), rose-bordered quote box.

### 7.4 *6 Hidden Demand Patterns* — All 6 Cards (Zero Overlap with `HOMEPAGE_EXAMPLES`)

| # | `category` | `title` | `badgeLabel` | `summary` | `soundsLike` | `tryInstead` |
|---|---|---|---|---|---|---|
| 1 | `rhetorical` | `Disguised & Pressure Questions` | `Question trap` | `Questions where "no" isn't truly safe—or rhetorical questions rooted in frustration—corner a nervous system into defense.` | `"Can you pick up your backpack?"` | `"Your backpack is right by the mudroom bench."` |
| 2 | `urgency` | `Urgency & Time Pressure` | `Time pressure` | `Rushing words and countdowns spike adrenaline, turning everyday shifts into threat-feeling emergencies.` | `"Hurry up, we're late!"` | `"The car pulls out at eight — ten minutes left."` |
| 3 | `imperative` | `Adult-Centered & Obligation Frames` | `Hidden directive` | `Softened directives like "I need you to..." or "Let's..." still remove autonomy and add emotional weight.` | `"I need you to put your coat on."` | `"It looks chilly outside — coats are on the hooks."` |
| 4 | `absolute` | `Absolutes` | `All-or-nothing` | `Words like "always" or "never" feel accusatory and permanent, pushing focus toward self-defense instead of reset.` | `"You never hang up your towel."` | `"The damp towel is still on the bath mat."` |
| 5 | `threat` | `Ultimatums & First/Then` | `Conditional` | `Countdowns and "first X, then Y" bargains signal that safety or privileges are controlled by someone else.` | `"First homework, then tablet."` | `"Homework is on the desk for after snack."` |
| 6 | `negative` | `Negative, Evaluative & Praise Pressure` | `Shame / comparison` | `Telling someone what not to do—or comparing them to "good listeners"—raises mental load and shame.` | `"Good listeners get in line."` | `"We're heading toward the gym door in two minutes."` |

*(Verified: none of the `tryInstead` quotes match any `HOMEPAGE_EXAMPLES` `after` string.)*

---

## 8. Accessibility, Contrast & Code Quality Requirements

- **Heading hierarchy:** Strictly `h1` (`Building Good Declarative Language Habits`) → `h2` (each section, including standalone `BeforeAfterFlipCards` and `Why I Built This`) → `h3` (science `InfoCard` titles, Capacity Ladder tiers, 6 Hidden Demand Patterns titles). Zero skipped levels.
- **ARIA & landmarks:**
  - Quick-jump bar uses `<nav aria-label="On this page">`; hash-target `<section>` elements carry `tabIndex={-1}`, `focus:outline-none`, and `scroll-mt-32 md:scroll-mt-24` (clearing the 2-row sticky `<Header />` on mobile).
  - Each major section uses `<section id="..." aria-labelledby="...">`.
  - Button groups in `FourTonesExplorer` use `role="group"` with `aria-label` (never `aria-label` on unroled `<div>`/`<span>`, satisfying `test/aria-label-roles.test.mjs`).
  - Toggle buttons use `aria-pressed`; `Fewer Words` switch uses `role="switch"` + `aria-checked` + `aria-labelledby` + `aria-hidden="true"` knob.
  - All decorative SVG icons carry `aria-hidden="true"`.
- **Contrast & Forced Colors:**
  - Reuse semantic tokens from `index.css` (`bg-action-primary`, `hover:bg-action-primary-hover`, `text-link`, `text-status-negative`, `text-status-positive`, `text-text-muted`, `control-tone-selected`, `control-switch-off`).
  - Never introduce raw `bg-sky-600`, `text-amber-800/60`, `bg-amber-600` + `text-white`, or unguarded `text-gray-400`.
  - Include `forced-colors:border-[ButtonText]` / `forced-colors:bg-[ButtonText]` on the `Fewer Words` switch in `FourTonesExplorer`.
- **Motion & Keyboard:**
  - Respect `prefers-reduced-motion` (`motion-reduce:transition-none` / `motion-reduce:animate-none`).
  - Every clickable quiz token, scenario pill, tone tab, switch, and navigation button is a native `<button type="button">` reachable via Tab and activatable via Enter/Space.
- **Screen-reader announcements:** Use `useLiveAnnouncement().announcePolite(...)` as the **single** live-announcement channel for quiz token hits/hints, `"Reveal all"`, prompt completion, reset, and tone explorer output updates (do **not** add duplicate `role="status"` / `aria-live="polite"` attributes to visible feedback containers).

---

## 9. Testing & Verification Strategy

### New Tests (`test/learn-modules.test.mjs`)
1. `hiddenDemandQuiz` pure state tests:
   - Covers initial state, unfound demand hit, duplicate tap idempotency (re-shows note without double-counting), neutral distractor hint (warm feedback, zero increment), `revealCurrentPrompt`, wrap-around `nextQuizPrompt` / `prevQuizPrompt` preserving per-prompt progress, `isAllPromptsComplete`, and `resetQuizState`.
2. `learnContent.ts` structural & editorial integrity tests:
   - Every prompt in `HIDDEN_DEMAND_PROMPTS` reconstructs `fullSentence` cleanly from `tokens`.
   - All 6 `DemandCategory` values appear at least once across `HIDDEN_DEMAND_PROMPTS` and exactly once each in `HIDDEN_DEMAND_PATTERNS`.
   - Every demand token has `category`, `tagLabel`, and `coachingNote`; every neutral token has `neutralHint`.
   - Every scenario in `FOUR_TONES_SCENARIOS` has non-empty `standard`, `fewerWords`, and `whyItHelps` for all 4 `NAMED_TONE_GUIDES` tones, with `fewerWords` strictly shorter than `standard`.
   - Zero verbatim overlap between `learnContent.ts` swap/`tryInstead`/`example` strings and `HOMEPAGE_EXAMPLES` `after` strings.
3. `prefillTranslator` behavior test (via `useTranslatorState` / extracted helper or provider harness):
   - Sets `inputValue`, `tone`, `interest` (only kept when `tone === 'Interest Based'`), and `useFewerWords`; resets `translations`, `variationCache`, `variationStates`, `submittedRadarText`, `activeRunSnapshot`, and `error`; aborts any active more-ideas / variation controllers; ignores invalid tones (falls back to `'Default'`).
4. SSR tests for `LearningHub` and all 4 new modules:
   - Strict heading hierarchy (`1` `h1`, all sections `h2`, zero skipped levels).
   - Quick-jump `#anchor` hrefs all match rendered section `id`s.
   - All 3 Capacity Ladder tiers, all 6 Demand Patterns, default quiz prompt, and default tone explorer scenario appear in prerendered HTML.
   - No duplicate *"What is Declarative Language?"* card and no old coat comparison (`"Put on your coat right now."`).

### Existing Tests to Update
- `test/routing-seo.test.mjs` — update `/learn` expected body string from `'Why Language Matters'` to `'Building Good Declarative Language Habits'`.
- `test/route-code-splitting.test.mjs` — update `FORBIDDEN_HOMEPAGE_ENTRY_MARKERS` for `LearningHub` (since the old subtitle is replaced) and `prerenderChecks` for `learn/index.html` expected headline (`'Building Good Declarative Language Habits: Practice & Field Guide for PDA Communication'` or `'Building Good Declarative Language Habits'`).
- `test/aria-label-roles.test.mjs` — include `HiddenDemandQuiz`, `FourTonesExplorer`, `CapacityLadder`, and `HiddenDemandPatterns` in SSR ARIA guard.

### Verification Commands (Before Merging Any Implementation PR)
- `npm run lint && npm run build && npm run test` (in that exact order so post-build `dist/` tests run against the fresh build).
- Confirm `dist/assets/index-*.js` remains `<= 355,000 B` raw and all new Learn modules stay inside `dist/assets/LearningHub-*.js`.
- Browser check on desktop (`1280×800`) and mobile (`390×844`): verify quiz token tapping, neutral hints, `"Reveal all"`, completion banner, Four Tones + `Fewer Words` toggle, **"Open in Translator →"** / **"Try this tone in Translator →"** prefill handoff (confirming `Recent` history stays intact), quick-jump anchor scrolling clearance under sticky `<Header />`, zero horizontal overflow, and zero console/hydration errors.

---

## 10. Explicitly Left to the Builder

- Exact Tailwind padding, gap, border opacity, and shadow micro-tuning consistent with existing `rounded-3xl` / `rounded-2xl` cards.
- Exact SVG icon dimensions (`w-4 h-4` vs. `w-5 h-5`) and subtle visual separators.
- Whether to extract a small internal helper for `prefillTranslator` or place the pure reset logic inside `hooks/useTranslatorState.tsx`.
- Exact layout of found demand token tag badges on narrow (`390px`) screens (inline pill vs. stacked micro-label beneath the button), provided there is zero horizontal overflow and clear color + text + icon redundancy.
- Minor responsive tweak for the `FourTonesExplorer` tone tabs (`grid-cols-2 sm:grid-cols-4`).
