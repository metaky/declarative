import React, { Component, type ErrorInfo, type ReactNode } from 'react';
import { AppLink } from './AppLink';

interface RouteErrorBoundaryProps {
  children: ReactNode;
  resetKey?: string;
  fallback?: ReactNode;
  onRetry?: () => void;
}

interface RouteErrorBoundaryState {
  hasError: boolean;
  prevResetKey?: string;
  retryCount: number;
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
  declare setState: (
    updater:
      | Partial<RouteErrorBoundaryState>
      | ((prevState: RouteErrorBoundaryState) => Partial<RouteErrorBoundaryState> | null)
  ) => void;
  public state: RouteErrorBoundaryState;

  constructor(props: RouteErrorBoundaryProps) {
    super(props);
    this.state = {
      hasError: false,
      prevResetKey: props.resetKey,
      retryCount: 0,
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
        retryCount: 0,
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

      const canRetryInPlace = this.state.retryCount === 0;

      return (
        <div
          role="alert"
          className="w-full max-w-xl mx-auto my-8 bg-white p-6 md:p-8 rounded-2xl border border-gray-200 shadow-subtle text-center space-y-4"
        >
          <h1 className="text-xl md:text-2xl font-bold text-gray-900">
            Couldn&apos;t load this page
          </h1>
          <p className="text-sm md:text-base text-gray-600 leading-relaxed">
            A network interruption or app update prevented this section from loading. Trying again
            or reloading usually fixes it right away.
          </p>
          <div className="flex flex-col sm:flex-row items-center justify-center gap-3 pt-2">
            {canRetryInPlace ? (
              <button
                type="button"
                onClick={() => {
                  this.props.onRetry?.();
                  this.setState((prev) => ({
                    hasError: false,
                    retryCount: prev.retryCount + 1,
                  }));
                }}
                className="w-full sm:w-auto px-6 py-2.5 bg-sky-700 text-white font-semibold rounded-full hover:bg-sky-800 transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-offset-2 focus-visible:ring-sky-600 cursor-pointer"
              >
                Try Again
              </button>
            ) : (
              <button
                type="button"
                onClick={() => window.location.reload()}
                className="w-full sm:w-auto px-6 py-2.5 bg-sky-700 text-white font-semibold rounded-full hover:bg-sky-800 transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-offset-2 focus-visible:ring-sky-600 cursor-pointer"
              >
                Reload Page
              </button>
            )}
            <AppLink
              href="/"
              className="w-full sm:w-auto px-6 py-2.5 bg-gray-100 text-gray-800 font-semibold rounded-full hover:bg-gray-200 transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-offset-2 focus-visible:ring-sky-600"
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
