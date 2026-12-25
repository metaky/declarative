import React, { useCallback, useEffect, useRef, useState } from 'react';
import { HOMEPAGE_EXAMPLES } from '../constants/homepageExamples';
import { HOMEPAGE_FAQ_ITEMS } from '../constants/homepageFaq.js';
import { NAMED_TONE_GUIDES, type ToneName } from '../constants/tones';
import { useLiveAnnouncement } from '../hooks/useLiveAnnouncement';
import { useTranslatorState } from '../hooks/useTranslatorState';
import { trackEvent } from '../services/analytics';
import {
  AlignLeftIcon,
  BalanceScaleIcon,
  CheckIcon,
  CopyIcon,
  LaughingFaceIcon,
  SpeechBubbleIcon,
  StarIcon,
} from './icons/Icons';
import { StatusLabel } from './ui/StatusLabel';
import { TextLink } from './ui/TextLink';

const TONE_GUIDE_ICONS: Record<Exclude<ToneName, 'Default'>, React.FC<{ className?: string }>> = {
  Straightforward: AlignLeftIcon,
  Humorous: LaughingFaceIcon,
  Equalizing: BalanceScaleIcon,
  'Interest Based': StarIcon,
};

function prefersReducedMotion(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches
  );
}

function scrollAndFocusElement(elementId: string, fallbackElementId?: string): void {
  if (typeof document === 'undefined') return;
  const target =
    (document.getElementById(elementId) as HTMLElement | null) ??
    (fallbackElementId ? (document.getElementById(fallbackElementId) as HTMLElement | null) : null);
  if (!target) return;

  target.scrollIntoView?.({
    behavior: prefersReducedMotion() ? 'auto' : 'smooth',
    block: 'center',
  });
  target.focus({ preventScroll: true });
}

interface ExampleCopyButtonProps {
  exampleId: string;
  text: string;
}

const ExampleCopyButton: React.FC<ExampleCopyButtonProps> = ({ exampleId, text }) => {
  const [hasCopied, setHasCopied] = useState(false);
  const copyResetTimerRef = useRef<number | null>(null);
  const { announcePolite, announceAssertive } = useLiveAnnouncement();

  useEffect(() => {
    return () => {
      if (copyResetTimerRef.current !== null) {
        window.clearTimeout(copyResetTimerRef.current);
      }
    };
  }, []);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      setHasCopied(true);
      announcePolite('Copied to clipboard.');
      trackEvent('homepage_guide_example_copy', { example_id: exampleId });
      if (copyResetTimerRef.current !== null) {
        window.clearTimeout(copyResetTimerRef.current);
      }
      copyResetTimerRef.current = window.setTimeout(() => {
        setHasCopied(false);
        copyResetTimerRef.current = null;
      }, 2000);
    } catch {
      announceAssertive('Could not copy to clipboard.');
    }
  };

  return (
    <button
      type="button"
      onClick={handleCopy}
      aria-label={hasCopied ? `Copied declarative phrase: ${text}` : `Copy declarative phrase: ${text}`}
      className={`text-xs font-medium px-2.5 py-1.5 rounded-lg border inline-flex items-center gap-1.5 transition-colors cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-offset-2 focus-visible:ring-sky-500 ${
        hasCopied
          ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
          : 'bg-white hover:bg-gray-100 text-gray-700 border-gray-200/90'
      }`}
    >
      {hasCopied ? (
        <CheckIcon className="w-3.5 h-3.5 text-emerald-600" aria-hidden="true" />
      ) : (
        <CopyIcon className="w-3.5 h-3.5 text-gray-500" aria-hidden="true" />
      )}
      <span>{hasCopied ? 'Copied' : 'Copy'}</span>
    </button>
  );
};

export const HomepageGuide: React.FC = () => {
  const { setInputValue, tone, setTone, interest, isLoading } = useTranslatorState();
  const { announcePolite } = useLiveAnnouncement();
  const pendingFocusFrameRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (pendingFocusFrameRef.current !== null && typeof window !== 'undefined') {
        window.cancelAnimationFrame(pendingFocusFrameRef.current);
      }
    };
  }, []);

  const scheduleScrollAndFocus = useCallback((elementId: string, fallbackElementId?: string) => {
    if (typeof window === 'undefined') return;
    if (pendingFocusFrameRef.current !== null) {
      window.cancelAnimationFrame(pendingFocusFrameRef.current);
      pendingFocusFrameRef.current = null;
    }

    if (typeof window.requestAnimationFrame === 'function') {
      pendingFocusFrameRef.current = window.requestAnimationFrame(() => {
        pendingFocusFrameRef.current = null;
        scrollAndFocusElement(elementId, fallbackElementId);
      });
    } else {
      scrollAndFocusElement(elementId, fallbackElementId);
    }
  }, []);

  const handleTryExample = useCallback(
    (exampleId: string, beforeText: string) => {
      setInputValue(beforeText);
      announcePolite('Loaded example into translator.');
      trackEvent('homepage_guide_example_try', { example_id: exampleId });
      scheduleScrollAndFocus('demand-statement-input');
    },
    [announcePolite, scheduleScrollAndFocus, setInputValue]
  );

  const handleSelectTone = useCallback(
    (toneName: ToneName) => {
      const previousTone = tone;
      setTone(toneName);
      announcePolite(`Selected ${toneName} tone.`);
      trackEvent('homepage_guide_tone_select', {
        tone: toneName,
        previous_tone: previousTone,
      });

      const shouldFocusInterest = toneName === 'Interest Based' && !interest.trim();
      if (shouldFocusInterest) {
        scheduleScrollAndFocus('interest-based-input', 'demand-statement-input');
      } else {
        scheduleScrollAndFocus('demand-statement-input');
      }
    },
    [announcePolite, interest, scheduleScrollAndFocus, setTone, tone]
  );

  return (
    <div className="w-full space-y-8 pt-6 md:pt-8 border-t border-gray-200/80">
      {/* Overview Section */}
      <section
        aria-labelledby="homepage-guide-overview-heading"
        className="w-full bg-white border border-indigo-100 rounded-3xl p-6 sm:p-8 shadow-subtle"
      >
        <div className="flex items-center gap-3 mb-4">
          <div className="p-2 bg-indigo-50 rounded-full text-indigo-600 shrink-0">
            <SpeechBubbleIcon className="w-5 h-5" aria-hidden="true" />
          </div>
          <h2
            id="homepage-guide-overview-heading"
            className="text-xl sm:text-2xl font-bold text-gray-900 tracking-tight"
          >
            What is declarative language?
          </h2>
        </div>
        <div className="space-y-4 text-gray-700 leading-relaxed">
          <p>
            <strong>Declarative language</strong> shares observations, facts, and thoughts without
            expecting an immediate response. Unlike <em>imperative language</em>—commands, direct
            requests, or leading questions—it invites collaboration instead of triggering pushback.
          </p>
          <p>
            For many neurodivergent people, especially those with a{' '}
            <strong>Pathological Demand Avoidance (PDA)</strong> profile, direct demands can feel
            like a threat to autonomy. Shifting to low-pressure statements supports calm connection.
          </p>
          <p className="text-sm sm:text-base text-gray-600">
            Visit the{' '}
            <TextLink href="/learn" className="font-medium">
              Practice
            </TextLink>{' '}
            page for interactive exercises and field guides, or browse{' '}
            <TextLink href="/other-tools" className="font-medium">
              Other Tools
            </TextLink>{' '}
            built for the community.
          </p>
        </div>
      </section>

      {/* Before and After Examples */}
      <section
        aria-labelledby="homepage-guide-examples-heading"
        className="w-full bg-white border border-gray-200 rounded-3xl p-6 sm:p-8 shadow-subtle"
      >
        <h2
          id="homepage-guide-examples-heading"
          className="text-xl sm:text-2xl font-bold text-gray-900 tracking-tight mb-6"
        >
          Before and after examples
        </h2>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {HOMEPAGE_EXAMPLES.map((example) => (
            <article
              key={example.id}
              className="rounded-2xl border border-gray-200 bg-gray-50/60 p-5 flex flex-col justify-between"
            >
              <div className="space-y-3">
                <div className="space-y-2.5">
                  <div>
                    <StatusLabel
                      tone="negative"
                      as="span"
                      className="block text-xs font-bold uppercase tracking-wider"
                    >
                      Imperative
                    </StatusLabel>
                    <p className="mt-1 text-sm text-gray-700 italic">&ldquo;{example.before}&rdquo;</p>
                  </div>
                  <div className="pt-2 border-t border-gray-200/80">
                    <StatusLabel
                      tone="positive"
                      as="span"
                      className="block text-xs font-bold uppercase tracking-wider"
                    >
                      Declarative
                    </StatusLabel>
                    <p className="mt-1 text-base font-semibold text-gray-900">
                      &ldquo;{example.after}&rdquo;
                    </p>
                  </div>
                </div>
                <StatusLabel tone="muted" as="p" className="text-sm leading-relaxed pt-1">
                  {example.whyItWorks}
                </StatusLabel>
              </div>
              <div className="border-t border-gray-200/80 pt-3.5 mt-4 flex items-center justify-between gap-2">
                <button
                  type="button"
                  disabled={isLoading}
                  onClick={() => handleTryExample(example.id, example.before)}
                  aria-label={`Try in Translator: ${example.before}`}
                  className="bg-sky-50 hover:bg-sky-100 text-sky-700 text-xs font-medium px-3 py-1.5 rounded-full inline-flex items-center gap-1.5 transition-colors cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed focus:outline-none focus-visible:ring-2 focus-visible:ring-offset-2 focus-visible:ring-sky-500"
                >
                  <span>Try in Translator</span>
                  <svg
                    aria-hidden="true"
                    className="w-3.5 h-3.5"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2"
                    viewBox="0 0 24 24"
                  >
                    <path
                      d="M7 17L17 7M17 7H8M17 7v9"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    />
                  </svg>
                </button>
                <ExampleCopyButton exampleId={example.id} text={example.after} />
              </div>
            </article>
          ))}
        </div>
        <p className="mt-5 text-sm sm:text-base text-gray-600">
          <TextLink href="/learn" className="font-medium">
            Build the habit with interactive exercises on the Practice page →
          </TextLink>
        </p>
      </section>

      {/* Tone Guide */}
      <section
        aria-labelledby="homepage-guide-tones-heading"
        className="w-full bg-white border border-gray-200 rounded-3xl p-6 sm:p-8 shadow-subtle"
      >
        <h2
          id="homepage-guide-tones-heading"
          className="text-xl sm:text-2xl font-bold text-gray-900 tracking-tight mb-6"
        >
          Choosing a tone
        </h2>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          {NAMED_TONE_GUIDES.map((guide) => {
            const Icon = TONE_GUIDE_ICONS[guide.name as Exclude<ToneName, 'Default'>];
            const isSelected = tone === guide.name;
            return (
              <button
                key={guide.name}
                type="button"
                disabled={isLoading}
                aria-pressed={isSelected}
                onClick={() => handleSelectTone(guide.name)}
                className={`group text-left rounded-2xl border p-5 flex flex-col justify-between transition-all cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed focus:outline-none focus-visible:ring-2 focus-visible:ring-offset-2 focus-visible:ring-sky-500 ${
                  isSelected
                    ? 'bg-sky-50/70 control-tone-selected ring-1 ring-sky-400/25 shadow-sm'
                    : 'bg-gray-50/50 border-gray-200 hover:bg-gray-50 hover:border-gray-300'
                }`}
              >
                <div>
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2.5">
                      <Icon
                        className={`w-5 h-5 shrink-0 ${guide.iconClassName}`}
                        aria-hidden="true"
                      />
                      <h3 className="text-base font-bold text-gray-900">{guide.name}</h3>
                    </div>
                    {isSelected && (
                      <span className="bg-sky-100 text-sky-700 text-[11px] font-semibold px-2.5 py-0.5 rounded-full shrink-0">
                        Selected
                      </span>
                    )}
                  </div>
                  <p className="text-sm text-gray-700 mt-2.5 leading-relaxed">{guide.description}</p>
                </div>
                {!isSelected && (
                  <div className="mt-4 flex justify-end">
                    <span className="text-xs font-medium text-gray-600 group-hover:text-sky-700 transition-colors">
                      Use tone →
                    </span>
                  </div>
                )}
              </button>
            );
          })}
        </div>
      </section>

      {/* Frequently Asked Questions */}
      <section
        aria-labelledby="homepage-guide-faq-heading"
        className="w-full bg-white border border-gray-200 rounded-3xl p-6 sm:p-8 shadow-subtle"
      >
        <h2
          id="homepage-guide-faq-heading"
          className="text-xl sm:text-2xl font-bold text-gray-900 tracking-tight mb-6"
        >
          Frequently asked questions
        </h2>
        <div className="divide-y divide-gray-200">
          {HOMEPAGE_FAQ_ITEMS.map((item) => {
            const isPrivacyFaq = item.question.toLowerCase().includes('private');
            return (
              <div key={item.question} className="py-4 first:pt-0 last:pb-0 space-y-1.5">
                <h3 className="text-base font-semibold text-gray-900">{item.question}</h3>
                <p className="text-sm sm:text-base text-gray-700 leading-relaxed">{item.answer}</p>
                {isPrivacyFaq && (
                  <p className="pt-1 text-sm text-gray-600">
                    <TextLink href="/privacy" className="font-medium">
                      Manage analytics in Privacy Policy →
                    </TextLink>
                  </p>
                )}
              </div>
            );
          })}
        </div>
      </section>
    </div>
  );
};
