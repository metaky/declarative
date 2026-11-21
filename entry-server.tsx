import React from 'react';
import { renderToString } from 'react-dom/server';
import App from './App';
import { ErrorBoundary } from './components/ErrorBoundary';

export function renderRoute(pathname: string): string {
  return renderToString(
    <React.StrictMode>
      <ErrorBoundary>
        <App initialPath={pathname} />
      </ErrorBoundary>
    </React.StrictMode>
  );
}
