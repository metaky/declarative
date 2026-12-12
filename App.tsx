import React, { useState, useEffect, useRef, useCallback } from 'react';
import { RouterContext, useRouter } from './hooks/useRouter';
import { useSEO } from './hooks/useSEO';
import { Header } from './components/Header';
import { RouteAnnouncer } from './components/RouteAnnouncer';
import { DonationBanner } from './components/DonationBanner';
import { Translator } from './components/Translator';
import { LearningHub } from './components/LearningHub';
import { OtherTools } from './components/OtherTools';
import { Footer } from './components/Footer';
import { Onboarding } from './components/Onboarding';
import { PrivacyPolicy } from './components/PrivacyPolicy';
import { TermsOfService } from './components/TermsOfService';
import { CoffeePage } from './components/CoffeePage';
import { NotFound } from './components/NotFound';
import {
  clearHistoryEntries,
  loadHistoryEntries,
  saveHistoryEntries,
  upsertHistoryEntry,
} from './services/historyStorage';
import { shouldShowDonationBanner } from './services/supporterCardStorage';
import type { HistoryEntryInput, HistoryItem } from './types';

export interface AppProps {
  initialPath?: string;
}

const App: React.FC<AppProps> = ({ initialPath }) => {
  const router = useRouter({ initialPath });
  const { currentRoute, hash, navigationCount } = router;
  const mainRef = useRef<HTMLElement>(null);

  // Deterministic SSR defaults; load browser-only state after mount to prevent hydration mismatches.
  const [history, setHistory] = useState<HistoryItem[]>([]);
  const hasLoadedHistoryRef = useRef(false);

  const [showOnboarding, setShowOnboarding] = useState(false);
  const [hasCheckedOnboarding, setHasCheckedOnboarding] = useState(false);
  const [isOnboardingDismissing, setIsOnboardingDismissing] = useState(false);
  const [isDonationReady, setIsDonationReady] = useState(false);
  const [isDonationExpanded, setIsDonationExpanded] = useState(false);
  const onboardingTimersRef = useRef<number[]>([]);

  const clearOnboardingTimers = useCallback(() => {
    onboardingTimersRef.current.forEach((timerId) => window.clearTimeout(timerId));
    onboardingTimersRef.current = [];
  }, []);

  useEffect(() => clearOnboardingTimers, [clearOnboardingTimers]);

  // Sync document head metadata and subsequent SPA pageviews
  useSEO({ currentRoute });

  // Coordinate keyboard focus and hash-anchor scrolling on route and hash transitions
  useEffect(() => {
    if (typeof window === 'undefined') return;

    const prefersReducedMotion =
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    if (hash && !hash.startsWith('#/')) {
      const targetId = hash.slice(1);
      const hashTarget = targetId ? document.getElementById(targetId) : null;
      if (hashTarget) {
        const frameId = window.requestAnimationFrame(() => {
          hashTarget.scrollIntoView?.({
            behavior: prefersReducedMotion ? 'auto' : 'smooth',
            block: 'start',
          });
          hashTarget.focus({ preventScroll: true });

          if (navigationCount > 0 && document.activeElement !== hashTarget) {
            mainRef.current?.focus({ preventScroll: true });
          }
        });
        return () => window.cancelAnimationFrame(frameId);
      }
    }

    if (navigationCount > 0) {
      mainRef.current?.focus({ preventScroll: true });
    }
  }, [currentRoute, hash, navigationCount]);

  useEffect(() => {
    setHistory(loadHistoryEntries());
    hasLoadedHistoryRef.current = true;
  }, []);

  useEffect(() => {
    if (!hasLoadedHistoryRef.current) return;
    saveHistoryEntries(history);
  }, [history]);

  useEffect(() => {
    clearOnboardingTimers();
    setIsOnboardingDismissing(false);

    if (currentRoute !== 'translator') {
      setShowOnboarding(false);
      setIsDonationReady(false);
      setIsDonationExpanded(false);
      setHasCheckedOnboarding(true);
      return;
    }

    try {
      const needsOnboarding = localStorage.getItem('onboardingComplete') !== 'true';
      const canShowDonation = !needsOnboarding && shouldShowDonationBanner();
      setShowOnboarding(needsOnboarding);
      setIsDonationReady(canShowDonation);
      setIsDonationExpanded(canShowDonation);
    } catch {
      console.warn('Could not access localStorage. Onboarding will be skipped.');
      const canShowDonation = shouldShowDonationBanner();
      setShowOnboarding(false);
      setIsDonationReady(canShowDonation);
      setIsDonationExpanded(canShowDonation);
    } finally {
      setHasCheckedOnboarding(true);
    }
  }, [clearOnboardingTimers, currentRoute]);

  const completeOnboardingWithHandoff = useCallback(
    (donationDelayMs: number) => {
      if (!showOnboarding || isOnboardingDismissing) return;

      try {
        localStorage.setItem('onboardingComplete', 'true');
      } catch {
        // Ignore storage errors
      }

      clearOnboardingTimers();
      setIsOnboardingDismissing(true);

      const collapseTimer = window.setTimeout(() => {
        setShowOnboarding(false);
        setIsOnboardingDismissing(false);
      }, 250);

      const revealTimer = window.setTimeout(() => {
        if (!shouldShowDonationBanner()) return;
        setIsDonationReady(true);
        window.requestAnimationFrame(() => {
          window.requestAnimationFrame(() => {
            setIsDonationExpanded(true);
          });
        });
      }, donationDelayMs);

      onboardingTimersRef.current.push(collapseTimer, revealTimer);
    },
    [clearOnboardingTimers, isOnboardingDismissing, showOnboarding]
  );

  const handleOnboardingDismiss = useCallback(() => {
    completeOnboardingWithHandoff(300);
  }, [completeOnboardingWithHandoff]);

  const handleTranslationSubmit = useCallback(() => {
    completeOnboardingWithHandoff(1400);
  }, [completeOnboardingWithHandoff]);

  const handleHistorySave = (entry: HistoryEntryInput) => {
    setHistory((prevHistory) => upsertHistoryEntry(prevHistory, entry));
  };

  const handleClearHistory = () => {
    setHistory([]);
    clearHistoryEntries();
  };

  return (
    <RouterContext.Provider value={router}>
      <div className="min-h-screen bg-transparent font-sans text-gray-800 flex flex-col relative">
        <RouteAnnouncer currentRoute={currentRoute} navigationCount={navigationCount} />
        <Header />
        <main
          id="main-content"
          ref={mainRef}
          tabIndex={-1}
          className="flex-grow container mx-auto p-4 md:p-8 lg:p-10 w-full max-w-4xl focus:outline-none"
        >
          {currentRoute === 'translator' && (
            <div className="space-y-5 md:space-y-7">
              <Translator
                history={history}
                onHistorySave={handleHistorySave}
                onClearHistory={handleClearHistory}
                onTranslationSubmit={handleTranslationSubmit}
              />
              {hasCheckedOnboarding && showOnboarding && (
                <div
                  className={`grid transition-[grid-template-rows,opacity] duration-250 ease-out motion-reduce:transition-none ${
                    isOnboardingDismissing
                      ? 'grid-rows-[0fr] opacity-0 pointer-events-none'
                      : 'grid-rows-[1fr] opacity-100'
                  }`}
                >
                  <div className="overflow-hidden min-h-0">
                    <Onboarding onComplete={handleOnboardingDismiss} />
                  </div>
                </div>
              )}
              {hasCheckedOnboarding && !showOnboarding && isDonationReady && (
                <div
                  className={`grid transition-[grid-template-rows,opacity] duration-350 ease-out motion-reduce:transition-none ${
                    isDonationExpanded
                      ? 'grid-rows-[1fr] opacity-100'
                      : 'grid-rows-[0fr] opacity-0'
                  }`}
                >
                  <div className="overflow-hidden min-h-0">
                    <DonationBanner />
                  </div>
                </div>
              )}
            </div>
          )}
          {currentRoute === 'learn' && <LearningHub />}
          {currentRoute === 'other-tools' && <OtherTools />}
          {currentRoute === 'support' && <CoffeePage />}
          {currentRoute === 'privacy' && <PrivacyPolicy />}
          {currentRoute === 'terms' && <TermsOfService />}
          {currentRoute === 'not-found' && <NotFound />}
        </main>
        <Footer />
      </div>
    </RouterContext.Provider>
  );
};

export default App;
