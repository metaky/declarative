import React, { Suspense, useState, useEffect, useRef, useCallback } from 'react';
import { RouterContext, useRouter } from './hooks/useRouter';
import { useSEO } from './hooks/useSEO';
import { TranslatorStateProvider } from './hooks/useTranslatorState';
import { Header } from './components/Header';
import { LiveAnnouncerProvider } from './components/LiveAnnouncer';
import { RouteAnnouncer } from './components/RouteAnnouncer';
import { DonationBanner } from './components/DonationBanner';
import { Translator } from './components/Translator';
import { isPlainPrimaryClick, resolveSameOriginPathname } from './components/AppLink';
import { Footer } from './components/Footer';
import { Onboarding } from './components/Onboarding';
import { RouteErrorBoundary } from './components/RouteErrorBoundary';
import {
  getClientRouteComponent,
  getHomepageGuideComponent,
  preloadRouteForPath,
  type RouteComponentMap,
} from './routes/clientRoutes';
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
  routeComponents?: Partial<RouteComponentMap>;
  homepageGuideComponent?: React.ComponentType;
  initialHomepageGuideHtml?: string;
}

function getDelegatedInternalAnchor(
  target: EventTarget | null
): { href: string; pathname: string } | null {
  if (!(target instanceof Element)) return null;
  const anchor = target.closest('a[href]');
  if (!(anchor instanceof HTMLAnchorElement)) return null;

  const href = anchor.getAttribute('href') || '';
  const pathname = resolveSameOriginPathname(href, {
    target: anchor.getAttribute('target'),
    download: anchor.hasAttribute('download'),
  });
  if (!pathname) return null;

  return { href, pathname };
}

const RouteLoadingFallback: React.FC = () => (
  <div
    role="status"
    aria-live="polite"
    aria-busy="true"
    className="flex flex-col items-center justify-center py-16 text-gray-600 space-y-3"
  >
    <svg
      className="animate-spin motion-reduce:animate-none h-7 w-7 text-sky-700"
      xmlns="http://www.w3.org/2000/svg"
      fill="none"
      viewBox="0 0 24 24"
      aria-hidden="true"
    >
      <circle
        className="opacity-25"
        cx="12"
        cy="12"
        r="10"
        stroke="currentColor"
        strokeWidth="4"
      />
      <path
        className="opacity-75"
        fill="currentColor"
        d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z"
      />
    </svg>
    <span className="text-sm font-medium">Loading page...</span>
  </div>
);

const App: React.FC<AppProps> = ({
  initialPath,
  routeComponents,
  homepageGuideComponent,
  initialHomepageGuideHtml,
}) => {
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
      if (targetId) {
        let frameId: number | null = null;
        let observer: MutationObserver | null = null;
        let timeoutId: number | null = null;

        const focusAndScrollToHashTarget = (hashTarget: HTMLElement) => {
          frameId = window.requestAnimationFrame(() => {
            hashTarget.scrollIntoView?.({
              behavior: prefersReducedMotion ? 'auto' : 'smooth',
              block: 'start',
            });
            hashTarget.focus({ preventScroll: true });

            if (navigationCount > 0 && document.activeElement !== hashTarget) {
              mainRef.current?.focus({ preventScroll: true });
            }
          });
        };

        const immediateTarget = document.getElementById(targetId);
        if (immediateTarget) {
          focusAndScrollToHashTarget(immediateTarget);
          return () => {
            if (frameId !== null) window.cancelAnimationFrame(frameId);
          };
        }

        if (navigationCount > 0) {
          mainRef.current?.focus({ preventScroll: true });
        }

        const container = mainRef.current;
        if (container && typeof MutationObserver !== 'undefined') {
          observer = new MutationObserver(() => {
            const delayedTarget = document.getElementById(targetId);
            if (delayedTarget) {
              observer?.disconnect();
              observer = null;
              if (timeoutId !== null) {
                window.clearTimeout(timeoutId);
                timeoutId = null;
              }
              focusAndScrollToHashTarget(delayedTarget);
            }
          });
          observer.observe(container, { childList: true, subtree: true });
          timeoutId = window.setTimeout(() => {
            observer?.disconnect();
            observer = null;
          }, 5000);
        }

        return () => {
          if (frameId !== null) window.cancelAnimationFrame(frameId);
          if (timeoutId !== null) window.clearTimeout(timeoutId);
          observer?.disconnect();
        };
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

  const handleHistorySave = useCallback((entry: HistoryEntryInput) => {
    setHistory((prevHistory) => upsertHistoryEntry(prevHistory, entry));
  }, []);

  const handleClearHistory = useCallback(() => {
    setHistory([]);
    clearHistoryEntries();
  }, []);

  const handleHomepageGuideClick = useCallback(
    (event: React.MouseEvent<HTMLDivElement>) => {
      if (event.defaultPrevented || !isPlainPrimaryClick(event)) return;
      const internalAnchor = getDelegatedInternalAnchor(event.target);
      if (!internalAnchor) return;

      event.preventDefault();
      router.navigate(internalAnchor.href);
    },
    [router]
  );

  const handleHomepageGuidePreload = useCallback((target: EventTarget | null) => {
    const internalAnchor = getDelegatedInternalAnchor(target);
    if (internalAnchor) {
      void preloadRouteForPath(internalAnchor.pathname);
    }
  }, []);

  const handleHomepageGuideMouseOver = useCallback(
    (event: React.MouseEvent<HTMLDivElement>) => {
      handleHomepageGuidePreload(event.target);
    },
    [handleHomepageGuidePreload]
  );

  const handleHomepageGuideFocus = useCallback(
    (event: React.FocusEvent<HTMLDivElement>) => {
      handleHomepageGuidePreload(event.target);
    },
    [handleHomepageGuidePreload]
  );

  return (
    <LiveAnnouncerProvider>
      <RouterContext.Provider value={router}>
        <TranslatorStateProvider>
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
                  <Translator
                    history={history}
                    onHistorySave={handleHistorySave}
                    onClearHistory={handleClearHistory}
                    onTranslationSubmit={handleTranslationSubmit}
                  />
                  {(() => {
                    if (homepageGuideComponent) {
                      const SsrHomepageGuide = homepageGuideComponent;
                      return (
                        <div id="homepage-guide-slot">
                          <SsrHomepageGuide />
                        </div>
                      );
                    }
                    if (initialHomepageGuideHtml) {
                      return (
                        <div
                          id="homepage-guide-slot"
                          onClick={handleHomepageGuideClick}
                          onMouseOver={handleHomepageGuideMouseOver}
                          onFocus={handleHomepageGuideFocus}
                          dangerouslySetInnerHTML={{ __html: initialHomepageGuideHtml }}
                        />
                      );
                    }
                    const LazyHomepageGuide = getHomepageGuideComponent();
                    return (
                      <div id="homepage-guide-slot">
                        <RouteErrorBoundary resetKey="homepage-guide">
                          <Suspense fallback={null}>
                            <LazyHomepageGuide />
                          </Suspense>
                        </RouteErrorBoundary>
                      </div>
                    );
                  })()}
                </div>
              )}
              {currentRoute !== 'translator' && (
                <RouteErrorBoundary resetKey={currentRoute}>
                  <Suspense fallback={<RouteLoadingFallback />}>
                    {(() => {
                      const RouteComponent =
                        routeComponents?.[currentRoute] ?? getClientRouteComponent(currentRoute);
                      return <RouteComponent />;
                    })()}
                  </Suspense>
                </RouteErrorBoundary>
              )}
            </main>
            <Footer />
          </div>
        </TranslatorStateProvider>
      </RouterContext.Provider>
    </LiveAnnouncerProvider>
  );
};

export default App;
