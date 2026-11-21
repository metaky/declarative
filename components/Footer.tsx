import React from 'react';
import { AppLink } from './AppLink';

export const Footer: React.FC = () => {
  return (
    <footer className="w-full mt-auto py-6">
      <div className="container mx-auto px-4 text-center text-sm text-gray-500">
        <div className="mb-4">
          Questions? Comments?{' '}
          <a
            href="mailto:declarativeapp@gmail.com"
            className="underline hover:text-gray-700 transition-colors"
          >
            Contact me
          </a>
          .
        </div>
        <div className="flex flex-col sm:flex-row justify-center items-center space-y-2 sm:space-y-0 sm:space-x-4">
          <p>
            Built with care for the PDA community by{' '}
            <a
              href="https://www.kylewegner.com/"
              target="_blank"
              rel="noreferrer"
              className="underline hover:text-gray-700 transition-colors"
            >
              Kyle Wegner
            </a>
          </p>
          <span className="hidden sm:inline text-gray-400" aria-hidden="true">|</span>
          <AppLink href="/support" className="underline hover:text-gray-700 transition-colors">
            Support &amp; Donate
          </AppLink>
          <span className="hidden sm:inline text-gray-400" aria-hidden="true">|</span>
          <AppLink href="/terms" className="underline hover:text-gray-700 transition-colors">
            Terms of Service
          </AppLink>
          <span className="hidden sm:inline text-gray-400" aria-hidden="true">|</span>
          <AppLink href="/privacy" className="underline hover:text-gray-700 transition-colors">
            Privacy Policy
          </AppLink>
        </div>
      </div>
    </footer>
  );
};
