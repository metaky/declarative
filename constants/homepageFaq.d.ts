export interface HomepageFaqItem {
  readonly question: string;
  readonly answer: string;
}

export const HOMEPAGE_FAQ_ITEMS: readonly HomepageFaqItem[];

export function buildHomepageFaqJsonLd(
  items?: readonly HomepageFaqItem[]
): Record<string, unknown>;
