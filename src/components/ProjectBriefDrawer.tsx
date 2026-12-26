import React, { useEffect, useState } from 'react';
import { FolderOpen, RefreshCw, Save, X } from 'lucide-react';
import { useStudio } from '../store/useStudioStore';

type BriefTab = 'brief' | 'rules';

const QUICK_RULES: Array<{ label: string; line: string }> = [
  {
    label: 'Keep edits surgical',
    line: '- Keep code changes surgical and preserve existing working behavior.',
  },
  {
    label: 'Run checks after edits',
    line: '- Run typecheck or tests after making changes and report exact results.',
  },
  {
    label: 'Preserve existing UI',
    line: "- Follow the project's existing architecture, naming, and UI conventions.",
  },
  {
    label: 'Ask before deleting files',
    line: '- Ask before deleting files, resetting git state, or adding heavy dependencies.',
  },
];

function formatRelativeTime(ts?: number | null): string {
  if (!ts) return 'Just now';
  const diffSec = Math.max(0, Math.floor((Date.now() - ts) / 1000));
  if (diffSec < 60) return 'Just now';
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h ago`;
  const diffDay = Math.floor(diffHr / 24);
  return `${diffDay}d ago`;
}

export const ProjectBriefDrawer: React.FC = () => {
  const {
    settings,
    agyHealth,
    projectBrief,
    briefDrawerOpen,
    setBriefDrawerOpen,
    refreshProjectBrief,
    saveProjectBrief,
    saveProjectRules,
    setBriefSyncToFolder,
    pickWorkspace,
  } = useStudio();

  const [tab, setTab] = useState<BriefTab>('brief');
  const [briefDraft, setBriefDraft] = useState('');
  const [rulesDraft, setRulesDraft] = useState('');
  const [refreshing, setRefreshing] = useState(false);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    setBriefDraft(projectBrief?.briefMarkdown ?? '');
    setRulesDraft(projectBrief?.rulesMarkdown ?? '');
  }, [projectBrief?.projectPath, projectBrief?.meta.updatedAt, projectBrief?.briefMarkdown, projectBrief?.rulesMarkdown]);

  if (!briefDrawerOpen) return null;

  const briefDirty = projectBrief ? briefDraft !== projectBrief.briefMarkdown : false;
  const rulesDirty = projectBrief ? rulesDraft !== projectBrief.rulesMarkdown : false;

  const handleRefresh = async () => {
    setRefreshing(true);
    try {
      await refreshProjectBrief();
    } finally {
      setRefreshing(false);
    }
  };

  const handleSaveBrief = async () => {
    if (!briefDirty) return;
    setSaving(true);
    try {
      await saveProjectBrief(briefDraft);
    } finally {
      setSaving(false);
    }
  };

  const handleSaveRules = async () => {
    if (!rulesDirty) return;
    setSaving(true);
    try {
      await saveProjectRules(rulesDraft);
    } finally {
      setSaving(false);
    }
  };

  const toggleQuickRule = (ruleLine: string) => {
    const lines = rulesDraft.split(/\r?\n/);
    const idx = lines.findIndex((l) => l.trim().toLowerCase() === ruleLine.trim().toLowerCase());
    if (idx >= 0) {
      lines.splice(idx, 1);
      setRulesDraft(`${lines.join('\n').trimEnd()}\n`);
    } else {
      const base = rulesDraft.trimEnd();
      setRulesDraft(base ? `${base}\n${ruleLine}\n` : `# Project Rules\n${ruleLine}\n`);
    }
  };

  const currentEmail = agyHealth.detectedAccount || 'your new account';

  return (
    <div
      className="fixed inset-x-0 bottom-0 top-[44px] z-50 flex justify-end bg-black/55"
      onClick={(e) => {
        if (e.target === e.currentTarget) setBriefDrawerOpen(false);
      }}
    >
      <div className="w-[500px] max-w-[95vw] h-full bg-[#121518] border-l border-[#262C35] flex flex-col">
        {/* Header */}
        <div className="flex items-center justify-between h-12 px-4 border-b border-[#262C35] bg-[#171B20] shrink-0">
          <div className="min-w-0">
            <h2 className="text-[14px] font-semibold text-[#E6E9EE]">Project Brief & Rules</h2>
          </div>
          <button
            type="button"
            onClick={() => setBriefDrawerOpen(false)}
            aria-label="Close Project Brief & Rules"
            className="w-7 h-7 flex items-center justify-center rounded text-[#9AA4B2] hover:text-[#E6E9EE] hover:bg-[#1E232A] cursor-pointer"
          >
            <X size={15} />
          </button>
        </div>

        {!settings.workspaceRoot ? (
          <div className="flex-1 flex flex-col items-center justify-center text-center p-6 gap-3">
            <FolderOpen size={24} className="text-[#7F8A9A]" />
            <div className="space-y-1 max-w-[320px]">
              <div className="text-[13.5px] font-medium text-[#E6E9EE]">
                No project folder connected
              </div>
              <p className="text-[12px] text-[#8E98A8] leading-relaxed">
                Connect a project folder to auto-generate its Project Brief and Rules so switching Google accounts keeps full context.
              </p>
            </div>
            <button
              type="button"
              onClick={() => {
                setBriefDrawerOpen(false);
                void pickWorkspace();
              }}
              className="mt-1 h-8 px-3.5 rounded-lg bg-[#3B82F6] hover:bg-[#2563EB] text-[12px] font-medium text-white cursor-pointer"
            >
              Open Project Folder
            </button>
          </div>
        ) : (
          <div className="flex-1 min-h-0 flex flex-col p-4 gap-4 overflow-hidden">
            {/* Project Meta + Tabs */}
            <div className="space-y-3 shrink-0">
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <div className="text-[13.5px] font-semibold text-[#E6E9EE] truncate">
                    {projectBrief?.meta.projectName || settings.workspaceRoot.split(/[\\/]/).pop()}
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5 mt-1">
                    {projectBrief?.meta.detectedStack.slice(0, 4).map((tech) => (
                      <span
                        key={tech}
                        className="px-1.5 py-0.5 rounded bg-[#1B2028] border border-[#262C35] text-[10.5px] text-[#9AA4B2]"
                      >
                        {tech}
                      </span>
                    ))}
                    <span className="text-[11px] text-[#7F8A9A]">
                      Updated {formatRelativeTime(projectBrief?.meta.updatedAt)}
                    </span>
                  </div>
                </div>
                <button
                  type="button"
                  disabled={refreshing}
                  onClick={() => void handleRefresh()}
                  className="flex items-center gap-1.5 h-7 px-2.5 rounded-md bg-[#1E232A] border border-[#262C35] hover:border-[#323A46] disabled:opacity-50 text-[11.5px] text-[#E6E9EE] cursor-pointer shrink-0"
                >
                  <RefreshCw size={11.5} className={refreshing ? 'animate-spin' : ''} />
                  <span>Refresh Brief</span>
                </button>
              </div>

              {projectBrief?.meta.accountHandoffPending && (
                <div className="rounded-lg border border-[#3B82F6]/35 bg-[#3B82F6]/10 px-3 py-2 text-[11.5px] text-[#BFDBFE] leading-snug">
                  Ready for next message — this brief and rules will be shared automatically with {currentEmail}.
                </div>
              )}

              <div className="grid grid-cols-2 bg-[#0E1012] border border-[#262C35] rounded-lg p-0.5 text-[12px]">
                <button
                  type="button"
                  onClick={() => setTab('brief')}
                  className={`h-7 rounded-md font-medium transition-colors cursor-pointer ${
                    tab === 'brief'
                      ? 'bg-[#252B34] text-[#E6E9EE]'
                      : 'text-[#8E98A8] hover:text-[#E6E9EE]'
                  }`}
                >
                  Project Brief
                </button>
                <button
                  type="button"
                  onClick={() => setTab('rules')}
                  className={`h-7 rounded-md font-medium transition-colors cursor-pointer ${
                    tab === 'rules'
                      ? 'bg-[#252B34] text-[#E6E9EE]'
                      : 'text-[#8E98A8] hover:text-[#E6E9EE]'
                  }`}
                >
                  Project Rules
                </button>
              </div>
            </div>

            {tab === 'brief' ? (
              <div className="flex-1 min-h-0 flex flex-col gap-3">
                <p className="text-[11.5px] text-[#8E98A8] leading-snug shrink-0">
                  Auto-maintained summary of your stack, layout, and recent decisions. Sent automatically when starting a chat or switching accounts.
                </p>

                <textarea
                  value={briefDraft}
                  onChange={(e) => setBriefDraft(e.target.value)}
                  spellCheck={false}
                  className="flex-1 min-h-[220px] w-full resize-none rounded-lg bg-[#171B20] border border-[#262C35] focus:border-[#3B82F6]/70 focus:outline-none p-3 font-mono-code text-[11.5px] leading-relaxed text-[#E6E9EE]"
                />

                <div className="flex items-center justify-between gap-3 shrink-0 pt-1">
                  <label className="flex items-center gap-2 text-[11.5px] text-[#9AA4B2] cursor-pointer">
                    <input
                      type="checkbox"
                      checked={Boolean(projectBrief?.meta.syncToProjectFolder)}
                      onChange={(e) => void setBriefSyncToFolder(e.target.checked)}
                    />
                    <span>Also mirror to .twinpilot/ in project folder</span>
                  </label>
                  <button
                    type="button"
                    disabled={!briefDirty || saving}
                    onClick={() => void handleSaveBrief()}
                    className="flex items-center gap-1.5 h-8 px-3 rounded-lg bg-[#3B82F6] hover:bg-[#2563EB] disabled:bg-[#252B34] disabled:text-[#6E7887] text-[12px] font-medium text-white cursor-pointer shrink-0"
                  >
                    <Save size={12.5} />
                    <span>Save Brief</span>
                  </button>
                </div>
              </div>
            ) : (
              <div className="flex-1 min-h-0 flex flex-col gap-3">
                <p className="text-[11.5px] text-[#8E98A8] leading-snug shrink-0">
                  Added automatically to every message for both Gemini and Antigravity — even after switching accounts.
                </p>

                <div className="flex flex-wrap gap-1.5 shrink-0">
                  {QUICK_RULES.map((rule) => {
                    const active = rulesDraft
                      .split(/\r?\n/)
                      .some((l) => l.trim().toLowerCase() === rule.line.trim().toLowerCase());
                    return (
                      <button
                        key={rule.label}
                        type="button"
                        onClick={() => toggleQuickRule(rule.line)}
                        className={`h-7 px-2.5 rounded-full border text-[11.5px] transition-colors cursor-pointer ${
                          active
                            ? 'bg-[#252B34] border-[#3B82F6]/60 text-[#E6E9EE]'
                            : 'bg-[#171B20] border-[#262C35] text-[#9AA4B2] hover:text-[#E6E9EE]'
                        }`}
                      >
                        {rule.label}
                      </button>
                    );
                  })}
                </div>

                <textarea
                  value={rulesDraft}
                  onChange={(e) => setRulesDraft(e.target.value)}
                  spellCheck={false}
                  placeholder="# Project Rules&#10;- Follow existing conventions..."
                  className="flex-1 min-h-[220px] w-full resize-none rounded-lg bg-[#171B20] border border-[#262C35] focus:border-[#3B82F6]/70 focus:outline-none p-3 font-mono-code text-[11.5px] leading-relaxed text-[#E6E9EE]"
                />

                <div className="flex items-center justify-end shrink-0 pt-1">
                  <button
                    type="button"
                    disabled={!rulesDirty || saving}
                    onClick={() => void handleSaveRules()}
                    className="flex items-center gap-1.5 h-8 px-3 rounded-lg bg-[#3B82F6] hover:bg-[#2563EB] disabled:bg-[#252B34] disabled:text-[#6E7887] text-[12px] font-medium text-white cursor-pointer shrink-0"
                  >
                    <Save size={12.5} />
                    <span>Save Rules</span>
                  </button>
                </div>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
};
