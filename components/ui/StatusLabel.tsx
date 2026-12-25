import React from 'react';

export type StatusLabelTone = 'negative' | 'positive' | 'muted';

const TONE_CLASS_MAP: Record<StatusLabelTone, string> = {
  negative: 'text-status-negative',
  positive: 'text-status-positive',
  muted: 'text-text-muted',
};

export interface StatusLabelProps extends React.HTMLAttributes<HTMLElement> {
  tone: StatusLabelTone;
  as?: 'div' | 'span' | 'p' | 'h2' | 'h3';
}

/**
 * Shared semantic status and muted text primitive backed by contrast-verified tokens:
 * - negative: --color-status-negative (#c10007, 6.42:1 on white)
 * - positive: --color-status-positive (#008236, 4.95:1 on white)
 * - muted: --color-text-muted (#4a5565, 7.56:1 on white, 7.37:1 on #fcfcfd, 6.87:1 on #f3f4f6)
 */
export const StatusLabel: React.FC<StatusLabelProps> = ({
  tone,
  as: Component = 'div',
  className = '',
  children,
  ...rest
}) => {
  return (
    <Component className={`${TONE_CLASS_MAP[tone]} ${className}`.trim()} {...rest}>
      {children}
    </Component>
  );
};
