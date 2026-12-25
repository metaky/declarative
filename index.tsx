import React from 'react';
import ReactDOM from 'react-dom/client';
import './index.css';
import App from './App';
import { ErrorBoundary } from './components/ErrorBoundary';
import {
  preloadRouteForPath,
  resolveInitialRouteId,
  type RouteComponentMap,
} from './routes/clientRoutes';
import { scheduleAnalyticsInit } from './services/analytics';
import { initServiceWorker } from './services/swRegistration';

const rootElement = document.getElementById('root');
if (!rootElement) {
  throw new Error("Could not find root element to mount to");
}

const rootMarkup = rootElement.innerHTML.trim();
const isPrerendered = Boolean(rootMarkup && rootMarkup !== '<!-- SSR_OUTLET -->');
const initialHomepageGuideHtml = isPrerendered
  ? document.getElementById('homepage-guide-slot')?.innerHTML || undefined
  : undefined;

function mountApp(routeComponents?: Partial<RouteComponentMap>) {
  const appTree = (
    <React.StrictMode>
      <ErrorBoundary>
        <App
          routeComponents={routeComponents}
          initialHomepageGuideHtml={initialHomepageGuideHtml}
        />
      </ErrorBoundary>
    </React.StrictMode>
  );

  if (isPrerendered) {
    ReactDOM.hydrateRoot(rootElement!, appTree);
  } else {
    ReactDOM.createRoot(rootElement!).render(appTree);
  }
}

const initialPathname = window.location.pathname;
const initialRouteId = resolveInitialRouteId(initialPathname);
if (initialRouteId !== 'translator') {
  void preloadRouteForPath(initialPathname).then((preloadedRoutes) => {
    if (isPrerendered && !preloadedRoutes[initialRouteId]) {
      return;
    }
    mountApp(preloadedRoutes);
  });
} else {
  mountApp();
}

scheduleAnalyticsInit();

initServiceWorker({
  isProd: import.meta.env.PROD,
  isDev: import.meta.env.DEV,
});
