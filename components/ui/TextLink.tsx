import React from 'react';
import { AppLink, AppLinkProps } from '../AppLink';
import { NEW_TAB_ANNOUNCEMENT, resolveNewTabProps } from './linkUtils';

export const TEXT_LINK_INHERIT_BASE_CLASS =
  'underline transition-colors rounded-sm focus:outline-none focus-visible:ring-2 focus-visible:ring-offset-2 focus-visible:ring-action-primary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-transparent';

export const TEXT_LINK_BASE_CLASS =
  'text-link underline hover:text-action-primary-hover transition-colors rounded-sm focus:outline-none focus-visible:ring-2 focus-visible:ring-offset-2 focus-visible:ring-action-primary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-transparent';

export type TextLinkTone = 'default' | 'inherit';

export interface TextLinkProps extends AppLinkProps {
  /** Force plain <a> rendering even for relative URLs when needed. */
  external?: boolean;
  /** Color tone: 'default' applies semantic text-link colors; 'inherit' preserves surrounding text color. */
  tone?: TextLinkTone;
  /** Automatically append an accessible new-tab announcement when target="_blank" (default: true). */
  announceNewTab?: boolean;
}

/**
 * Shared inline text link with WCAG 2.2 AA contrast (5.86:1 on white, 5.71:1 on #fcfcfd),
 * persistent underline affordance, Forced Colors compatible focus indicator, and automatic
 * new-tab safety/announcements when target="_blank".
 */
export const TextLink: React.FC<TextLinkProps> = ({
  href,
  external,
  tone = 'default',
  announceNewTab = true,
  target,
  rel,
  'aria-label': ariaLabel,
  className = '',
  children,
  ...rest
}) => {
  const baseClass = tone === 'inherit' ? TEXT_LINK_INHERIT_BASE_CLASS : TEXT_LINK_BASE_CLASS;
  const combinedClassName = `${baseClass} ${className}`.trim();
  const isInternal = !external && href.startsWith('/') && !href.startsWith('//');

  const {
    rel: resolvedRel,
    ariaLabel: resolvedAriaLabel,
    shouldRenderSrOnlyHint,
  } = resolveNewTabProps({
    target,
    rel,
    children,
    ariaLabel,
    announceNewTab,
  });

  const content = (
    <>
      {children}
      {shouldRenderSrOnlyHint && (
        <span className="sr-only"> {NEW_TAB_ANNOUNCEMENT}</span>
      )}
    </>
  );

  if (isInternal) {
    return (
      <AppLink
        href={href}
        target={target}
        rel={resolvedRel}
        aria-label={resolvedAriaLabel}
        className={combinedClassName}
        {...rest}
      >
        {content}
      </AppLink>
    );
  }

  return (
    <a
      href={href}
      target={target}
      rel={resolvedRel}
      aria-label={resolvedAriaLabel}
      className={combinedClassName}
      {...rest}
    >
      {content}
    </a>
  );
};
