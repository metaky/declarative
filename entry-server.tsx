import React from 'react';
import { renderToString } from 'react-dom/server';
import App from './App';
import { ErrorBoundary } from './components/ErrorBoundary';
import { HomepageGuide } from './components/HomepageGuide';
import { LearningHub } from './components/LearningHub';
import { OtherTools } from './components/OtherTools';
import { CoffeePage } from './components/CoffeePage';
import { PrivacyPolicy } from './components/PrivacyPolicy';
import { TermsOfService } from './components/TermsOfService';
import { NotFound } from './components/NotFound';
import type { RouteComponentMap } from './routes/clientRoutes';

export const SSR_ROUTE_COMPONENTS: RouteComponentMap = {
  learn: LearningHub,
  'other-tools': OtherTools,
  support: CoffeePage,
  privacy: PrivacyPolicy,
  terms: TermsOfService,
  'not-found': NotFound,
};

export function renderRoute(pathname: string): string {
  return renderToString(
    <React.StrictMode>
      <ErrorBoundary>
        <App
          initialPath={pathname}
          routeComponents={SSR_ROUTE_COMPONENTS}
          homepageGuideComponent={HomepageGuide}
        />
      </ErrorBoundary>
    </React.StrictMode>
  );
}
