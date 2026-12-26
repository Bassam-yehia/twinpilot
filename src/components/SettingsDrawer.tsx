import React from 'react';
import {
  ChevronDown,
  ClipboardCopy,
  ExternalLink,
  FolderOpen,
  LogIn,
  RefreshCw,
  Wrench,
  X,
} from 'lucide-react';
import type { AgyUsageQuotaItem } from '../../shared/types';
import { PERMISSION_MODES, derivePermissionMode } from '../../shared/presets';
import { useStudio } from '../store/useStudioStore';

function formatGeminiQuotaSummary(items?: AgyUsageQuotaItem[]): string | null {
  if (!items || items.length === 0) return null;
  const geminiItems = items.filter((i) => /gemini/i.test(i.group));
  if (geminiItems.length === 0) return null;
  const parts: string[] = [];
  const fiveHr = geminiItems.find((i) => /five\s*hour/i.test(i.windowLabel));
  const weekly = geminiItems.find((i) => /weekly/i.test(i.windowLabel));
  if (fiveHr && fiveHr.remainingPct !== null) parts.push(`${fiveHr.remainingPct}% (5-hr)`);
  if (weekly && weekly.remainingPct !== null) parts.push(`${weekly.remainingPct}% (Weekly)`);
  return parts.length > 0 ? parts.join(' · ') : null;
}

export const SettingsDrawer: React.FC = () => {
  const {
    settings,
    agyHealth,
    agyUsage,
    geminiStatus,
    geminiAccounts,
    activeGeminiAccountId,
    bridgeStatus,
    companionStatus,
    geminiCliStatus,
    authBusy,
    settingsOpen,
    setSettingsOpen,
    setUsageDrawerOpen,
    setBriefDrawerOpen,
    updateSettings,
    selectConnector,
    selectPermissionMode,
    refreshAgyHealth,
    refreshAgyUsage,
    fixAgySettings,
    signInGeminiWeb,
    switchGeminiAccount,
    addGeminiAccount,
    clearGeminiRateLimit,
    signInUnified,
    switchUnifiedAccount,
    refreshBridgeAndCompanion,
    notify,
  } = useStudio();

  if (!settingsOpen) return null;

  const isGeminiWebMode = settings.geminiConnector === 'gemini-web';
  const isUnifiedMode = settings.geminiConnector === 'unified-oauth';
  const isSignedIn = agyHealth.status === 'ready';
  const geminiWebReady = geminiStatus.state === 'ready' || geminiStatus.state === 'generating';
  const accountEmail = agyHealth.detectedAccount || (isSignedIn ? 'Google Account connected' : null);
  const quotaSummary = formatGeminiQuotaSummary(agyUsage?.items);

  const currentPermission = derivePermissionMode(settings);
  const activePermissionMeta =
    PERMISSION_MODES.find((m) => m.id === currentPermission) ?? PERMISSION_MODES[2];

  return (
    <div
      className="fixed inset-x-0 bottom-0 top-[44px] z-50 flex justify-end bg-black/55"
      onClick={(e) => {
        if (e.target === e.currentTarget) setSettingsOpen(false);
      }}
    >
      <div className="w-[468px] max-w-[95vw] h-full bg-[#121518] border-l border-[#262C35] flex flex-col">
        {/* Header */}
        <div className="flex items-center justify-between h-12 px-4 border-b border-[#262C35] bg-[#171B20] shrink-0">
          <h2 className="text-[14px] font-semibold text-[#E6E9EE]">Settings</h2>
          <button
            type="button"
            onClick={() => setSettingsOpen(false)}
            aria-label="Close Settings"
            className="w-7 h-7 flex items-center justify-center rounded text-[#9AA4B2] hover:text-[#E6E9EE] hover:bg-[#1E232A] cursor-pointer"
          >
            <X size={15} />
          </button>
        </div>

        <div className="flex-1 min-h-0 overflow-y-auto p-4 space-y-6">
          {/* Section 1: Dual Quota Connections */}
          <section className="space-y-4">
            {/* Card A: Real Gemini Chat (Thinking & Planning · Gemini Web Quota) */}
            <div className="space-y-2.5">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <h3 className="text-[13px] font-semibold text-[#E6E9EE]">Gemini Chat</h3>
                  <p className="text-[11.5px] text-[#8E98A8] mt-0.5 leading-snug">
                    Thinking & planning using your <span className="text-[#C4CBD6]">gemini.google.com</span> quota. Signs in once in Chrome, then runs invisibly in the background.
                  </p>
                </div>
                {isGeminiWebMode && (
                  <button
                    type="button"
                    onClick={() => void addGeminiAccount()}
                    className="h-6 px-2 rounded-md bg-[#1E232A] border border-[#262C35] hover:border-[#323A46] text-[11px] text-[#C4CBD6] hover:text-[#E6E9EE] cursor-pointer shrink-0 whitespace-nowrap"
                  >
                    Add Account
                  </button>
                )}
              </div>

              <div className="rounded-lg border border-[#262C35] bg-[#171B20] divide-y divide-[#262C35] text-[12px]">
                {geminiAccounts.map((acct) => {
                  const isActive = acct.id === activeGeminiAccountId;
                  const isCooldown = Boolean(
                    acct.status === 'rate_limited' && acct.rateLimitedUntil && acct.rateLimitedUntil > Date.now(),
                  );
                  const acctReady =
                    isActive && isGeminiWebMode
                      ? geminiWebReady
                      : acct.status === 'signed_in';
                  const statusText = isCooldown
                    ? 'Limit cooldown'
                    : acctReady
                      ? isActive && isGeminiWebMode
                        ? 'Ready in background'
                        : 'Signed in'
                      : 'Sign in needed';
                  const statusColor = isCooldown
                    ? 'text-[#EF4444]'
                    : acctReady
                      ? 'text-[#22C55E]'
                      : 'text-[#F59E0B]';
                  return (
                    <div key={acct.id} className="px-3.5 py-2.5 flex items-center justify-between gap-3">
                      <div className="min-w-0">
                        <div className="flex items-center gap-2">
                          <span className="text-[#E6E9EE] font-medium truncate">
                            {acct.email || acct.label}
                          </span>
                          {isActive && (
                            <span className="text-[10.5px] text-[#60A5FA] shrink-0">Active</span>
                          )}
                        </div>
                        <div className={`text-[11px] mt-0.5 ${statusColor}`}>
                          {statusText}
                        </div>
                      </div>
                      <div className="flex items-center gap-1.5 shrink-0">
                        {isCooldown && (
                          <button
                            type="button"
                            onClick={() => void clearGeminiRateLimit(acct.id)}
                            className="h-7 px-2 rounded-md bg-[#1E232A] border border-[#262C35] text-[11px] text-[#C4CBD6] cursor-pointer"
                          >
                            Reset
                          </button>
                        )}
                        {!isActive && (
                          <button
                            type="button"
                            onClick={() => void switchGeminiAccount(acct.id)}
                            className="h-7 px-2.5 rounded-md bg-[#1E232A] border border-[#262C35] hover:border-[#323A46] text-[11px] text-[#E6E9EE] cursor-pointer"
                          >
                            Use
                          </button>
                        )}
                        <button
                          type="button"
                          disabled={authBusy}
                          onClick={() => void signInGeminiWeb(acct.id)}
                          className={`flex items-center gap-1.5 h-7 px-2.5 rounded-md text-[11.5px] font-medium cursor-pointer whitespace-nowrap disabled:opacity-50 ${
                            acctReady
                              ? 'bg-[#1E232A] border border-[#262C35] hover:border-[#323A46] text-[#E6E9EE]'
                              : 'bg-[#3B82F6] hover:bg-[#2563EB] text-white'
                          }`}
                        >
                          <LogIn size={11.5} />
                          <span>{authBusy && isActive ? 'Waiting...' : acctReady ? 'Re-sign in' : 'Sign in'}</span>
                        </button>
                      </div>
                    </div>
                  );
                })}
                {geminiAccounts.length > 1 && (
                  <label className="px-3.5 py-2 flex items-center justify-between gap-2 text-[11.5px] text-[#C4CBD6] cursor-pointer">
                    <span>Auto-switch Gemini Chat account when limit hits</span>
                    <input
                      type="checkbox"
                      checked={settings.autoFailoverAccount}
                      onChange={(e) => void updateSettings({ autoFailoverAccount: e.target.checked })}
                    />
                  </label>
                )}
              </div>
            </div>

            {/* Card B: Antigravity (Execution, Files & MCP Tools · Antigravity Quota) */}
            <div className="space-y-2.5">
              <div>
                <h3 className="text-[13px] font-semibold text-[#E6E9EE]">Antigravity</h3>
                <p className="text-[11.5px] text-[#8E98A8] mt-0.5 leading-snug">
                  Code edits, terminal commands, skills & MCP tools using your Antigravity quota.
                </p>
              </div>

              <div className="rounded-lg border border-[#262C35] bg-[#171B20] divide-y divide-[#262C35] text-[12px]">
                <div className="px-3.5 py-3 flex items-center justify-between gap-3">
                  <div className="min-w-0">
                    <div className="text-[11px] text-[#8E98A8]">Connected Account</div>
                    <div
                      className={`font-medium truncate mt-0.5 ${
                        isSignedIn ? 'text-[#E6E9EE]' : 'text-[#F59E0B]'
                      }`}
                    >
                      {accountEmail || 'Not signed in'}
                    </div>
                  </div>
                  <button
                    type="button"
                    disabled={authBusy}
                    onClick={() => void (isSignedIn ? switchUnifiedAccount() : signInUnified())}
                    className={`flex items-center gap-1.5 h-7 px-3 rounded-md text-[11.5px] font-medium cursor-pointer shrink-0 whitespace-nowrap disabled:opacity-50 ${
                      isSignedIn
                        ? 'bg-[#1E232A] border border-[#262C35] hover:border-[#323A46] text-[#E6E9EE]'
                        : 'bg-[#3B82F6] hover:bg-[#2563EB] text-white'
                    }`}
                  >
                    <LogIn size={12} />
                    <span>
                      {authBusy
                        ? 'Waiting...'
                        : isSignedIn
                          ? 'Switch Account'
                          : 'Sign in with Google'}
                    </span>
                  </button>
                </div>

                {isSignedIn && (
                  <div className="px-3.5 py-2.5 flex items-center justify-between gap-3">
                    <div className="min-w-0">
                      <div className="text-[11px] text-[#8E98A8]">Antigravity Quota Remaining</div>
                      <div className="text-[12px] font-mono-code text-[#E6E9EE] mt-0.5 tabular-nums truncate">
                        {quotaSummary || 'Click refresh to load live quota'}
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => void refreshAgyUsage(true)}
                      title="Refresh live quota"
                      aria-label="Refresh live quota"
                      className="w-7 h-7 flex items-center justify-center rounded-md bg-[#1E232A] border border-[#262C35] hover:border-[#323A46] text-[#9AA4B2] hover:text-[#E6E9EE] cursor-pointer shrink-0"
                    >
                      <RefreshCw size={12} />
                    </button>
                  </div>
                )}
              </div>
            </div>

            <div className="flex items-center justify-between gap-3 px-0.5">
              <p className="text-[11px] text-[#8E98A8] leading-snug">
                Switching accounts automatically saves your Project Brief & Rules so the next account understands your project immediately.
              </p>
              <button
                type="button"
                onClick={() => setBriefDrawerOpen(true)}
                className="text-[11.5px] text-[#60A5FA] hover:underline cursor-pointer shrink-0 whitespace-nowrap"
              >
                Open Brief
              </button>
            </div>
          </section>

          {/* Section 2: Workflow & Safety */}
          <section className="space-y-3.5 border-t border-[#262C35] pt-5">
            <div>
              <h3 className="text-[13px] font-semibold text-[#E6E9EE]">Workflow & Safety</h3>
              <p className="text-[11.5px] text-[#8E98A8] mt-0.5">
                Pick models and effort directly in the chat bar. Adjust automation rules here.
              </p>
            </div>

            <div className="space-y-3.5">
              <div className="space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[12.5px] font-medium text-[#E6E9EE]">Permissions</span>
                  <span
                    className={`text-[11px] font-medium ${
                      currentPermission === 'auto' ? 'text-[#F59E0B]' : 'text-[#9AA4B2]'
                    }`}
                  >
                    {activePermissionMeta.label}
                  </span>
                </div>
                <div className="grid grid-cols-4 gap-1 bg-[#0E1012] border border-[#262C35] rounded-lg p-0.5 text-[11.5px]">
                  {PERMISSION_MODES.map((m) => {
                    const active = m.id === currentPermission;
                    const isAuto = m.id === 'auto';
                    return (
                      <button
                        key={m.id}
                        type="button"
                        onClick={() => void selectPermissionMode(m.id)}
                        className={`h-7 rounded-md font-medium transition-colors cursor-pointer whitespace-nowrap ${
                          active
                            ? isAuto
                              ? 'bg-[#F59E0B]/20 text-[#FCD34D]'
                              : 'bg-[#252B34] text-[#E6E9EE]'
                            : 'text-[#8E98A8] hover:text-[#E6E9EE]'
                        }`}
                      >
                        {m.shortLabel}
                      </button>
                    );
                  })}
                </div>
                <p className="text-[11px] text-[#8E98A8] leading-snug">
                  {activePermissionMeta.description}
                </p>
              </div>

              <label className="flex items-start justify-between gap-3 cursor-pointer">
                <div>
                  <div className="text-[12.5px] text-[#E6E9EE]">Remember conversation</div>
                  <div className="text-[11px] text-[#8E98A8] mt-0.5">
                    Keeps context across follow-up messages inside the same chat.
                  </div>
                </div>
                <input
                  type="checkbox"
                  checked={settings.continueAgySession}
                  onChange={(e) => void updateSettings({ continueAgySession: e.target.checked })}
                  className="mt-1 shrink-0"
                />
              </label>

              <div className="space-y-1 pt-0.5">
                <label className="text-[12.5px] text-[#E6E9EE]">
                  Run check after edits (optional)
                </label>
                <input
                  type="text"
                  value={settings.verifyCommand}
                  onChange={(e) => void updateSettings({ verifyCommand: e.target.value })}
                  placeholder="e.g. npm test"
                  className="w-full h-8 px-2.5 rounded-md bg-[#171B20] border border-[#262C35] font-mono-code text-[12px] text-[#E6E9EE] placeholder:text-[#6E7887]"
                />
              </div>
            </div>
          </section>

          {/* Section 3: Desktop App */}
          <section className="space-y-3 border-t border-[#262C35] pt-5">
            <h3 className="text-[13px] font-semibold text-[#E6E9EE]">Desktop App</h3>
            <div className="space-y-2.5 text-[12.5px] text-[#C4CBD6]">
              <label className="flex items-center justify-between gap-2 py-0.5 cursor-pointer">
                <span>Start with Windows</span>
                <input
                  type="checkbox"
                  checked={settings.launchAtLogin}
                  onChange={(e) => void updateSettings({ launchAtLogin: e.target.checked })}
                />
              </label>
              <label className="flex items-center justify-between gap-2 py-0.5 cursor-pointer">
                <span>Keep in System Tray when closed</span>
                <input
                  type="checkbox"
                  checked={settings.closeToTray}
                  onChange={(e) => void updateSettings({ closeToTray: e.target.checked })}
                />
              </label>
            </div>
            <div className="pt-1">
              <button
                type="button"
                onClick={() => void window.twinpilot?.app.quitApp()}
                className="h-7 px-3 rounded-md bg-[#EF4444]/15 border border-[#EF4444]/40 hover:bg-[#EF4444]/25 text-[12px] text-[#FCA5A5] cursor-pointer"
              >
                Quit TwinPilot
              </button>
            </div>
          </section>

          {/* Section 4: Advanced (collapsed by default) */}
          <details className="group border-t border-[#262C35] pt-4">
            <summary className="list-none flex items-center justify-between cursor-pointer text-[13px] font-medium text-[#9AA4B2] hover:text-[#E6E9EE] select-none">
              <span>Advanced</span>
              <ChevronDown
                size={14}
                className="transition-transform group-open:rotate-180"
              />
            </summary>

            <div className="mt-4 space-y-5 text-[12px]">
              {/* Optional Planner Connector */}
              <div className="space-y-2">
                <div className="text-[#C4CBD6] font-medium">Planner Connection Mode</div>
                <select
                  value={settings.geminiConnector}
                  onChange={(e) =>
                    void selectConnector(
                      e.target.value as 'gemini-web' | 'unified-oauth' | 'gemini-cli' | 'chrome-bridge' | 'embedded',
                    )
                  }
                  aria-label="Planner Connection Mode"
                  className="w-full h-8 px-2.5 rounded-md bg-[#171B20] border border-[#262C35] text-[12px] text-[#E6E9EE]"
                >
                  <option value="gemini-web">Gemini Chat Background (Recommended · Uses Gemini Chat Quota)</option>
                  <option value="unified-oauth">Antigravity Plan Mode (Uses Antigravity Quota)</option>
                  <option value="chrome-bridge">Browser Extension Bridge (Manual Tab)</option>
                  <option value="gemini-cli">Gemini CLI (Optional headless quota pool)</option>
                  <option value="embedded">Built-in Window (Legacy)</option>
                </select>
                {!isUnifiedMode && settings.geminiConnector === 'gemini-cli' && (
                  <p className="text-[11px] text-[#8E98A8]">
                    Gemini CLI status: {geminiCliStatus.installed ? `Installed (${geminiCliStatus.version || 'ok'})` : 'Not installed'}
                  </p>
                )}
              </div>

              <div className="space-y-2.5">
                <div className="flex items-center justify-between">
                  <span className="text-[#C4CBD6] font-medium">Models & Diagnostics</span>
                  <span
                    className={`text-[11px] font-medium ${
                      agyHealth.status === 'ready' ? 'text-[#22C55E]' : 'text-[#F59E0B]'
                    }`}
                  >
                    {agyHealth.status === 'ready'
                      ? `${agyHealth.models.length} live models available`
                      : agyHealth.status === 'needs_login'
                        ? 'Sign-in required'
                        : 'Needs attention'}
                  </span>
                </div>
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={() => void refreshAgyHealth(true)}
                    className="flex items-center gap-1.5 h-7 px-2.5 rounded-md bg-[#1E232A] border border-[#262C35] hover:border-[#323A46] text-[11px] text-[#E6E9EE] cursor-pointer"
                  >
                    <RefreshCw size={11} />
                    <span>Refresh Models</span>
                  </button>
                  {agyHealth.status === 'api_key_mode' && (
                    <button
                      type="button"
                      onClick={() => void fixAgySettings()}
                      className="flex items-center gap-1.5 h-7 px-2.5 rounded-md bg-[#F59E0B] text-[#0E1012] text-[11px] font-medium cursor-pointer"
                    >
                      <Wrench size={12} />
                      <span>Use Google Account</span>
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={async () => {
                      const st = await window.twinpilot?.app.getSystemStatus();
                      if (st?.logPath) {
                        const folder = st.logPath.replace(/[\\/][^\\/]+$/, '');
                        await window.twinpilot?.app.revealPath(folder);
                      }
                    }}
                    className="h-7 px-2.5 rounded-md bg-[#1E232A] border border-[#262C35] hover:border-[#323A46] text-[11px] text-[#E6E9EE] cursor-pointer"
                  >
                    Open Logs
                  </button>
                </div>
              </div>

              {settings.geminiConnector === 'chrome-bridge' && (
                <div className="border border-[#262C35] rounded-lg p-3 bg-[#171B20] space-y-2">
                  <div className="flex justify-between gap-2">
                    <span className="font-medium text-[#E6E9EE]">Browser Bridge (Optional)</span>
                    <span className="font-mono-code text-[11px] text-[#9AA4B2]">
                      {bridgeStatus.running ? `port ${bridgeStatus.port}` : 'Stopped'} · {bridgeStatus.connectedClients} tab(s)
                    </span>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      onClick={() => void window.twinpilot?.bridge.openBrowserSignIn()}
                      className="flex items-center gap-1 h-7 px-2.5 rounded-md bg-[#1E232A] border border-[#262C35] text-[11px] text-[#E6E9EE] cursor-pointer"
                    >
                      <ExternalLink size={11} />
                      <span>Open Gemini</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => void window.twinpilot?.bridge.openExtensionFolder()}
                      className="flex items-center gap-1 h-7 px-2.5 rounded-md bg-[#1E232A] border border-[#262C35] text-[11px] text-[#E6E9EE] cursor-pointer"
                    >
                      <FolderOpen size={11} />
                      <span>Extension Folder</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        void window.twinpilot?.app.copyText(bridgeStatus.token || settings.bridgeToken);
                        notify('success', 'Bridge token copied.');
                      }}
                      className="flex items-center gap-1 h-7 px-2.5 rounded-md bg-[#1E232A] border border-[#262C35] text-[11px] text-[#E6E9EE] cursor-pointer"
                    >
                      <ClipboardCopy size={11} />
                      <span>Copy Token</span>
                    </button>
                    <button
                      type="button"
                      onClick={async () => {
                        await window.twinpilot?.bridge.regenerateToken();
                        await refreshBridgeAndCompanion();
                        notify('info', 'Rotated bridge token.');
                      }}
                      className="h-7 px-2.5 rounded-md bg-[#1E232A] border border-[#262C35] text-[11px] text-[#9AA4B2] hover:text-[#E6E9EE] cursor-pointer"
                    >
                      Rotate Token
                    </button>
                  </div>
                </div>
              )}

              <div className="space-y-1">
                <label className="text-[11px] text-[#9AA4B2]">
                  Output Instructions for Planner
                </label>
                <textarea
                  value={settings.handoffTemplate}
                  onChange={(e) => void updateSettings({ handoffTemplate: e.target.value })}
                  rows={5}
                  className="w-full rounded-md bg-[#171B20] border border-[#262C35] p-2.5 font-mono-code text-[11px] text-[#E6E9EE]"
                />
              </div>

              <div className="flex items-center justify-between gap-2 pt-1 border-t border-[#262C35]">
                <span className="text-[#9AA4B2]">
                  Local RPC: <span className="font-mono-code text-[#C4CBD6]">127.0.0.1:{settings.rpcPort || 47822}</span>
                  {' · '}Desktop: {companionStatus.installed ? 'Detected' : 'Not found'}
                </span>
                <button
                  type="button"
                  onClick={() => setUsageDrawerOpen(true)}
                  className="h-7 px-2.5 rounded-md bg-[#1E232A] border border-[#262C35] hover:border-[#323A46] text-[11px] text-[#E6E9EE] cursor-pointer"
                >
                  Open Usage
                </button>
              </div>
            </div>
          </details>
        </div>
      </div>
    </div>
  );
};
