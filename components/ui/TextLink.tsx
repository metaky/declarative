import React from 'react';
import { AppLink, AppLinkProps } from '../AppLink';

export const TEXT_LINK_BASE_CLASS =
  'text-link underline hover:text-action-primary-hover transition-colors rounded-sm focus:outline-none focus-visible:ring-2 focus-visible:ring-offset-2 focus-visible:ring-action-primary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-transparent';

export interface TextLinkProps extends AppLinkProps {
  /** Force plain <a> rendering even for relative URLs when needed. */
  external?: boolean;
}

/**
 * Shared inline text link with WCAG 2.2 AA contrast (5.86:1 on white, 5.71:1 on #fcfcfd),
 * persistent underline affordance, and Forced Colors compatible focus indicator.
 */
export const TextLink: React.FC<TextLinkProps> = ({
  href,
  external,
  className = '',
  children,
  ...rest
}) => {
  const combinedClassName = `${TEXT_LINK_BASE_CLASS} ${className}`.trim();
  const isInternal = !external && href.startsWith('/') && !href.startsWith('//');

  if (isInternal) {
    return (
      <AppLink href={href} className={combinedClassName} {...rest}>
        {children}
      </AppLink>
    );
  }

  return (
    <a href={href} className={combinedClassName} {...rest}>
      {children}
    </a>
  );
};
