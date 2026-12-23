import React from 'react';
import { HIDDEN_DEMAND_PATTERNS } from '../constants/learnContent';
import { CATEGORY_METADATA } from '../services/demandRadar';
import { CategoryIcon } from './DemandRadarIcons';
import { StatusLabel } from './ui/StatusLabel';

export const HiddenDemandPatterns: React.FC = () => {
  return (
    <section
      id="demand-patterns"
      aria-labelledby="demand-patterns-heading"
      tabIndex={-1}
      className="scroll-mt-32 md:scroll-mt-24 focus:outline-none w-full bg-white border border-gray-200 rounded-3xl p-6 sm:p-8 shadow-subtle"
    >
      <div className="mb-6">
        <span className="inline-flex items-center px-3 py-1 rounded-full text-xs font-semibold uppercase tracking-wide bg-slate-100 text-slate-700 border border-slate-200/80 mb-3">
          Demand Radar Field Guide
        </span>
        <h2
          id="demand-patterns-heading"
          className="text-2xl sm:text-3xl font-bold text-gray-900 tracking-tight"
        >
          6 Hidden Demand Patterns
        </h2>
        <StatusLabel tone="muted" as="p" className="mt-2 text-sm sm:text-base max-w-2xl leading-relaxed">
          Polite everyday phrases that can still trigger a PDA threat response—mapped to Demand Radar’s six categories.
        </StatusLabel>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        {HIDDEN_DEMAND_PATTERNS.map((pattern) => {
          const meta = CATEGORY_METADATA[pattern.category];
          return (
            <article
              key={pattern.id}
              className="flex flex-col rounded-2xl border border-gray-200 bg-gray-50/70 p-5"
            >
              <div className="flex flex-wrap items-start justify-between gap-2 mb-2.5">
                <div className="flex items-center gap-2 min-w-0">
                  <span
                    className={`inline-flex items-center justify-center w-7 h-7 rounded-lg shrink-0 ${meta.badgeStyle}`}
                    aria-hidden="true"
                  >
                    <CategoryIcon category={pattern.category} className="w-4 h-4 shrink-0" />
                  </span>
                  <h3 className="text-base font-bold text-gray-900 leading-snug">
                    {pattern.title}
                  </h3>
                </div>
                <span
                  className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-semibold whitespace-nowrap ${meta.badgeStyle}`}
                >
                  {pattern.badgeLabel}
                </span>
              </div>

              <p className="text-sm text-gray-700 leading-relaxed mb-4">
                {pattern.summary}
              </p>

              <div className="mt-auto rounded-xl border border-gray-200 bg-white p-3.5 space-y-2.5">
                <div className="flex flex-col gap-0.5">
                  <StatusLabel
                    tone="negative"
                    as="span"
                    className="text-xs font-bold uppercase tracking-wide"
                  >
                    Sounds like
                  </StatusLabel>
                  <p className="text-sm text-gray-700">“{pattern.soundsLike}”</p>
                </div>

                <div className="border-t border-gray-100 pt-2.5 flex flex-col gap-0.5">
                  <StatusLabel
                    tone="positive"
                    as="span"
                    className="text-xs font-bold uppercase tracking-wide"
                  >
                    Try instead
                  </StatusLabel>
                  <p className="text-sm font-semibold text-gray-900">“{pattern.tryInstead}”</p>
                </div>
              </div>
            </article>
          );
        })}
      </div>
    </section>
  );
};
