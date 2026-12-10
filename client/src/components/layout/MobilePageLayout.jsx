import MobileNav from './MobileNav';
import NavIcons from '../../utils/navIcons';

/**
 * Standard mobile page shell: frosted single-bar header | content | collapsible nav.
 * Every mobile route uses this so navigation and chrome stay identical everywhere.
 */
export default function MobilePageLayout({ title, subtitle, children, onBack, actions = null }) {
  return (
    <div className="relative min-h-screen tm-canvas">
      <header className="sticky top-0 z-40 tm-glass border-b border-gray-200/60 dark:border-white/10">
        <div className="h-14 px-3 flex items-center gap-2.5">
          {onBack ? (
            <button
              onClick={onBack}
              aria-label="Back"
              className="w-9 h-9 -ml-0.5 rounded-full flex items-center justify-center text-gray-700 dark:text-slate-200 hover:bg-gray-200/60 dark:hover:bg-white/10 active:scale-90 transition-all tm-no-shadow flex-shrink-0"
            >
              <svg viewBox="0 0 24 24" className="w-5 h-5" fill="none" stroke="currentColor" strokeWidth="2.2">
                <path strokeLinecap="round" strokeLinejoin="round" d="M15 19l-7-7 7-7" />
              </svg>
            </button>
          ) : (
            <button
              onClick={() => window.Lexum?.navigate('/')}
              aria-label="Textmob home"
              className="w-9 h-9 -ml-0.5 rounded-full bg-brand-600 text-white flex items-center justify-center font-black text-base active:scale-90 transition-transform flex-shrink-0"
            >
              t
            </button>
          )}

          <div className="min-w-0 flex-1">
            <h1 className="text-[17px] font-extrabold tracking-tight text-gray-900 dark:text-slate-100 truncate leading-tight">
              {title}
            </h1>
            {subtitle && (
              <p className="text-[10px] font-semibold text-gray-400 dark:text-slate-500 truncate leading-tight mt-0.5">
                {subtitle}
              </p>
            )}
          </div>

          {actions}

          <button
            onClick={() => window.Lexum?.navigate('/')}
            aria-label="Go to feed"
            className="w-9 h-9 rounded-full flex items-center justify-center text-gray-600 dark:text-slate-300 bg-gray-200/50 dark:bg-white/10 hover:bg-gray-200/80 dark:hover:bg-white/15 active:scale-90 transition-all tm-no-shadow flex-shrink-0"
          >
            <NavIcons.Home className="w-[18px] h-[18px]" />
          </button>
        </div>
      </header>

      <main className="w-full">{children}</main>

      <MobileNav />
    </div>
  );
}
