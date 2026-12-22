import React from 'react';
import { HOMEPAGE_EXAMPLES } from '../constants/homepageExamples';
import { HOMEPAGE_FAQ_ITEMS } from '../constants/homepageFaq.js';
import { NAMED_TONE_GUIDES, type ToneName } from '../constants/tones';
import {
  AlignLeftIcon,
  BalanceScaleIcon,
  LaughingFaceIcon,
  SpeechBubbleIcon,
  StarIcon,
} from './icons/Icons';
import { StatusLabel } from './ui/StatusLabel';
import { TextLink } from './ui/TextLink';

const TONE_GUIDE_ICONS: Record<Exclude<ToneName, 'Default'>, React.FC<{ className?: string }>> = {
  Straightforward: AlignLeftIcon,
  Humorous: LaughingFaceIcon,
  Equalizing: BalanceScaleIcon,
  'Interest Based': StarIcon,
};

export const HomepageGuide: React.FC = () => {
  return (
    <div className="w-full space-y-8 pt-6 md:pt-8 border-t border-gray-200/80">
      {/* Overview Section */}
      <section
        aria-labelledby="homepage-guide-overview-heading"
        className="w-full bg-white border border-indigo-100 rounded-3xl p-6 sm:p-8 shadow-subtle"
      >
        <div className="flex items-center gap-3 mb-4">
          <div className="p-2 bg-indigo-50 rounded-full text-indigo-600 shrink-0">
            <SpeechBubbleIcon className="w-5 h-5" aria-hidden="true" />
          </div>
          <h2
            id="homepage-guide-overview-heading"
            className="text-xl sm:text-2xl font-bold text-gray-900 tracking-tight"
          >
            What is declarative language?
          </h2>
        </div>
        <div className="space-y-4 text-gray-700 leading-relaxed">
          <p>
            <strong>Declarative language</strong> shares observations, facts, and thoughts without
            expecting an immediate response. Unlike <em>imperative language</em>—commands, direct
            requests, or leading questions—it invites collaboration instead of triggering pushback.
          </p>
          <p>
            For many neurodivergent people, especially those with a{' '}
            <strong>Pathological Demand Avoidance (PDA)</strong> profile, direct demands can feel
            like a threat to autonomy. Shifting to low-pressure statements supports calm connection.
          </p>
          <p className="text-sm sm:text-base text-gray-600">
            Explore the{' '}
            <TextLink href="/learn" className="font-medium">
              Learning Hub
            </TextLink>{' '}
            for deeper guides and practice cards, or browse{' '}
            <TextLink href="/other-tools" className="font-medium">
              Other Tools
            </TextLink>{' '}
            built for the community.
          </p>
        </div>
      </section>

      {/* Before and After Examples */}
      <section
        aria-labelledby="homepage-guide-examples-heading"
        className="w-full bg-white border border-gray-200 rounded-3xl p-6 sm:p-8 shadow-subtle"
      >
        <h2
          id="homepage-guide-examples-heading"
          className="text-xl sm:text-2xl font-bold text-gray-900 tracking-tight mb-6"
        >
          Before and after examples
        </h2>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {HOMEPAGE_EXAMPLES.map((example) => (
            <article
              key={example.id}
              className="rounded-2xl border border-gray-200 bg-gray-50/60 p-5 flex flex-col justify-between space-y-3"
            >
              <div className="space-y-2.5">
                <div>
                  <StatusLabel
                    tone="negative"
                    as="span"
                    className="block text-xs font-bold uppercase tracking-wider"
                  >
                    Imperative
                  </StatusLabel>
                  <p className="mt-1 text-sm text-gray-700 italic">&ldquo;{example.before}&rdquo;</p>
                </div>
                <div className="pt-2 border-t border-gray-200/80">
                  <StatusLabel
                    tone="positive"
                    as="span"
                    className="block text-xs font-bold uppercase tracking-wider"
                  >
                    Declarative
                  </StatusLabel>
                  <p className="mt-1 text-base font-semibold text-gray-900">
                    &ldquo;{example.after}&rdquo;
                  </p>
                </div>
              </div>
              <StatusLabel tone="muted" as="p" className="text-sm leading-relaxed pt-1">
                {example.whyItWorks}
              </StatusLabel>
            </article>
          ))}
        </div>
        <p className="mt-5 text-sm sm:text-base text-gray-600">
          <TextLink href="/learn" className="font-medium">
            Practice with 16 interactive Before &amp; After cards in the Learning Hub →
          </TextLink>
        </p>
      </section>

      {/* Tone Guide */}
      <section
        aria-labelledby="homepage-guide-tones-heading"
        className="w-full bg-white border border-gray-200 rounded-3xl p-6 sm:p-8 shadow-subtle"
      >
        <h2
          id="homepage-guide-tones-heading"
          className="text-xl sm:text-2xl font-bold text-gray-900 tracking-tight mb-6"
        >
          Choosing a tone
        </h2>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          {NAMED_TONE_GUIDES.map((tone) => {
            const Icon = TONE_GUIDE_ICONS[tone.name as Exclude<ToneName, 'Default'>];
            return (
              <div
                key={tone.name}
                className="rounded-2xl border border-gray-200 bg-gray-50/50 p-5 space-y-2"
              >
                <div className="flex items-center gap-2.5">
                  <Icon className={`w-5 h-5 shrink-0 ${tone.iconClassName}`} aria-hidden="true" />
                  <h3 className="text-base font-bold text-gray-900">{tone.name}</h3>
                </div>
                <p className="text-sm text-gray-700 leading-relaxed">{tone.description}</p>
              </div>
            );
          })}
        </div>
      </section>

      {/* Frequently Asked Questions */}
      <section
        aria-labelledby="homepage-guide-faq-heading"
        className="w-full bg-white border border-gray-200 rounded-3xl p-6 sm:p-8 shadow-subtle"
      >
        <h2
          id="homepage-guide-faq-heading"
          className="text-xl sm:text-2xl font-bold text-gray-900 tracking-tight mb-6"
        >
          Frequently asked questions
        </h2>
        <div className="divide-y divide-gray-200">
          {HOMEPAGE_FAQ_ITEMS.map((item) => (
            <div key={item.question} className="py-4 first:pt-0 last:pb-0 space-y-1.5">
              <h3 className="text-base font-semibold text-gray-900">{item.question}</h3>
              <p className="text-sm sm:text-base text-gray-700 leading-relaxed">{item.answer}</p>
            </div>
          ))}
        </div>
        <p className="mt-5 pt-4 border-t border-gray-200 text-sm text-gray-600">
          Want more details? Read the{' '}
          <TextLink href="/privacy" className="font-medium">
            Privacy Policy
          </TextLink>{' '}
          to review data practices or opt out of analytics.
        </p>
      </section>
    </div>
  );
};
