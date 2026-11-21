import React, { useState, useEffect, useRef } from 'react';
import { RouterContext, useRouter } from './hooks/useRouter';
import { useSEO } from './hooks/useSEO';
import { Header } from './components/Header';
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
import type { HistoryEntryInput, HistoryItem } from './types';

export interface AppProps {
  initialPath?: string;
}

const App: React.FC<AppProps> = ({ initialPath }) => {
  const router = useRouter({ initialPath });
  const { currentRoute, navigate } = router;

  // Deterministic SSR defaults; load browser-only state after mount to prevent hydration mismatches.
  const [history, setHistory] = useState<HistoryItem[]>([]);
  const hasLoadedHistoryRef = useRef(false);

  const [showOnboarding, setShowOnboarding] = useState(false);
  const [hasCheckedOnboarding, setHasCheckedOnboarding] = useState(false);

  // Sync document head metadata and subsequent SPA pageviews
  useSEO({ currentRoute });

  useEffect(() => {
    setHistory(loadHistoryEntries());
    hasLoadedHistoryRef.current = true;
  }, []);

  useEffect(() => {
    if (!hasLoadedHistoryRef.current) return;
    saveHistoryEntries(history);
  }, [history]);

  useEffect(() => {
    if (currentRoute !== 'translator') {
      setShowOnboarding(false);
      setHasCheckedOnboarding(true);
      return;
    }

    try {
      setShowOnboarding(localStorage.getItem('onboardingComplete') !== 'true');
    } catch {
      console.warn('Could not access localStorage. Onboarding will be skipped.');
      setShowOnboarding(false);
    } finally {
      setHasCheckedOnboarding(true);
    }
  }, [currentRoute]);

  const handleOnboardingComplete = () => {
    try {
      localStorage.setItem('onboardingComplete', 'true');
    } catch {
      // Ignore storage errors
    }
    setShowOnboarding(false);
  };

  const handleShowPrivacyFromOnboarding = () => {
    try {
      localStorage.setItem('onboardingComplete', 'true');
    } catch {
      // Ignore storage errors
    }
    setShowOnboarding(false);
    navigate('/privacy');
  };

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
        <Header />
        <main className="flex-grow container mx-auto p-4 md:p-8 lg:p-10 w-full max-w-4xl">
          {currentRoute === 'translator' && (
            <div className="space-y-5 md:space-y-7">
              {hasCheckedOnboarding && !showOnboarding && <DonationBanner />}
              <Translator
                history={history}
                onHistorySave={handleHistorySave}
                onClearHistory={handleClearHistory}
              />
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

        {/* Onboarding Overlay - Renders only on the translator home route */}
        {currentRoute === 'translator' && showOnboarding && (
          <Onboarding
            onComplete={handleOnboardingComplete}
            onShowPrivacy={handleShowPrivacyFromOnboarding}
          />
        )}
      </div>
    </RouterContext.Provider>
  );
};

export default App;
