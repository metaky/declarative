import React, { useEffect, useRef } from 'react';
import { AppLink } from './AppLink';
import { CloseIcon, InfoCircleIcon } from './icons/Icons';
import { trackEvent } from '../services/analytics';

interface OnboardingProps {
  onComplete: () => void;
}

export const Onboarding: React.FC<OnboardingProps> = ({ onComplete }) => {
  const sectionRef = useRef<HTMLElement | null>(null);
  const hasTrackedViewRef = useRef(false);

  useEffect(() => {
    if (hasTrackedViewRef.current) return;

    const recordHintView = () => {
      if (hasTrackedViewRef.current) return;
      hasTrackedViewRef.current = true;
      trackEvent('welcome_hint_viewed');
    };

    const sectionElement = sectionRef.current;
    if (!sectionElement) return;

    if (typeof IntersectionObserver === 'undefined') {
      recordHintView();
      return;
    }

    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting && entry.intersectionRatio >= 0.5)) {
          recordHintView();
          observer.disconnect();
        }
      },
      { threshold: 0.5 }
    );

    observer.observe(sectionElement);
    return () => observer.disconnect();
  }, []);

  const handleDismiss = () => {
    trackEvent('welcome_hint_dismissed');
    onComplete();
  };

  const handleLearnMore = () => {
    trackEvent('welcome_hint_learn_more_clicked');
    onComplete();
  };

  return (
    <section
      ref={sectionRef}
      aria-label="Welcome"
      className="w-full bg-sky-50 border border-sky-200 rounded-xl px-4 py-3 flex items-start sm:items-center justify-between gap-3 animate-fade-in"
    >
      <div className="flex items-start sm:items-center gap-3 min-w-0">
        <span
          aria-hidden="true"
          className="mt-0.5 sm:mt-0 w-7 h-7 rounded-full bg-sky-100 text-sky-600 flex items-center justify-center shrink-0"
        >
          <InfoCircleIcon className="w-4 h-4" />
        </span>
        <p className="text-sm text-slate-700 leading-snug">
          New to Declarative? Type a demand below for gentle alternatives, pick a tone, or explore the Learning Hub.{' '}
          <AppLink
            href="/learn"
            onClick={handleLearnMore}
            className="text-sky-700 hover:text-sky-800 font-medium hover:underline underline-offset-2 whitespace-nowrap rounded-sm focus:outline-none focus-visible:ring-2 focus-visible:ring-sky-500 focus-visible:ring-offset-2 focus-visible:ring-offset-sky-50"
          >
            Learn more
          </AppLink>
        </p>
      </div>
      <button
        type="button"
        onClick={handleDismiss}
        aria-label="Dismiss welcome hint"
        className="text-slate-400 hover:text-slate-600 hover:bg-sky-100/70 p-1.5 rounded-full transition-colors shrink-0 cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-sky-500 focus-visible:ring-offset-2 focus-visible:ring-offset-sky-50"
      >
        <CloseIcon className="w-4 h-4" aria-hidden="true" />
      </button>
    </section>
  );
};
