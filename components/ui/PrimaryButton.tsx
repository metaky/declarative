import React from 'react';
import { AppLink, AppLinkProps } from '../AppLink';

export const PRIMARY_BUTTON_BASE_CLASS =
  'inline-flex items-center justify-center bg-action-primary text-white border border-transparent font-bold hover:bg-action-primary-hover transition-all duration-300 focus:outline-none focus-visible:ring-2 focus-visible:ring-offset-2 focus-visible:ring-action-primary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-transparent';

export const PRIMARY_BUTTON_DISABLED_CLASS =
  'disabled:bg-gray-300 disabled:hover:bg-gray-300 disabled:text-gray-500 disabled:cursor-not-allowed';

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
}

/**
 * Shared primary CTA styled link. Uses AppLink for internal '/' routes and <a> for external URLs.
 */
export const PrimaryButtonLink: React.FC<PrimaryButtonLinkProps> = ({
  href,
  external,
  className = '',
  children,
  ...rest
}) => {
  const combinedClassName = `${PRIMARY_BUTTON_BASE_CLASS} ${className}`.trim();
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
