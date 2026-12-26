import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  FileText,
  FolderOpen,
  FolderPlus,
  Pencil,
  Plus,
  Search,
  Trash2,
  Unlink,
  X,
} from 'lucide-react';
import type { ChatSessionSummary } from '../../shared/types';
import { useStudio } from '../store/useStudioStore';

function normalizeWsKey(p: string | null | undefined): string {
  if (!p) return '';
  let n = p.trim().replace(/\//g, '\\');
  while (n.length > 1 && n.endsWith('\\')) {
    if (/^[a-zA-Z]:\\$/.test(n)) break;
    n = n.slice(0, -1);
  }
  return n.toLowerCase();
}

function formatRelativeTime(ts: number): string {
  const diffSec = Math.max(0, Math.floor((Date.now() - ts) / 1000));
  if (diffSec < 60) return 'now';
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h`;
  const diffDay = Math.floor(diffHr / 24);
  if (diffDay < 30) return `${diffDay}d`;
  const d = new Date(ts);
  return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}

interface TimeGroup {
  label: string;
  items: ChatSessionSummary[];
}

function groupSessionsByTime(sessions: ChatSessionSummary[]): TimeGroup[] {
  const now = new Date();
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const startOfYesterday = startOfToday - 24 * 60 * 60 * 1000;
  const startOf7Days = startOfToday - 7 * 24 * 60 * 60 * 1000;

  const today: ChatSessionSummary[] = [];
  const yesterday: ChatSessionSummary[] = [];
  const week: ChatSessionSummary[] = [];
  const older: ChatSessionSummary[] = [];

  for (const s of sessions) {
    const t = s.updatedAt || s.createdAt || 0;
    if (t >= startOfToday) today.push(s);
    else if (t >= startOfYesterday) yesterday.push(s);
    else if (t >= startOf7Days) week.push(s);
    else older.push(s);
  }

  return [
    { label: 'Today', items: today },
    { label: 'Yesterday', items: yesterday },
    { label: 'Previous 7 days', items: week },
    { label: 'Older', items: older },
  ].filter((g) => g.items.length > 0);
}

export const HistorySidebar: React.FC = () => {
  const {
    settings,
    sidebarOpen,
    projectBrief,
    activeChatId,
    chatSessions,
    startNewChat,
    selectChatSession,
    renameChatSession,
    deleteChatSession,
    pickAndAttachWorkspace,
    createAndAttachProject,
    detachWorkspaceFromCurrentChat,
    setBriefDrawerOpen,
  } = useStudio();

  const [query, setQuery] = useState('');
  const [historyScope, setHistoryScope] = useState<'all' | 'project'>('all');
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editingValue, setEditingValue] = useState('');
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const editInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (editingId) {
      editInputRef.current?.focus();
      editInputRef.current?.select();
    }
  }, [editingId]);

  const activeWsKey = normalizeWsKey(settings.workspaceRoot);
  const projectName = settings.workspaceRoot
    ? settings.workspaceRoot.split(/[\\/]/).filter(Boolean).pop() ?? settings.workspaceRoot
    : null;

  const filteredSessions = useMemo(() => {
    const q = query.trim().toLowerCase();
    return chatSessions.filter((s) => {
      if (historyScope === 'project' && activeWsKey && normalizeWsKey(s.workspaceRoot) !== activeWsKey) {
        return false;
      }
      if (q) {
        const hay = `${s.title} ${s.preview} ${s.workspaceName ?? 'standalone'}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [chatSessions, historyScope, activeWsKey, query]);

  const groups = useMemo(() => groupSessionsByTime(filteredSessions), [filteredSessions]);

  if (!sidebarOpen) return null;

  const commitRename = async () => {
    if (!editingId) return;
    const trimmed = editingValue.trim();
    const id = editingId;
    setEditingId(null);
    if (trimmed) {
      await renameChatSession(id, trimmed);
    }
  };

  return (
    <aside className="w-[252px] shrink-0 bg-[#0F1215] border-r border-[#222831] flex flex-col min-h-0 select-none">
      {/* Primary New Chat Action */}
      <div className="p-2.5 shrink-0">
        <button
          type="button"
          onClick={startNewChat}
          className="w-full h-8 px-3 rounded-lg bg-[#171B20] border border-[#262C35] hover:bg-[#1E232A] hover:border-[#323A46] text-[12.5px] font-medium text-[#E6E9EE] flex items-center gap-2 transition-colors cursor-pointer"
        >
          <Plus size={14} className="text-[#9AA4B2] shrink-0" />
          <span>New Chat</span>
        </button>
      </div>

      {/* Per-Chat Optional Project Card */}
      <div className="px-2.5 pb-2.5 shrink-0 border-b border-[#1E232A]">
        <div className="px-1 mb-1.5 text-[11px] font-medium text-[#7F8A9A]">
          Chat Project
        </div>

        {settings.workspaceRoot ? (
          <div className="rounded-lg bg-[#15191F] border border-[#242A33] p-2.5 space-y-2">
            <div className="flex items-start justify-between gap-2 min-w-0">
              <div className="min-w-0">
                <div className="flex items-center gap-1.5 text-[12.5px] font-medium text-[#E6E9EE]">
                  <FolderOpen size={13} className="text-[#3B82F6] shrink-0" />
                  <span className="truncate">{projectName}</span>
                </div>
                <div
                  className="text-[10.5px] font-mono-code text-[#6E7887] truncate mt-0.5"
                  title={settings.workspaceRoot}
                >
                  {settings.workspaceRoot}
                </div>
              </div>
              <button
                type="button"
                onClick={() => void detachWorkspaceFromCurrentChat()}
                title="Detach project (return to standalone chat)"
                aria-label="Detach project from chat"
                className="w-6 h-6 flex items-center justify-center rounded-md text-[#7F8A9A] hover:text-[#E6E9EE] hover:bg-[#1E232A] cursor-pointer shrink-0"
              >
                <Unlink size={11.5} />
              </button>
            </div>

            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => setBriefDrawerOpen(true)}
                className="flex-1 flex items-center justify-center gap-1.5 h-7 px-2 rounded-md bg-[#1E232A] border border-[#2A313C] hover:border-[#3A4352] text-[11.5px] text-[#E6E9EE] cursor-pointer whitespace-nowrap"
              >
                <FileText size={11.5} className="text-[#9AA4B2]" />
                <span>Brief & Rules</span>
                {projectBrief?.meta.accountHandoffPending && (
                  <span className="w-1.5 h-1.5 rounded-full bg-[#3B82F6] shrink-0" />
                )}
              </button>
              <button
                type="button"
                onClick={() => void pickAndAttachWorkspace()}
                className="h-7 px-2.5 rounded-md bg-[#171B20] border border-[#262C35] hover:border-[#323A46] text-[11.5px] text-[#9AA4B2] hover:text-[#E6E9EE] cursor-pointer whitespace-nowrap"
              >
                Switch
              </button>
            </div>
          </div>
        ) : (
          <div className="rounded-lg bg-[#15191F] border border-[#242A33] p-2.5 space-y-2">
            <div className="text-[11.5px] text-[#8E98A8] leading-snug">
              Standalone chat (no folder attached)
            </div>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => void pickAndAttachWorkspace()}
                className="flex-1 flex items-center justify-center gap-1.5 h-7 px-2 rounded-md bg-[#1E232A] border border-[#2A313C] hover:border-[#3A4352] text-[11.5px] text-[#E6E9EE] cursor-pointer whitespace-nowrap"
              >
                <FolderOpen size={11.5} className="text-[#9AA4B2]" />
                <span>Connect</span>
              </button>
              <button
                type="button"
                onClick={() => void createAndAttachProject()}
                className="flex-1 flex items-center justify-center gap-1.5 h-7 px-2 rounded-md bg-[#171B20] border border-[#262C35] hover:border-[#323A46] text-[11.5px] text-[#C4CBD6] hover:text-[#E6E9EE] cursor-pointer whitespace-nowrap"
              >
                <FolderPlus size={11.5} className="text-[#9AA4B2]" />
                <span>New Folder</span>
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Chat History Section */}
      <div className="flex-1 min-h-0 flex flex-col pt-2.5 px-2.5">
        <div className="flex items-center justify-between gap-2 px-1 mb-2 shrink-0">
          <span className="text-[11px] font-medium text-[#7F8A9A]">
            History
          </span>
          {settings.workspaceRoot && (
            <div className="flex items-center bg-[#15191F] border border-[#242A33] rounded-md p-0.5 text-[10.5px]">
              <button
                type="button"
                onClick={() => setHistoryScope('all')}
                className={`px-1.5 h-5 rounded transition-colors cursor-pointer ${
                  historyScope === 'all'
                    ? 'bg-[#252B34] text-[#E6E9EE]'
                    : 'text-[#7F8A9A] hover:text-[#E6E9EE]'
                }`}
              >
                All
              </button>
              <button
                type="button"
                onClick={() => setHistoryScope('project')}
                className={`px-1.5 h-5 rounded transition-colors cursor-pointer ${
                  historyScope === 'project'
                    ? 'bg-[#252B34] text-[#E6E9EE]'
                    : 'text-[#7F8A9A] hover:text-[#E6E9EE]'
                }`}
              >
                Project
              </button>
            </div>
          )}
        </div>

        <div className="relative mb-2 shrink-0">
          <Search
            size={12}
            className="absolute left-2.5 top-1/2 -translate-y-1/2 text-[#6E7887] pointer-events-none"
          />
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search chats..."
            className="w-full h-7 pl-7 pr-6 rounded-lg bg-[#15191F] border border-[#242A33] focus:border-[#3B82F6] focus:outline-none text-[12px] text-[#E6E9EE] placeholder:text-[#6E7887] transition-colors"
          />
          {query && (
            <button
              type="button"
              onClick={() => setQuery('')}
              aria-label="Clear search"
              className="absolute right-1.5 top-1/2 -translate-y-1/2 w-4 h-4 flex items-center justify-center rounded text-[#7F8A9A] hover:text-[#E6E9EE] cursor-pointer"
            >
              <X size={11} />
            </button>
          )}
        </div>

        <div className="flex-1 min-h-0 overflow-y-auto pb-3 space-y-3 pr-0.5">
          {groups.length === 0 ? (
            <div className="px-2 py-6 text-center space-y-1">
              <p className="text-[12px] text-[#7F8A9A]">
                {query.trim()
                  ? 'No matching chats'
                  : projectName
                    ? 'No chats for this project yet'
                    : 'No saved chats yet'}
              </p>
            </div>
          ) : (
            groups.map((group) => (
              <div key={group.label} className="space-y-0.5">
                <div className="px-2 pb-0.5 text-[10.5px] font-medium text-[#6E7887]">
                  {group.label}
                </div>
                {group.items.map((session) => {
                  const isActive = session.id === activeChatId;
                  const isEditing = editingId === session.id;
                  const isConfirming = confirmDeleteId === session.id;

                  if (isEditing) {
                    return (
                      <div
                        key={session.id}
                        className="flex items-center gap-1 px-1.5 py-1 rounded-lg bg-[#1B2028] border border-[#3B82F6]"
                      >
                        <input
                          ref={editInputRef}
                          type="text"
                          value={editingValue}
                          onChange={(e) => setEditingValue(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') void commitRename();
                            if (e.key === 'Escape') setEditingId(null);
                          }}
                          onBlur={() => void commitRename()}
                          className="flex-1 min-w-0 bg-transparent text-[12px] text-[#E6E9EE] focus:outline-none"
                        />
                        <button
                          type="button"
                          onMouseDown={(e) => e.preventDefault()}
                          onClick={() => void commitRename()}
                          aria-label="Save chat title"
                          className="w-5 h-5 flex items-center justify-center rounded text-[#22C55E] hover:bg-[#252B34] cursor-pointer"
                        >
                          <Check size={11} />
                        </button>
                      </div>
                    );
                  }

                  return (
                    <div
                      key={session.id}
                      onMouseLeave={() => {
                        if (isConfirming) setConfirmDeleteId(null);
                      }}
                      className={`group relative flex items-center gap-1.5 px-2 py-1.5 rounded-lg border transition-colors ${
                        isActive
                          ? 'bg-[#1B2028] border-[#2C3440] text-[#E6E9EE]'
                          : 'border-transparent text-[#B4BDC9] hover:bg-[#171B20] hover:text-[#E6E9EE]'
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => void selectChatSession(session.id)}
                        className="flex-1 min-w-0 text-left cursor-pointer"
                        title={session.title}
                      >
                        <div className="truncate text-[12.5px] leading-snug font-normal">
                          {session.title || 'New Chat'}
                        </div>
                        <div className="flex items-center gap-1.5 mt-0.5 text-[10.5px] text-[#6E7887] leading-none min-w-0">
                          <span className="tabular-nums shrink-0">
                            {formatRelativeTime(session.updatedAt || session.createdAt)}
                          </span>
                          <span className="truncate">
                            · {session.workspaceName || 'Standalone'}
                          </span>
                        </div>
                      </button>

                      {isConfirming ? (
                        <div className="flex items-center gap-0.5 shrink-0">
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              setConfirmDeleteId(null);
                              void deleteChatSession(session.id);
                            }}
                            title="Confirm delete"
                            aria-label="Confirm delete chat"
                            className="w-5 h-5 flex items-center justify-center rounded bg-[#EF4444]/15 text-[#EF4444] hover:bg-[#EF4444]/25 cursor-pointer"
                          >
                            <Check size={11} />
                          </button>
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              setConfirmDeleteId(null);
                            }}
                            title="Cancel"
                            aria-label="Cancel delete"
                            className="w-5 h-5 flex items-center justify-center rounded text-[#9AA4B2] hover:bg-[#252B34] cursor-pointer"
                          >
                            <X size={11} />
                          </button>
                        </div>
                      ) : (
                        <div className="flex items-center gap-0.5 opacity-0 group-hover:opacity-100 focus-within:opacity-100 transition-opacity shrink-0">
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              setEditingId(session.id);
                              setEditingValue(session.title || '');
                            }}
                            title="Rename chat"
                            aria-label="Rename chat"
                            className="w-5 h-5 flex items-center justify-center rounded text-[#7F8A9A] hover:text-[#E6E9EE] hover:bg-[#252B34] cursor-pointer"
                          >
                            <Pencil size={10.5} />
                          </button>
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              setConfirmDeleteId(session.id);
                            }}
                            title="Delete chat"
                            aria-label="Delete chat"
                            className="w-5 h-5 flex items-center justify-center rounded text-[#7F8A9A] hover:text-[#EF4444] hover:bg-[#252B34] cursor-pointer"
                          >
                            <Trash2 size={10.5} />
                          </button>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            ))
          )}
        </div>
      </div>
    </aside>
  );
};
