import React from 'react';
import { CoffeeIcon } from './icons/Icons';
import { AppLink } from './AppLink';
import { useRouterContext } from '../hooks/useRouter';

const NavLink: React.FC<{
  href: string;
  label: string;
  isActive: boolean;
}> = ({ href, label, isActive }) => {
  return (
    <AppLink
      href={href}
      aria-current={isActive ? 'page' : undefined}
      className={`px-3 py-2 text-sm md:text-base font-semibold rounded-lg transition-all duration-200 focus:outline-none focus-visible:ring-2 focus-visible:ring-sky-500 whitespace-nowrap ${
        isActive
          ? 'text-sky-700 bg-sky-50'
          : 'text-gray-600 hover:text-gray-900 hover:bg-gray-50'
      }`}
    >
      {label}
    </AppLink>
  );
};

export const Header: React.FC = () => {
  const { currentRoute } = useRouterContext();
  const isSupportActive = currentRoute === 'support';

  const supportButton = (
    <AppLink
      href="/support"
      aria-current={isSupportActive ? 'page' : undefined}
      className={`flex shrink-0 items-center space-x-2 px-3 py-1.5 md:px-4 md:py-2 rounded-full transition-all duration-300 focus:outline-none focus:ring-2 focus:ring-offset-2 focus:ring-amber-500 ${
        isSupportActive
          ? 'bg-amber-100 text-amber-700 shadow-sm ring-1 ring-amber-300'
          : 'bg-amber-50/50 text-amber-700/70 hover:bg-amber-100 hover:text-amber-800 border border-amber-100'
      }`}
    >
      <CoffeeIcon className="w-4 h-4 md:w-5 md:h-5" />
      <span className="text-xs md:text-sm font-bold">Support</span>
    </AppLink>
  );

  return (
    <header className="bg-white/80 border-b border-gray-200 sticky top-0 z-10 backdrop-blur-sm w-full overflow-hidden">
      <div className="container mx-auto px-4 py-3 md:py-4 max-w-4xl">
        <div className="flex flex-col gap-2 md:flex-row md:items-center md:justify-between md:gap-4">
          <div className="flex items-center justify-between gap-3 md:shrink-0">
            <AppLink
              href="/"
              className="flex items-center space-x-2 md:space-x-3 group focus:outline-none focus-visible:ring-2 focus-visible:ring-sky-500 rounded-lg"
            >
              <svg
                xmlns="http://www.w3.org/2000/svg"
                aria-hidden="true"
                className="h-7 w-7 md:h-9 md:w-9 text-sky-600 group-hover:text-sky-700 transition-colors"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
              >
                <path d="M12 22c5.523 0 10-4.477 10-10S17.523 2 12 2 2 6.477 2 12s4.477 10 10 10z"></path>
                <path d="m9 12 2 2 4-4"></path>
              </svg>
              <span className="text-xl md:text-3xl font-extrabold text-gray-900 tracking-tight group-hover:text-gray-700 transition-colors">
                Declarative
              </span>
            </AppLink>
            <div className="md:hidden">
              {supportButton}
            </div>
          </div>

          <div className="flex min-w-0 items-center md:justify-end md:gap-3">
            <nav
              aria-label="Primary"
              className="flex w-full items-center justify-center gap-1 overflow-x-auto no-scrollbar md:w-auto md:justify-end md:gap-2"
            >
              <NavLink
                href="/"
                label="Translator"
                isActive={currentRoute === 'translator'}
              />
              <NavLink
                href="/learn"
                label="Learn"
                isActive={currentRoute === 'learn'}
              />
              <NavLink
                href="/other-tools"
                label="Other Tools"
                isActive={currentRoute === 'other-tools'}
              />
            </nav>
            <div className="hidden md:block">
              {supportButton}
            </div>
          </div>
        </div>
      </div>
    </header>
  );
};
