import React from 'react';
import ReactDOM from 'react-dom/client';
import './index.css';
import App from './App';
import { ErrorBoundary } from './components/ErrorBoundary';
import { scheduleAnalyticsInit } from './services/analytics';
import { initServiceWorker } from './services/swRegistration';

const rootElement = document.getElementById('root');
if (!rootElement) {
  throw new Error("Could not find root element to mount to");
}

const appTree = (
  <React.StrictMode>
    <ErrorBoundary>
      <App />
    </ErrorBoundary>
  </React.StrictMode>
);

const rootMarkup = rootElement.innerHTML.trim();
const isPrerendered = Boolean(rootMarkup && rootMarkup !== '<!-- SSR_OUTLET -->');

if (isPrerendered) {
  ReactDOM.hydrateRoot(rootElement, appTree);
} else {
  ReactDOM.createRoot(rootElement).render(appTree);
}

scheduleAnalyticsInit();

initServiceWorker({
  isProd: import.meta.env.PROD,
  isDev: import.meta.env.DEV,
});
