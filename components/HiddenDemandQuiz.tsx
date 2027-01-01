import React, { useState } from 'react';
import { HIDDEN_DEMAND_PROMPTS } from '../constants/learnContent';
import { useLiveAnnouncement } from '../hooks/useLiveAnnouncement';
import { useRouterContext } from '../hooks/useRouter';
import { useTranslatorState } from '../hooks/useTranslatorState';
import { trackEvent } from '../services/analytics';
import { CATEGORY_METADATA } from '../services/demandRadar';
import {
  createHiddenDemandQuizState,
  getQuizPromptViewModel,
  nextQuizPrompt,
  prevQuizPrompt,
  resetQuizState,
  revealCurrentPrompt,
  selectQuizToken,
  type HiddenDemandQuizState,
} from '../services/hiddenDemandQuiz';
import { CategoryIcon } from './DemandRadarIcons';
import { ChevronDownIcon } from './icons/Icons';
import { StatusLabel } from './ui/StatusLabel';

export const HiddenDemandQuiz: React.FC = () => {
  const [state, setState] = useState<HiddenDemandQuizState>(() =>
    createHiddenDemandQuizState(HIDDEN_DEMAND_PROMPTS)
  );
  const { announcePolite } = useLiveAnnouncement();
  const { prefillTranslator } = useTranslatorState();
  const { navigate } = useRouterContext();

  const vm = getQuizPromptViewModel(state);
  const { currentPrompt } = vm;

  if (!currentPrompt) {
    return null;
  }

  const foundSet = new Set(vm.foundTokenIds);

  const handleTokenSelect = (tokenId: string) => {
    const token = currentPrompt.tokens.find((entry) => entry.id === tokenId);
    if (!token) return;

    const nextState = selectQuizToken(state, tokenId);
    const nextVm = getQuizPromptViewModel(nextState);
    setState(nextState);

    trackEvent('learn_quiz_token_selected', {
      prompt_id: currentPrompt.id,
      is_demand: token.isDemand,
      category: token.category ?? 'neutral',
    });

    if (!vm.isPromptComplete && nextVm.isPromptComplete) {
      trackEvent('learn_quiz_prompt_completed', {
        prompt_id: currentPrompt.id,
        used_reveal_all: false,
      });
    }

    if (nextVm.liveAnnouncement) {
      announcePolite(nextVm.liveAnnouncement);
    }
  };

  const handleRevealAll = () => {
    if (vm.isPromptComplete) return;
    const nextState = revealCurrentPrompt(state);
    const nextVm = getQuizPromptViewModel(nextState);
    setState(nextState);

    trackEvent('learn_quiz_prompt_completed', {
      prompt_id: currentPrompt.id,
      used_reveal_all: true,
    });

    if (nextVm.liveAnnouncement) {
      announcePolite(nextVm.liveAnnouncement);
    }
  };

  const handlePrev = () => {
    const nextState = prevQuizPrompt(state);
    const nextVm = getQuizPromptViewModel(nextState);
    setState(nextState);
    announcePolite(`Moved to ${nextVm.progressText}: ${nextVm.currentPrompt?.contextLabel ?? ''}.`);
  };

  const handleNext = () => {
    const nextState = nextQuizPrompt(state);
    const nextVm = getQuizPromptViewModel(nextState);
    setState(nextState);
    announcePolite(`Moved to ${nextVm.progressText}: ${nextVm.currentPrompt?.contextLabel ?? ''}.`);
  };

  const handleReset = () => {
    const nextState = resetQuizState(state);
    setState(nextState);
    announcePolite('Quiz reset. Back to Prompt 1 of 6.');
  };

  const handleOpenInTranslator = () => {
    prefillTranslator({
      inputValue: currentPrompt.fullSentence,
      tone: 'Default',
      interest: '',
      useFewerWords: false,
    });
    trackEvent('learn_open_in_translator', {
      source_module: 'hidden_demand_quiz',
      item_id: currentPrompt.id,
      tone: 'Default',
      use_fewer_words: false,
    });
    navigate('/');
  };

  return (
    <section
      id="hidden-demand-quiz"
      aria-labelledby="hidden-demand-quiz-heading"
      tabIndex={-1}
      className="scroll-mt-32 md:scroll-mt-24 focus:outline-none w-full bg-white border border-gray-200 rounded-3xl p-6 sm:p-8 shadow-subtle space-y-6"
    >
      <div className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="inline-flex items-center px-3 py-1 rounded-full text-xs font-bold bg-sky-50 text-sky-800 border border-sky-200/80">
            Interactive Quiz • {vm.progressText}
          </span>
          <span
            className={`inline-flex items-center px-3 py-1 rounded-full text-xs font-semibold border ${
              vm.isPromptComplete
                ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                : 'bg-gray-50 text-gray-700 border-gray-200'
            }`}
          >
            {vm.signalStatusText}
          </span>
        </div>

        <div className="space-y-1.5">
          <h2
            id="hidden-demand-quiz-heading"
            className="text-xl sm:text-2xl font-bold text-gray-900 tracking-tight"
          >
            Spot the Hidden Demand
          </h2>
          <p className="text-sm text-gray-700 leading-relaxed">
            <span className="font-semibold text-gray-900">What you&apos;re practicing:</span>{' '}
            Catching subtle pressure hidden inside polite everyday phrasing before it triggers defensiveness.
          </p>
          <p className="text-sm sm:text-base text-gray-600 leading-relaxed">
            Tap the words or phrases that carry hidden pressure - even if they sound polite.
          </p>
        </div>
      </div>

      {/* Interactive Sentence Box */}
      <div className="rounded-2xl bg-gray-50 border border-gray-200 p-5 sm:p-6 space-y-3">
        <p className="text-xs font-semibold uppercase tracking-wider text-text-muted">
          {currentPrompt.contextLabel}
        </p>

        <div className="flex flex-wrap items-start gap-x-2 gap-y-3 text-base sm:text-lg leading-relaxed">
          {currentPrompt.tokens.map((token) => {
            const isFound = token.isDemand && foundSet.has(token.id);
            const isNeutralSelected =
              !token.isDemand && state.lastFeedback?.tokenId === token.id;
            const meta = token.category
              ? CATEGORY_METADATA[token.category]
              : undefined;

            return (
              <button
                key={token.id}
                type="button"
                aria-pressed={isFound}
                onClick={() => handleTokenSelect(token.id)}
                className={`inline-flex flex-col items-start text-left min-h-[32px] rounded-lg px-2 py-1 border border-transparent transition-colors motion-reduce:transition-none cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-offset-2 focus-visible:ring-action-primary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-transparent ${
                  isFound && meta
                    ? `${meta.bgStyle} font-semibold`
                    : isNeutralSelected
                    ? 'bg-slate-100 text-slate-800 border-slate-300/80'
                    : 'text-gray-800 hover:bg-sky-50 hover:text-sky-900'
                }`}
              >
                <span
                  className={`inline-flex items-center gap-1.5 ${
                    isFound && meta
                      ? meta.underlineStyle
                      : isNeutralSelected
                      ? ''
                      : 'underline decoration-dashed decoration-slate-500 underline-offset-4'
                  }`}
                >
                  {isFound && token.category && (
                    <CategoryIcon
                      category={token.category}
                      className="w-3.5 h-3.5 shrink-0 opacity-85"
                    />
                  )}
                  <span>{token.text}</span>
                </span>
                {isFound && token.tagLabel && meta && (
                  <span
                    className={`mt-1 inline-flex items-center px-2 py-0.5 rounded-full border text-[11px] font-semibold leading-tight ${meta.badgeStyle}`}
                  >
                    {token.tagLabel}
                  </span>
                )}
              </button>
            );
          })}
        </div>
      </div>

      {/* Single-tap Coaching Feedback (plain container; screen-reader announcements go solely through announcePolite) */}
      {state.lastFeedback && (
        <div
          className={`rounded-2xl border p-4 text-sm leading-relaxed animate-fade-in motion-reduce:animate-none ${
            state.lastFeedback.isDemand && state.lastFeedback.category
              ? `${CATEGORY_METADATA[state.lastFeedback.category].badgeStyle}`
              : 'bg-slate-50 border-slate-200 text-slate-700'
          }`}
        >
          {state.lastFeedback.isDemand && state.lastFeedback.category ? (
            <div className="space-y-1">
              <p className="font-bold flex items-center gap-1.5 text-gray-900">
                <CategoryIcon
                  category={state.lastFeedback.category}
                  className="w-4 h-4 shrink-0"
                />
                <span>
                  {state.lastFeedback.tagLabel} •{' '}
                  {CATEGORY_METADATA[state.lastFeedback.category].name}
                </span>
              </p>
              <p className="text-gray-800">{state.lastFeedback.message}</p>
            </div>
          ) : (
            <div className="space-y-1">
              <p className="font-semibold text-slate-900">
                Good eye - that part is neutral context.
              </p>
              <p>{state.lastFeedback.message}</p>
            </div>
          )}
        </div>
      )}

      {/* Full Breakdown & Lower-Pressure Swap (shown once complete or revealed) */}
      {vm.isPromptComplete && (
        <div className="space-y-4 animate-fade-in motion-reduce:animate-none">
          <ul className="space-y-2 text-sm text-gray-700">
            {vm.demandTokens.map((token) => {
              const meta = token.category
                ? CATEGORY_METADATA[token.category]
                : CATEGORY_METADATA.imperative;
              return (
                <li
                  key={token.id}
                  className="flex items-start gap-2.5 rounded-xl bg-gray-50 border border-gray-200/80 p-3"
                >
                  <span
                    className={`mt-0.5 inline-flex items-center justify-center w-6 h-6 rounded-full border shrink-0 ${meta.badgeStyle}`}
                  >
                    <CategoryIcon category={token.category ?? 'imperative'} className="w-3.5 h-3.5" />
                  </span>
                  <div className="space-y-0.5 min-w-0">
                    <p className="font-semibold text-gray-900">
                      {token.tagLabel}{' '}
                      <span className="font-normal text-text-muted">
                        (&ldquo;{token.text}&rdquo;)
                      </span>
                    </p>
                    <p className="text-gray-700 leading-relaxed">{token.coachingNote}</p>
                  </div>
                </li>
              );
            })}
          </ul>

          <div className="rounded-2xl bg-emerald-50/70 border border-emerald-200 p-5 space-y-3">
            <StatusLabel
              tone="positive"
              as="span"
              className="block text-xs font-bold uppercase tracking-wider"
            >
              Lower-pressure swap
            </StatusLabel>
            <p className="text-base sm:text-lg font-semibold text-gray-900">
              &ldquo;{currentPrompt.swapText}&rdquo;
            </p>
            <StatusLabel tone="muted" as="p" className="text-sm leading-relaxed">
              {currentPrompt.whyItWorks}
            </StatusLabel>
            <div className="pt-1">
              <button
                type="button"
                onClick={handleOpenInTranslator}
                className="inline-flex items-center min-h-[32px] text-sm font-semibold text-link hover:text-action-primary-hover underline underline-offset-4 rounded-sm cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-offset-2 focus-visible:ring-action-primary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-transparent"
              >
                Open in Translator →
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Action & Navigation Controls */}
      <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-gray-100">
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={handlePrev}
            className="min-h-[36px] px-4 py-1.5 rounded-full text-sm font-semibold bg-gray-100 text-gray-800 border border-gray-200 hover:bg-gray-200 transition-colors motion-reduce:transition-none cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-offset-2 focus-visible:ring-action-primary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-transparent"
          >
            Previous
          </button>
          <button
            type="button"
            onClick={handleNext}
            className="min-h-[36px] px-4 py-1.5 rounded-full text-sm font-semibold bg-gray-100 text-gray-800 border border-gray-200 hover:bg-gray-200 transition-colors motion-reduce:transition-none cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-offset-2 focus-visible:ring-action-primary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-transparent"
          >
            Next
          </button>
        </div>

        {!vm.isPromptComplete ? (
          <button
            type="button"
            onClick={handleRevealAll}
            className="min-h-[36px] px-4 py-1.5 rounded-full text-sm font-semibold bg-sky-50 text-sky-800 border border-sky-200 hover:bg-sky-100 transition-colors motion-reduce:transition-none cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-offset-2 focus-visible:ring-action-primary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-transparent"
          >
            Reveal all
          </button>
        ) : (
          <span className="text-xs font-semibold text-status-positive">
            All signals found ({vm.completedPromptCount}/{vm.totalPromptCount} prompts done)
          </span>
        )}
      </div>

      {/* Completion Banner */}
      {vm.isAllPromptsComplete && (
        <div className="rounded-2xl bg-sky-50 border border-sky-200 p-4 flex flex-wrap items-center justify-between gap-3 animate-fade-in motion-reduce:animate-none">
          <p className="text-sm font-semibold text-gray-900">
            You spotted hidden demands across all 6 patterns.
          </p>
          <button
            type="button"
            onClick={handleReset}
            className="min-h-[32px] px-3.5 py-1.5 rounded-full text-xs font-semibold bg-white text-sky-800 border border-sky-200 hover:bg-sky-100 transition-colors motion-reduce:transition-none cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-offset-2 focus-visible:ring-action-primary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-transparent"
          >
            Start over
          </button>
        </div>
      )}

      {/* Progressive-Disclosure Answer Key Drawer */}
      <div className="border-t border-gray-200 pt-5">
        <details className="group">
          <summary className="flex items-center justify-between gap-3 cursor-pointer list-none py-1.5 px-1 rounded-lg hover:bg-gray-50 transition-colors motion-reduce:transition-none focus:outline-none focus-visible:ring-2 focus-visible:ring-offset-2 focus-visible:ring-action-primary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-transparent [&::-webkit-details-marker]:hidden">
            <span className="text-sm font-semibold text-gray-800">
              View full answer key and swaps for all 6 prompts
            </span>
            <ChevronDownIcon
              className="w-4 h-4 text-text-muted shrink-0 transition-transform duration-200 motion-reduce:transition-none group-open:rotate-180"
              aria-hidden="true"
            />
          </summary>

          <div className="mt-4 pt-2 space-y-5">
            {HIDDEN_DEMAND_PROMPTS.map((prompt, index) => {
              const demandTokens = prompt.tokens.filter((token) => token.isDemand);
              return (
                <div
                  key={prompt.id}
                  className="rounded-2xl bg-gray-50/70 border border-gray-200 p-4 sm:p-5 space-y-3"
                >
                  <div className="space-y-1">
                    <h3 className="text-xs font-bold uppercase tracking-wider text-text-muted">
                      Prompt {index + 1}: {prompt.contextLabel}
                    </h3>
                    <p className="text-sm sm:text-base font-semibold text-gray-900 leading-snug">
                      &ldquo;{prompt.fullSentence}&rdquo;
                    </p>
                  </div>

                  <ul className="space-y-2 text-xs sm:text-sm text-gray-700">
                    {demandTokens.map((token) => (
                      <li
                        key={token.id}
                        className="rounded-xl bg-white border border-gray-200/80 p-3 space-y-0.5"
                      >
                        <p className="font-semibold text-gray-900">
                          {token.tagLabel}{' '}
                          <span className="font-normal text-text-muted">
                            (&ldquo;{token.text}&rdquo;)
                          </span>
                        </p>
                        <p className="text-gray-700 leading-relaxed">{token.coachingNote}</p>
                      </li>
                    ))}
                  </ul>

                  <div className="rounded-xl bg-emerald-50/70 border border-emerald-200 p-3.5 space-y-1.5">
                    <StatusLabel
                      tone="positive"
                      as="span"
                      className="block text-xs font-bold uppercase tracking-wider"
                    >
                      Lower-pressure swap
                    </StatusLabel>
                    <p className="text-sm font-semibold text-gray-900 leading-snug">
                      &ldquo;{prompt.swapText}&rdquo;
                    </p>
                    <StatusLabel tone="muted" as="p" className="text-xs sm:text-sm leading-relaxed">
                      {prompt.whyItWorks}
                    </StatusLabel>
                  </div>
                </div>
              );
            })}
          </div>
        </details>
      </div>
    </section>
  );
};
