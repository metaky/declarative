import React from 'react';
import { useRouterContext } from '../hooks/useRouter';

export interface AppLinkProps extends React.AnchorHTMLAttributes<HTMLAnchorElement> {
  href: string;
}

function isPlainPrimaryClick(event: React.MouseEvent<HTMLAnchorElement>): boolean {
  return (
    event.button === 0 &&
    !event.metaKey &&
    !event.ctrlKey &&
    !event.shiftKey &&
    !event.altKey
  );
}

/**
 * Semantic anchor link that keeps standard crawler/new-tab browser behavior
 * while using instant History API navigation for primary same-origin clicks.
 */
export const AppLink: React.FC<AppLinkProps> = ({
  href,
  onClick,
  target,
  download,
  children,
  ...rest
}) => {
  const { navigate } = useRouterContext();

  const handleClick = (event: React.MouseEvent<HTMLAnchorElement>) => {
    onClick?.(event);
    if (event.defaultPrevented) return;
    if (!isPlainPrimaryClick(event)) return;
    if (target && target !== '_self') return;
    if (download !== undefined) return;
    if (href.startsWith('mailto:') || href.startsWith('tel:')) return;

    if (typeof window !== 'undefined') {
      const targetUrl = new URL(href, window.location.origin);
      if (targetUrl.origin !== window.location.origin) {
        return;
      }
    }

    event.preventDefault();
    navigate(href);
  };

  return (
    <a href={href} target={target} download={download} onClick={handleClick} {...rest}>
      {children}
    </a>
  );
};
