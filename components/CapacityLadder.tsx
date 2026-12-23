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
      <div className="mb-6 space-y-1.5">
        <h2
          id="capacity-ladder-heading"
          className="text-xl sm:text-2xl font-bold text-gray-900 tracking-tight"
        >
          The Capacity Ladder
        </h2>
        <p className="text-sm text-gray-700 leading-relaxed">
          <span className="font-semibold text-gray-900">What you&apos;re practicing:</span>{' '}
          Reading nervous system bandwidth in the moment and dialing back your words before things escalate.
        </p>
        <StatusLabel tone="muted" as="p" className="text-sm sm:text-base max-w-2xl leading-relaxed">
          Use this quick reference to match how much language you offer to current capacity.
        </StatusLabel>
      </div>

      <div className="border border-gray-200 rounded-xl overflow-hidden divide-y divide-gray-200">
        <div
          aria-hidden="true"
          className="hidden md:grid md:grid-cols-[210px_1fr_270px] gap-6 bg-slate-50 border-b border-gray-200 px-5 py-2.5 text-xs font-semibold uppercase tracking-wider text-slate-600"
        >
          <span>Capacity State</span>
          <span>Communication Approach</span>
          <span>Example Phrase</span>
        </div>

        {CAPACITY_LADDER_TIERS.map((tier) => (
          <article
            key={tier.id}
            className={`grid grid-cols-1 md:grid-cols-[210px_1fr_270px] gap-4 md:gap-6 items-start bg-white px-5 py-4 sm:py-5 border-l-4 ${tier.railClassName}`}
          >
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <span className="text-xs font-mono font-semibold text-slate-500">
                  {tier.stepNumber}
                </span>
                <span
                  aria-hidden="true"
                  className={`w-2 h-2 rounded-full shrink-0 ${tier.dotClassName}`}
                />
                <span
                  className={`text-xs font-bold uppercase tracking-wider leading-snug ${tier.statusTextClassName}`}
                >
                  {tier.badge}
                </span>
              </div>
              <p className="mt-2 text-xs text-gray-600 leading-relaxed">
                <span className="font-semibold text-gray-900">When to use:</span>{' '}
                {tier.whenToUse}
              </p>
            </div>

            <div className="min-w-0">
              <h3 className="text-base font-bold text-gray-900">
                {tier.title}
              </h3>
              <p className="mt-1 text-sm text-gray-700 leading-relaxed">
                {tier.description}
              </p>
            </div>

            <div className="min-w-0">
              <span className="md:hidden block text-[11px] font-semibold uppercase tracking-wider text-text-muted mb-1">
                Example
              </span>
              <div className="rounded-lg bg-slate-50 border border-slate-200/80 px-3.5 py-2.5 text-sm font-medium text-gray-900 leading-relaxed">
                {tier.example}
              </div>
            </div>
          </article>
        ))}
      </div>
    </section>
  );
};
