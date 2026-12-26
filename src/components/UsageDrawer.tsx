import React, { useState } from 'react';
import { RefreshCw, RotateCcw, X } from 'lucide-react';
import type { UsageBucket } from '../../shared/types';
import { useStudio } from '../store/useStudioStore';

type UsageScope = 'today' | 'session' | 'allTime';

function formatResetTime(iso: string | null): string | null {
  if (!iso) return null;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return null;
  return d.toLocaleString([], {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export const UsageDrawer: React.FC = () => {
  const {
    telemetry,
    agyHealth,
    agyUsage,
    usageDrawerOpen,
    setUsageDrawerOpen,
    setSettingsOpen,
    refreshAgyUsage,
    resetTelemetry,
  } = useStudio();

  const [scope, setScope] = useState<UsageScope>('today');
  const [refreshing, setRefreshing] = useState(false);

  if (!usageDrawerOpen) return null;

  const isSignedIn = agyHealth.status === 'ready';

  const bucket: UsageBucket =
    scope === 'today'
      ? telemetry.today
      : scope === 'session'
        ? telemetry.session
        : telemetry.allTime;

  const hasAnyActivity =
    bucket.promptsToGemini > 0 ||
    bucket.promptsToAgy > 0 ||
    bucket.directApplies > 0 ||
    bucket.reviewLoopsCompleted > 0;

  const handleRefreshQuota = async () => {
    setRefreshing(true);
    try {
      await refreshAgyUsage(true);
    } finally {
      setRefreshing(false);
    }
  };

  return (
    <div
      className="fixed inset-x-0 bottom-0 top-[44px] z-50 flex justify-end bg-black/55"
      onClick={(e) => {
        if (e.target === e.currentTarget) setUsageDrawerOpen(false);
      }}
    >
      <div className="w-[460px] max-w-[95vw] h-full bg-[#121518] border-l border-[#262C35] flex flex-col">
        {/* Header */}
        <div className="flex items-center justify-between h-12 px-4 border-b border-[#262C35] bg-[#171B20] shrink-0">
          <h2 className="text-[14px] font-semibold text-[#E6E9EE]">Usage</h2>
          <button
            type="button"
            onClick={() => setUsageDrawerOpen(false)}
            aria-label="Close Usage"
            className="w-7 h-7 flex items-center justify-center rounded text-[#9AA4B2] hover:text-[#E6E9EE] hover:bg-[#1E232A] cursor-pointer"
          >
            <X size={15} />
          </button>
        </div>

        <div className="flex-1 min-h-0 overflow-y-auto p-4 space-y-5">
          {/* Live Account Quota */}
          <section className="space-y-2">
            <div className="flex items-center justify-between gap-2">
              <div className="min-w-0">
                <h3 className="text-[12.5px] font-semibold text-[#E6E9EE]">Antigravity Live Quota (Execution & Tools)</h3>
                {(agyUsage?.email || agyHealth.detectedAccount) && (
                  <div className="text-[11px] text-[#8E98A8] truncate">
                    {agyUsage?.email || agyHealth.detectedAccount}
                  </div>
                )}
              </div>
              <button
                type="button"
                disabled={refreshing}
                onClick={() => void handleRefreshQuota()}
                className="flex items-center gap-1.5 h-7 px-2.5 rounded-md bg-[#1E232A] border border-[#262C35] hover:border-[#323A46] disabled:opacity-50 text-[11px] text-[#E6E9EE] cursor-pointer shrink-0"
              >
                <RefreshCw size={11} className={refreshing ? 'animate-spin' : ''} />
                <span>Refresh</span>
              </button>
            </div>

            <div className="border border-[#262C35] rounded-lg bg-[#171B20] divide-y divide-[#262C35]">
              {agyUsage?.ok && agyUsage.items.length > 0 ? (
                agyUsage.items.map((item) => {
                  const pct = item.remainingPct;
                  const barColor =
                    pct === null
                      ? 'bg-[#3A4352]'
                      : pct <= 15
                        ? 'bg-[#EF4444]'
                        : pct <= 35
                          ? 'bg-[#F59E0B]'
                          : 'bg-[#22C55E]';
                  const resetText = formatResetTime(item.resetsAt);
                  return (
                    <div
                      key={`${item.group}-${item.windowLabel}`}
                      className="px-3.5 py-2.5 space-y-1.5 text-[12px]"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <div className="min-w-0">
                          <span className="text-[#E6E9EE] font-medium">{item.group}</span>
                          <span className="text-[#7F8A9A]"> · {item.windowLabel.replace(/\s+Remaining$/i, '')}</span>
                        </div>
                        <span className="font-mono-code text-[12px] text-[#E6E9EE] tabular-nums shrink-0">
                          {item.statusText}
                        </span>
                      </div>
                      {pct !== null && (
                        <div className="h-1.5 w-full rounded-full bg-[#0E1012] overflow-hidden">
                          <div
                            className={`h-full rounded-full ${barColor}`}
                            style={{ width: `${Math.max(2, Math.min(100, pct))}%` }}
                          />
                        </div>
                      )}
                      {resetText && (
                        <div className="text-[10.5px] text-[#7F8A9A]">Resets {resetText}</div>
                      )}
                    </div>
                  );
                })
              ) : (
                <div className="px-3.5 py-3 text-[12px] text-[#8E98A8]">
                  {isSignedIn
                    ? agyUsage === null
                      ? 'Loading live quota...'
                      : agyUsage.error && !/sign in/i.test(agyUsage.error)
                        ? agyUsage.error
                        : 'Click Refresh to load live quota.'
                    : agyUsage?.error || 'Sign in with Google to view live remaining quota.'}
                </div>
              )}
            </div>
          </section>

          {/* Local Scope Selector */}
          <div className="grid grid-cols-3 bg-[#0E1012] border border-[#262C35] rounded-lg p-0.5 text-[12px]">
            {(
              [
                { id: 'today', label: 'Today' },
                { id: 'session', label: 'Session' },
                { id: 'allTime', label: 'All Time' },
              ] as const
            ).map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => setScope(item.id)}
                className={`h-7 rounded-md font-medium transition-colors cursor-pointer ${
                  scope === item.id
                    ? 'bg-[#252B34] text-[#E6E9EE]'
                    : 'text-[#8E98A8] hover:text-[#E6E9EE]'
                }`}
              >
                {item.label}
              </button>
            ))}
          </div>

          {/* Local Activity Summary */}
          <section className="space-y-2">
            <div className="flex items-center justify-between">
              <h3 className="text-[12.5px] font-semibold text-[#E6E9EE]">Gemini Chat & Local Activity</h3>
              {scope === 'today' && telemetry.todayDate && (
                <span className="text-[11px] font-mono-code text-[#7F8A9A] tabular-nums">
                  {telemetry.todayDate}
                </span>
              )}
            </div>

            <div className="border border-[#262C35] rounded-lg bg-[#171B20] divide-y divide-[#262C35] text-[12.5px] tabular-nums">
              <SummaryRow label="Gemini Chat requests" value={bucket.promptsToGemini.toLocaleString()} />
              <SummaryRow label="Antigravity runs" value={bucket.promptsToAgy.toLocaleString()} />
              <SummaryRow
                label="Direct edits"
                value={bucket.directApplies.toLocaleString()}
                subValue={
                  bucket.filesDirectlyPatched > 0
                    ? `${bucket.filesDirectlyPatched} file${bucket.filesDirectlyPatched === 1 ? '' : 's'}`
                    : undefined
                }
              />
              <SummaryRow
                label="Est. prompt tokens"
                value={bucket.estimatedTokensOffloaded.toLocaleString()}
              />
              <SummaryRow
                label="Auto review loops"
                value={bucket.reviewLoopsCompleted.toLocaleString()}
              />
            </div>

            {!hasAnyActivity && (
              <p className="text-[11.5px] text-[#7F8A9A] px-0.5">
                {scope === 'today'
                  ? 'No requests recorded yet today. Send a chat message to start tracking.'
                  : scope === 'session'
                    ? 'No requests recorded in this app session yet.'
                    : 'No requests recorded yet.'}
              </p>
            )}
          </section>

          {/* Note */}
          <p className="text-[11.5px] text-[#8E98A8] leading-relaxed border-t border-[#262C35] pt-4">
            Live remaining quota percentages come directly from Antigravity. Local counters track requests offloaded to Gemini Chat (gemini.google.com) and estimated prompt tokens on this computer.
          </p>

          {/* Footer Actions */}
          <div className="flex items-center justify-between gap-2 pb-1">
            <button
              type="button"
              onClick={() => setSettingsOpen(true)}
              className="h-8 px-3 rounded-md bg-[#1E232A] border border-[#262C35] hover:border-[#323A46] text-[12px] text-[#E6E9EE] cursor-pointer"
            >
              Manage Accounts
            </button>
            <button
              type="button"
              onClick={() => void resetTelemetry()}
              className="flex items-center gap-1.5 h-8 px-3 rounded-md bg-transparent border border-[#262C35] hover:bg-[#1E232A] text-[12px] text-[#9AA4B2] hover:text-[#E6E9EE] cursor-pointer"
            >
              <RotateCcw size={12} />
              <span>Reset Counters</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};

const SummaryRow: React.FC<{
  label: string;
  value: string;
  subValue?: string;
}> = ({ label, value, subValue }) => (
  <div className="flex items-center justify-between gap-3 px-3 py-2.5">
    <span className="text-[#C4CBD6]">{label}</span>
    <span className="flex items-baseline gap-1.5">
      {subValue && <span className="text-[11px] text-[#7F8A9A]">{subValue}</span>}
      <span className="font-mono-code font-medium text-[#E6E9EE]">{value}</span>
    </span>
  </div>
);
