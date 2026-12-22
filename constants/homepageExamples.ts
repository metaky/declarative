export interface HomepageExample {
  readonly id: string;
  readonly before: string;
  readonly after: string;
  readonly whyItWorks: string;
}

/**
 * Curated subset of examples from constants/flipCards.json rendered in the
 * below-the-fold homepage guide. Kept separate from the full flip-card deck so
 * the remaining cards stay code-split inside the /learn chunk.
 * Sync with constants/flipCards.json is enforced by test/homepage-guide-seo.test.mjs.
 */
export const HOMEPAGE_EXAMPLES: readonly HomepageExample[] = [
  {
    id: 'shoes-by-door',
    before: 'Put your shoes on now!',
    after: 'Shoes are waiting by the door.',
    whyItWorks: "Notices what's ready instead of commanding — nothing to push against.",
  },
  {
    id: 'stop-yelling',
    before: 'Stop yelling!',
    after: 'Sounds like the volume got turned all the way up.',
    whyItWorks: "Describes what you hear; 'stop' usually raises the volume.",
  },
  {
    id: 'clean-your-room',
    before: 'Clean your room!',
    after: "The floor's getting hard to walk across.",
    whyItWorks: 'States the problem and lets them decide the fix.',
  },
  {
    id: 'eat-your-dinner',
    before: 'Eat your dinner.',
    after: "Dinner's on the table and getting cold.",
    whyItWorks: 'Shares information; hunger does the persuading.',
  },
];
