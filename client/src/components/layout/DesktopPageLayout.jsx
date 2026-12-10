import Sidebar from './Sidebar';
import RightSidebar from './RightSidebar';

/**
 * Shared shell for secondary pages.
 * Unified frosted greyish-white (and dark-slate) canvas with zero harsh shadows.
 */
export default function DesktopPageLayout({ children, rightPanel = true }) {
  return (
    <div className="flex h-screen tm-canvas">
      <Sidebar />
      <main className="min-w-0 flex-1 overflow-y-auto scrollbar-thin scrollbar-thumb-rounded border-r border-gray-200/60 dark:border-white/10 backdrop-blur-xl bg-white/35 dark:bg-black/20">
        <div className="mx-auto min-h-full w-full max-w-[1240px]">
          {children}
        </div>
      </main>
      {rightPanel && (
        <aside className="hidden w-[328px] shrink-0 overflow-y-auto border-l border-gray-200/60 dark:border-white/10 tm-glass scrollbar-thin scrollbar-thumb-rounded xl:block">
          {rightPanel === true ? <RightSidebar /> : rightPanel}
        </aside>
      )}
    </div>
  );
}
