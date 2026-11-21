import React from 'react';
import { AppLink } from './AppLink';

export const NotFound: React.FC = () => {
  return (
    <section className="flex flex-col items-center justify-center text-center py-12 md:py-20 animate-fade-in">
      <div className="w-full max-w-lg bg-white border border-gray-200 rounded-3xl p-8 md:p-10 shadow-subtle space-y-5">
        <p className="text-xs font-bold uppercase tracking-wider text-sky-700 bg-sky-50 inline-flex px-3 py-1 rounded-full border border-sky-100">
          404 · Page Not Found
        </p>
        <h1 className="text-2xl md:text-3xl font-extrabold text-gray-900 tracking-tight">
          Page not found
        </h1>
        <p className="text-gray-600 leading-relaxed">
          That link doesn&apos;t seem to exist anymore. You can head back to the Declarative Language Translator or explore the Learning Hub.
        </p>
        <div className="pt-2 flex flex-col sm:flex-row items-center justify-center gap-3">
          <AppLink
            href="/"
            className="w-full sm:w-auto px-6 py-3 bg-sky-600 text-white font-bold rounded-full hover:bg-sky-700 transition-colors focus:outline-none focus:ring-2 focus:ring-offset-2 focus:ring-sky-500 shadow-md"
          >
            Go to Translator
          </AppLink>
          <AppLink
            href="/learn"
            className="w-full sm:w-auto px-6 py-3 bg-white text-sky-700 font-semibold rounded-full border border-sky-200 hover:bg-sky-50 transition-colors focus:outline-none focus:ring-2 focus:ring-offset-2 focus:ring-sky-500"
          >
            Visit Learning Hub
          </AppLink>
        </div>
      </div>
    </section>
  );
};
