import React from 'react';
import { TERMS_OF_SERVICE_CONTENT } from '../constants/termsOfService';
import { ArrowLeftIcon } from './icons/Icons';
import { AppLink } from './AppLink';

export const TermsOfService: React.FC = () => {
  return (
    <div className="w-full space-y-6 animate-fade-in pb-10">
      <div className="flex items-center gap-4">
        <AppLink
          href="/"
          className="flex items-center justify-center p-2 rounded-full bg-gray-100 text-gray-600 hover:bg-gray-200 transition-colors duration-200 focus:outline-none focus:ring-2 focus:ring-offset-2 focus:ring-sky-500"
          aria-label="Back to Translator"
        >
          <ArrowLeftIcon className="w-5 h-5" />
        </AppLink>
        <h1 className="text-2xl md:text-3xl font-extrabold text-gray-900 tracking-tight">
          Terms of Service
        </h1>
      </div>

      <div className="bg-white p-6 md:p-8 rounded-2xl border border-gray-200 shadow-subtle">
        {TERMS_OF_SERVICE_CONTENT}
      </div>
    </div>
  );
};
