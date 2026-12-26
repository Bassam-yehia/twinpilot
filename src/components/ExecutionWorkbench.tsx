import React, { useMemo, useState } from 'react';
import {
  Check,
  ChevronDown,
  ChevronRight,
  FolderCode,
  Play,
  RotateCcw,
  Send,
  Square,
  Terminal,
  Trash2,
  AlertTriangle,
  ArrowUpRight,
} from 'lucide-react';
import { useStudio } from '../store/useStudioStore';

export const ExecutionWorkbench: React.FC = () => {
  const {
    settings,
    agyHealth,
    geminiAccounts,
    accountRouting,
    agyAccountMismatch,
    authBusyAccountId,
    lastAutoContext,
    pinnedFiles,
    includeGitDiff,
    handoff,
    selectedHandoffPaths,
    diffPreviews,
    undoHistory,
    agyEvents,
    agyRunning,
    terminalLogs,
    terminalRunning,
    lastTerminalError,
    lastTerminalExitCode,
    gitSummary,
    pipelineStage,
    pipelineDetail,
    mcpActivity,
    taskInput,
    lastSentTask,
    activeTab,
    cliRunning,
    setTaskInput,
    setActiveTab,
    setFilesDrawerOpen,
    setSettingsOpen,
    setIncludeGitDiff,
    toggleHandoffPath,
    sendPrompt,
    executeHandoffInAgy,
    cancelActiveRun,
    clearActivity,
    applySelectedDirectly,
    undoLastApply,
    runTerminalCommand,
    cancelTerminal,
    sendFeedbackToGemini,
    launchAgyLogin,
    connectAgyAccount,
  } = useStudio();

  const [expandedDiffId, setExpandedDiffId] = useState<string | null>(null);
  const [terminalCmd, setTerminalCmd] = useState('');
  const [showGitDiff, setShowGitDiff] = useState(false);

  const currentUndoCount = useMemo(() => {
    if (!settings.workspaceRoot) return 0;
    return undoHistory.filter((u) => u.workspaceRoot === settings.workspaceRoot).length;
  }, [settings.workspaceRoot, undoHistory]);

  const busy =
    pipelineStage === 'packing' ||
    pipelineStage === 'gemini_thinking' ||
    pipelineStage === 'parsing' ||
    pipelineStage === 'agy_executing' ||
    pipelineStage === 'reviewing' ||
    agyRunning ||
    cliRunning;

  const autoFileCount = lastAutoContext?.selectedPaths.length ?? 0;
  const comboHint =
    settings.combo === 'agy-solo'
      ? `Direct -> ${settings.agyModel} (${settings.agyEffort})`
      : settings.combo === 'direct-apply'
        ? `Gemini ${settings.geminiModel} -> Direct Safe Apply (0 AGY)`
        : `Gemini ${settings.geminiModel} -> ${settings.agyModel} (${settings.agyEffort})`;

  const handleComposerKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      void sendPrompt();
    }
  };

  return (
    <section className="flex flex-col h-full min-h-0 min-w-0 bg-[#121518] border-l border-[#262C35]">
      {/* Sleek 36px Header: 2 Focused Tabs + Optional Files Drawer Button */}
      <div className="shrink-0 flex items-center justify-between h-9 px-2 bg-[#171B20] border-b border-[#262C35]">
        <div className="flex items-center h-full gap-1">
          <button
            type="button"
            onClick={() => setActiveTab('autopilot')}
            className={`h-full px-3 text-[12px] font-medium border-b-2 transition-colors cursor-pointer flex items-center gap-1.5 ${
              activeTab === 'autopilot'
                ? 'border-[#3B82F6] text-[#E6E9EE]'
                : 'border-transparent text-[#8E98A8] hover:text-[#E6E9EE]'
            }`}
          >
            <span>Auto-Pilot</span>
            {busy && <span className="w-1.5 h-1.5 rounded-full bg-[#3B82F6]" />}
          </button>

          <button
            type="button"
            onClick={() => setActiveTab('changes')}
            className={`h-full px-3 text-[12px] font-medium border-b-2 transition-colors cursor-pointer flex items-center gap-1.5 ${
              activeTab === 'changes'
                ? 'border-[#3B82F6] text-[#E6E9EE]'
                : 'border-transparent text-[#8E98A8] hover:text-[#E6E9EE]'
            }`}
          >
            <span>Changes &amp; Terminal</span>
            {lastTerminalExitCode !== null && lastTerminalExitCode !== 0 && (
              <span className="w-1.5 h-1.5 rounded-full bg-[#EF4444]" />
            )}
          </button>
        </div>

        <div className="flex items-center gap-1 pr-1">
          <button
            type="button"
            onClick={() => setFilesDrawerOpen(true)}
            title="Inspect auto-selected files or pin specific files"
            className="flex items-center gap-1 h-6 px-2 rounded text-[11px] text-[#9AA4B2] hover:text-[#E6E9EE] hover:bg-[#1E232A] cursor-pointer"
          >
            <FolderCode size={12} />
            <span>
              {pinnedFiles.length > 0
                ? `${pinnedFiles.length} pinned`
                : autoFileCount > 0
                  ? `${autoFileCount} auto`
                  : 'Files'}
            </span>
          </button>
          {(handoff || agyEvents.length > 0) && (
            <button
              type="button"
              onClick={clearActivity}
              title="Clear thread"
              className="w-6 h-6 flex items-center justify-center rounded text-[#8E98A8] hover:text-[#E6E9EE] hover:bg-[#1E232A] cursor-pointer"
            >
              <Trash2 size={12} />
            </button>
          )}
        </div>
      </div>

      {/* Live Auto-Handoff Pipeline Bar (shown only when active or just finished) */}
      {pipelineStage !== 'idle' && (
        <div
          className={`shrink-0 flex items-center justify-between gap-2 px-3 py-1.5 border-b border-[#262C35] text-[11px] ${
            pipelineStage === 'error'
              ? 'bg-[#EF4444]/10 text-[#FCA5A5]'
              : pipelineStage === 'done'
                ? 'bg-[#22C55E]/10 text-[#86EFAC]'
                : 'bg-[#171B20] text-[#C4CBD6]'
          }`}
        >
          <div className="flex items-center gap-2 min-w-0">
            <StagePill label="Context" state={stageState(pipelineStage, 'packing')} />
            <span className="text-[#4B5563]">→</span>
            <StagePill label="Gemini" state={stageState(pipelineStage, 'gemini_thinking')} />
            <span className="text-[#4B5563]">→</span>
            <StagePill label="AGY" state={stageState(pipelineStage, 'agy_executing')} />
            <span className="text-[#8E98A8] truncate ml-1">{pipelineDetail}</span>
          </div>
          {busy && (
            <button
              type="button"
              onClick={() => void cancelActiveRun()}
              className="flex items-center gap-1 h-5 px-2 rounded bg-[#EF4444]/20 text-[#FCA5A5] hover:bg-[#EF4444]/30 cursor-pointer shrink-0"
            >
              <Square size={9} />
              <span>Stop</span>
            </button>
          )}
        </div>
      )}

      {/* Subtle AGY Auth or Account Mismatch Notice */}
      {agyHealth.status !== 'ready' && settings.combo !== 'direct-apply' ? (
        <div className="shrink-0 flex items-center justify-between gap-2 px-3 py-1.5 bg-[#F59E0B]/10 border-b border-[#F59E0B]/20 text-[11px] text-[#FCD34D]">
          <div className="flex items-center gap-1.5 min-w-0">
            <AlertTriangle size={12} className="shrink-0" />
            <span className="truncate">
              {agyHealth.status === 'needs_login'
                ? 'Antigravity CLI needs a one-time sign-in to run automatically.'
                : agyHealth.message}
            </span>
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            {agyHealth.status === 'needs_login' && (
              <button
                type="button"
                onClick={() => void launchAgyLogin()}
                className="h-5 px-2 rounded bg-[#F59E0B] text-[#0E1012] font-medium cursor-pointer"
              >
                Sign In
              </button>
            )}
            <button
              type="button"
              onClick={() => setSettingsOpen(true)}
              className="h-5 px-2 rounded bg-[#1E232A] text-[#E6E9EE] cursor-pointer"
            >
              Settings
            </button>
          </div>
        </div>
      ) : (
        agyHealth.status === 'ready' &&
        agyAccountMismatch &&
        accountRouting.executorAccountId &&
        settings.combo !== 'direct-apply' && (() => {
          const wantAcct = geminiAccounts.find((a) => a.id === accountRouting.executorAccountId);
          const curAcct = geminiAccounts.find((a) => a.id === accountRouting.activeAgyAccountId);
          const wantName = wantAcct?.email || wantAcct?.label || 'assigned account';
          const curName = curAcct?.email || curAcct?.label || 'another account';
          const switching = authBusyAccountId === accountRouting.executorAccountId;
          return (
            <div className="shrink-0 flex items-center justify-between gap-2 px-3 py-1.5 bg-[#F59E0B]/10 border-b border-[#F59E0B]/20 text-[11px] text-[#FCD34D]">
              <div className="flex items-center gap-1.5 min-w-0">
                <AlertTriangle size={12} className="shrink-0" />
                <span className="truncate">
                  Executor is set to {wantName}, but Antigravity CLI is currently on {curName}.
                </span>
              </div>
              <button
                type="button"
                disabled={switching}
                onClick={() => void connectAgyAccount(accountRouting.executorAccountId!)}
                className="h-5 px-2 rounded bg-[#F59E0B] disabled:opacity-50 text-[#0E1012] font-medium cursor-pointer shrink-0"
              >
                {switching ? 'Switching...' : 'Switch AGY Now'}
              </button>
            </div>
          );
        })()
      )}

      {/* VIEW 1: Unified Auto-Pilot Thread */}
      {activeTab === 'autopilot' && (
        <div className="flex-1 min-h-0 flex flex-col">
          <div className="flex-1 min-h-0 overflow-y-auto px-4 py-4 space-y-4">
            {!lastSentTask && !handoff && agyEvents.length === 0 && mcpActivity.length === 0 ? (
              <div className="h-full flex flex-col items-center justify-center text-center px-6 py-10">
                <p className="text-[14px] font-medium text-[#E6E9EE]">
                  Ask once. TwinPilot handles the handoff.
                </p>
                <p className="text-[12px] text-[#8E98A8] mt-1.5 max-w-[340px] leading-relaxed">
                  Works both ways locally: ask here to hand off Gemini → Antigravity, or ask Antigravity directly and it delegates thinking &amp; code to your Gemini App automatically.
                </p>
              </div>
            ) : (
              <>
                {mcpActivity.length > 0 && (
                  <div className="space-y-1.5">
                    <div className="text-[11px] font-semibold uppercase tracking-[0.06em] text-[#9AA4B2]">
                      Antigravity → Gemini Handoffs
                    </div>
                    <div className="border border-[#262C35] rounded divide-y divide-[#262C35] overflow-hidden bg-[#171B20]">
                      {mcpActivity.slice(0, 4).map((m) => (
                        <div key={m.id} className="px-2.5 py-1.5 flex items-center justify-between gap-2 text-[11px]">
                          <span className="text-[#C4CBD6] truncate">{m.preview}</span>
                          <span
                            className={`font-mono-code shrink-0 ${
                              m.phase === 'completed'
                                ? 'text-[#22C55E]'
                                : m.phase === 'failed'
                                  ? 'text-[#EF4444]'
                                  : 'text-[#60A5FA]'
                            }`}
                          >
                            {m.phase === 'completed'
                              ? `done ${Math.round((m.durationMs ?? 0) / 1000)}s`
                              : m.phase}
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
                {/* User Task Bubble + Auto-Attached Context Summary */}
                {lastSentTask && (
                  <div className="space-y-1.5">
                    <div className="text-[13px] text-[#E6E9EE] font-medium leading-relaxed bg-[#171B20] border border-[#262C35] rounded-md px-3 py-2">
                      {lastSentTask}
                    </div>
                    {lastAutoContext && lastAutoContext.selectedPaths.length > 0 && (
                      <details className="text-[11px] text-[#8E98A8]">
                        <summary className="cursor-pointer hover:text-[#C4CBD6] select-none">
                          {lastAutoContext.reasonSummary}
                        </summary>
                        <div className="mt-1.5 pl-3 border-l border-[#262C35] space-y-0.5 font-mono-code text-[11px]">
                          {lastAutoContext.scores.map((s) => (
                            <div key={s.path} className="flex justify-between gap-3">
                              <span className="text-[#C4CBD6] truncate">{s.path}</span>
                              <span className="text-[#6E7887] shrink-0">{s.reason}</span>
                            </div>
                          ))}
                        </div>
                      </details>
                    )}
                  </div>
                )}

                {/* Gemini Extracted Plan & File Diffs */}
                {handoff && (
                  <div className="space-y-3 border-t border-[#262C35] pt-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-[11px] font-semibold uppercase tracking-[0.06em] text-[#9AA4B2]">
                        Gemini Output · {handoff.fileBlocks.length} file{handoff.fileBlocks.length === 1 ? '' : 's'}
                      </span>
                      <div className="flex items-center gap-1.5">
                        {handoff.fileBlocks.length > 0 && (
                          <button
                            type="button"
                            onClick={() => void applySelectedDirectly()}
                            className="flex items-center gap-1 h-6 px-2 rounded bg-[#1E232A] border border-[#262C35] hover:border-[#323A46] text-[11px] text-[#E6E9EE] cursor-pointer"
                          >
                            <Check size={11} className="text-[#22C55E]" />
                            <span>Apply Direct</span>
                          </button>
                        )}
                        {currentUndoCount > 0 && (
                          <button
                            type="button"
                            onClick={() => void undoLastApply()}
                            className="flex items-center gap-1 h-6 px-2 rounded bg-[#1E232A] border border-[#262C35] text-[11px] text-[#C4CBD6] cursor-pointer"
                          >
                            <RotateCcw size={10} />
                            <span>Undo</span>
                          </button>
                        )}
                        <button
                          type="button"
                          disabled={agyRunning}
                          onClick={() => void executeHandoffInAgy()}
                          className="flex items-center gap-1 h-6 px-2 rounded bg-[#1E232A] border border-[#262C35] hover:border-[#323A46] disabled:opacity-40 text-[11px] text-[#E6E9EE] cursor-pointer"
                        >
                          <Play size={10} />
                          <span>Run in AGY</span>
                        </button>
                      </div>
                    </div>

                    {handoff.summary && (
                      <p className="text-[12px] text-[#C4CBD6] leading-relaxed">
                        {handoff.summary}
                      </p>
                    )}

                    {handoff.fileBlocks.length > 0 && (
                      <div className="border border-[#262C35] rounded divide-y divide-[#262C35] overflow-hidden">
                        {handoff.fileBlocks.map((block) => {
                          const preview = diffPreviews.find((p) => p.id === block.id);
                          const checked = selectedHandoffPaths.includes(block.path);
                          const isOpen = expandedDiffId === block.id;
                          return (
                            <div key={block.id} className="bg-[#171B20]">
                              <div className="flex items-center justify-between gap-2 px-2.5 h-8 hover:bg-[#1E232A]">
                                <div className="flex items-center gap-2 min-w-0">
                                  <input
                                    type="checkbox"
                                    checked={checked}
                                    onChange={() => toggleHandoffPath(block.path)}
                                    className="w-3.5 h-3.5 shrink-0 cursor-pointer"
                                  />
                                  <button
                                    type="button"
                                    onClick={() => setExpandedDiffId(isOpen ? null : block.id)}
                                    className="flex items-center gap-1.5 min-w-0 text-left cursor-pointer"
                                  >
                                    {isOpen ? (
                                      <ChevronDown size={12} className="text-[#7F8A9A] shrink-0" />
                                    ) : (
                                      <ChevronRight size={12} className="text-[#7F8A9A] shrink-0" />
                                    )}
                                    <span className="font-mono-code text-[11px] text-[#E6E9EE] truncate">
                                      {block.path}
                                    </span>
                                  </button>
                                </div>
                                <div className="flex items-center gap-2 text-[11px] font-mono-code tabular-nums shrink-0">
                                  {preview?.status === 'unsafe' ? (
                                    <span className="text-[#EF4444]">review</span>
                                  ) : preview ? (
                                    <>
                                      <span className="text-[#22C55E]">+{preview.additions}</span>
                                      <span className="text-[#EF4444]">-{preview.deletions}</span>
                                    </>
                                  ) : (
                                    <span className="text-[#7F8A9A]">{block.language}</span>
                                  )}
                                </div>
                              </div>
                              {isOpen && (
                                <div className="border-t border-[#262C35] bg-[#0E1012] max-h-[220px] overflow-auto">
                                  <DiffCodeView text={preview?.unifiedDiff || block.content} />
                                </div>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>
                )}

                {/* Antigravity Live Execution Stream */}
                {agyEvents.length > 0 && (
                  <div className="space-y-2 border-t border-[#262C35] pt-3">
                    <div className="flex items-center justify-between">
                      <span className="text-[11px] font-semibold uppercase tracking-[0.06em] text-[#9AA4B2]">
                        Antigravity Execution
                      </span>
                      <button
                        type="button"
                        onClick={() => void sendFeedbackToGemini('diff')}
                        className="flex items-center gap-1 text-[11px] text-[#93C5FD] hover:underline cursor-pointer"
                      >
                        <span>Review Diff in Gemini</span>
                        <ArrowUpRight size={11} />
                      </button>
                    </div>

                    {agyEvents.map((evt) => {
                      if (evt.kind === 'thought') {
                        return (
                          <details
                            key={evt.id}
                            className="rounded border border-[#262C35] bg-[#14181D] px-2.5 py-1 text-[11px]"
                          >
                            <summary className="cursor-pointer text-[#F59E0B]">Thinking</summary>
                            <pre className="mt-1 font-mono-code text-[#9AA4B2] whitespace-pre-wrap">
                              {evt.text}
                            </pre>
                          </details>
                        );
                      }
                      if (evt.kind === 'tool_use') {
                        return (
                          <div
                            key={evt.id}
                            className="text-[11px] font-mono-code text-[#93C5FD] px-2.5 py-1 rounded bg-[#171B20] border border-[#262C35]"
                          >
                            {evt.toolName}
                          </div>
                        );
                      }
                      if (evt.kind === 'tool_result') {
                        return (
                          <details
                            key={evt.id}
                            className="rounded border border-[#262C35] bg-[#0E1012] px-2.5 py-1 text-[11px]"
                          >
                            <summary className="cursor-pointer text-[#8E98A8] font-mono-code">
                              Output{evt.toolName ? ` (${evt.toolName})` : ''}
                            </summary>
                            <pre className="mt-1 font-mono-code text-[#C4CBD6] whitespace-pre-wrap max-h-40 overflow-auto">
                              {evt.toolResult}
                            </pre>
                          </details>
                        );
                      }
                      if (evt.kind === 'error') {
                        return (
                          <div
                            key={evt.id}
                            className="rounded border border-[#EF4444]/40 bg-[#EF4444]/10 px-2.5 py-1.5 text-[11px] font-mono-code text-[#FCA5A5] whitespace-pre-wrap"
                          >
                            {evt.text}
                          </div>
                        );
                      }
                      if (evt.kind === 'meta' || evt.kind === 'done') {
                        return (
                          <div key={evt.id} className="text-[11px] font-mono-code text-[#7F8A9A]">
                            {evt.text}
                          </div>
                        );
                      }
                      return (
                        <div key={evt.id} className="text-[12px] text-[#E6E9EE] whitespace-pre-wrap">
                          {evt.text}
                        </div>
                      );
                    })}
                  </div>
                )}
              </>
            )}
          </div>

          {/* Single Unified Composer (Antigravity-style) */}
          <div className="shrink-0 p-3 border-t border-[#262C35] bg-[#14181D]">
            <div className="rounded-md bg-[#0E1012] border border-[#262C35] focus-within:border-[#3B82F6] transition-colors">
              <textarea
                value={taskInput}
                onChange={(e) => setTaskInput(e.target.value)}
                onKeyDown={handleComposerKeyDown}
                rows={2}
                placeholder="Describe what to build or fix — TwinPilot auto-picks files and hands off between Gemini & Antigravity..."
                className="w-full resize-none bg-transparent px-3 pt-2.5 pb-1 text-[13px] text-[#E6E9EE] placeholder:text-[#6E7887] min-h-[52px] max-h-[140px] focus:outline-none"
              />
              <div className="flex items-center justify-between gap-2 px-2.5 pb-2 pt-1">
                <div className="flex items-center gap-2 text-[11px] text-[#7F8A9A] min-w-0">
                  <button
                    type="button"
                    onClick={() => setIncludeGitDiff(!includeGitDiff)}
                    className={`px-1.5 py-0.5 rounded border cursor-pointer shrink-0 ${
                      includeGitDiff
                        ? 'border-[#3B82F6]/50 text-[#93C5FD] bg-[#3B82F6]/10'
                        : 'border-[#262C35] text-[#8E98A8] hover:text-[#E6E9EE]'
                    }`}
                  >
                    + Diff
                  </button>
                  <span className="truncate">{comboHint}</span>
                </div>

                {busy ? (
                  <button
                    type="button"
                    onClick={() => void cancelActiveRun()}
                    className="h-7 px-3 rounded bg-[#EF4444] hover:bg-[#DC2626] text-white text-[12px] font-medium flex items-center gap-1.5 cursor-pointer shrink-0"
                  >
                    <Square size={10} />
                    <span>Stop</span>
                  </button>
                ) : (
                  <button
                    type="button"
                    disabled={!taskInput.trim()}
                    onClick={() => void sendPrompt()}
                    className="h-7 px-3 rounded bg-[#3B82F6] hover:bg-[#2563EB] disabled:opacity-40 disabled:cursor-not-allowed text-white text-[12px] font-medium flex items-center gap-1.5 cursor-pointer shrink-0"
                  >
                    <Send size={12} />
                    <span>Send</span>
                  </button>
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* VIEW 2: Changes & Terminal */}
      {activeTab === 'changes' && (
        <div className="flex-1 min-h-0 flex flex-col">
          <div className="shrink-0 flex flex-wrap items-center justify-between gap-2 px-3 py-2 border-b border-[#262C35] bg-[#14181D]">
            <div className="flex items-center gap-1.5">
              {['npm test', 'npm run build', 'git status'].map((preset) => (
                <button
                  key={preset}
                  type="button"
                  onClick={() => {
                    setShowGitDiff(false);
                    void runTerminalCommand(preset);
                  }}
                  className="h-6 px-2 rounded bg-[#1E232A] border border-[#262C35] hover:border-[#323A46] font-mono-code text-[11px] text-[#C4CBD6] cursor-pointer"
                >
                  {preset}
                </button>
              ))}
              <button
                type="button"
                onClick={() => setShowGitDiff(!showGitDiff)}
                className={`h-6 px-2 rounded border text-[11px] cursor-pointer ${
                  showGitDiff
                    ? 'bg-[#3B82F6]/15 border-[#3B82F6]/50 text-[#93C5FD]'
                    : 'bg-[#1E232A] border-[#262C35] text-[#C4CBD6]'
                }`}
              >
                Git Diff
              </button>
            </div>

            <div className="flex items-center gap-1.5">
              <button
                type="button"
                disabled={!lastTerminalError}
                onClick={() => void sendFeedbackToGemini('error')}
                className="h-6 px-2 rounded bg-[#EF4444]/15 border border-[#EF4444]/40 text-[#FCA5A5] disabled:opacity-35 text-[11px] cursor-pointer"
              >
                Fix Error in Gemini
              </button>
              <button
                type="button"
                disabled={!gitSummary.diffText}
                onClick={() => void sendFeedbackToGemini('diff')}
                className="h-6 px-2 rounded bg-[#3B82F6]/15 border border-[#3B82F6]/40 text-[#93C5FD] disabled:opacity-35 text-[11px] cursor-pointer"
              >
                Review Diff
              </button>
            </div>
          </div>

          <div className="flex-1 min-h-0 overflow-auto bg-[#0E1012] p-3 font-mono-code text-[11px]">
            {showGitDiff ? (
              gitSummary.diffText ? (
                <DiffCodeView text={gitSummary.diffText} />
              ) : (
                <p className="text-[#7F8A9A]">Working tree is clean.</p>
              )
            ) : terminalLogs.length === 0 ? (
              <div className="text-[#7F8A9A] flex items-center gap-2">
                <Terminal size={13} />
                <span>Run a build or test command below.</span>
              </div>
            ) : (
              terminalLogs.map((ev, i) => (
                <span
                  key={`${ev.runId}_${i}`}
                  className={`whitespace-pre-wrap ${
                    ev.stream === 'stderr'
                      ? 'text-[#FCA5A5]'
                      : ev.stream === 'system'
                        ? 'text-[#93C5FD]'
                        : ev.stream === 'exit'
                          ? ev.exitCode === 0
                            ? 'text-[#22C55E]'
                            : 'text-[#EF4444]'
                          : 'text-[#D2D7E0]'
                  }`}
                >
                  {ev.text}
                </span>
              ))
            )}
          </div>

          <div className="shrink-0 flex gap-2 p-2.5 border-t border-[#262C35] bg-[#171B20]">
            <input
              type="text"
              value={terminalCmd}
              onChange={(e) => setTerminalCmd(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && terminalCmd.trim()) {
                  setShowGitDiff(false);
                  void runTerminalCommand(terminalCmd);
                  setTerminalCmd('');
                }
              }}
              placeholder="PowerShell command..."
              className="flex-1 h-8 px-2.5 rounded bg-[#121518] border border-[#262C35] font-mono-code text-[12px] text-[#E6E9EE] placeholder:text-[#6E7887]"
            />
            {terminalRunning ? (
              <button
                type="button"
                onClick={() => void cancelTerminal()}
                className="h-8 px-3 rounded bg-[#EF4444] text-white text-[12px] font-medium cursor-pointer"
              >
                Stop
              </button>
            ) : (
              <button
                type="button"
                disabled={!terminalCmd.trim()}
                onClick={() => {
                  setShowGitDiff(false);
                  void runTerminalCommand(terminalCmd);
                  setTerminalCmd('');
                }}
                className="h-8 px-3 rounded bg-[#1E232A] border border-[#262C35] hover:border-[#323A46] disabled:opacity-40 text-[#E6E9EE] text-[12px] font-medium cursor-pointer"
              >
                Run
              </button>
            )}
          </div>
        </div>
      )}
    </section>
  );
};

function stageState(
  current: string,
  target: 'packing' | 'gemini_thinking' | 'agy_executing',
): 'done' | 'active' | 'idle' {
  const order = ['packing', 'gemini_thinking', 'parsing', 'agy_executing', 'reviewing', 'done'];
  const cIdx = order.indexOf(current);
  const tIdx = order.indexOf(target);
  if (current === 'done') return 'done';
  if (current === 'error') return 'idle';
  if (current === target || (target === 'gemini_thinking' && (current === 'parsing' || current === 'reviewing'))) {
    return 'active';
  }
  return cIdx > tIdx ? 'done' : 'idle';
}

const StagePill: React.FC<{ label: string; state: 'done' | 'active' | 'idle' }> = ({
  label,
  state,
}) => (
  <span
    className={`font-medium shrink-0 ${
      state === 'active'
        ? 'text-[#60A5FA]'
        : state === 'done'
          ? 'text-[#22C55E]'
          : 'text-[#6E7887]'
    }`}
  >
    {label}
  </span>
);

const DiffCodeView: React.FC<{ text: string }> = ({ text }) => {
  const lines = text.split('\n');
  return (
    <pre className="m-0 py-1.5 font-mono-code text-[11px] leading-[1.5]">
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
