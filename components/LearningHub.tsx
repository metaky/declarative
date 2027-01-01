import React from 'react';
import { BrainIcon, ShieldIcon, HeartIcon } from './icons/Icons';
import { HiddenDemandQuiz } from './HiddenDemandQuiz';
import { FourTonesExplorer } from './FourTonesExplorer';
import { CapacityLadder } from './CapacityLadder';
import { HiddenDemandPatterns } from './HiddenDemandPatterns';
import { AppLink } from './AppLink';
import { TextLink } from './ui/TextLink';

const QUICK_JUMP_LINKS = [
  { href: '#core-science', label: 'How It Works' },
  { href: '#hidden-demand-quiz', label: 'Spot the Demand' },
  { href: '#four-tones', label: 'Four Tones' },
  { href: '#capacity-ladder', label: 'Capacity Ladder' },
  { href: '#demand-patterns', label: '6 Patterns' },
  { href: '#why-i-built-this', label: 'Why I Built This' },
] as const;

const InfoCard: React.FC<{
  icon: React.ReactNode;
  title: string;
  children: React.ReactNode;
  colorClass: string;
}> = ({ icon, title, children, colorClass }) => (
  <div className={`p-5 rounded-2xl border ${colorClass}`}>
    <div className="flex items-center mb-3">
      <div className="p-2 bg-white rounded-full shadow-sm mr-3" aria-hidden="true">
        {icon}
      </div>
      <h3 className="text-lg font-bold text-gray-800">{title}</h3>
    </div>
    <div className="text-sm sm:text-base text-gray-700 leading-relaxed">{children}</div>
  </div>
);

export const LearningHub: React.FC = () => {
  return (
    <div className="flex flex-col items-center w-full space-y-10 sm:space-y-12 animate-fade-in pb-10">
      {/* Hero Section */}
      <div className="text-center space-y-4 max-w-3xl mx-auto">
        <h1 className="text-3xl md:text-4xl font-extrabold text-gray-900 tracking-tight">
          Building Good Declarative Language Habits
        </h1>
        <p className="text-lg text-gray-600 max-w-2xl mx-auto leading-relaxed">
          Practice spotting hidden demands, explore all four tones with real declarative language examples, and match your words to nervous system capacity for Pathological Demand Avoidance (PDA) and neurodivergent communication.
        </p>
        <p className="text-sm text-text-muted">
          Looking to rephrase something right now?{' '}
          <TextLink href="/" className="font-semibold">
            Open the Translator →
          </TextLink>
        </p>
      </div>

      {/* On-Page Quick-Jump Bar */}
      <nav
        aria-label="On this page"
        className="w-full flex flex-wrap items-center justify-center gap-2"
      >
        {QUICK_JUMP_LINKS.map((item) => (
          <a
            key={item.href}
            href={item.href}
            className="inline-flex items-center px-3.5 py-2 rounded-full text-xs sm:text-sm font-semibold bg-white text-gray-700 border border-gray-200 hover:bg-sky-50 hover:border-sky-200 hover:text-sky-800 shadow-xs transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-action-primary focus-visible:ring-offset-2 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-transparent"
          >
            {item.label}
          </a>
        ))}
      </nav>

      {/* Brief Explainer: Why Direct Demands Trigger Pushback */}
      <section
        id="core-science"
        aria-labelledby="core-science-heading"
        tabIndex={-1}
        className="scroll-mt-32 md:scroll-mt-24 focus:outline-none w-full bg-white border border-gray-200 rounded-3xl p-6 sm:p-8 shadow-subtle space-y-5"
      >
        <div className="space-y-1.5">
          <h2
            id="core-science-heading"
            className="text-xl sm:text-2xl font-bold text-gray-900 tracking-tight"
          >
            Why Direct Demands Trigger Pushback
          </h2>
          <p className="text-sm sm:text-base text-gray-600 leading-relaxed max-w-3xl">
            How declarative language works in brief: share calm information instead of issuing commands so the nervous system stays out of defense mode.
          </p>
        </div>
        <div className="grid md:grid-cols-2 gap-4 w-full">
          <InfoCard
            icon={<BrainIcon className="w-5 h-5 text-rose-500" />}
            title="The Threat Response"
            colorClass="bg-rose-50/50 border-rose-100"
          >
            <p>
              For a PDA brain, a direct demand (like "Put on your shoes") isn't just annoying - it's perceived as a threat to autonomy. The amygdala activates the <strong>fight, flight, or freeze</strong> response before the child even processes the request.
            </p>
          </InfoCard>

          <InfoCard
            icon={<ShieldIcon className="w-5 h-5 text-sky-500" />}
            title="Creating Safety"
            colorClass="bg-sky-50/50 border-sky-100"
          >
            <p>
              Declarative language bypasses this threat detection. By stating an observation ("I see shoes by the door") instead of a command, we remove the pressure. This keeps the nervous system in a state of <strong>safety and connection</strong>.
            </p>
          </InfoCard>
        </div>
      </section>

      {/* Section 1: Interactive Quiz - Spot the Hidden Demand */}
      <HiddenDemandQuiz />

      {/* Section 2: Interactive Explorer - Same Moment, Four Tones */}
      <FourTonesExplorer />

      {/* Section 3: Static Reference - The Capacity Ladder */}
      <CapacityLadder />

      {/* Section 4: Static Field Guide - 6 Hidden Demand Patterns */}
      <HiddenDemandPatterns />

      {/* Contextual Bridge to PDA School Advocacy Tools */}
      <div className="w-full bg-indigo-50/60 border border-indigo-100 rounded-3xl p-6 sm:p-7 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div className="space-y-1 max-w-2xl">
          <p className="text-base font-bold text-gray-900">
            Applying low-demand language in school meetings?
          </p>
          <p className="text-sm text-gray-700 leading-relaxed">
            Explore free PDA school advocacy tools for IEPs, 504 plans, and behavior incident
            reports to connect home phrasing with classroom supports.
          </p>
        </div>
        <AppLink
          href="/other-tools"
          className="inline-flex items-center justify-center shrink-0 px-4 py-2.5 rounded-xl bg-white border border-indigo-200 text-sm font-semibold text-indigo-700 hover:bg-indigo-50 hover:border-indigo-300 transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-offset-2 focus-visible:ring-action-primary"
        >
          Explore School Advocacy Tools →
        </AppLink>
      </div>

      {/* Section 5: Why I Built This */}
      <section
        id="why-i-built-this"
        aria-labelledby="why-i-built-this-heading"
        tabIndex={-1}
        className="scroll-mt-32 md:scroll-mt-24 focus:outline-none w-full bg-slate-900 bg-gradient-to-br from-slate-800 to-slate-900 rounded-3xl p-8 md:p-10 text-white shadow-xl"
      >
        <div className="flex flex-col md:flex-row items-start gap-6">
          <div className="p-3 bg-white/10 rounded-full shrink-0" aria-hidden="true">
            <HeartIcon className="w-8 h-8 text-rose-300" />
          </div>
          <div className="space-y-4 w-full">
            <h2 id="why-i-built-this-heading" className="text-2xl font-bold text-white">
              Why I Built This
            </h2>
            <div className="text-slate-200 space-y-4 leading-relaxed">
              <p>
                I’m a dad to a PDA autistic child. I know firsthand the delicate dance of co-regulation. I also know that in the heat of a meltdown, or the rush of the morning routine, my brain defaults to commands - even when I know they don't work.
              </p>
              <p>
                I built this tool because I needed a translator for myself. I needed a way to practice the "Give over Get" mindset until it became second nature.
              </p>
              <p>
                My goal is to keep these tools free so they can reach every parent, caregiver, and teacher who needs them. If this app helps you find a moment of peace or connection, that is a success.
              </p>
            </div>
            <div className="pt-6 flex flex-col items-start space-y-3">
              <AppLink
                href="/support"
                className="inline-flex items-center font-semibold text-amber-300 hover:text-amber-200 transition-colors underline underline-offset-4"
              >
                Click here to support this project and others like it →
              </AppLink>
              <a
                href="mailto:declarativeapp@gmail.com"
                className="inline-flex items-center text-sm font-medium text-slate-400 hover:text-white transition-colors"
              >
                Contact the Developer
              </a>
            </div>
          </div>
        </div>
      </section>
    </div>
  );
};
