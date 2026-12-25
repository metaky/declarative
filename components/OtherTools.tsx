import React from 'react';
import {
  DocumentSearchIcon,
  SparklesIcon,
  ChartBarIcon,
  ClipboardCheckIcon,
  ShieldIcon,
  BrainIcon,
  SpeechBubbleIcon,
} from './icons/Icons';
import { AppLink } from './AppLink';
import { PrimaryButtonLink } from './ui/PrimaryButton';
import { TEXT_LINK_BASE_CLASS, TextLink } from './ui/TextLink';

const SCHOOL_ADVOCACY_FAQ = [
  {
    question: 'Which tool should I start with before an IEP or 504 meeting?',
    answer:
      'Start with PDA Your IEP Assistant when you want to review an existing or draft IEP or 504 plan before a team meeting. It helps you spot goals or compliance-based language that may inadvertently trigger demand avoidance, so you can bring collaborative, regulation-focused suggestions to the table.',
  },
  {
    question: 'When is Behavior Report Analyzer the better fit?',
    answer:
      'Use Behavior Report Analyzer after your child receives a school behavior incident report or write-up. Comparing the documented staff response against the accommodations already written into the IEP helps you see what was missed and prepare concrete, PDA-affirming adjustments for next time.',
  },
  {
    question: 'Are these PDA school advocacy tools free and privacy-conscious?',
    answer:
      'Yes. Both PDA Your IEP Assistant and Behavior Report Analyzer are free community tools with no account gate required to get started, and they are built with privacy in mind. As a good habit with any online document tool, you can also redact personally identifying details like student names or birthdates before uploading.',
  },
  {
    question: 'How does school advocacy connect to everyday declarative language?',
    answer:
      'School accommodations work best when the language used in classrooms and at home aligns around felt safety and autonomy. Pairing IEP or 504 supports with everyday declarative phrasing helps reduce cumulative demand load across the whole day, not only during formal meetings.',
  },
] as const;

export const OtherTools: React.FC = () => {
  return (
    <div className="flex flex-col items-center w-full space-y-7 animate-fade-in pb-10">
      <div className="text-center space-y-2">
        <h1 className="text-3xl md:text-4xl font-extrabold text-gray-900 tracking-tight">
          Other Tools for the Community
        </h1>
        <p className="text-base sm:text-lg text-gray-600 max-w-2xl mx-auto leading-snug">
          Free PDA school advocacy tools for IEPs, 504 plans, and behavior incident reports, built by
          and for neurodivergent families.
        </p>
      </div>

      {/* Primary External Tools Section — kept above the fold on desktop */}
      <section aria-labelledby="school-advocacy-tools-heading" className="w-full">
        <h2 id="school-advocacy-tools-heading" className="sr-only">
          Free PDA school advocacy tools
        </h2>

        <div className="grid md:grid-cols-2 gap-6 w-full">
          {/* Card 1: PDA Your IEP Assistant */}
          <div className="bg-white rounded-3xl border border-gray-200 shadow-subtle p-5 sm:p-6 flex flex-col h-full hover:shadow-lg transition-shadow duration-300 relative overflow-hidden group">
            {/* Decorative background element */}
            <div className="absolute top-0 right-0 -mt-6 -mr-6 w-32 h-32 bg-indigo-50 rounded-full opacity-50 blur-2xl group-hover:bg-indigo-100 transition-colors"></div>

            <div className="flex items-center justify-between gap-3 mb-3 relative z-10">
              <div className="flex items-center gap-3 min-w-0">
                <div className="p-2.5 bg-indigo-100 text-indigo-600 rounded-xl shrink-0" aria-hidden="true">
                  <DocumentSearchIcon className="w-6 h-6" />
                </div>
                <h3 className="text-xl font-bold text-gray-900 leading-tight">
                  PDA Your IEP Assistant
                </h3>
              </div>
              <div className="text-indigo-300 shrink-0" aria-hidden="true">
                <SparklesIcon className="w-5 h-5" />
              </div>
            </div>

            <p className="text-sm sm:text-base text-gray-600 leading-relaxed mb-4 flex-grow relative z-10">
              Now Live! Upload your child's IEP or 504 Plan and get instant, privacy-conscious
              feedback on goals and supports through a PDA-affirming lens.
            </p>

            {/* Feature Highlights */}
            <div className="space-y-2.5 mb-4 bg-gray-50 p-3.5 rounded-2xl relative z-10">
              <div className="flex items-start">
                <ChartBarIcon
                  className="w-5 h-5 text-indigo-500 mt-0.5 mr-3 flex-shrink-0"
                  aria-hidden="true"
                />
                <div>
                  <span className="font-semibold text-gray-800 text-sm block">Goal Analysis</span>
                  <span className="text-xs text-gray-600">
                    Ensure goals are SMART and don't trigger demand avoidance.
                  </span>
                </div>
              </div>
              <div className="flex items-start">
                <ShieldIcon
                  className="w-5 h-5 text-indigo-500 mt-0.5 mr-3 flex-shrink-0"
                  aria-hidden="true"
                />
                <div>
                  <span className="font-semibold text-gray-800 text-sm block">
                    PDA Affirming Score
                  </span>
                  <span className="text-xs text-gray-600">
                    Get a 1-100 score on how well the IEP supports regulation.
                  </span>
                </div>
              </div>
            </div>

            <div className="flex items-center gap-2.5 relative z-10 mb-4">
              <span className="inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-medium bg-indigo-100 text-indigo-800">
                AI Analysis
              </span>
              <span className="inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-medium bg-green-100 text-green-800">
                Privacy First
              </span>
            </div>

            <div className="relative z-10">
              <a
                href="https://pdayouriep.org/"
                target="_blank"
                rel="noopener noreferrer"
                className="w-full py-2.5 px-4 bg-indigo-600 text-white font-bold rounded-xl hover:bg-indigo-700 transition-all duration-300 flex items-center justify-center shadow-lg shadow-indigo-200 transform group-hover:scale-[1.02] focus:outline-none focus-visible:ring-2 focus-visible:ring-offset-2 focus-visible:ring-indigo-600"
              >
                Visit PDA Your IEP
              </a>
            </div>
          </div>

          {/* Card 2: Behavior Report Analyzer */}
          <div className="bg-white rounded-3xl border border-gray-200 shadow-subtle p-5 sm:p-6 flex flex-col h-full hover:shadow-lg transition-shadow duration-300 relative overflow-hidden group">
            {/* Decorative background element */}
            <div className="absolute top-0 right-0 -mt-6 -mr-6 w-32 h-32 bg-sky-50 rounded-full opacity-50 blur-2xl group-hover:bg-sky-100 transition-colors"></div>

            <div className="flex items-center justify-between gap-3 mb-3 relative z-10">
              <div className="flex items-center gap-3 min-w-0">
                <div className="p-2.5 bg-sky-100 text-sky-600 rounded-xl shrink-0" aria-hidden="true">
                  <BrainIcon className="w-6 h-6" />
                </div>
                <h3 className="text-xl font-bold text-gray-900 leading-tight">
                  Behavior Report Analyzer
                </h3>
              </div>
              <div className="text-sky-300 shrink-0" aria-hidden="true">
                <SparklesIcon className="w-5 h-5" />
              </div>
            </div>

            <p className="text-sm sm:text-base text-gray-600 leading-relaxed mb-4 flex-grow relative z-10">
              Upload a Behavior Incident Report and the student's IEP to compare the incident
              response to IEP accommodations, outlining discrepancies and opportunities with specific
              PDA considerations for the future.
            </p>

            {/* Feature Highlights */}
            <div className="space-y-2.5 mb-4 bg-gray-50 p-3.5 rounded-2xl relative z-10">
              <div className="flex items-start">
                <ClipboardCheckIcon
                  className="w-5 h-5 text-sky-500 mt-0.5 mr-3 flex-shrink-0"
                  aria-hidden="true"
                />
                <div>
                  <span className="font-semibold text-gray-800 text-sm block">
                    Compliance Checking
                  </span>
                  <span className="text-xs text-gray-600">
                    Automatically cross-reference incident responses with mandated IEP supports.
                  </span>
                </div>
              </div>
              <div className="flex items-start">
                <ShieldIcon
                  className="w-5 h-5 text-sky-500 mt-0.5 mr-3 flex-shrink-0"
                  aria-hidden="true"
                />
                <div>
                  <span className="font-semibold text-gray-800 text-sm block">
                    Advocacy Roadmap
                  </span>
                  <span className="text-xs text-gray-600">
                    Generate evidence-based suggestions for future PDA-affirming accommodations.
                  </span>
                </div>
              </div>
            </div>

            <div className="flex items-center gap-2.5 relative z-10 mb-4">
              <span className="inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-medium bg-sky-100 text-sky-800">
                Advocacy
              </span>
              <span className="inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-medium bg-purple-100 text-purple-800">
                Compliance
              </span>
            </div>

            <div className="relative z-10">
              <PrimaryButtonLink
                href="https://pdayouriep.org/behavior-report"
                target="_blank"
                rel="noopener noreferrer"
                className="w-full py-2.5 px-4 rounded-xl shadow-lg shadow-sky-200 transform group-hover:scale-[1.02]"
              >
                Analyze Behavior Report
              </PrimaryButtonLink>
            </div>
          </div>
        </div>
      </section>

      {/* Workflow Comparison Section */}
      <section
        aria-labelledby="workflow-comparison-heading"
        className="w-full bg-white border border-gray-200 rounded-3xl p-6 sm:p-8 shadow-subtle space-y-6"
      >
        <div className="space-y-2">
          <h2
            id="workflow-comparison-heading"
            className="text-xl sm:text-2xl font-bold text-gray-900 tracking-tight"
          >
            When to use each tool
          </h2>
          <p className="text-sm sm:text-base text-gray-600 leading-relaxed max-w-3xl">
            Supporting a PDA student usually takes two tracks: shaping written school plans and
            lowering everyday demand pressure in real time. Here is how each tool fits into a
            practical family or educator workflow.
          </p>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          <article className="rounded-2xl border border-indigo-100 bg-indigo-50/40 p-5 flex flex-col justify-between space-y-3">
            <div className="space-y-2">
              <span className="inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-semibold bg-indigo-100 text-indigo-800">
                Before IEP or 504 meetings
              </span>
              <h3 className="text-base font-bold text-gray-900">PDA Your IEP Assistant</h3>
              <p className="text-sm text-gray-700 leading-relaxed">
                Best when you are reviewing a draft or annual IEP or 504 plan. Spot compliance-heavy
                goals, check regulation supports, and prepare collaborative accommodation ideas
                before meeting with the school team.
              </p>
            </div>
            <p className="text-sm font-medium pt-1">
              <TextLink
                href="https://pdayouriep.org/"
                external
                target="_blank"
                rel="noopener noreferrer"
              >
                Open IEP Assistant →
              </TextLink>
            </p>
          </article>

          <article className="rounded-2xl border border-sky-100 bg-sky-50/40 p-5 flex flex-col justify-between space-y-3">
            <div className="space-y-2">
              <span className="inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-semibold bg-sky-100 text-sky-800">
                After a school incident
              </span>
              <h3 className="text-base font-bold text-gray-900">Behavior Report Analyzer</h3>
              <p className="text-sm text-gray-700 leading-relaxed">
                Best when a behavior incident report comes home and you need clarity fast. Compare
                how staff responded against the student's existing IEP accommodations to highlight
                gaps and constructive next steps.
              </p>
            </div>
            <p className="text-sm font-medium pt-1">
              <TextLink
                href="https://pdayouriep.org/behavior-report"
                external
                target="_blank"
                rel="noopener noreferrer"
              >
                Open Report Analyzer →
              </TextLink>
            </p>
          </article>

          <article className="rounded-2xl border border-gray-200 bg-gray-50/70 p-5 flex flex-col justify-between space-y-3">
            <div className="space-y-2">
              <span className="inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-semibold bg-gray-200 text-gray-800">
                Daily home &amp; classroom phrasing
              </span>
              <h3 className="text-base font-bold text-gray-900">Declarative Language Translator</h3>
              <p className="text-sm text-gray-700 leading-relaxed">
                Best for everyday transitions, homework resistance, and email or classroom scripts.
                Turn direct demands into calm, low-pressure observations that protect autonomy and
                reduce escalation.
              </p>
            </div>
            <p className="text-sm font-medium pt-1">
              <AppLink href="/" className={TEXT_LINK_BASE_CLASS}>
                Open the Translator →
              </AppLink>
            </p>
          </article>
        </div>
      </section>

      {/* Educational Section: Declarative Language in IEP & 504 Collaboration */}
      <section
        aria-labelledby="declarative-school-collaboration-heading"
        className="w-full bg-white border border-indigo-100 rounded-3xl p-6 sm:p-8 shadow-subtle space-y-5"
      >
        <div className="flex items-center gap-3">
          <div className="p-2 bg-indigo-50 rounded-full text-indigo-600 shrink-0" aria-hidden="true">
            <SpeechBubbleIcon className="w-5 h-5" />
          </div>
          <h2
            id="declarative-school-collaboration-heading"
            className="text-xl sm:text-2xl font-bold text-gray-900 tracking-tight"
          >
            How declarative language supports IEP and 504 collaboration
          </h2>
        </div>

        <div className="space-y-4 text-sm sm:text-base text-gray-700 leading-relaxed">
          <p>
            Many traditional school goals rely on immediate verbal compliance, timed checklists, or
            reward-and-consequence charts. For a student with a{' '}
            <strong>Pathological Demand Avoidance (PDA)</strong> profile, those high-pressure cues
            can trigger an involuntary nervous-system threat response before learning can happen.
          </p>
          <p>
            Bringing <strong>declarative language</strong> and low-demand framing into IEP and 504
            conversations helps teams focus on what actually builds access: felt safety,
            collaborative problem-solving, flexible transitions, and calm co-regulation. When
            teachers, paraprofessionals, and caregivers share observational wording instead of
            repeated directives, students often spend less energy defending their autonomy and more
            energy engaging in the classroom.
          </p>
          <p className="text-gray-600">
            Want to review why direct demands trigger pushback or practice spotting hidden demands
            before your next team meeting? Explore the interactive exercises on the{' '}
            <AppLink href="/learn" className={`${TEXT_LINK_BASE_CLASS} font-semibold`}>
              Practice page
            </AppLink>
            , or draft calmer classroom and home phrasing in the{' '}
            <AppLink href="/" className={`${TEXT_LINK_BASE_CLASS} font-semibold`}>
              Declarative Language Translator
            </AppLink>
            .
          </p>
        </div>

        <div className="rounded-2xl border border-gray-200 bg-gray-50 p-4 text-xs sm:text-sm text-gray-700 leading-relaxed">
          <strong className="font-semibold text-gray-900">Educational note:</strong> These tools and
          guides are provided for educational and advocacy-preparation purposes only. They do not
          provide legal advice, special-education legal representation, medical advice, clinical
          diagnosis, or therapy. For formal legal or clinical decisions, consult a qualified special
          education advocate, attorney, or healthcare professional.
        </div>
      </section>

      {/* FAQ Section */}
      <section
        aria-labelledby="other-tools-faq-heading"
        className="w-full bg-white border border-gray-200 rounded-3xl p-6 sm:p-8 shadow-subtle"
      >
        <h2
          id="other-tools-faq-heading"
          className="text-xl sm:text-2xl font-bold text-gray-900 tracking-tight mb-6"
        >
          Frequently asked questions
        </h2>
        <div className="divide-y divide-gray-200">
          {SCHOOL_ADVOCACY_FAQ.map((item) => (
            <div key={item.question} className="py-4 first:pt-0 last:pb-0 space-y-1.5">
              <h3 className="text-base font-semibold text-gray-900">{item.question}</h3>
              <p className="text-sm sm:text-base text-gray-700 leading-relaxed">{item.answer}</p>
            </div>
          ))}
        </div>
      </section>

      {/* Compact secondary tool suggestion note */}
      <p className="text-sm text-text-muted text-center max-w-xl pt-2">
        Have an idea for another community tool that helps bridge school and home?{' '}
        <TextLink href="mailto:declarativeapp@gmail.com" className="font-medium">
          Let me know
        </TextLink>
        .
      </p>
    </div>
  );
};