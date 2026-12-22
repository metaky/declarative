export const HOMEPAGE_FAQ_ITEMS = [
  {
    question: 'What makes a statement declarative instead of a hidden demand?',
    answer:
      'A declarative statement shares what you notice, know, or plan to do without expecting a specific response. Even gentle requests or leading questions can feel like pressure, while plain observations leave room for autonomy and problem-solving.',
  },
  {
    question: 'Can I adjust a suggestion if it feels too wordy or playful?',
    answer:
      'Yes. After getting ideas, you can refine any suggestion to be shorter, longer, warmer, more straightforward, or more playful—or switch tones and turn on Fewer Words before translating again.',
  },
  {
    question: 'Is the Declarative Language Translator free and private?',
    answer:
      "Yes, the translator is free with no account required. Statements you submit are sent to Google's Gemini API to generate suggestions, while your recent translation history stays in your browser and can be cleared anytime. We use anonymous, masked analytics that you can opt out of in the Privacy Policy.",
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
