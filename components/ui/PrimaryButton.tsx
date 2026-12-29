import React from 'react';
import { AppLink, AppLinkProps } from '../AppLink';
import { NEW_TAB_ANNOUNCEMENT, resolveNewTabProps } from './linkUtils';

export const PRIMARY_BUTTON_BASE_CLASS =
  'inline-flex items-center justify-center bg-action-primary text-white border border-transparent font-bold hover:bg-action-primary-hover transition-all duration-300 focus:outline-none focus-visible:ring-2 focus-visible:ring-offset-2 focus-visible:ring-action-primary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-transparent';

export const PRIMARY_BUTTON_DISABLED_CLASS =
  'disabled:bg-gray-300 disabled:hover:bg-gray-300 disabled:text-gray-500 disabled:cursor-not-allowed';

export const PRIMARY_BUTTON_LINK_VARIANTS = {
  primary: PRIMARY_BUTTON_BASE_CLASS,
  amber:
    'inline-flex items-center justify-center bg-amber-700 text-white border border-transparent font-bold hover:bg-amber-800 transition-all duration-300 focus:outline-none focus-visible:ring-4 focus-visible:ring-offset-2 focus-visible:ring-amber-700/30 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-transparent',
  secondary:
    'inline-flex items-center justify-center bg-white text-sky-700 border border-sky-200 font-bold hover:bg-sky-50 transition-colors focus:outline-none focus-visible:ring-4 focus-visible:ring-offset-2 focus-visible:ring-sky-700/15 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-transparent',
} as const;

export type PrimaryButtonLinkVariant = keyof typeof PRIMARY_BUTTON_LINK_VARIANTS;

export type PrimaryButtonProps = React.ButtonHTMLAttributes<HTMLButtonElement>;

/**
 * Shared primary CTA button with WCAG 2.2 AA contrast (5.86:1 default, 7.51:1 hover),
 * visible focus-visible ring, and transparent 1px border for Windows Forced Colors mode.
 */
export const PrimaryButton = React.forwardRef<HTMLButtonElement, PrimaryButtonProps>(
  ({ className = '', type = 'button', ...rest }, ref) => {
    return (
      <button
        ref={ref}
        type={type}
        className={`${PRIMARY_BUTTON_BASE_CLASS} ${PRIMARY_BUTTON_DISABLED_CLASS} ${className}`.trim()}
        {...rest}
      />
    );
  }
);

PrimaryButton.displayName = 'PrimaryButton';

export interface PrimaryButtonLinkProps extends AppLinkProps {
  /** Force external <a> rendering even for relative URLs when needed. */
  external?: boolean;
  /** Visual variant for button-styled semantic links (default: 'primary'). */
  variant?: PrimaryButtonLinkVariant;
  /** Automatically append an accessible new-tab announcement when target="_blank" (default: true). */
  announceNewTab?: boolean;
}

/**
 * Shared button-styled semantic link. Uses AppLink for internal '/' routes and <a> for external URLs,
 * and enforces rel="noopener noreferrer" plus accessible new-tab announcements when target="_blank".
 */
export const PrimaryButtonLink: React.FC<PrimaryButtonLinkProps> = ({
  href,
  external,
  variant = 'primary',
  announceNewTab = true,
  target,
  rel,
  'aria-label': ariaLabel,
  className = '',
  children,
  ...rest
}) => {
  const combinedClassName = `${PRIMARY_BUTTON_LINK_VARIANTS[variant]} ${className}`.trim();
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
