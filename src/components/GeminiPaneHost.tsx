import React, { useEffect, useRef, useState } from 'react';
import {
  ClipboardCopy,
  Download,
  ExternalLink,
  FolderOpen,
  LayoutGrid,
  Plus,
  RefreshCw,
} from 'lucide-react';
import type { GeminiConnectorType } from '../../shared/types';
import { useStudio } from '../store/useStudioStore';

export const GeminiPaneHost: React.FC = () => {
  const {
    isElectron,
    settings,
    geminiStatus,
    bridgeStatus,
    companionStatus,
    geminiCliStatus,
    settingsOpen,
    filesDrawerOpen,
    cliOutput,
    geminiAccounts,
    activeGeminiAccountId,
    accountRouting,
    selectConnector,
    switchGeminiAccount,
    addGeminiAccount,
    captureFromGemini,
    ingestMarkdown,
    updateSettings,
    notify,
    launchAndSnapCompanion,
  } = useStudio();

  const hostRef = useRef<HTMLDivElement | null>(null);
  const [pasteBox, setPasteBox] = useState('');
  const anyOverlayOpen = settingsOpen || filesDrawerOpen;

  // Keep native Electron WebContentsView pixel-synced to this viewport
  useEffect(() => {
    const api = window.twinpilot;
    if (!api) return;

    const shouldAttach = settings.geminiConnector === 'embedded' && !anyOverlayOpen;
    if (!shouldAttach) {
      void api.gemini.setBounds(null);
      return;
    }

    const pushBounds = () => {
      const el = hostRef.current;
      if (!el) return;
      const r = el.getBoundingClientRect();
      if (r.width < 40 || r.height < 40) {
        void api.gemini.setBounds(null);
        return;
      }
      void api.gemini.setBounds({
        x: Math.round(r.left),
        y: Math.round(r.top),
        width: Math.round(r.width),
        height: Math.round(r.height),
      });
    };

    pushBounds();
    const ro = new ResizeObserver(pushBounds);
    if (hostRef.current) ro.observe(hostRef.current);
    window.addEventListener('resize', pushBounds);
    const timer = window.setInterval(pushBounds, 400);

    return () => {
      ro.disconnect();
      window.removeEventListener('resize', pushBounds);
      window.clearInterval(timer);
      void api.gemini.setBounds(null);
    };
  }, [settings.geminiConnector, anyOverlayOpen]);

  const statusDot =
    settings.geminiConnector === 'embedded'
      ? geminiStatus.state === 'ready'
        ? 'bg-[#22C55E]'
        : geminiStatus.state === 'generating' || geminiStatus.state === 'signed_out'
          ? 'bg-[#F59E0B]'
          : 'bg-[#6E7887]'
      : settings.geminiConnector === 'chrome-bridge'
        ? bridgeStatus.connectedClients > 0
          ? 'bg-[#22C55E]'
          : 'bg-[#F59E0B]'
        : settings.geminiConnector === 'desktop-companion'
          ? companionStatus.running
            ? 'bg-[#22C55E]'
            : 'bg-[#6E7887]'
          : geminiCliStatus.installed
            ? 'bg-[#22C55E]'
            : 'bg-[#EF4444]';

  const roleKey =
    settings.geminiModel === 'Thinking' ||
    settings.geminiModel === 'Pro' ||
    settings.geminiModel === 'Fast'
      ? settings.geminiModel
      : null;
  const boundAcctId =
    accountRouting.syncMode === 'synced'
      ? accountRouting.executorAccountId
      : roleKey
        ? accountRouting.modelAccounts[roleKey]
        : null;
  const boundAcct = boundAcctId
    ? geminiAccounts.find((a) => a.id === boundAcctId)
    : null;
  const acctTooltip = boundAcct
    ? accountRouting.syncMode === 'synced'
      ? `Synced account: ${boundAcct.email || boundAcct.label}`
      : `${settings.geminiModel} is routed to ${boundAcct.email || boundAcct.label}`
    : 'Switch signed-in Gemini account';

  return (
    <section className="flex flex-col h-full min-h-0 min-w-0 bg-[#121518]">
      {/* Sleek 36px Pane Header (no duplicate prompt box!) */}
      <div className="shrink-0 flex items-center justify-between gap-2 h-9 px-3 bg-[#171B20] border-b border-[#262C35]">
        <div className="flex items-center gap-1.5 min-w-0">
          <span className={`w-1.5 h-1.5 rounded-full shrink-0 ${statusDot}`} />
          <select
            value={settings.geminiConnector}
            onChange={(e) => void selectConnector(e.target.value as GeminiConnectorType)}
            aria-label="Gemini Connection"
            className="h-6 px-1.5 rounded bg-transparent hover:bg-[#1E232A] text-[12px] font-medium text-[#E6E9EE] cursor-pointer"
          >
            <option value="embedded" className="bg-[#171B20]">Gemini App</option>
            <option value="chrome-bridge" className="bg-[#171B20]">Chrome / Edge Tab</option>
            <option value="desktop-companion" className="bg-[#171B20]">Gemini.exe</option>
            <option value="gemini-cli" className="bg-[#171B20]">Gemini CLI</option>
          </select>

          {settings.geminiConnector === 'embedded' && (
            <select
              value={activeGeminiAccountId}
              onChange={(e) => {
                if (e.target.value === '__add__') {
                  void addGeminiAccount();
                } else {
                  void switchGeminiAccount(e.target.value);
                }
              }}
              aria-label="Gemini Account"
              title={acctTooltip}
              className="h-6 px-1.5 rounded bg-[#121518] border border-[#262C35] hover:border-[#323A46] text-[11px] text-[#C4CBD6] cursor-pointer max-w-[175px]"
            >
              {geminiAccounts.map((acct) => {
                const suffix = acct.status === 'rate_limited' ? ' (limit)' : acct.status === 'signed_out' ? ' (sign in)' : '';
                return (
                  <option key={acct.id} value={acct.id} className="bg-[#171B20]">
                    {(acct.email || acct.label) + suffix}
                  </option>
                );
              })}
              <option value="__add__" className="bg-[#171B20]">+ Add Account...</option>
            </select>
          )}
        </div>

        <div className="flex items-center gap-1 shrink-0">
          {settings.geminiConnector === 'embedded' && (
            <>
              <button
                type="button"
                onClick={() => void window.twinpilot?.gemini.newChat()}
                title="New Gemini chat"
                className="flex items-center justify-center w-6 h-6 rounded text-[#9AA4B2] hover:text-[#E6E9EE] hover:bg-[#1E232A] cursor-pointer"
              >
                <Plus size={13} />
              </button>
              <button
                type="button"
                onClick={() => void window.twinpilot?.gemini.reload()}
                title="Reload Gemini"
                className="flex items-center justify-center w-6 h-6 rounded text-[#9AA4B2] hover:text-[#E6E9EE] hover:bg-[#1E232A] cursor-pointer"
              >
                <RefreshCw size={12} />
              </button>
            </>
          )}
          <button
            type="button"
            onClick={() => void captureFromGemini()}
            title="Manual fallback: capture latest Gemini reply now"
            className="flex items-center gap-1 h-6 px-2 rounded text-[11px] text-[#9AA4B2] hover:text-[#E6E9EE] hover:bg-[#1E232A] cursor-pointer"
          >
            <Download size={11} />
            <span>Capture</span>
          </button>
        </div>
      </div>

      {/* Full-Height Gemini Surface */}
      <div className="flex-1 min-h-0 relative bg-[#121518]">
        {settings.geminiConnector === 'embedded' && (
          <div ref={hostRef} className="w-full h-full flex items-center justify-center p-6">
            {!isElectron ? (
              <p className="text-[12px] text-[#9AA4B2] text-center max-w-xs">
                Embedded <span className="font-mono-code">gemini.google.com</span> mounts here in TwinPilot Desktop.
              </p>
            ) : anyOverlayOpen ? (
              <p className="text-[12px] text-[#7F8A9A]">Paused while drawer is open.</p>
            ) : (
              <p className="text-[12px] text-[#7F8A9A]">Loading Gemini App...</p>
            )}
          </div>
        )}

        {settings.geminiConnector === 'chrome-bridge' && (
          <div className="h-full overflow-y-auto p-5 space-y-4">
            <div className="space-y-1">
              <h2 className="text-[14px] font-semibold text-[#E6E9EE]">
                Chrome / Edge Tab Bridge
              </h2>
              <p className="text-[12px] text-[#9AA4B2]">
                Link your signed-in <span className="font-mono-code">gemini.google.com</span> tab on <span className="font-mono-code">ws://127.0.0.1:{bridgeStatus.port}</span>.
              </p>
            </div>

            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => void window.twinpilot?.bridge.openExtensionFolder()}
                className="flex items-center gap-1.5 h-8 px-3 rounded bg-[#1E232A] border border-[#262C35] hover:border-[#323A46] text-[12px] text-[#E6E9EE] cursor-pointer"
              >
                <FolderOpen size={13} />
                <span>Extension Folder</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  void window.twinpilot?.app.copyText(bridgeStatus.token || settings.bridgeToken);
                  notify('success', 'Bridge token copied.');
                }}
                className="flex items-center gap-1.5 h-8 px-3 rounded bg-[#1E232A] border border-[#262C35] hover:border-[#323A46] text-[12px] text-[#E6E9EE] cursor-pointer"
              >
                <ClipboardCopy size={13} />
                <span>Copy Token</span>
              </button>
              <button
                type="button"
                onClick={() => void window.twinpilot?.app.openExternal('https://gemini.google.com/app')}
                className="flex items-center gap-1.5 h-8 px-3 rounded bg-[#3B82F6] hover:bg-[#2563EB] text-[12px] text-white cursor-pointer"
              >
                <ExternalLink size={13} />
                <span>Open Gemini</span>
              </button>
            </div>

            <div className="border-t border-[#262C35] pt-3 space-y-2">
              <label className="text-[11px] text-[#9AA4B2]">Paste fallback (optional)</label>
              <textarea
                value={pasteBox}
                onChange={(e) => setPasteBox(e.target.value)}
                rows={8}
                placeholder="Paste a Gemini reply here to hand off automatically..."
                className="w-full rounded bg-[#171B20] border border-[#262C35] p-2.5 font-mono-code text-[11px] text-[#E6E9EE]"
              />
              <button
                type="button"
                disabled={!pasteBox.trim()}
                onClick={() => {
                  void ingestMarkdown(pasteBox, 'Manual Paste');
                  setPasteBox('');
                }}
                className="h-7 px-3 rounded bg-[#1E232A] border border-[#262C35] disabled:opacity-45 text-[12px] text-[#E6E9EE] cursor-pointer"
              >
                Hand Off to Antigravity
              </button>
            </div>
          </div>
        )}

        {settings.geminiConnector === 'desktop-companion' && (
          <div className="h-full overflow-y-auto p-5 space-y-4">
            <div className="space-y-1">
              <h2 className="text-[14px] font-semibold text-[#E6E9EE]">
                Windows Gemini.exe Companion
              </h2>
              <p className="text-[12px] text-[#9AA4B2]">
                Arranges your installed Gemini desktop app beside TwinPilot. Enable Clipboard Auto-Ingest so copied Gemini replies automatically hand off to Antigravity.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => void launchAndSnapCompanion()}
                className="flex items-center gap-1.5 h-8 px-3 rounded bg-[#3B82F6] hover:bg-[#2563EB] text-[12px] text-white font-medium cursor-pointer"
              >
                <LayoutGrid size={13} />
                <span>Launch &amp; Snap</span>
              </button>
              <label className="flex items-center gap-2 h-8 px-3 rounded bg-[#171B20] border border-[#262C35] text-[12px] text-[#C4CBD6] cursor-pointer">
                <input
                  type="checkbox"
                  checked={settings.clipboardWatch}
                  onChange={(e) => {
                    void updateSettings({ clipboardWatch: e.target.checked });
                    void window.twinpilot?.companion.setClipboardWatch(e.target.checked);
                  }}
                />
                <span>Auto-Ingest Copied Replies</span>
              </label>
            </div>
            <textarea
              value={pasteBox}
              onChange={(e) => setPasteBox(e.target.value)}
              rows={9}
              placeholder="Or paste a Gemini response here to trigger handoff..."
              className="w-full rounded bg-[#171B20] border border-[#262C35] p-2.5 font-mono-code text-[11px] text-[#E6E9EE]"
            />
            <button
              type="button"
              disabled={!pasteBox.trim()}
              onClick={() => {
                void ingestMarkdown(pasteBox, 'Gemini.exe');
                setPasteBox('');
              }}
              className="h-8 px-3 rounded bg-[#1E232A] border border-[#262C35] disabled:opacity-45 text-[12px] text-[#E6E9EE] cursor-pointer"
            >
              Hand Off to Antigravity
            </button>
          </div>
        )}

        {settings.geminiConnector === 'gemini-cli' && (
          <div className="h-full flex flex-col p-4 gap-3 min-h-0">
            <div className="flex items-center justify-between border-b border-[#262C35] pb-2">
              <span className="text-[12px] text-[#9AA4B2]">
                {geminiCliStatus.installed
                  ? `Connected: ${geminiCliStatus.version ?? 'Gemini CLI'}`
                  : 'Install @google/gemini-cli for headless loops'}
              </span>
              <input
                type="text"
                value={settings.geminiCliModel}
                onChange={(e) => void updateSettings({ geminiCliModel: e.target.value })}
                className="h-6 px-2 rounded bg-[#1E232A] border border-[#262C35] font-mono-code text-[11px] text-[#E6E9EE] w-32"
              />
            </div>
            <pre className="flex-1 min-h-0 overflow-auto rounded bg-[#0E1012] border border-[#262C35] p-3 font-mono-code text-[11px] text-[#C4CBD6] whitespace-pre-wrap">
              {cliOutput || 'Gemini CLI output streams here and hands off automatically.'}
            </pre>
          </div>
        )}
      </div>
    </section>
  );
};
