import React from 'react';

export const NEW_TAB_ANNOUNCEMENT = '(opens in a new tab)';

const NEW_TAB_HINT_PATTERN = /\bnew\s+(tab|window)\b/i;

export function isPlainPrimaryClick(
  event: Pick<
    React.MouseEvent<HTMLAnchorElement>,
    'button' | 'metaKey' | 'ctrlKey' | 'shiftKey' | 'altKey'
  >
): boolean {
  return (
    event.button === 0 &&
    !event.metaKey &&
    !event.ctrlKey &&
    !event.shiftKey &&
    !event.altKey
  );
}

export function ensureNewTabRel(target?: string, rel?: string): string | undefined {
  if (target !== '_blank') {
    return rel;
  }

  const tokens = (rel ?? '').split(/\s+/).filter(Boolean);
  const seen = new Set(tokens.map((token) => token.toLowerCase()));

  if (!seen.has('noopener')) {
    tokens.push('noopener');
    seen.add('noopener');
  }
  if (!seen.has('noreferrer')) {
    tokens.push('noreferrer');
    seen.add('noreferrer');
  }

  return tokens.join(' ');
}

function extractTextContent(node: React.ReactNode): string {
  if (node == null || typeof node === 'boolean') {
    return '';
  }
  if (typeof node === 'string' || typeof node === 'number') {
    return String(node);
  }
  if (Array.isArray(node)) {
    return node.map(extractTextContent).join(' ');
  }
  if (React.isValidElement<{ children?: React.ReactNode }>(node)) {
    return extractTextContent(node.props.children);
  }
  return '';
}

export function hasNewTabHint(children: React.ReactNode, ariaLabel?: string): boolean {
  if (ariaLabel && NEW_TAB_HINT_PATTERN.test(ariaLabel)) {
    return true;
  }
  const text = extractTextContent(children);
  return NEW_TAB_HINT_PATTERN.test(text);
}

export interface ResolveNewTabOptions {
  target?: string;
  rel?: string;
  children: React.ReactNode;
  ariaLabel?: string;
  announceNewTab?: boolean;
}

export interface ResolvedNewTabProps {
  rel?: string;
  ariaLabel?: string;
  shouldRenderSrOnlyHint: boolean;
}

export function resolveNewTabProps({
  target,
  rel,
  children,
  ariaLabel,
  announceNewTab = true,
}: ResolveNewTabOptions): ResolvedNewTabProps {
  const resolvedRel = ensureNewTabRel(target, rel);

  if (target !== '_blank' || announceNewTab === false) {
    return {
      rel: resolvedRel,
      ariaLabel,
      shouldRenderSrOnlyHint: false,
    };
  }

  if (ariaLabel !== undefined) {
    const alreadyAnnounced = NEW_TAB_HINT_PATTERN.test(ariaLabel);
    return {
      rel: resolvedRel,
      ariaLabel: alreadyAnnounced ? ariaLabel : `${ariaLabel} ${NEW_TAB_ANNOUNCEMENT}`.trim(),
      shouldRenderSrOnlyHint: false,
    };
  }

  const alreadyAnnounced = hasNewTabHint(children);
  return {
    rel: resolvedRel,
    ariaLabel,
    shouldRenderSrOnlyHint: !alreadyAnnounced,
  };
}
