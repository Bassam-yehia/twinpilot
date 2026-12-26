import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowUp,
  BookOpen,
  Brain,
  Check,
  ChevronDown,
  ChevronRight,
  FileArchive,
  FileCode2,
  FilePenLine,
  FileText,
  FolderOpen,
  FolderPlus,
  FolderSearch,
  Image as ImageIcon,
  Loader2,
  LogIn,
  Paperclip,
  Play,
  Plug,
  RotateCcw,
  Search,
  Slash,
  Square,
  Terminal,
  Upload,
  X,
} from 'lucide-react';
import {
  formatFriendlyModelLabel,
  formatStepDuration,
  summarizeDuration,
} from '../../shared/activityFormatter';
import { normalizeGeminiModelId, resolvePreferredGeminiModel } from '../../shared/modelCatalog';
import { WORKFLOW_COMBOS, derivePermissionMode } from '../../shared/presets';
import {
  filterSlashCommands,
  getSlashAutocompleteQuery,
} from '../../shared/slashCommands';
import type {
  ChatAttachment,
  ChatAttachmentSummary,
  ChatTurn,
  ChatWorkStepKind,
} from '../../shared/types';
import { useStudio } from '../store/useStudioStore';
import { DiffLines } from './ChangesDrawer';
import {
  AgyModelPopover,
  GeminiModelPopover,
  ModelPickerTrigger,
  PermissionPickerTrigger,
  PermissionPopover,
  formatEffortShortLabel,
  formatGeminiModelLabel,
  formatGeminiShortLabel,
  parseAgyModelSelection,
} from './ModelPicker';
import { SimpleMarkdown } from './SimpleMarkdown';

const STARTER_PROMPTS = [
  'Explain how this project is organized',
  'Find and fix the most important bug',
  'Help me plan and add a new feature',
];

export const UnifiedChatView: React.FC = () => {
  const {
    settings,
    agyHealth,
    geminiStatus,
    bridgeStatus,
    projectBrief,
    slashCommands,
    savedWorkspaces,
    geminiAccounts,
    activeGeminiAccountId,
    authBusyAccountId,
    authBusy,
    turns,
    taskInput,
    pinnedFiles,
    pendingAttachments,
    lastAutoContext,
    mcpActivity,
    pipelineStage,
    agyRunning,
    cliRunning,
    undoHistory,
    setTaskInput,
    setFilesDrawerOpen,
    setBriefDrawerOpen,
    setSettingsOpen,
    addAttachmentsFromPaths,
    pickAttachmentFiles,
    pickAttachmentFolders,
    removePendingAttachment,
    openAttachmentAsProject,
    selectCombo,
    selectGeminiModel,
    selectGeminiEffort,
    selectAgyModelFamily,
    selectAgyEffort,
    selectPermissionMode,
    refreshAgyHealth,
    refreshGeminiModels,
    pickAndAttachWorkspace,
    createAndAttachProject,
    attachWorkspaceToCurrentChat,
    connectWorkspaceAndBuildTurn,
    sendPrompt,
    cancelActiveRun,
    signInUnified,
    signInGeminiWeb,
    connectAgyAccount,
    startBrowserGeminiSignIn,
    toggleTurnFilePath,
    applyTurnDirectly,
    executeTurnInAgy,
    undoLastApply,
  } = useStudio();

  const [openPicker, setOpenPicker] = useState<'gemini' | 'agy' | 'permission' | 'attach' | null>(null);
  const [slashIndex, setSlashIndex] = useState(0);
  const [slashDismissed, setSlashDismissed] = useState(false);
  const [cursorPos, setCursorPos] = useState(0);
  const [isDraggingFiles, setIsDraggingFiles] = useState(false);
  const dragDepthRef = useRef(0);
  const attachMenuRef = useRef<HTMLDivElement | null>(null);
  const currentPermission = derivePermissionMode(settings);

  const scrollEndRef = useRef<HTMLDivElement | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);

  const slashQuery = useMemo(
    () => (slashDismissed ? null : getSlashAutocompleteQuery(taskInput, cursorPos)),
    [slashDismissed, taskInput, cursorPos],
  );
  const matchingSlashCommands = useMemo(
    () => (slashQuery ? filterSlashCommands(slashQuery.token, slashCommands) : []),
    [slashQuery, slashCommands],
  );
  const slashMenuOpen = Boolean(slashQuery && matchingSlashCommands.length > 0);

  useEffect(() => {
    setSlashIndex(0);
  }, [slashQuery?.token]);

  const applySlashCommand = (cmdName: string, runImmediately: boolean) => {
    const def = slashCommands.find((c) => c.name === cmdName);
    if (!slashQuery || !def) return;
    const before = taskInput.slice(0, slashQuery.start);
    const after = taskInput.slice(slashQuery.end);
    const isStandaloneImmediate = Boolean(def.immediate && !after.trim());
    if (runImmediately && isStandaloneImmediate) {
      setTaskInput('');
      setCursorPos(0);
      setSlashDismissed(false);
      void sendPrompt(`/${def.name}`);
      return;
    }
    const inserted = `/${def.name} `;
    const nextVal = `${before}${inserted}${after.replace(/^\s+/, '')}`;
    const nextPos = before.length + inserted.length;
    setTaskInput(nextVal);
    setCursorPos(nextPos);
    setSlashDismissed(true);
    requestAnimationFrame(() => {
      if (textareaRef.current) {
        textareaRef.current.focus();
        textareaRef.current.setSelectionRange(nextPos, nextPos);
      }
    });
  };

  useEffect(() => {
    if (openPicker !== 'attach') return;
    const onDown = (e: MouseEvent) => {
      const target = e.target as HTMLElement | null;
      if (target?.closest('[data-picker-trigger="attach"]')) return;
      if (attachMenuRef.current && !attachMenuRef.current.contains(e.target as Node)) {
        setOpenPicker(null);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpenPicker(null);
    };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [openPicker]);

  const hasDraggedFiles = (e: React.DragEvent) =>
    Array.from(e.dataTransfer?.types ?? []).includes('Files');

  const handleDragEnter = (e: React.DragEvent) => {
    if (!hasDraggedFiles(e)) return;
    e.preventDefault();
    dragDepthRef.current += 1;
    setIsDraggingFiles(true);
  };

  const handleDragOver = (e: React.DragEvent) => {
    if (!hasDraggedFiles(e)) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = 'copy';
  };

  const handleDragLeave = (e: React.DragEvent) => {
    if (!hasDraggedFiles(e)) return;
    e.preventDefault();
    dragDepthRef.current = Math.max(0, dragDepthRef.current - 1);
    if (dragDepthRef.current === 0) {
      setIsDraggingFiles(false);
    }
  };

  const handleDrop = (e: React.DragEvent) => {
    if (!hasDraggedFiles(e)) return;
    e.preventDefault();
    dragDepthRef.current = 0;
    setIsDraggingFiles(false);
    const files = Array.from(e.dataTransfer.files ?? []);
    const paths = files
      .map((f) => window.twinpilot?.app.getPathForFile(f) || '')
      .filter((p) => p.trim().length > 0);
    if (paths.length > 0) {
      void addAttachmentsFromPaths(paths);
    }
  };

  const busy =
    pipelineStage === 'packing' ||
    pipelineStage === 'gemini_thinking' ||
    pipelineStage === 'parsing' ||
    pipelineStage === 'agy_executing' ||
    pipelineStage === 'reviewing' ||
    agyRunning ||
    cliRunning;

  const activeCombo =
    WORKFLOW_COMBOS.find((c) => c.id === settings.combo) ?? WORKFLOW_COMBOS[0];

  const resolvedPresetGemini = useMemo(() => {
    const preferredIds =
      activeCombo.id === 'think-build-review'
        ? ['gemini-neon', 'neon', 'gemini-3-pro', 'pro']
        : activeCombo.id === 'fast-pair'
          ? ['gemini-helium', 'helium', 'gemini-hydrogen', 'hydrogen', 'fast']
          : ['gemini-helium', 'helium', 'gemini-3-flash', 'thinking'];
    return resolvePreferredGeminiModel(
      preferredIds,
      activeCombo.defaultGeminiEffort,
      geminiStatus.discoveredModels,
      geminiStatus.discoveredThinkingLevels,
    );
  }, [activeCombo, geminiStatus.discoveredModels, geminiStatus.discoveredThinkingLevels]);

  const isCustomPair =
    (activeCombo.usesGemini &&
      (normalizeGeminiModelId(settings.geminiModel, geminiStatus.discoveredModels) !==
        resolvedPresetGemini.modelId ||
        String(settings.geminiEffort).toLowerCase() !==
          String(resolvedPresetGemini.thinkingLevel).toLowerCase())) ||
    (activeCombo.usesAgy &&
      (settings.agyModel !== activeCombo.defaultAgyModel ||
        (activeCombo.defaultAgyModel !== 'auto' &&
          settings.agyEffort !== activeCombo.defaultAgyEffort)));

  const workspaceName = settings.workspaceRoot
    ? settings.workspaceRoot.split(/[\\/]/).filter(Boolean).pop() ?? settings.workspaceRoot
    : null;

  const isGeminiWebMode = settings.geminiConnector === 'gemini-web';
  const isUnifiedMode = settings.geminiConnector === 'unified-oauth';
  const isBrowserMode = settings.geminiConnector === 'chrome-bridge';
  const needsGeminiAuth =
    !isUnifiedMode &&
    activeCombo.usesGemini &&
    (isGeminiWebMode || isBrowserMode
      ? geminiStatus.state !== 'ready' && geminiStatus.state !== 'generating'
      : settings.geminiConnector === 'embedded' && geminiStatus.state === 'signed_out');
  const needsAgyAuth = (isUnifiedMode || activeCombo.usesAgy) && agyHealth.status !== 'ready';
  const needsSignIn = isUnifiedMode ? agyHealth.status !== 'ready' : needsGeminiAuth || needsAgyAuth;

  const primaryAccount =
    geminiAccounts.find((a) => a.id === activeGeminiAccountId) ?? geminiAccounts[0];
  const signingIn = Boolean(primaryAccount && authBusyAccountId === primaryAccount.id);

  const latestMcp = mcpActivity[0] ?? null;

  useEffect(() => {
    scrollEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }, [turns.length, turns[turns.length - 1]?.workSteps.length, turns[turns.length - 1]?.assistantText]);

  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(180, Math.max(48, el.scrollHeight))}px`;
  }, [taskInput]);

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (slashMenuOpen) {
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        setSlashIndex((i) => (i + 1) % matchingSlashCommands.length);
        return;
      }
      if (e.key === 'ArrowUp') {
        e.preventDefault();
        setSlashIndex((i) => (i - 1 + matchingSlashCommands.length) % matchingSlashCommands.length);
        return;
      }
      if (e.key === 'Tab') {
        e.preventDefault();
        const picked = matchingSlashCommands[slashIndex] ?? matchingSlashCommands[0];
        if (picked) applySlashCommand(picked.name, false);
        return;
      }
      if (e.key === 'Escape') {
        e.preventDefault();
        setSlashDismissed(true);
        return;
      }
      if (e.key === 'Enter' && !e.shiftKey) {
        const picked = matchingSlashCommands[slashIndex] ?? matchingSlashCommands[0];
        if (picked && slashQuery && `/${picked.name}` !== `/${slashQuery.token}`) {
          e.preventDefault();
          applySlashCommand(picked.name, true);
          return;
        }
        if (picked?.immediate) {
          e.preventDefault();
          applySlashCommand(picked.name, true);
          return;
        }
      }
    }
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      if (!busy && (taskInput.trim() || pendingAttachments.length > 0)) {
        setSlashDismissed(false);
        void sendPrompt();
      }
    }
  };

  const fileBadgeCount =
    pinnedFiles.length > 0 ? pinnedFiles.length : lastAutoContext?.selectedPaths.length ?? 0;

  return (
    <div
      className="relative flex-1 min-h-0 flex flex-col bg-[#121518]"
      onDragEnter={handleDragEnter}
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
      onDrop={handleDrop}
    >
      {isDraggingFiles && (
        <div className="pointer-events-none absolute inset-3 z-40 rounded-2xl bg-[#0E1012]/90 border-2 border-dashed border-[#3B82F6]/80 flex flex-col items-center justify-center text-center px-6">
          <div className="w-11 h-11 rounded-xl bg-[#171B20] border border-[#2A313C] flex items-center justify-center mb-3">
            <Upload size={20} className="text-[#3B82F6]" />
          </div>
          <div className="text-[15px] font-semibold text-[#F0F3F8]">
            {settings.workspaceRoot ? 'Drop to attach to chat' : 'Drop to open or attach'}
          </div>
          <div className="text-[12.5px] text-[#9AA4B2] mt-1 max-w-[380px]">
            {settings.workspaceRoot
              ? 'Folders, code files, ZIP archives, images, or documents.'
              : 'Drop a single folder to open it as your active project, or drop files and ZIPs to chat about them.'}
          </div>
        </div>
      )}
      {/* Scrollable Conversation Area */}
      <div className="flex-1 min-h-0 overflow-y-auto">
        <div className="max-w-[780px] w-full mx-auto px-5 py-6 flex flex-col min-h-full">
          {/* Subtle live note when Antigravity externally delegates to Gemini in background */}
          {latestMcp && (
            <div className="mb-4 px-3 py-2 rounded-lg bg-[#171B20] border border-[#262C35] flex items-center justify-between gap-3 text-[12px]">
              <span className="text-[#C4CBD6] truncate">
                {latestMcp.phase === 'started'
                  ? `Working with Gemini (${latestMcp.model || 'Thinking'}) in the background...`
                  : latestMcp.phase === 'completed'
                    ? `Completed background Gemini request in ${Math.max(1, Math.round((latestMcp.durationMs ?? 0) / 1000))}s`
                    : `Background request issue: ${latestMcp.preview}`}
              </span>
              <span
                className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                  latestMcp.phase === 'completed'
                    ? 'bg-[#22C55E]'
                    : latestMcp.phase === 'failed'
                      ? 'bg-[#EF4444]'
                      : 'bg-[#3B82F6]'
                }`}
              />
            </div>
          )}

          {turns.length === 0 ? (
            <div className="flex-1 flex flex-col items-center justify-center text-center py-8">
              <h1 className="text-[22px] font-semibold tracking-[-0.02em] text-[#F0F3F8]">
                {workspaceName ? `Working in ${workspaceName}` : 'New Chat'}
              </h1>
              <p className="text-[14px] text-[#9AA4B2] mt-2 max-w-[480px] leading-relaxed text-balance">
                {workspaceName
                  ? 'Ask once. Gemini thinks with full project & Antigravity context, and Antigravity applies changes live.'
                  : 'Chat naturally, type / for commands, or connect a project folder whenever you are ready to build.'}
              </p>

              {/* Calm inline sign-in prompt only when needed */}
              {needsSignIn && (() => {
                if (isGeminiWebMode && needsGeminiAuth) {
                  return (
                    <div className="mt-6 w-full max-w-[540px] rounded-xl bg-[#171B20] border border-[#262C35] px-4 py-3.5 flex items-center justify-between gap-4 text-left">
                      <div className="min-w-0">
                        <div className="text-[13px] font-medium text-[#E6E9EE]">Connect Gemini Chat</div>
                        <div className="text-[12px] text-[#8E98A8] mt-0.5 leading-snug">
                          Uses your real Gemini Chat quota for thinking & planning. Signs in once in Chrome, then runs invisibly in the background.
                        </div>
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        <button
                          type="button"
                          disabled={authBusy}
                          onClick={() => void signInGeminiWeb(primaryAccount?.id)}
                          className="flex items-center gap-1.5 h-8 px-3 rounded-lg bg-[#3B82F6] hover:bg-[#2563EB] disabled:opacity-50 text-white text-[12px] font-medium cursor-pointer whitespace-nowrap"
                        >
                          <LogIn size={13} />
                          <span>{authBusy ? 'Waiting...' : 'Sign in to Gemini Chat'}</span>
                        </button>
                      </div>
                    </div>
                  );
                }

                if (isUnifiedMode) {
                  return (
                    <div className="mt-6 w-full max-w-[500px] rounded-xl bg-[#171B20] border border-[#262C35] px-4 py-3.5 flex items-center justify-between gap-4 text-left">
                      <div className="min-w-0">
                        <div className="text-[13px] font-medium text-[#E6E9EE]">Sign in with Google</div>
                        <div className="text-[12px] text-[#8E98A8] mt-0.5 leading-snug">
                          One sign-in connects both Gemini and Antigravity. No browser tab needs to stay open.
                        </div>
                      </div>
                      <button
                        type="button"
                        disabled={authBusy}
                        onClick={() => void signInUnified()}
                        className="flex items-center gap-1.5 h-8 px-3 rounded-lg bg-[#3B82F6] hover:bg-[#2563EB] disabled:opacity-50 text-white text-[12px] font-medium cursor-pointer whitespace-nowrap shrink-0"
                      >
                        <LogIn size={13} />
                        <span>{authBusy ? 'Waiting...' : 'Sign in with Google'}</span>
                      </button>
                    </div>
                  );
                }

                if (!primaryAccount) return null;
                const browserNeedsExtension = isBrowserMode && bridgeStatus.connectedClients === 0;
                const browserNeedsLogin = isBrowserMode && !browserNeedsExtension && geminiStatus.state === 'signed_out';
                const heading = needsGeminiAuth
                  ? browserNeedsExtension
                    ? 'Connect Gemini in your browser'
                    : browserNeedsLogin
                      ? 'Sign in to Gemini in your browser'
                      : needsAgyAuth
                        ? 'Sign in once to get started'
                        : 'Connect your Gemini account'
                  : 'Connect your Antigravity account';
                const helper = needsGeminiAuth
                  ? browserNeedsExtension
                    ? 'Sign in to gemini.google.com in Chrome or Edge and load the TwinPilot extension once.'
                    : browserNeedsLogin
                      ? 'Your browser bridge is connected — sign in to your Google account in the Gemini tab.'
                      : 'Opens Gemini in your real Chrome or Edge browser — avoids Google\'s embedded sign-in block.'
                  : 'Uses official Google sign-in in your default browser.';
                const primaryLabel = needsGeminiAuth
                  ? isBrowserMode
                    ? 'Open Gemini in Browser'
                    : 'Sign in in Browser'
                  : signingIn
                    ? 'Opening...'
                    : 'Sign In';
                const secondaryLabel = browserNeedsExtension ? 'Setup Guide' : 'Accounts';

                return (
                  <div className="mt-6 w-full max-w-[500px] rounded-xl bg-[#171B20] border border-[#262C35] px-4 py-3.5 flex items-center justify-between gap-4 text-left">
                    <div className="min-w-0">
                      <div className="text-[13px] font-medium text-[#E6E9EE]">{heading}</div>
                      <div className="text-[12px] text-[#8E98A8] mt-0.5 leading-snug">{helper}</div>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      <button
                        type="button"
                        disabled={!needsGeminiAuth && signingIn}
                        onClick={() =>
                          void (needsGeminiAuth
                            ? startBrowserGeminiSignIn()
                            : connectAgyAccount(primaryAccount.id))
                        }
                        className="flex items-center gap-1.5 h-8 px-3 rounded-lg bg-[#3B82F6] hover:bg-[#2563EB] disabled:opacity-50 text-white text-[12px] font-medium cursor-pointer whitespace-nowrap"
                      >
                        <LogIn size={13} />
                        <span>{primaryLabel}</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => setSettingsOpen(true)}
                        className="h-8 px-2.5 rounded-lg bg-[#1E232A] border border-[#262C35] hover:border-[#323A46] text-[12px] text-[#C4CBD6] cursor-pointer whitespace-nowrap"
                      >
                        {secondaryLabel}
                      </button>
                    </div>
                  </div>
                );
              })()}

              {/* Optional project picker when standalone */}
              {!settings.workspaceRoot && (
                <div className="mt-5 flex flex-wrap items-center justify-center gap-2">
                  <button
                    type="button"
                    onClick={() => void pickAndAttachWorkspace()}
                    className="flex items-center gap-2 h-9 px-4 rounded-lg bg-[#171B20] border border-[#2A313C] hover:bg-[#1E232A] text-[13px] font-medium text-[#E6E9EE] cursor-pointer"
                  >
                    <FolderOpen size={14} className="text-[#9AA4B2]" />
                    <span>Connect Folder</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => void createAndAttachProject()}
                    className="flex items-center gap-2 h-9 px-3.5 rounded-lg bg-[#14181D] border border-[#262C35] hover:bg-[#1E232A] text-[12.5px] text-[#C4CBD6] hover:text-[#E6E9EE] cursor-pointer"
                  >
                    <FolderPlus size={14} className="text-[#9AA4B2]" />
                    <span>New Project Folder</span>
                  </button>
                  {settings.recentWorkspaces.slice(0, 2).map((dir) => {
                    const label = dir.split(/[\\/]/).filter(Boolean).pop() ?? dir;
                    return (
                      <button
                        key={dir}
                        type="button"
                        onClick={() => void attachWorkspaceToCurrentChat(dir)}
                        title={dir}
                        className="h-9 px-3 rounded-lg bg-[#14181D] border border-[#262C35] hover:border-[#323A46] text-[12px] text-[#9AA4B2] hover:text-[#E6E9EE] cursor-pointer"
                      >
                        {label}
                      </button>
                    );
                  })}
                </div>
              )}

              {/* Plain, quiet starter prompts */}
              <div className="mt-7 flex flex-wrap items-center justify-center gap-2 max-w-[700px]">
                {STARTER_PROMPTS.map((prompt) => (
                  <button
                    key={prompt}
                    type="button"
                    onClick={() => setTaskInput(prompt)}
                    className="h-8 px-3 rounded-full bg-[#171B20] border border-[#262C35] hover:bg-[#1E232A] hover:border-[#323A46] text-[12px] text-[#C4CBD6] transition-colors cursor-pointer"
                  >
                    {prompt}
                  </button>
                ))}
              </div>
            </div>
          ) : (
            <div className="space-y-7 pb-4">
              {turns.map((turn) => (
                <TurnItem
                  key={turn.id}
                  turn={turn}
                  models={agyHealth.models}
                  discoveredGeminiModels={geminiStatus.discoveredModels}
                  recentProjects={savedWorkspaces.filter((w) => w.exists !== false).slice(0, 3)}
                  hasUndo={Boolean(
                    turn.undoBatchId && undoHistory.some((h) => h.batchId === turn.undoBatchId),
                  )}
                  agyRunning={agyRunning}
                  busy={busy}
                  onToggleFile={(relPath) => toggleTurnFilePath(turn.id, relPath)}
                  onApplyDirect={() => void applyTurnDirectly(turn.id)}
                  onExecuteAgy={() => void executeTurnInAgy(turn.id)}
                  onBuildInFolder={(mode, existingPath) =>
                    void connectWorkspaceAndBuildTurn(turn.id, mode, existingPath)
                  }
                  onUndo={() => void undoLastApply()}
                  onOpenSettings={() => setSettingsOpen(true)}
                  onRetry={() => void sendPrompt(turn.userText)}
                />
              ))}
              <div ref={scrollEndRef} />
            </div>
          )}
        </div>
      </div>

      {/* Elevated Single Bottom Composer */}
      <div className="shrink-0 px-5 pb-4 pt-2 bg-[#121518]">
        <div className="max-w-[780px] w-full mx-auto relative">
          {projectBrief?.meta.accountHandoffPending && (
            <div className="mb-2 px-3 py-1.5 rounded-lg bg-[#171B20] border border-[#3B82F6]/35 flex items-center justify-between gap-3 text-[11.5px]">
              <span className="text-[#C4CBD6] truncate">
                Account switched — Project Brief & Rules will be shared automatically on your next message.
              </span>
              <button
                type="button"
                onClick={() => setBriefDrawerOpen(true)}
                className="text-[#60A5FA] hover:underline cursor-pointer shrink-0"
              >
                View Brief
              </button>
            </div>
          )}
          {slashMenuOpen && (
            <div
              role="listbox"
              aria-label="Slash commands"
              className="absolute bottom-full left-0 mb-2 w-[380px] max-w-full rounded-xl bg-[#171B20] border border-[#2A313C] shadow-[0_16px_40px_rgba(0,0,0,0.52)] p-1.5 z-50"
            >
              <div className="px-2.5 pt-1 pb-1 text-[10.5px] font-semibold tracking-wide text-[#8E98A8] uppercase">
                Commands
              </div>
              <div className="max-h-[260px] overflow-y-auto space-y-0.5">
                {matchingSlashCommands.map((cmd, idx) => {
                  const active = idx === slashIndex;
                  return (
                    <button
                      key={cmd.name}
                      type="button"
                      role="option"
                      aria-selected={active}
                      onMouseEnter={() => setSlashIndex(idx)}
                      onMouseDown={(e) => {
                        e.preventDefault();
                        applySlashCommand(cmd.name, true);
                      }}
                      className={`w-full flex items-center justify-between gap-3 px-2.5 py-1.5 rounded-lg text-left transition-colors cursor-pointer ${
                        active
                          ? 'bg-[#252B34] text-[#F0F3F8]'
                          : 'text-[#D8DEE9] hover:bg-[#1E232A]'
                      }`}
                    >
                      <div className="min-w-0">
                        <div className="flex items-center gap-2">
                          <span className="font-mono-code text-[12px] font-medium text-[#60A5FA]">
                            {cmd.label}
                          </span>
                          {cmd.category === 'custom' && (
                            <span className="text-[10px] text-[#7F8A9A]">workflow</span>
                          )}
                        </div>
                        <div className="text-[11px] text-[#8E98A8] truncate mt-0.5">
                          {cmd.description}
                        </div>
                      </div>
                      <span className="text-[10.5px] font-mono-code text-[#6E7887] shrink-0 hidden sm:inline">
                        {cmd.usage}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
          )}
          {openPicker === 'gemini' && activeCombo.usesGemini && (
            <GeminiModelPopover
              modelId={settings.geminiModel}
              effort={settings.geminiEffort}
              headerLabel={isGeminiWebMode ? 'Gemini Chat' : isUnifiedMode ? 'Gemini Planner' : 'Gemini App'}
              discoveredModels={geminiStatus.discoveredModels}
              discoveredThinkingLevels={geminiStatus.discoveredThinkingLevels}
              isSignedIn={geminiStatus.state === 'ready' || geminiStatus.state === 'generating'}
              onClose={() => setOpenPicker(null)}
              onSelectModel={(id) => void selectGeminiModel(id)}
              onSelectEffort={(eff) => void selectGeminiEffort(eff)}
              onRefresh={() => void refreshGeminiModels()}
            />
          )}
          {openPicker === 'agy' && activeCombo.usesAgy && (
            <AgyModelPopover
              modelId={settings.agyModel}
              effort={settings.agyEffort}
              models={agyHealth.models}
              liveDetected={agyHealth.liveDetected}
              onClose={() => setOpenPicker(null)}
              onSelectFamily={(famId) => void selectAgyModelFamily(famId)}
              onSelectEffort={(eff) => void selectAgyEffort(eff)}
              onRefresh={() => void refreshAgyHealth(true)}
            />
          )}
          {openPicker === 'permission' && (
            <PermissionPopover
              mode={currentPermission}
              onClose={() => setOpenPicker(null)}
              onSelectMode={(mode) => void selectPermissionMode(mode)}
            />
          )}
          {openPicker === 'attach' && (
            <div
              ref={attachMenuRef}
              role="menu"
              aria-label="Attach files or folders"
              className="absolute bottom-full left-0 sm:left-[260px] mb-2 w-[252px] rounded-xl bg-[#171B20] border border-[#2A313C] shadow-[0_16px_40px_rgba(0,0,0,0.52)] p-1.5 z-50"
            >
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  setOpenPicker(null);
                  void pickAttachmentFiles();
                }}
                className="w-full flex items-center gap-2.5 px-2.5 py-2 rounded-lg text-left text-[12.5px] text-[#E6E9EE] hover:bg-[#1E232A] cursor-pointer"
              >
                <Paperclip size={14} className="text-[#9AA4B2] shrink-0" />
                <span>Attach Files, ZIPs or Images...</span>
              </button>
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  setOpenPicker(null);
                  void pickAttachmentFolders();
                }}
                className="w-full flex items-center gap-2.5 px-2.5 py-2 rounded-lg text-left text-[12.5px] text-[#E6E9EE] hover:bg-[#1E232A] cursor-pointer"
              >
                <FolderPlus size={14} className="text-[#9AA4B2] shrink-0" />
                <span>Attach Folder...</span>
              </button>
              <div className="my-1 border-t border-[#262C35]" />
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  setOpenPicker(null);
                  setFilesDrawerOpen(true);
                }}
                className="w-full flex items-center justify-between gap-2 px-2.5 py-2 rounded-lg text-left text-[12.5px] text-[#C4CBD6] hover:text-[#F0F3F8] hover:bg-[#1E232A] cursor-pointer"
              >
                <span className="flex items-center gap-2.5 min-w-0">
                  <FolderOpen size={14} className="text-[#9AA4B2] shrink-0" />
                  <span className="truncate">Project Files & Subfolders</span>
                </span>
                {fileBadgeCount > 0 && (
                  <span className="font-mono-code text-[11px] text-[#8E98A8] tabular-nums">
                    {fileBadgeCount}
                  </span>
                )}
              </button>
            </div>
          )}
          <div className="rounded-2xl bg-[#171B20] border border-[#2A313C] focus-within:border-[#3B82F6]/80 transition-colors shadow-[0_8px_24px_rgba(0,0,0,0.28)]">
            {pendingAttachments.length > 0 && (
              <div className="flex flex-wrap items-center gap-1.5 px-3 pt-2.5">
                {pendingAttachments.map((att) => (
                  <AttachmentChip
                    key={att.id}
                    attachment={att}
                    onRemove={() => removePendingAttachment(att.id)}
                    onOpenAsProject={
                      (att.kind === 'folder' && !att.error) ||
                      (att.kind === 'zip' && Boolean(att.extractedPath) && !att.error)
                        ? () => void openAttachmentAsProject(att)
                        : undefined
                    }
                  />
                ))}
              </div>
            )}
            <textarea
              ref={textareaRef}
              value={taskInput}
              onChange={(e) => {
                const val = e.target.value;
                setTaskInput(val);
                setCursorPos(e.target.selectionStart ?? val.length);
                setSlashDismissed(false);
              }}
              onClick={(e) => setCursorPos((e.target as HTMLTextAreaElement).selectionStart ?? taskInput.length)}
              onKeyUp={(e) => setCursorPos((e.target as HTMLTextAreaElement).selectionStart ?? taskInput.length)}
              onKeyDown={handleKeyDown}
              rows={1}
              placeholder={
                workspaceName
                  ? `Message TwinPilot about ${workspaceName}... (type / for commands)`
                  : 'Message TwinPilot... (type / for commands)'
              }
              className="composer-textarea w-full resize-none bg-transparent px-4 pt-3.5 pb-2 text-[14px] leading-[1.5] text-[#E6E9EE] placeholder:text-[#7F8A9A] min-h-[48px] max-h-[180px] focus:outline-none focus-visible:outline-none"
            />

            <div className="px-3 pb-2.5 pt-1 space-y-2">
              {/* Quick-pick presets bar (auto-picks BOTH Gemini & Antigravity model + effort) */}
              <div className="flex items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-1" role="group" aria-label="Quick presets">
                  {WORKFLOW_COMBOS.map((preset) => {
                    const isActive = preset.id === settings.combo;
                    const tooltip = preset.usesGemini && preset.usesAgy
                      ? `${preset.description} (${formatGeminiModelLabel(preset.defaultGeminiModel, geminiStatus.discoveredModels)} · ${formatFriendlyModelLabel(preset.defaultAgyModel, agyHealth.models)})`
                      : preset.description;
                    return (
                      <button
                        key={preset.id}
                        type="button"
                        onClick={() => {
                          setOpenPicker(null);
                          void selectCombo(preset.id);
                        }}
                        title={tooltip}
                        className={`h-6 px-2.5 rounded-md text-[11.5px] font-medium transition-colors cursor-pointer border ${
                          isActive
                            ? 'bg-[#252B34] border-[#323A46] text-[#F0F3F8]'
                            : 'bg-transparent border-transparent text-[#8E98A8] hover:text-[#E6E9EE] hover:bg-[#1E232A]'
                        }`}
                      >
                        {preset.shortLabel}
                      </button>
                    );
                  })}
                  {isCustomPair && (
                    <span className="h-6 px-2 flex items-center text-[11px] text-[#9AA4B2]">
                      Custom
                    </span>
                  )}
                </div>
              </div>

              {/* Dual Model & Effort Pickers + Files + Send */}
              <div className="flex items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-1.5 min-w-0">
                  {activeCombo.usesGemini && (
                    <div data-picker-trigger="gemini">
                      <ModelPickerTrigger
                        label={formatGeminiShortLabel(settings.geminiModel, geminiStatus.discoveredModels)}
                        effortShort={formatEffortShortLabel(settings.geminiEffort)}
                        open={openPicker === 'gemini'}
                        title="Choose Gemini model and thinking level"
                        onClick={() => setOpenPicker(openPicker === 'gemini' ? null : 'gemini')}
                      />
                    </div>
                  )}

                  {activeCombo.usesAgy && (() => {
                    const parsedAgy = parseAgyModelSelection(settings.agyModel, agyHealth.models);
                    const eff = parsedAgy.effort ?? (parsedAgy.supportedEfforts.length > 0 ? settings.agyEffort : null);
                    return (
                      <div data-picker-trigger="agy">
                        <ModelPickerTrigger
                          label={parsedAgy.shortLabel}
                          effortShort={eff ? formatEffortShortLabel(eff) : null}
                          open={openPicker === 'agy'}
                          title="Choose Antigravity model (or Auto think-first)"
                          onClick={() => setOpenPicker(openPicker === 'agy' ? null : 'agy')}
                        />
                      </div>
                    );
                  })()}

                  <div data-picker-trigger="permission">
                    <PermissionPickerTrigger
                      mode={currentPermission}
                      open={openPicker === 'permission'}
                      onClick={() =>
                        setOpenPicker(openPicker === 'permission' ? null : 'permission')
                      }
                    />
                  </div>

                  <div data-picker-trigger="attach">
                    <button
                      type="button"
                      onClick={() => setOpenPicker(openPicker === 'attach' ? null : 'attach')}
                      title="Attach files, ZIP archives, folders, or manage project files"
                      className={`flex items-center gap-1.5 h-7 px-2 rounded-lg text-[12px] transition-colors cursor-pointer ${
                        openPicker === 'attach'
                          ? 'bg-[#252B34] text-[#F0F3F8]'
                          : 'text-[#9AA4B2] hover:text-[#E6E9EE] hover:bg-[#1E232A]'
                      }`}
                    >
                      <Paperclip size={13} />
                      <span>
                        {pendingAttachments.length > 0
                          ? `Attach (${pendingAttachments.length})`
                          : fileBadgeCount > 0
                            ? `Files (${fileBadgeCount})`
                            : 'Attach'}
                      </span>
                    </button>
                  </div>

                  <button
                    type="button"
                    onClick={() => {
                      const next = taskInput.startsWith('/') ? taskInput : `/${taskInput}`;
                      setTaskInput(next);
                      setCursorPos(1);
                      setSlashDismissed(false);
                      requestAnimationFrame(() => {
                        if (textareaRef.current) {
                          textareaRef.current.focus();
                          textareaRef.current.setSelectionRange(1, 1);
                        }
                      });
                    }}
                    title="Browse /commands (/plan, /goal, /compact, /tools, /project)"
                    className="flex items-center gap-1 h-7 px-2 rounded-lg text-[12px] text-[#9AA4B2] hover:text-[#E6E9EE] hover:bg-[#1E232A] transition-colors cursor-pointer"
                  >
                    <Slash size={12} />
                    <span className="hidden sm:inline">Commands</span>
                  </button>
                </div>

                {busy ? (
                  <button
                    type="button"
                    onClick={() => void cancelActiveRun()}
                    title="Stop"
                    className="w-8 h-8 flex items-center justify-center rounded-full bg-[#EF4444] hover:bg-[#DC2626] text-white transition-colors cursor-pointer shrink-0"
                  >
                    <Square size={12} fill="currentColor" />
                  </button>
                ) : (
                  <button
                    type="button"
                    disabled={!taskInput.trim() && pendingAttachments.length === 0}
                    onClick={() => void sendPrompt()}
                    title="Send message"
                    className="w-8 h-8 flex items-center justify-center rounded-full bg-[#3B82F6] hover:bg-[#2563EB] disabled:bg-[#252B34] disabled:text-[#6E7887] disabled:cursor-not-allowed text-white transition-colors cursor-pointer shrink-0"
                  >
                    <ArrowUp size={16} strokeWidth={2.2} />
                  </button>
                )}
              </div>
            </div>
          </div>
          <p className="text-center text-[11px] text-[#7F8A9A] mt-2">
            Runs locally on your computer. Press Enter to send, Shift+Enter for a new line.
          </p>
        </div>
      </div>
    </div>
  );
};

interface TurnItemProps {
  turn: ChatTurn;
  models: ReturnType<typeof useStudio>['agyHealth']['models'];
  discoveredGeminiModels?: ReturnType<typeof useStudio>['geminiStatus']['discoveredModels'];
  recentProjects: ReturnType<typeof useStudio>['savedWorkspaces'];
  hasUndo: boolean;
  agyRunning: boolean;
  busy: boolean;
  onToggleFile: (relPath: string) => void;
  onApplyDirect: () => void;
  onExecuteAgy: () => void;
  onBuildInFolder: (mode: 'pick' | 'create' | 'existing', existingPath?: string) => void;
  onUndo: () => void;
  onOpenSettings: () => void;
  onRetry: () => void;
}

function renderStepKindIcon(kind: ChatWorkStepKind | undefined, status: 'running' | 'done' | 'error') {
  if (status === 'running') {
    return <Loader2 size={12} className="text-[#3B82F6] animate-spin shrink-0" />;
  }
  if (status === 'error') {
    return <AlertCircle size={12} className="text-[#EF4444] shrink-0" />;
  }
  switch (kind) {
    case 'thought':
      return <Brain size={12} className="text-[#9AA4B2] shrink-0" />;
    case 'read':
      return <FileText size={12} className="text-[#9AA4B2] shrink-0" />;
    case 'edit':
      return <FilePenLine size={12} className="text-[#22C55E] shrink-0" />;
    case 'search':
      return <Search size={12} className="text-[#9AA4B2] shrink-0" />;
    case 'command':
      return <Terminal size={12} className="text-[#9AA4B2] shrink-0" />;
    case 'mcp':
      return <Plug size={12} className="text-[#60A5FA] shrink-0" />;
    case 'skill':
      return <BookOpen size={12} className="text-[#F59E0B] shrink-0" />;
    case 'context':
      return <FolderSearch size={12} className="text-[#9AA4B2] shrink-0" />;
    default:
      return <Check size={12} className="text-[#22C55E] shrink-0" />;
  }
}

const TurnItem: React.FC<TurnItemProps> = ({
  turn,
  models,
  discoveredGeminiModels,
  recentProjects,
  hasUndo,
  agyRunning,
  busy,
  onToggleFile,
  onApplyDirect,
  onExecuteAgy,
  onBuildInFolder,
  onUndo,
  onOpenSettings,
  onRetry,
}) => {
  const isActive =
    turn.stage === 'packing' ||
    turn.stage === 'gemini_thinking' ||
    turn.stage === 'parsing' ||
    turn.stage === 'agy_executing' ||
    turn.stage === 'reviewing';

  const [stepsExpanded, setStepsExpanded] = useState(isActive);
  const [thoughtExpanded, setThoughtExpanded] = useState(
    Boolean(isActive && turn.plannerThought),
  );
  const [expandedStepId, setExpandedStepId] = useState<string | null>(null);
  const [expandedDiffId, setExpandedDiffId] = useState<string | null>(null);
  const [showDraft, setShowDraft] = useState(false);
  const [nowTick, setNowTick] = useState(() => Date.now());

  useEffect(() => {
    if (isActive) {
      setStepsExpanded(true);
      if (turn.plannerThought && !turn.assistantText.trim()) {
        setThoughtExpanded(true);
      }
      setNowTick(Date.now());
      const timer = setInterval(() => setNowTick(Date.now()), 1000);
      return () => clearInterval(timer);
    }
    if (turn.stage === 'done' && turn.routingAction === 'direct') {
      setStepsExpanded(false);
    }
    if (turn.stage === 'done') {
      setThoughtExpanded(false);
    }
    return undefined;
  }, [isActive, turn.assistantText, turn.plannerThought, turn.routingAction, turn.stage]);

  const timelineSummary = useMemo(() => {
    const goalPrefix =
      turn.commandMode === 'goal' && turn.goalRound
        ? `Goal · Round ${turn.goalRound}/${turn.goalMaxRounds ?? 3} · `
        : turn.commandMode === 'plan'
          ? 'Plan · '
          : '';
    if (isActive) {
      const elapsed = summarizeDuration(turn.createdAt, Math.max(turn.createdAt, nowTick));
      return `${goalPrefix}${turn.stageDetail || 'Working...'} · ${elapsed}`;
    }
    const parts: string[] = [];
    if (turn.workSteps.length > 0) {
      parts.push(`${turn.workSteps.length} step${turn.workSteps.length === 1 ? '' : 's'}`);
    }
    if (turn.appliedCount > 0) {
      parts.push(`updated ${turn.appliedCount} file${turn.appliedCount === 1 ? '' : 's'}`);
    } else if (turn.handoff && turn.handoff.fileBlocks.length > 0) {
      parts.push(`${turn.handoff.fileBlocks.length} file edit${turn.handoff.fileBlocks.length === 1 ? '' : 's'} ready`);
    }
    if (turn.completedAt) {
      parts.push(summarizeDuration(turn.createdAt, turn.completedAt));
    }
    if (turn.stage === 'error') {
      return `${goalPrefix}Stopped · ${parts.join(' · ') || 'needs attention'}`;
    }
    return parts.length > 0 ? `${goalPrefix}Completed · ${parts.join(' · ')}` : `${goalPrefix}Completed`;
  }, [isActive, nowTick, turn]);

  const answerText = turn.assistantText.trim();
  const thoughtText = (turn.plannerThought ?? '').trim();
  const fileBlocks = turn.handoff?.fileBlocks ?? [];
  const shouldShowGeminiAnswer = !answerText && turn.geminiMarkdown && turn.stage === 'done';

  // Compact context divider card
  if (turn.isCompactSummary) {
    return (
      <div className="space-y-2">
        <div className="flex items-center gap-3 py-1">
          <div className="flex-1 h-px bg-[#262C35]" />
          <span className="text-[11px] font-medium text-[#8E98A8] shrink-0">
            Context compacted
          </span>
          <div className="flex-1 h-px bg-[#262C35]" />
        </div>
        <div className="rounded-xl border border-[#262C35] bg-[#161A20] overflow-hidden">
          <button
            type="button"
            onClick={() => setThoughtExpanded((v) => !v)}
            className="w-full flex items-center justify-between gap-3 px-3.5 h-9 text-left hover:bg-[#1B2028] transition-colors cursor-pointer"
          >
            <span className="text-[12px] text-[#C4CBD6] truncate">
              {turn.stage === 'done'
                ? turn.workSteps[0]?.title || 'Conversation summary ready for next turns'
                : 'Compacting conversation...'}
            </span>
            {thoughtExpanded ? (
              <ChevronDown size={13} className="text-[#7F8A9A] shrink-0" />
            ) : (
              <ChevronRight size={13} className="text-[#7F8A9A] shrink-0" />
            )}
          </button>
          {(thoughtExpanded || isActive) && answerText && (
            <div className="border-t border-[#262C35] px-3.5 py-2.5 text-[12px] text-[#B4BDC9] max-h-64 overflow-y-auto">
              <SimpleMarkdown text={answerText} />
            </div>
          )}
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-3">
      {/* User Message */}
      <div className="flex flex-col items-end gap-1.5">
        {turn.attachments && turn.attachments.length > 0 && (
          <div className="flex flex-wrap justify-end gap-1.5 max-w-[82%]">
            {turn.attachments.map((att) => (
              <SentAttachmentPill key={att.id} attachment={att} />
            ))}
          </div>
        )}
        <div className="max-w-[82%] rounded-2xl bg-[#1B2028] border border-[#262C35] px-4 py-2.5 text-[14px] leading-[1.55] text-[#F0F3F8] whitespace-pre-wrap">
          {turn.userText}
        </div>
      </div>

      {/* Assistant Response */}
      <div className="space-y-3">
        {/* Live Collapsible Work Timeline */}
        {(turn.workSteps.length > 0 || isActive) && (
          <div className="rounded-xl border border-[#262C35] bg-[#161A20] overflow-hidden">
            <button
              type="button"
              onClick={() => setStepsExpanded((v) => !v)}
              className="w-full flex items-center justify-between gap-3 px-3.5 h-9 text-left hover:bg-[#1B2028] transition-colors cursor-pointer"
            >
              <div className="flex items-center gap-2 min-w-0">
                {isActive ? (
                  <Loader2 size={13} className="text-[#3B82F6] animate-spin shrink-0" />
                ) : turn.stage === 'error' ? (
                  <AlertCircle size={13} className="text-[#EF4444] shrink-0" />
                ) : (
                  <Check size={13} className="text-[#22C55E] shrink-0" />
                )}
                <span className="text-[12px] font-medium text-[#D8DEE9] truncate">
                  {timelineSummary}
                </span>
              </div>
              <div className="flex items-center gap-2 shrink-0 text-[11px] text-[#7F8A9A]">
                <span className="hidden sm:inline">
                  {(() => {
                    const plannerName = turn.geminiModel
                      ? formatGeminiShortLabel(turn.geminiModel, discoveredGeminiModels)
                      : '';
                    const builderSlug = turn.resolvedAgyModel || '';
                    if (plannerName && builderSlug) {
                      return `${plannerName} → ${formatFriendlyModelLabel(builderSlug, models)}`;
                    }
                    if (plannerName) {
                      return plannerName;
                    }
                    return formatFriendlyModelLabel(turn.resolvedAgyModel || turn.agyModel, models);
                  })()}
                </span>
                {stepsExpanded ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
              </div>
            </button>

            {stepsExpanded &&
              !(
                isActive &&
                turn.workSteps.length === 1 &&
                !turn.workSteps[0].detail &&
                turn.workSteps[0].title === turn.stageDetail
              ) && (
              <div className="border-t border-[#262C35] px-3.5 py-2.5 space-y-1.5">
                {turn.workSteps.map((step) => {
                  const open = expandedStepId === step.id;
                  const expandable = Boolean(step.detail);
                  const durLabel = formatStepDuration(step.durationSeconds);
                  return (
                    <div key={step.id} className="text-[12px]">
                      <div
                        className={`flex items-start gap-2 py-0.5 ${expandable ? 'cursor-pointer hover:text-[#F0F3F8]' : ''}`}
                        onClick={() => {
                          if (expandable) setExpandedStepId(open ? null : step.id);
                        }}
                      >
                        <div className="mt-0.5 shrink-0">
                          {renderStepKindIcon(step.kind, step.status)}
                        </div>
                        <span className="text-[#C4CBD6] leading-snug flex-1 min-w-0">
                          {step.title}
                        </span>
                        {durLabel && (
                          <span className="text-[10.5px] font-mono-code text-[#6E7887] tabular-nums shrink-0 mt-0.5">
                            {durLabel}
                          </span>
                        )}
                        {expandable && (
                          <span className="text-[#7F8A9A] shrink-0 mt-0.5">
                            {open ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
                          </span>
                        )}
                      </div>
                      {open && step.detail && (
                        <pre className="mt-1 ml-5 p-2.5 rounded-lg bg-[#0E1012] border border-[#262C35] font-mono-code text-[11px] text-[#9AA4B2] whitespace-pre-wrap max-h-48 overflow-auto">
                          {step.detail}
                        </pre>
                      )}
                    </div>
                  );
                })}

                {turn.geminiMarkdown &&
                  answerText &&
                  turn.geminiMarkdown.trim() !== answerText.trim() && (
                  <div className="pt-1 border-t border-[#262C35]/70">
                    <button
                      type="button"
                      onClick={() => setShowDraft((v) => !v)}
                      className="text-[11px] text-[#93C5FD] hover:underline cursor-pointer"
                    >
                      {showDraft ? 'Hide Gemini plan' : 'View Gemini plan'}
                    </button>
                    {showDraft && (
                      <div className="mt-2 p-3 rounded-lg bg-[#121518] border border-[#262C35] max-h-72 overflow-y-auto">
                        <SimpleMarkdown text={turn.geminiMarkdown} />
                      </div>
                    )}
                  </div>
                )}
              </div>
            )}
          </div>
        )}

        {/* Antigravity-Style Expandable Thinking Disclosure */}
        {thoughtText && (
          <div className="rounded-xl border border-[#222831] bg-[#14181D] overflow-hidden">
            <button
              type="button"
              onClick={() => setThoughtExpanded((v) => !v)}
              className="w-full flex items-center justify-between gap-2 px-3 h-8 text-left hover:bg-[#191E25] transition-colors cursor-pointer"
            >
              <div className="flex items-center gap-2 min-w-0">
                {isActive && !answerText ? (
                  <Loader2 size={12} className="text-[#9AA4B2] animate-spin shrink-0" />
                ) : (
                  <Brain size={12} className="text-[#9AA4B2] shrink-0" />
                )}
                <span className="text-[12px] font-medium text-[#B4BDC9] truncate">
                  {isActive && !answerText
                    ? 'Thinking...'
                    : turn.plannerThoughtDurationSec
                      ? `Thought for ${formatStepDuration(turn.plannerThoughtDurationSec) ?? '1s'}`
                      : 'Thinking notes'}
                </span>
                {turn.plannerThinkingTokens ? (
                  <span className="text-[10.5px] font-mono-code text-[#6E7887] tabular-nums shrink-0">
                    {turn.plannerThinkingTokens} tok
                  </span>
                ) : null}
              </div>
              {thoughtExpanded ? (
                <ChevronDown size={12} className="text-[#7F8A9A] shrink-0" />
              ) : (
                <ChevronRight size={12} className="text-[#7F8A9A] shrink-0" />
              )}
            </button>
            {thoughtExpanded && (
              <div className="border-t border-[#222831] px-3.5 py-2.5 text-[12px] leading-relaxed text-[#9AA4B2] whitespace-pre-wrap max-h-56 overflow-y-auto">
                {thoughtText}
              </div>
            )}
          </div>
        )}

        {/* Inline File Changes Card (if Gemini produced file edits) */}
        {fileBlocks.length > 0 && (() => {
          const appliedByBuilder =
            turn.routingAction === 'build' && turn.stage === 'done' && !turn.error;
          return (
          <div className="rounded-xl border border-[#262C35] bg-[#161A20] overflow-hidden">
            <div className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2 border-b border-[#262C35]">
              <span className="text-[12px] font-medium text-[#D8DEE9]">
                {appliedByBuilder ? 'Edited' : 'Proposed edits'} · {fileBlocks.length} file{fileBlocks.length === 1 ? '' : 's'}
              </span>
              <div className="flex items-center gap-1.5">
                {hasUndo && (
                  <button
                    type="button"
                    onClick={onUndo}
                    className="flex items-center gap-1 h-6 px-2.5 rounded-md bg-[#1E232A] border border-[#262C35] text-[11px] text-[#D8DEE9] cursor-pointer"
                  >
                    <RotateCcw size={11} />
                    <span>Undo</span>
                  </button>
                )}
                {!appliedByBuilder && (
                  <>
                    <button
                      type="button"
                      onClick={onApplyDirect}
                      className="flex items-center gap-1 h-6 px-2.5 rounded-md bg-[#1E232A] border border-[#262C35] hover:border-[#323A46] text-[11px] text-[#E6E9EE] cursor-pointer"
                    >
                      <Check size={11} className="text-[#22C55E]" />
                      <span>Apply Changes</span>
                    </button>
                    <button
                      type="button"
                      disabled={agyRunning}
                      onClick={onExecuteAgy}
                      className="flex items-center gap-1 h-6 px-2.5 rounded-md bg-[#1E232A] border border-[#262C35] hover:border-[#323A46] disabled:opacity-45 text-[11px] text-[#E6E9EE] cursor-pointer"
                    >
                      <Play size={10} />
                      <span>Run with Antigravity</span>
                    </button>
                  </>
                )}
              </div>
            </div>

            <div className="divide-y divide-[#262C35]">
              {fileBlocks.map((block) => {
                const pv = turn.diffPreviews.find((d) => d.id === block.id);
                const checked = turn.selectedPaths.includes(block.path);
                const isOpen = expandedDiffId === block.id;
                return (
                  <div key={block.id}>
                    <div className="flex items-center justify-between gap-2 px-3.5 h-8 hover:bg-[#1B2028]">
                      <div className="flex items-center gap-2 min-w-0">
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() => onToggleFile(block.path)}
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
                          <span className="font-mono-code text-[11.5px] text-[#E6E9EE] truncate">
                            {block.path}
                          </span>
                        </button>
                      </div>
                      <div className="flex items-center gap-2 text-[11px] font-mono-code tabular-nums shrink-0">
                        {pv?.status === 'unsafe' ? (
                          <span className="text-[#EF4444]">review</span>
                        ) : pv ? (
                          <>
                            <span className="text-[#22C55E]">+{pv.additions}</span>
                            <span className="text-[#EF4444]">-{pv.deletions}</span>
                          </>
                        ) : (
                          <span className="text-[#7F8A9A]">{block.language}</span>
                        )}
                      </div>
                    </div>
                    {isOpen && (
                      <div className="border-t border-[#262C35] bg-[#0E1012] max-h-[240px] overflow-auto">
                        <DiffLines text={pv?.unifiedDiff || block.content} />
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
          );
        })()}

        {/* Friendly Error Notice */}
        {turn.error && (
          <div className="rounded-xl border border-[#EF4444]/35 bg-[#EF4444]/10 px-4 py-3 flex flex-wrap items-center justify-between gap-3 text-[13px] text-[#FCA5A5]">
            <span>{turn.error}</span>
            <div className="flex items-center gap-2 shrink-0">
              {/sign in|account|connect/i.test(turn.error) && (
                <button
                  type="button"
                  onClick={onOpenSettings}
                  className="h-7 px-3 rounded-lg bg-[#1E232A] text-[#E6E9EE] text-[12px] cursor-pointer"
                >
                  Open Accounts
                </button>
              )}
              <button
                type="button"
                disabled={busy}
                onClick={onRetry}
                className="h-7 px-3 rounded-lg bg-[#EF4444]/20 hover:bg-[#EF4444]/30 disabled:opacity-45 disabled:cursor-not-allowed text-[#FECACA] text-[12px] font-medium cursor-pointer"
              >
                Retry
              </button>
            </div>
          </div>
        )}

        {/* Final Assistant Answer */}
        {answerText && <SimpleMarkdown text={answerText} />}
        {shouldShowGeminiAnswer && <SimpleMarkdown text={turn.geminiMarkdown} />}

        {/* Standalone Build Folder Prompt */}
        {turn.needsWorkspaceToBuild && turn.stage === 'done' && (
          <div className="rounded-xl border border-[#2A313C] bg-[#161A20] px-4 py-3 flex flex-wrap items-center justify-between gap-3">
            <div className="min-w-0">
              <div className="text-[12.5px] font-medium text-[#E6E9EE]">
                Choose a folder to build in
              </div>
              <div className="text-[11.5px] text-[#8E98A8] mt-0.5">
                Attach a project folder to this chat and Antigravity will start building right away.
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-1.5 shrink-0">
              <button
                type="button"
                disabled={busy}
                onClick={() => onBuildInFolder('create')}
                className="flex items-center gap-1.5 h-8 px-3 rounded-lg bg-[#3B82F6] hover:bg-[#2563EB] disabled:opacity-50 text-white text-[12px] font-medium cursor-pointer"
              >
                <FolderPlus size={13} />
                <span>Create New Folder</span>
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => onBuildInFolder('pick')}
                className="flex items-center gap-1.5 h-8 px-3 rounded-lg bg-[#1E232A] border border-[#2C3440] hover:border-[#3A4352] disabled:opacity-50 text-[#E6E9EE] text-[12px] cursor-pointer"
              >
                <FolderOpen size={13} />
                <span>Connect Existing</span>
              </button>
              {recentProjects.slice(0, 2).map((ws) => (
                <button
                  key={ws.path}
                  type="button"
                  disabled={busy}
                  onClick={() => onBuildInFolder('existing', ws.path)}
                  title={ws.path}
                  className="h-8 px-2.5 rounded-lg bg-[#14181D] border border-[#262C35] hover:border-[#323A46] text-[11.5px] text-[#C4CBD6] cursor-pointer"
                >
                  {ws.name}
                </button>
              ))}
            </div>
          </div>
        )}

        {/* /plan Approve & Build button when workspace is already connected */}
        {turn.commandMode === 'plan' &&
          !turn.needsWorkspaceToBuild &&
          turn.stage === 'done' &&
          !turn.error && (
          <div className="flex items-center gap-2 pt-0.5">
            <button
              type="button"
              disabled={busy || agyRunning}
              onClick={onExecuteAgy}
              className="flex items-center gap-1.5 h-8 px-3.5 rounded-lg bg-[#3B82F6] hover:bg-[#2563EB] disabled:opacity-50 text-white text-[12px] font-medium cursor-pointer"
            >
              <Play size={12} />
              <span>Approve & Build</span>
            </button>
          </div>
        )}
      </div>
    </div>
  );
};

function formatAttachmentMeta(att: ChatAttachmentSummary): string {
  if (att.error) return 'error';
  if (att.kind === 'folder' || att.kind === 'zip') {
    if (typeof att.fileCount === 'number') {
      return `${att.fileCount} file${att.fileCount === 1 ? '' : 's'}`;
    }
    return att.kind === 'zip' ? 'zip' : 'folder';
  }
  if (att.sizeBytes >= 1024 * 1024) {
    return `${(att.sizeBytes / (1024 * 1024)).toFixed(1)} MB`;
  }
  return `${Math.max(1, Math.round(att.sizeBytes / 1024))} KB`;
}

function renderAttachmentIcon(kind: ChatAttachmentSummary['kind']) {
  switch (kind) {
    case 'folder':
      return <FolderOpen size={13} className="text-[#3B82F6] shrink-0" />;
    case 'zip':
      return <FileArchive size={13} className="text-[#F59E0B] shrink-0" />;
    case 'image':
      return <ImageIcon size={13} className="text-[#9AA4B2] shrink-0" />;
    case 'document':
      return <FileText size={13} className="text-[#9AA4B2] shrink-0" />;
    default:
      return <FileCode2 size={13} className="text-[#9AA4B2] shrink-0" />;
  }
}

const AttachmentChip: React.FC<{
  attachment: ChatAttachment;
  onRemove: () => void;
  onOpenAsProject?: () => void;
}> = ({ attachment, onRemove, onOpenAsProject }) => (
  <div
    title={attachment.error || attachment.path}
    className={`flex items-center gap-1.5 h-7 px-2 rounded-lg border text-[11.5px] max-w-[290px] ${
      attachment.error
        ? 'bg-[#EF4444]/10 border-[#EF4444]/35 text-[#FCA5A5]'
        : 'bg-[#1E232A] border-[#2C3440] text-[#E6E9EE]'
    }`}
  >
    {attachment.previewDataUrl ? (
      <img
        src={attachment.previewDataUrl}
        alt={attachment.name}
        className="w-4 h-4 rounded object-cover shrink-0"
      />
    ) : (
      renderAttachmentIcon(attachment.kind)
    )}
    <span className="truncate font-medium">{attachment.name}</span>
    <span className="text-[10.5px] text-[#8E98A8] tabular-nums shrink-0">
      {formatAttachmentMeta(attachment)}
    </span>
    {onOpenAsProject && (
      <button
        type="button"
        onClick={onOpenAsProject}
        title="Open this folder as your Active Project"
        className="text-[10.5px] text-[#60A5FA] hover:underline cursor-pointer shrink-0 pl-0.5"
      >
        Open
      </button>
    )}
    <button
      type="button"
      onClick={onRemove}
      aria-label={`Remove ${attachment.name}`}
      className="text-[#7F8A9A] hover:text-[#E6E9EE] cursor-pointer shrink-0 ml-0.5"
    >
      <X size={12} />
    </button>
  </div>
);

const SentAttachmentPill: React.FC<{ attachment: ChatAttachmentSummary }> = ({ attachment }) => (
  <div
    title={attachment.extractedPath || attachment.path}
    className="flex items-center gap-1.5 h-6 px-2 rounded-md bg-[#161A20] border border-[#262C35] text-[11px] text-[#C4CBD6] max-w-[220px]"
  >
    {renderAttachmentIcon(attachment.kind)}
    <span className="truncate">{attachment.name}</span>
    <span className="text-[10px] text-[#7F8A9A] tabular-nums shrink-0">
      {formatAttachmentMeta(attachment)}
    </span>
  </div>
);
