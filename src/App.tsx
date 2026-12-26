import React from 'react';
import { X } from 'lucide-react';
import { CapabilitiesDrawer } from './components/CapabilitiesDrawer';
import { ChangesDrawer } from './components/ChangesDrawer';
import { HistorySidebar } from './components/HistorySidebar';
import { ProjectBriefDrawer } from './components/ProjectBriefDrawer';
import { SettingsDrawer } from './components/SettingsDrawer';
import { TopControlBar } from './components/TopControlBar';
import { UnifiedChatView } from './components/UnifiedChatView';
import { UsageDrawer } from './components/UsageDrawer';
import { FilesDrawer } from './components/WorkspaceSidebar';
import { useStudio } from './store/useStudioStore';

export const App: React.FC = () => {
  const { toasts, dismissToast } = useStudio();

  return (
    <div className="flex flex-col h-screen w-screen overflow-hidden bg-[#121518] text-[#E6E9EE]">
      <TopControlBar />

      <div className="flex-1 min-h-0 flex overflow-hidden">
        <HistorySidebar />
        <main className="flex-1 min-w-0 min-h-0 flex flex-col overflow-hidden">
          <UnifiedChatView />
        </main>
      </div>

      <FilesDrawer />
      <ProjectBriefDrawer />
      <CapabilitiesDrawer />
      <ChangesDrawer />
      <UsageDrawer />
      <SettingsDrawer />

      {toasts.length > 0 && (
        <div className="fixed bottom-4 left-4 z-50 flex flex-col gap-2 max-w-[360px] pointer-events-none">
          {toasts.map((t) => {
            const border =
              t.kind === 'success'
                ? 'border-[#22C55E]/50'
                : t.kind === 'warning'
                  ? 'border-[#F59E0B]/50'
                  : t.kind === 'error'
                    ? 'border-[#EF4444]/50'
                    : 'border-[#3B82F6]/50';
            return (
              <div
                key={t.id}
                className={`pointer-events-auto flex items-start justify-between gap-3 px-3 py-2 rounded-lg bg-[#171B20] border ${border} text-[12px] text-[#E6E9EE] shadow-lg`}
              >
                <span className="leading-snug">{t.text}</span>
                <button
                  type="button"
                  onClick={() => dismissToast(t.id)}
                  className="text-[#7F8A9A] hover:text-[#E6E9EE] cursor-pointer shrink-0 mt-0.5"
                >
                  <X size={12} />
                </button>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};
