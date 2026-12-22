export const HOMEPAGE_FAQ_ITEMS = [
  {
    question: 'What is the difference between declarative and imperative language?',
    answer:
      'Imperative language tells someone what to do, which can feel like pressure. Declarative language states what you notice or think, leaving space for autonomy and problem-solving.',
  },
  {
    question: 'How does declarative language help with PDA?',
    answer:
      'For many people with Pathological Demand Avoidance (PDA), direct commands trigger a threat response. Sharing calm observations removes the demand and helps keep connection intact.',
  },
  {
    question: 'Is the Declarative Language Translator free and private?',
    answer:
      "Yes. The translator is free with no account required. Your recent translation history stays in your browser's local storage, and you can clear it anytime.",
  },
  {
    question: 'When should I use the Fewer Words toggle?',
    answer:
      'Turn on Fewer Words during high-stress moments or transitions when shorter phrases are easier to process and reduce demand-based anxiety.',
  },
];

export function buildHomepageFaqJsonLd(items = HOMEPAGE_FAQ_ITEMS) {
  return {
    '@type': 'FAQPage',
    mainEntity: items.map(({ question, answer }) => ({
      '@type': 'Question',
      name: question,
      acceptedAnswer: {
        '@type': 'Answer',
        text: answer,
      },
    })),
  };
}
