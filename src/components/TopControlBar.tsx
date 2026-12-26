import React, { useEffect, useRef, useState } from 'react';
import {
  ArrowLeftRight,
  BarChart3,
  Check,
  ChevronDown,
  FileText,
  FolderOpen,
  FolderPlus,
  GitBranch,
  GitCompareArrows,
  MessageSquare,
  PanelLeft,
  Plus,
  Settings,
  Unlink,
  Wrench,
} from 'lucide-react';
import { useStudio } from '../store/useStudioStore';

function normalizePathKey(p: string | null | undefined): string {
  if (!p) return '';
  let n = p.trim().replace(/\//g, '\\');
  while (n.length > 1 && n.endsWith('\\')) {
    if (/^[a-zA-Z]:\\$/.test(n)) break;
    n = n.slice(0, -1);
  }
  return n.toLowerCase();
}

export const TopControlBar: React.FC = () => {
  const {
    settings,
    agyHealth,
    geminiStatus,
    gitSummary,
    projectBrief,
    savedWorkspaces,
    turns,
    pipelineStage,
    agyRunning,
    telemetry,
    briefDrawerOpen,
    capabilitiesDrawerOpen,
    usageDrawerOpen,
    sidebarOpen,
    setSidebarOpen,
    setBriefDrawerOpen,
    setCapabilitiesDrawerOpen,
    setSettingsOpen,
    setChangesDrawerOpen,
    setUsageDrawerOpen,
    pickAndAttachWorkspace,
    createAndAttachProject,
    detachWorkspaceFromCurrentChat,
    switchWorkspace,
    startNewChat,
  } = useStudio();

  const [projectsOpen, setProjectsOpen] = useState(false);
  const projectMenuRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!projectsOpen) return;
    const onDown = (e: MouseEvent) => {
      if (projectMenuRef.current && !projectMenuRef.current.contains(e.target as Node)) {
        setProjectsOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setProjectsOpen(false);
    };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [projectsOpen]);

  const workspaceName = settings.workspaceRoot
    ? settings.workspaceRoot.split(/[\\/]/).filter(Boolean).pop() ?? settings.workspaceRoot
    : 'Standalone Chat';
  const activeWsKey = normalizePathKey(settings.workspaceRoot);

  const busy =
    pipelineStage === 'packing' ||
    pipelineStage === 'gemini_thinking' ||
    pipelineStage === 'parsing' ||
    pipelineStage === 'agy_executing' ||
    pipelineStage === 'reviewing' ||
    agyRunning;

  const isGeminiWebMode = settings.geminiConnector === 'gemini-web';
  const isUnifiedMode = settings.geminiConnector === 'unified-oauth';
  const isBrowserMode = settings.geminiConnector === 'chrome-bridge';
  const geminiReady =
    geminiStatus.state === 'ready' || geminiStatus.state === 'generating';
  const needsSignIn = isUnifiedMode
    ? agyHealth.status !== 'ready'
    : agyHealth.status === 'needs_login' ||
      (settings.combo !== 'agy-solo' &&
        (isGeminiWebMode || isBrowserMode
          ? !geminiReady
          : settings.geminiConnector === 'embedded' && geminiStatus.state === 'signed_out'));

  const shortAccount = agyHealth.detectedAccount
    ? agyHealth.detectedAccount.split('@')[0]
    : geminiStatus.detectedEmail
      ? geminiStatus.detectedEmail.split('@')[0]
      : null;

  const statusDot = busy
    ? 'bg-[#3B82F6]'
    : needsSignIn
      ? 'bg-[#F59E0B]'
      : agyHealth.status === 'ready'
        ? 'bg-[#22C55E]'
        : 'bg-[#6E7887]';

  const statusLabel = busy
    ? 'Working...'
    : needsSignIn
      ? 'Sign In'
      : shortAccount || 'Ready';

  const changeCount = gitSummary.statusLines.length;
  const todayCount =
    (telemetry.today?.promptsToGemini ?? 0) + (telemetry.today?.promptsToAgy ?? 0);

  const briefDotColor = projectBrief?.meta.accountHandoffPending
    ? 'bg-[#3B82F6]'
    : projectBrief
      ? 'bg-[#22C55E]'
      : null;

  const recentProjects = savedWorkspaces.filter((w) => w.exists !== false).slice(0, 8);

  return (
    <header className="app-drag-region relative z-40 shrink-0 select-none h-[44px] bg-[#0E1012] border-b border-[#222831] flex items-center justify-between pl-2.5 pr-[142px]">
      <div className="app-no-drag flex items-center gap-2 min-w-0">
        <button
          type="button"
          onClick={() => setSidebarOpen(!sidebarOpen)}
          title={sidebarOpen ? 'Hide sidebar' : 'Show project & chat history'}
          aria-label={sidebarOpen ? 'Hide sidebar' : 'Show project & chat history'}
          className={`w-7 h-7 flex items-center justify-center rounded-lg transition-colors cursor-pointer shrink-0 ${
            sidebarOpen
              ? 'text-[#E6E9EE] bg-[#171B20]'
              : 'text-[#9AA4B2] hover:text-[#E6E9EE] hover:bg-[#171B20]'
          }`}
        >
          <PanelLeft size={14} />
        </button>

        <div className="flex items-center gap-1.5 shrink-0 pl-0.5">
          <ArrowLeftRight size={15} className="text-[#3B82F6]" />
          <span className="text-[13.5px] font-semibold tracking-tight text-[#F0F3F8]">
            TwinPilot
          </span>
        </div>

        <span className="text-[#323A46] text-[12px]">/</span>

        {/* 1-Click Per-Chat Project Switcher (Standalone / Connect / New Folder / Detach) */}
        <div ref={projectMenuRef} className="relative">
          <button
            type="button"
            aria-haspopup="menu"
            aria-expanded={projectsOpen}
            onClick={() => setProjectsOpen((v) => !v)}
            className={`flex items-center gap-1.5 h-7 px-2.5 rounded-lg text-[12px] border transition-colors cursor-pointer max-w-[240px] ${
              projectsOpen
                ? 'bg-[#252B34] border-[#3B82F6]/60 text-[#F0F3F8]'
                : 'text-[#E6E9EE] bg-[#171B20] border-[#262C35] hover:bg-[#1E232A] hover:border-[#323A46]'
            }`}
            title={
              settings.workspaceRoot
                ? `${settings.workspaceRoot} (click to switch or detach)`
                : 'Standalone chat — click to connect or create a project folder'
            }
          >
            {settings.workspaceRoot ? (
              <FolderOpen size={12} className="text-[#3B82F6] shrink-0" />
            ) : (
              <MessageSquare size={12} className="text-[#9AA4B2] shrink-0" />
            )}
            <span className="truncate font-medium">{workspaceName}</span>
            <ChevronDown
              size={11}
              className={`text-[#7F8A9A] shrink-0 transition-transform ${projectsOpen ? 'rotate-180' : ''}`}
            />
          </button>

          {projectsOpen && (
            <div
              role="menu"
              aria-label="Chat project menu"
              className="absolute top-full left-0 mt-1.5 w-[292px] rounded-xl bg-[#171B20] border border-[#2A313C] shadow-[0_14px_34px_rgba(0,0,0,0.48)] p-1.5 z-50"
            >
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  setProjectsOpen(false);
                  void pickAndAttachWorkspace();
                }}
                className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-lg text-[12px] text-[#E6E9EE] hover:bg-[#1E232A] transition-colors cursor-pointer"
              >
                <FolderOpen size={12.5} className="text-[#9AA4B2] shrink-0" />
                <span>Connect Existing Folder...</span>
              </button>
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  setProjectsOpen(false);
                  void createAndAttachProject();
                }}
                className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-lg text-[12px] text-[#E6E9EE] hover:bg-[#1E232A] transition-colors cursor-pointer"
              >
                <FolderPlus size={12.5} className="text-[#9AA4B2] shrink-0" />
                <span>Create New Project Folder...</span>
              </button>

              {recentProjects.length > 0 && (
                <>
                  <div className="my-1 border-t border-[#262C35]" />
                  <div className="px-2 pt-1 pb-1 text-[10.5px] font-semibold tracking-wide text-[#8E98A8] uppercase">
                    Recent Projects
                  </div>
                  <div className="space-y-0.5 max-h-[210px] overflow-y-auto">
                    {recentProjects.map((ws) => {
                      const isActive = normalizePathKey(ws.path) === activeWsKey;
                      return (
                        <button
                          key={ws.path}
                          type="button"
                          role="menuitem"
                          onClick={() => {
                            setProjectsOpen(false);
                            if (!isActive) void switchWorkspace(ws.path);
                          }}
                          className={`w-full flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg text-left transition-colors cursor-pointer ${
                            isActive
                              ? 'bg-[#252B34] text-[#F0F3F8]'
                              : 'text-[#D8DEE9] hover:bg-[#1E232A]'
                          }`}
                        >
                          <div className="min-w-0">
                            <div className="text-[12.5px] font-medium truncate">{ws.name}</div>
                            <div
                              className="text-[10.5px] font-mono-code text-[#7F8A9A] truncate"
                              title={ws.path}
                            >
                              {ws.path}
                            </div>
                          </div>
                          {isActive && <Check size={13} className="text-[#3B82F6] shrink-0" />}
                        </button>
                      );
                    })}
                  </div>
                </>
              )}

              {settings.workspaceRoot && (
                <div className="mt-1 pt-1 border-t border-[#262C35]">
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setProjectsOpen(false);
                      void detachWorkspaceFromCurrentChat();
                    }}
                    className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-lg text-[12px] text-[#9AA4B2] hover:text-[#F0F3F8] hover:bg-[#1E232A] transition-colors cursor-pointer"
                  >
                    <Unlink size={12.5} className="shrink-0" />
                    <span>Detach from Chat (Standalone)</span>
                  </button>
                </div>
              )}
            </div>
          )}
        </div>

        {settings.workspaceRoot && (
          <button
            type="button"
            onClick={() => setBriefDrawerOpen(!briefDrawerOpen)}
            title="View or edit Project Brief and Rules"
            className={`flex items-center gap-1.5 h-7 px-2.5 rounded-lg text-[12px] border transition-colors cursor-pointer shrink-0 ${
              briefDrawerOpen
                ? 'bg-[#1E232A] border-[#3B82F6]/60 text-[#E6E9EE]'
                : 'bg-transparent border-transparent text-[#C4CBD6] hover:text-[#E6E9EE] hover:bg-[#171B20]'
            }`}
          >
            <FileText size={12.5} className="text-[#9AA4B2]" />
            <span>Brief & Rules</span>
            {briefDotColor && (
              <span className={`w-1.5 h-1.5 rounded-full shrink-0 ${briefDotColor}`} />
            )}
          </button>
        )}

        {gitSummary.isGitRepo && gitSummary.branch && (
          <span className="hidden lg:flex items-center gap-1 text-[11px] font-mono-code text-[#8E98A8] px-2 py-0.5 rounded-md bg-[#171B20] border border-[#262C35]">
            <GitBranch size={11} />
            <span>{gitSummary.branch}</span>
          </span>
        )}

        {(!sidebarOpen || turns.length > 0) && (
          <button
            type="button"
            onClick={startNewChat}
            title="Start a new conversation"
            className="flex items-center gap-1 h-7 px-2 rounded-lg text-[12px] text-[#9AA4B2] hover:text-[#E6E9EE] hover:bg-[#171B20] transition-colors cursor-pointer shrink-0"
          >
            <Plus size={13} />
            <span className="hidden sm:inline">New Chat</span>
          </button>
        )}
      </div>

      <div className="app-no-drag flex items-center gap-1.5 shrink-0">
        {settings.workspaceRoot && (
          <button
            type="button"
            onClick={() => setChangesDrawerOpen(true)}
            title="Inspect modified files and Undo"
            className="flex items-center gap-1.5 h-7 px-2.5 rounded-lg text-[12px] text-[#C4CBD6] hover:text-[#E6E9EE] hover:bg-[#171B20] transition-colors cursor-pointer"
          >
            <GitCompareArrows size={13} className="text-[#9AA4B2]" />
            <span>Changes</span>
            {changeCount > 0 && (
              <span className="font-mono-code text-[11px] px-1.5 rounded bg-[#1E232A] text-[#F59E0B] tabular-nums">
                {changeCount}
              </span>
            )}
          </button>
        )}

        <button
          type="button"
          onClick={() => setCapabilitiesDrawerOpen(!capabilitiesDrawerOpen)}
          title="Inspect Antigravity skills, rules, and MCP servers (/tools)"
          className={`flex items-center gap-1.5 h-7 px-2.5 rounded-lg text-[12px] transition-colors cursor-pointer ${
            capabilitiesDrawerOpen
              ? 'bg-[#1E232A] text-[#E6E9EE]'
              : 'text-[#C4CBD6] hover:text-[#E6E9EE] hover:bg-[#171B20]'
          }`}
        >
          <Wrench size={13} className="text-[#9AA4B2]" />
          <span>Tools</span>
        </button>

        <button
          type="button"
          onClick={() => setUsageDrawerOpen(!usageDrawerOpen)}
          title="View live quota and local usage"
          className={`flex items-center gap-1.5 h-7 px-2.5 rounded-lg text-[12px] transition-colors cursor-pointer ${
            usageDrawerOpen
              ? 'bg-[#1E232A] text-[#E6E9EE]'
              : 'text-[#C4CBD6] hover:text-[#E6E9EE] hover:bg-[#171B20]'
          }`}
        >
          <BarChart3 size={13} className="text-[#9AA4B2]" />
          <span>Usage</span>
          {todayCount > 0 && (
            <span className="font-mono-code text-[11px] px-1.5 rounded bg-[#1E232A] text-[#C4CBD6] tabular-nums">
              {todayCount}
            </span>
          )}
        </button>

        <button
          type="button"
          onClick={() => setSettingsOpen(true)}
          title="Google Account & Settings"
          className="flex items-center gap-1.5 h-7 px-2.5 rounded-lg text-[12px] text-[#C4CBD6] hover:text-[#E6E9EE] hover:bg-[#171B20] transition-colors cursor-pointer max-w-[180px]"
        >
          <span className={`w-1.5 h-1.5 rounded-full shrink-0 ${statusDot}`} />
          <span className="truncate">{statusLabel}</span>
        </button>

        <button
          type="button"
          onClick={() => setSettingsOpen(true)}
          title="Settings"
          aria-label="Settings"
          className="w-7 h-7 flex items-center justify-center rounded-lg text-[#9AA4B2] hover:text-[#E6E9EE] hover:bg-[#171B20] transition-colors cursor-pointer"
        >
          <Settings size={14} />
        </button>
      </div>
    </header>
  );
};
