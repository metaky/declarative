import React from 'react';
import { CAPACITY_LADDER_TIERS } from '../constants/learnContent';
import { StatusLabel } from './ui/StatusLabel';

export const CapacityLadder: React.FC = () => {
  return (
    <section
      id="capacity-ladder"
      aria-labelledby="capacity-ladder-heading"
      tabIndex={-1}
      className="scroll-mt-32 md:scroll-mt-24 focus:outline-none w-full bg-white border border-gray-200 rounded-3xl p-6 sm:p-8 shadow-subtle"
    >
      <div className="mb-6">
        <span className="inline-flex items-center px-3 py-1 rounded-full text-xs font-semibold uppercase tracking-wide bg-slate-100 text-slate-700 border border-slate-200/80 mb-3">
          Reference Guide
        </span>
        <h2
          id="capacity-ladder-heading"
          className="text-2xl sm:text-3xl font-bold text-gray-900 tracking-tight"
        >
          The Capacity Ladder
        </h2>
        <StatusLabel tone="muted" as="p" className="mt-2 text-sm sm:text-base max-w-2xl leading-relaxed">
          Match how much language you offer to nervous system capacity in the moment.
        </StatusLabel>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-[1fr_auto_1fr_auto_1fr] gap-4 items-stretch">
        {CAPACITY_LADDER_TIERS.map((tier, index) => (
          <React.Fragment key={tier.id}>
            <article
              className={`flex flex-col rounded-2xl border p-5 ${tier.cardClassName}`}
            >
              <span
                className={`inline-flex self-start items-center px-2.5 py-1 rounded-full text-[11px] font-bold uppercase tracking-wider mb-3 ${tier.badgeClassName}`}
              >
                {tier.badge}
              </span>
              <h3 className="text-lg font-bold text-gray-900 mb-2">
                {tier.title}
              </h3>
              <p className="text-sm text-gray-700 leading-relaxed mb-4">
                {tier.description}
              </p>
              <div
                className={`mt-auto rounded-xl border px-3.5 py-3 text-sm font-medium leading-relaxed ${tier.exampleClassName}`}
              >
                {tier.example}
              </div>
              <p className="mt-3 text-xs text-gray-700 leading-relaxed">
                <span className="font-semibold text-gray-900">When to use:</span>{' '}
                {tier.whenToUse}
              </p>
            </article>
            {index < CAPACITY_LADDER_TIERS.length - 1 && (
              <div
                aria-hidden="true"
                className="hidden md:flex items-center justify-center text-gray-500 px-0.5"
              >
                <svg
                  className="w-5 h-5"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  aria-hidden="true"
                >
                  <path d="M5 12h14" />
                  <path d="m12 5 7 7-7 7" />
                </svg>
              </div>
            )}
          </React.Fragment>
        ))}
      </div>
    </section>
  );
};
