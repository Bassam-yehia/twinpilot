import React from 'react';
import { GitBranch, MessageSquarePlus, RefreshCw, RotateCcw, X } from 'lucide-react';
import { useStudio } from '../store/useStudioStore';

export const ChangesDrawer: React.FC = () => {
  const {
    settings,
    gitSummary,
    undoHistory,
    changesDrawerOpen,
    setChangesDrawerOpen,
    refreshWorkspace,
    undoLastApply,
    sendFeedbackToGemini,
  } = useStudio();

  if (!changesDrawerOpen) return null;

  const projectUndoCount = settings.workspaceRoot
    ? undoHistory.filter((u) => u.workspaceRoot === settings.workspaceRoot).length
    : 0;

  return (
    <div
      className="fixed inset-x-0 bottom-0 top-[44px] z-50 flex justify-end bg-black/55"
      onClick={(e) => {
        if (e.target === e.currentTarget) setChangesDrawerOpen(false);
      }}
    >
      <div className="w-[520px] max-w-[95vw] h-full bg-[#121518] border-l border-[#262C35] flex flex-col">
        <div className="flex items-center justify-between h-12 px-4 border-b border-[#262C35] bg-[#171B20] shrink-0">
          <div className="flex items-center gap-2 min-w-0">
            <h2 className="text-[14px] font-semibold text-[#E6E9EE]">Project Changes</h2>
            {gitSummary.isGitRepo && gitSummary.branch && (
              <span className="flex items-center gap-1 text-[11px] font-mono-code text-[#9AA4B2] px-1.5 py-0.5 rounded bg-[#121518] border border-[#262C35]">
                <GitBranch size={11} />
                <span>{gitSummary.branch}</span>
              </span>
            )}
          </div>
          <div className="flex items-center gap-1 shrink-0">
            <button
              type="button"
              onClick={() => void refreshWorkspace()}
              title="Refresh changes"
              className="w-7 h-7 flex items-center justify-center rounded text-[#9AA4B2] hover:text-[#E6E9EE] hover:bg-[#1E232A] cursor-pointer"
            >
              <RefreshCw size={13} />
            </button>
            <button
              type="button"
              onClick={() => setChangesDrawerOpen(false)}
              title="Close"
              className="w-7 h-7 flex items-center justify-center rounded text-[#9AA4B2] hover:text-[#E6E9EE] hover:bg-[#1E232A] cursor-pointer"
            >
              <X size={15} />
            </button>
          </div>
        </div>

        <div className="px-4 py-3 border-b border-[#262C35] bg-[#14181D] flex flex-wrap items-center justify-between gap-2 shrink-0">
          <span className="text-[12px] text-[#9AA4B2] tabular-nums">
            {!settings.workspaceRoot
              ? 'No project folder selected.'
              : gitSummary.statusLines.length > 0
                ? `${gitSummary.statusLines.length} modified file${gitSummary.statusLines.length === 1 ? '' : 's'}`
                : 'No uncommitted changes'}
          </span>
          <div className="flex items-center gap-2">
            {projectUndoCount > 0 && (
              <button
                type="button"
                onClick={() => void undoLastApply()}
                className="flex items-center gap-1.5 h-7 px-2.5 rounded bg-[#1E232A] border border-[#262C35] hover:border-[#323A46] text-[12px] text-[#E6E9EE] cursor-pointer"
              >
                <RotateCcw size={12} />
                <span>Undo Last Edit</span>
              </button>
            )}
            <button
              type="button"
              disabled={!gitSummary.diffText}
              onClick={() => {
                setChangesDrawerOpen(false);
                void sendFeedbackToGemini('diff');
              }}
              className="flex items-center gap-1.5 h-7 px-2.5 rounded bg-[#3B82F6] hover:bg-[#2563EB] disabled:opacity-40 disabled:cursor-not-allowed text-[12px] font-medium text-white cursor-pointer"
            >
              <MessageSquarePlus size={12} />
              <span>Review in Chat</span>
            </button>
          </div>
        </div>

        <div className="flex-1 min-h-0 overflow-y-auto p-4 space-y-4">
          {gitSummary.statusLines.length > 0 && (
            <div className="space-y-1.5">
              <div className="text-[11px] font-medium text-[#9AA4B2]">Modified Files</div>
              <div className="rounded-lg border border-[#262C35] bg-[#171B20] divide-y divide-[#262C35] overflow-hidden">
                {gitSummary.statusLines.map((line, i) => (
                  <div
                    key={i}
                    className="px-3 py-1.5 font-mono-code text-[11px] text-[#D8DEE9] truncate"
                  >
                    {line}
                  </div>
                ))}
              </div>
            </div>
          )}

          {gitSummary.diffText ? (
            <div className="space-y-1.5">
              <div className="text-[11px] font-medium text-[#9AA4B2]">Diff Preview</div>
              <div className="rounded-lg border border-[#262C35] bg-[#0E1012] overflow-x-auto">
                <DiffLines text={gitSummary.diffText} />
              </div>
            </div>
          ) : (
            <div className="py-12 text-center">
              <p className="text-[13px] text-[#9AA4B2]">
                {settings.workspaceRoot
                  ? 'Your project has no uncommitted edits right now.'
                  : 'Open a project folder to inspect changes made by TwinPilot.'}
              </p>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};

export const DiffLines: React.FC<{ text: string }> = ({ text }) => {
  const lines = text.split('\n');
  return (
    <pre className="m-0 py-2 font-mono-code text-[11px] leading-[1.55]">
      {lines.map((line, idx) => {
        let cls = 'text-[#C4CBD6]';
        if (line.startsWith('+') && !line.startsWith('+++')) {
          cls = 'bg-[#22C55E]/12 text-[#86EFAC]';
        } else if (line.startsWith('-') && !line.startsWith('---')) {
          cls = 'bg-[#EF4444]/12 text-[#FCA5A5]';
        } else if (
          line.startsWith('@@') ||
          line.startsWith('===') ||
          line.startsWith('---') ||
          line.startsWith('+++')
        ) {
          cls = 'text-[#93C5FD]';
        }
        return (
          <div key={idx} className={`px-3 whitespace-pre ${cls}`}>
            {line || ' '}
          </div>
        );
      })}
    </pre>
  );
};
