import React from 'react';
import { useRouterContext } from '../hooks/useRouter';
import { preloadRouteForPath } from '../routes/clientRoutes';

export interface AppLinkProps extends React.AnchorHTMLAttributes<HTMLAnchorElement> {
  href: string;
}

export function isPlainPrimaryClick(event: React.MouseEvent): boolean {
  return (
    event.button === 0 &&
    !event.metaKey &&
    !event.ctrlKey &&
    !event.shiftKey &&
    !event.altKey
  );
}

export function resolveSameOriginPathname(
  href: string,
  options?: { target?: string | null; download?: string | boolean | null }
): string | null {
  if (!href) return null;
  if (options?.target && options.target !== '_self') return null;
  if (options?.download !== undefined && options.download !== null && options.download !== false) {
    return null;
  }
  if (href.startsWith('mailto:') || href.startsWith('tel:')) return null;
  if (typeof window === 'undefined') return null;

  try {
    const targetUrl = new URL(href, window.location.origin);
    if (targetUrl.origin !== window.location.origin) {
      return null;
    }
    return targetUrl.pathname;
  } catch {
    return null;
  }
}

/**
 * Semantic anchor link that keeps standard crawler/new-tab browser behavior
 * while using instant History API navigation for primary same-origin clicks.
 */
export const AppLink: React.FC<AppLinkProps> = ({
  href,
  onClick,
  onMouseEnter,
  onFocus,
  target,
  download,
  children,
  ...rest
}) => {
  const { navigate } = useRouterContext();

  const getSameOriginPathname = (): string | null =>
    resolveSameOriginPathname(href, { target, download });

  const maybePreloadTarget = () => {
    const pathname = getSameOriginPathname();
    if (pathname) {
      void preloadRouteForPath(pathname);
    }
  };

  const handleClick = (event: React.MouseEvent<HTMLAnchorElement>) => {
    onClick?.(event);
    if (event.defaultPrevented) return;
    if (!isPlainPrimaryClick(event)) return;
    if (!getSameOriginPathname()) return;

    event.preventDefault();
    navigate(href);
  };

  const handleMouseEnter = (event: React.MouseEvent<HTMLAnchorElement>) => {
    onMouseEnter?.(event);
    maybePreloadTarget();
  };

  const handleFocus = (event: React.FocusEvent<HTMLAnchorElement>) => {
    onFocus?.(event);
    maybePreloadTarget();
  };

  return (
    <a
      href={href}
      target={target}
      download={download}
      onClick={handleClick}
      onMouseEnter={handleMouseEnter}
      onFocus={handleFocus}
      {...rest}
    >
      {children}
    </a>
  );
};
