import React, { Component, type ErrorInfo, type ReactNode } from 'react';
import { AppLink } from './AppLink';

interface RouteErrorBoundaryProps {
  children: ReactNode;
  resetKey?: string;
  fallback?: ReactNode;
}

interface RouteErrorBoundaryState {
  hasError: boolean;
  prevResetKey?: string;
}

/**
 * Isolates lazy-chunk load failures or route render errors so navigation and
 * the rest of the app remain usable. Automatically resets when `resetKey` changes.
 */
export class RouteErrorBoundary extends Component<
  RouteErrorBoundaryProps,
  RouteErrorBoundaryState
> {
  declare readonly props: RouteErrorBoundaryProps;
  public state: RouteErrorBoundaryState;

  constructor(props: RouteErrorBoundaryProps) {
    super(props);
    this.state = {
      hasError: false,
      prevResetKey: props.resetKey,
    };
  }

  public static getDerivedStateFromError(): Partial<RouteErrorBoundaryState> {
    return { hasError: true };
  }

  public static getDerivedStateFromProps(
    nextProps: RouteErrorBoundaryProps,
    prevState: RouteErrorBoundaryState
  ): Partial<RouteErrorBoundaryState> | null {
    if (nextProps.resetKey !== prevState.prevResetKey) {
      return {
        hasError: false,
        prevResetKey: nextProps.resetKey,
      };
    }
    return null;
  }

  public componentDidCatch(error: Error, errorInfo: ErrorInfo): void {
    console.error('Route chunk or render error:', error, errorInfo);
  }

  public render() {
    if (this.state.hasError) {
      if (this.props.fallback !== undefined) {
        return this.props.fallback;
      }

      return (
        <div
          role="alert"
          className="w-full max-w-xl mx-auto my-8 bg-white p-6 md:p-8 rounded-2xl border border-gray-200 shadow-subtle text-center space-y-4"
        >
          <h1 className="text-xl md:text-2xl font-bold text-gray-900">
            Couldn&apos;t load this page
          </h1>
          <p className="text-sm md:text-base text-gray-600 leading-relaxed">
            A network interruption or app update prevented this section from loading. Reloading
            usually fixes it right away.
          </p>
          <div className="flex flex-col sm:flex-row items-center justify-center gap-3 pt-2">
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="w-full sm:w-auto px-6 py-2.5 bg-sky-600 text-white font-semibold rounded-full hover:bg-sky-700 transition-colors focus:outline-none focus:ring-2 focus:ring-offset-2 focus:ring-sky-500"
            >
              Reload Page
            </button>
            <AppLink
              href="/"
              className="w-full sm:w-auto px-6 py-2.5 bg-gray-100 text-gray-800 font-semibold rounded-full hover:bg-gray-200 transition-colors focus:outline-none focus:ring-2 focus:ring-offset-2 focus:ring-sky-500"
            >
              Back to Translator
            </AppLink>
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}
