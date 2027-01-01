import React, { useId, useState } from 'react';
import { FOUR_TONES_SCENARIOS, type NamedTone } from '../constants/learnContent';
import { NAMED_TONE_GUIDES } from '../constants/tones';
import { useLiveAnnouncement } from '../hooks/useLiveAnnouncement';
import { useRouterContext } from '../hooks/useRouter';
import { useTranslatorState } from '../hooks/useTranslatorState';
import { trackEvent } from '../services/analytics';
import {
  AlignLeftIcon,
  BalanceScaleIcon,
  ChevronDownIcon,
  LaughingFaceIcon,
  StarIcon,
} from './icons/Icons';

const TONE_ICONS: Record<NamedTone, React.FC<{ className?: string }>> = {
  Straightforward: AlignLeftIcon,
  Humorous: LaughingFaceIcon,
  Equalizing: BalanceScaleIcon,
  'Interest Based': StarIcon,
};

const TONE_LABEL_CLASSES: Record<NamedTone, string> = {
  Straightforward: 'text-slate-700',
  Humorous: 'text-amber-800',
  Equalizing: 'text-teal-700',
  'Interest Based': 'text-indigo-700',
};

export const FourTonesExplorer: React.FC = () => {
  const [selectedScenarioId, setSelectedScenarioId] = useState<string>(
    FOUR_TONES_SCENARIOS[0].id
  );
  const [selectedTone, setSelectedTone] = useState<NamedTone>('Equalizing');
  const [useFewerWords, setUseFewerWords] = useState(false);

  const fewerWordsLabelId = useId();
  const { announcePolite } = useLiveAnnouncement();
  const { prefillTranslator } = useTranslatorState();
  const { navigate } = useRouterContext();

  const scenario =
    FOUR_TONES_SCENARIOS.find((entry) => entry.id === selectedScenarioId) ??
    FOUR_TONES_SCENARIOS[0];
  const phrase = scenario.phrases[selectedTone];
  const displayedText = useFewerWords ? phrase.fewerWords : phrase.standard;

  const announceSelection = (
    nextScenarioId: string,
    nextTone: NamedTone,
    nextFewerWords: boolean
  ) => {
    const nextScenario =
      FOUR_TONES_SCENARIOS.find((entry) => entry.id === nextScenarioId) ??
      FOUR_TONES_SCENARIOS[0];
    const nextPhrase = nextScenario.phrases[nextTone];
    const nextText = nextFewerWords ? nextPhrase.fewerWords : nextPhrase.standard;
    announcePolite(
      `${nextScenario.label}, ${nextTone}${nextFewerWords ? ', fewer words' : ''}: ${nextText}`
    );
  };

  const handleScenarioSelect = (scenarioId: string) => {
    setSelectedScenarioId(scenarioId);
    trackEvent('learn_tone_explorer_changed', {
      scenario_id: scenarioId,
      tone: selectedTone,
      use_fewer_words: useFewerWords,
    });
    announceSelection(scenarioId, selectedTone, useFewerWords);
  };

  const handleToneSelect = (toneName: NamedTone) => {
    setSelectedTone(toneName);
    trackEvent('learn_tone_explorer_changed', {
      scenario_id: scenario.id,
      tone: toneName,
      use_fewer_words: useFewerWords,
    });
    announceSelection(scenario.id, toneName, useFewerWords);
  };

  const handleFewerWordsToggle = () => {
    const nextFewerWords = !useFewerWords;
    setUseFewerWords(nextFewerWords);
    trackEvent('learn_tone_explorer_changed', {
      scenario_id: scenario.id,
      tone: selectedTone,
      use_fewer_words: nextFewerWords,
    });
    announceSelection(scenario.id, selectedTone, nextFewerWords);
  };

  const handleTryInTranslator = () => {
    prefillTranslator({
      inputValue: scenario.imperativePrompt,
      tone: selectedTone,
      interest: selectedTone === 'Interest Based' ? scenario.sampleInterest : '',
      useFewerWords,
    });
    trackEvent('learn_open_in_translator', {
      source_module: 'four_tones_explorer',
      item_id: scenario.id,
      tone: selectedTone,
      use_fewer_words: useFewerWords,
    });
    navigate('/');
  };

  return (
    <section
      id="four-tones"
      aria-labelledby="four-tones-heading"
      tabIndex={-1}
      className="scroll-mt-32 md:scroll-mt-24 focus:outline-none w-full bg-white border border-gray-200 rounded-3xl p-6 sm:p-8 shadow-subtle space-y-6"
    >
      <div className="space-y-1.5">
        <h2
          id="four-tones-heading"
          className="text-xl sm:text-2xl font-bold text-gray-900 tracking-tight"
        >
          Same Moment, Four Tones
        </h2>
        <p className="text-sm text-gray-700 leading-relaxed">
          <span className="font-semibold text-gray-900">What you&apos;re practicing:</span>{' '}
          Choosing a tone and word count that fits the moment instead of defaulting to the same script every time.
        </p>
        <p className="text-sm sm:text-base text-gray-600 leading-relaxed">
          Compare how the exact same demand shifts across tones and word length.
        </p>
      </div>

      {/* Scenario Selector */}
      <div className="space-y-2">
        <p className="text-xs font-semibold uppercase tracking-wider text-text-muted">
          Choose an everyday moment
        </p>
        <div
          role="group"
          aria-label="Choose an everyday moment"
          className="flex flex-wrap gap-2"
        >
          {FOUR_TONES_SCENARIOS.map((entry) => {
            const isActive = entry.id === scenario.id;
            return (
              <button
                key={entry.id}
                type="button"
                aria-pressed={isActive}
                onClick={() => handleScenarioSelect(entry.id)}
                className={`min-h-[36px] px-3.5 py-1.5 rounded-full text-xs sm:text-sm font-semibold border transition-colors motion-reduce:transition-none cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-offset-2 focus-visible:ring-action-primary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-transparent ${
                  isActive
                    ? 'bg-action-primary text-white border-action-primary shadow-xs'
                    : 'bg-gray-50 text-gray-700 border-gray-200 hover:bg-sky-50 hover:border-sky-200 hover:text-sky-800'
                }`}
              >
                {entry.label}
              </button>
            );
          })}
        </div>
      </div>

      {/* Tone Tabs + Fewer Words Toggle */}
      <div className="flex flex-col gap-3">
        <div
          role="group"
          aria-label="Compare declarative tones"
          className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 w-full"
        >
          {NAMED_TONE_GUIDES.map((tone) => {
            const toneName = tone.name as NamedTone;
            const Icon = TONE_ICONS[toneName];
            const isActive = selectedTone === toneName;
            return (
              <button
                key={toneName}
                type="button"
                aria-pressed={isActive}
                onClick={() => handleToneSelect(toneName)}
                className={`min-h-[44px] flex items-center justify-center gap-2 px-3 py-2 rounded-xl border-2 text-xs sm:text-sm font-semibold whitespace-nowrap transition-all motion-reduce:transition-none cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-offset-2 focus-visible:ring-action-primary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-transparent ${
                  isActive
                    ? 'bg-sky-50/70 control-tone-selected text-gray-900 shadow-sm'
                    : 'bg-white border-gray-200 text-gray-700 hover:border-gray-300 hover:bg-gray-50'
                }`}
              >
                <Icon className={`w-4 h-4 shrink-0 ${tone.iconClassName}`} aria-hidden="true" />
                <span>{toneName}</span>
              </button>
            );
          })}
        </div>

        <div className="flex items-center justify-between sm:self-end gap-3 px-3.5 py-2 rounded-xl bg-gray-50 border border-gray-200 shrink-0">
          <span
            id={fewerWordsLabelId}
            className="text-xs sm:text-sm font-semibold text-gray-800 whitespace-nowrap"
          >
            Fewer Words
          </span>
          <button
            type="button"
            role="switch"
            aria-checked={useFewerWords}
            aria-labelledby={fewerWordsLabelId}
            onClick={handleFewerWordsToggle}
            className={`relative inline-flex h-7 w-12 items-center rounded-full border border-transparent forced-colors:border-[ButtonText] transition-colors motion-reduce:transition-none cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-action-primary focus-visible:ring-offset-2 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-transparent ${
              useFewerWords ? 'bg-action-primary' : 'control-switch-off'
            }`}
          >
            <span
              aria-hidden="true"
              className={`inline-block h-5 w-5 transform rounded-full border border-transparent bg-white forced-colors:border-[ButtonText] forced-colors:bg-[ButtonText] transition-transform duration-200 ease-in-out motion-reduce:transition-none ${
                useFewerWords ? 'translate-x-6' : 'translate-x-1'
              }`}
            />
          </button>
        </div>
      </div>

      {/* Output Panel */}
      <div className="rounded-2xl bg-gray-50 border border-gray-200 p-5 sm:p-6 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs sm:text-sm text-text-muted">
          <p>
            <span className="font-semibold">Instead of:</span>{' '}
            <span className="italic">&ldquo;{scenario.imperativePrompt}&rdquo;</span>
          </p>
          {selectedTone === 'Interest Based' && (
            <span className="inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-semibold bg-indigo-50 text-indigo-800 border border-indigo-200">
              Sample interest: {scenario.sampleInterest}
            </span>
          )}
        </div>

        <p className="text-lg sm:text-xl font-semibold text-gray-900 leading-snug">
          &ldquo;{displayedText}&rdquo;
        </p>

        <p className="text-sm text-gray-700 leading-relaxed">
          <span className="font-semibold text-gray-900">
            Why {selectedTone} helps here:
          </span>{' '}
          {phrase.whyItHelps}
        </p>

        <div className="pt-1">
          <button
            type="button"
            onClick={handleTryInTranslator}
            className="inline-flex items-center min-h-[32px] text-sm font-semibold text-link hover:text-action-primary-hover underline underline-offset-4 rounded-sm cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-offset-2 focus-visible:ring-action-primary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-transparent"
          >
            Try this tone in Translator →
          </button>
        </div>
      </div>

      {/* Progressive-Disclosure Reference Drawer */}
      <div className="border-t border-gray-200 pt-5">
        <details className="group">
          <summary className="flex items-center justify-between gap-3 cursor-pointer list-none py-1.5 px-1 rounded-lg hover:bg-gray-50 transition-colors motion-reduce:transition-none focus:outline-none focus-visible:ring-2 focus-visible:ring-offset-2 focus-visible:ring-action-primary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-transparent [&::-webkit-details-marker]:hidden">
            <span className="text-sm font-semibold text-gray-800">
              Browse all 32 tone phrases across 4 everyday moments
            </span>
            <ChevronDownIcon
              className="w-4 h-4 text-text-muted shrink-0 transition-transform duration-200 motion-reduce:transition-none group-open:rotate-180"
              aria-hidden="true"
            />
          </summary>

          <div className="mt-4 pt-2 space-y-6">
            {FOUR_TONES_SCENARIOS.map((entry) => (
              <div
                key={entry.id}
                className="space-y-3 pt-4 first:pt-0 border-t first:border-t-0 border-gray-200/80"
              >
                <div className="space-y-1">
                  <h3 className="text-xs font-bold uppercase tracking-wider text-text-muted">
                    {entry.label}
                  </h3>
                  <p className="text-xs sm:text-sm text-text-muted">
                    <span className="font-semibold text-gray-700">Instead of:</span>{' '}
                    <span className="italic">&ldquo;{entry.imperativePrompt}&rdquo;</span>
                  </p>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                  {NAMED_TONE_GUIDES.map((tone) => {
                    const toneName = tone.name as NamedTone;
                    const tonePhrase = entry.phrases[toneName];
                    return (
                      <div
                        key={toneName}
                        className="bg-white border border-gray-200 rounded-xl p-3.5 space-y-1.5"
                      >
                        <p className={`text-xs font-semibold ${TONE_LABEL_CLASSES[toneName]}`}>
                          {toneName}
                        </p>
                        <p className="text-sm font-medium text-gray-900 leading-snug">
                          &ldquo;{tonePhrase.standard}&rdquo;
                        </p>
                        <p className="text-xs text-text-muted leading-relaxed">
                          <span className="font-semibold text-gray-700">Fewer words:</span>{' '}
                          &ldquo;{tonePhrase.fewerWords}&rdquo;
                        </p>
                        <p className="text-xs text-gray-600 leading-relaxed">
                          <span className="font-semibold text-gray-700">Why it helps:</span>{' '}
                          {tonePhrase.whyItHelps}
                        </p>
                      </div>
                    );
                  })}
                </div>
              </div>
            ))}
          </div>
        </details>
      </div>
    </section>
  );
};
