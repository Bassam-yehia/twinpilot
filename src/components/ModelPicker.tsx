import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Check, ChevronDown, Eye, Hand, RefreshCw, ShieldCheck, Zap } from 'lucide-react';
import type {
  AgyEffort,
  AgyModelInfo,
  GeminiEffort,
  GeminiModelInfo,
  PermissionMode,
} from '../../shared/types';
import { PERMISSION_MODES } from '../../shared/presets';
import {
  formatEffortLabel,
  formatEffortShortLabel,
  formatGeminiModelLabel,
  formatGeminiShortLabel,
  getSupportedGeminiThinkingLevels,
  groupAgyModelsByFamily,
  mergeGeminiModels,
  normalizeGeminiModelId,
  parseAgyModelSelection,
} from '../../shared/modelCatalog';

function getThinkingLevelHint(level: string): string {
  switch (String(level ?? '').toLowerCase()) {
    case 'off':
    case 'none':
      return 'No extended thinking · fast direct answer (up to 3 files).';
    case 'minimal':
    case 'min':
      return 'Minimal thinking · light context (up to 3 files).';
    case 'low':
      return 'Light thinking · quick context (up to 3 files) and brief plan.';
    case 'medium':
    case 'balanced':
      return 'Balanced thinking · moderate context (up to 7 files) and clear plan.';
    case 'high':
      return 'Deep thinking · broad context (up to 10 files + diff) and edge-case check.';
    case 'xhigh':
      return 'Extra-deep thinking · full context (up to 12 files + diff) and thorough checks.';
    case 'max':
      return 'Max thinking · deep reasoning across up to 12 files + diff.';
    default:
      return 'Adjusts Gemini thinking level and project context depth.';
  }
}

interface PickerTriggerProps {
  label: string;
  effortShort?: string | null;
  open: boolean;
  title: string;
  onClick: () => void;
}

export const ModelPickerTrigger: React.FC<PickerTriggerProps> = ({
  label,
  effortShort,
  open,
  title,
  onClick,
}) => (
  <button
    type="button"
    onClick={onClick}
    aria-haspopup="dialog"
    aria-expanded={open}
    title={title}
    className={`flex items-center gap-1.5 h-7 px-2.5 rounded-lg border text-[12px] transition-colors cursor-pointer whitespace-nowrap ${
      open
        ? 'bg-[#252B34] border-[#3B82F6]/70 text-[#F0F3F8]'
        : 'bg-[#1E232A] border-[#262C35] hover:border-[#323A46] text-[#E6E9EE]'
    }`}
  >
    <span className="truncate max-w-[140px]">{label}</span>
    {effortShort && (
      <>
        <span className="text-[#7F8A9A]">·</span>
        <span className="text-[#9AA4B2]">{effortShort}</span>
      </>
    )}
    <ChevronDown
      size={12}
      className={`text-[#7F8A9A] transition-transform ${open ? 'rotate-180' : ''}`}
    />
  </button>
);

interface GeminiModelPopoverProps {
  modelId: string;
  effort: GeminiEffort;
  headerLabel?: string;
  discoveredModels?: GeminiModelInfo[];
  discoveredThinkingLevels?: string[];
  isSignedIn?: boolean;
  onClose: () => void;
  onSelectModel: (modelId: string) => void;
  onSelectEffort: (effort: GeminiEffort) => void;
  onRefresh?: () => void;
}

export const GeminiModelPopover: React.FC<GeminiModelPopoverProps> = ({
  modelId,
  effort,
  headerLabel = 'Gemini Planner',
  discoveredModels,
  discoveredThinkingLevels,
  isSignedIn = false,
  onClose,
  onSelectModel,
  onSelectEffort,
  onRefresh,
}) => {
  const panelRef = useRef<HTMLDivElement | null>(null);
  const [refreshing, setRefreshing] = useState(false);

  const models = useMemo(() => mergeGeminiModels(discoveredModels), [discoveredModels]);
  const normalizedId = useMemo(
    () => normalizeGeminiModelId(modelId, discoveredModels),
    [modelId, discoveredModels],
  );
  const hasLive = models.some((m) => m.liveDetected);
  const thinkingLevels = useMemo(
    () => getSupportedGeminiThinkingLevels(normalizedId, discoveredModels, discoveredThinkingLevels),
    [normalizedId, discoveredModels, discoveredThinkingLevels],
  );
  const activeLevel = useMemo(() => {
    const low = String(effort ?? '').toLowerCase();
    return thinkingLevels.find((l) => l.toLowerCase() === low) ?? (thinkingLevels.includes('medium') ? 'medium' : thinkingLevels[0]);
  }, [effort, thinkingLevels]);

  useEffect(() => {
    const onDown = (e: MouseEvent) => {
      const target = e.target as HTMLElement | null;
      if (target?.closest('[data-picker-trigger="gemini"]')) return;
      if (panelRef.current && !panelRef.current.contains(e.target as Node)) {
        onClose();
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [onClose]);

  const handleRefresh = () => {
    if (!onRefresh) return;
    setRefreshing(true);
    onRefresh();
    setTimeout(() => setRefreshing(false), 1200);
  };

  return (
    <div
      ref={panelRef}
      role="dialog"
      aria-label="Gemini model and thinking level"
      className="absolute bottom-full left-0 mb-2 w-[316px] rounded-xl bg-[#171B20] border border-[#2A313C] shadow-[0_16px_40px_rgba(0,0,0,0.52)] p-2 z-50"
    >
      <div className="flex items-center justify-between px-2 pt-1 pb-2">
        <div className="flex items-center gap-2">
          <span className="text-[11px] font-semibold tracking-wide text-[#9AA4B2] uppercase">
            {headerLabel}
          </span>
          <span className={`text-[10.5px] tabular-nums ${hasLive ? 'text-[#22C55E]' : 'text-[#7F8A9A]'}`}>
            {hasLive
              ? `${models.length} model${models.length === 1 ? '' : 's'} · live`
              : isSignedIn
                ? `${models.length} model${models.length === 1 ? '' : 's'}`
                : 'Sign in to sync'}
          </span>
        </div>
        {onRefresh && (
          <button
            type="button"
            onClick={handleRefresh}
            title="Refresh Gemini models"
            className="w-6 h-6 flex items-center justify-center rounded-md text-[#8E98A8] hover:text-[#E6E9EE] hover:bg-[#1E232A] cursor-pointer"
          >
            <RefreshCw size={11} className={refreshing ? 'animate-spin' : ''} />
          </button>
        )}
      </div>

      <div className="space-y-0.5 max-h-[240px] overflow-y-auto pr-0.5">
        {models.map((m) => {
          const selected =
            m.id.toLowerCase() === normalizedId.toLowerCase() ||
            m.label.toLowerCase() === normalizedId.toLowerCase();
          return (
            <button
              key={m.id}
              type="button"
              onClick={() => onSelectModel(m.id)}
              className={`w-full flex items-center justify-between gap-2 px-2.5 py-2 rounded-lg text-left transition-colors cursor-pointer ${
                selected
                  ? 'bg-[#252B34] text-[#F0F3F8]'
                  : 'text-[#D8DEE9] hover:bg-[#1E232A]'
              }`}
            >
              <div className="min-w-0">
                <div className="text-[12.5px] font-medium truncate">{m.label}</div>
                {m.subtitle && (
                  <div className="text-[11px] text-[#8E98A8] truncate mt-0.5">
                    {m.subtitle}
                  </div>
                )}
              </div>
              {selected && <Check size={14} className="text-[#3B82F6] shrink-0" />}
            </button>
          );
        })}
      </div>

      <div className="mt-2 pt-2.5 border-t border-[#262C35] px-1">
        <div className="flex items-center justify-between mb-1.5 px-1">
          <span className="text-[11px] font-medium text-[#9AA4B2]">Thinking level</span>
          <span className="text-[11px] text-[#7F8A9A]">{formatEffortLabel(activeLevel)}</span>
        </div>
        <div
          className="grid gap-1 bg-[#121518] border border-[#262C35] rounded-lg p-0.5"
          style={{
            gridTemplateColumns: `repeat(${Math.max(1, thinkingLevels.length)}, minmax(0, 1fr))`,
          }}
        >
          {thinkingLevels.map((lvl) => {
            const active = lvl.toLowerCase() === String(activeLevel ?? '').toLowerCase();
            return (
              <button
                key={lvl}
                type="button"
                onClick={() => onSelectEffort(lvl)}
                className={`h-7 rounded-md text-[11.5px] font-medium transition-colors cursor-pointer truncate px-1 ${
                  active
                    ? 'bg-[#252B34] text-[#F0F3F8]'
                    : 'text-[#8E98A8] hover:text-[#E6E9EE]'
                }`}
              >
                {formatEffortShortLabel(lvl)}
              </button>
            );
          })}
        </div>
        <p className="text-[11px] text-[#7F8A9A] mt-1.5 px-1 leading-snug">
          {getThinkingLevelHint(activeLevel)}
        </p>
      </div>
    </div>
  );
};

interface AgyModelPopoverProps {
  modelId: string;
  effort: AgyEffort;
  models: AgyModelInfo[];
  liveDetected: boolean;
  onClose: () => void;
  onSelectFamily: (familyId: string) => void;
  onSelectEffort: (effort: AgyEffort) => void;
  onRefresh: () => void;
}

export const AgyModelPopover: React.FC<AgyModelPopoverProps> = ({
  modelId,
  effort,
  models,
  liveDetected,
  onClose,
  onSelectFamily,
  onSelectEffort,
  onRefresh,
}) => {
  const panelRef = useRef<HTMLDivElement | null>(null);
  const [refreshing, setRefreshing] = useState(false);

  const families = useMemo(() => groupAgyModelsByFamily(models), [models]);
  const parsed = useMemo(() => parseAgyModelSelection(modelId, models), [modelId, models]);
  const displayEffort = parsed.effort ?? (parsed.supportedEfforts.length > 0 ? effort : null);

  useEffect(() => {
    const onDown = (e: MouseEvent) => {
      const target = e.target as HTMLElement | null;
      if (target?.closest('[data-picker-trigger="agy"]')) return;
      if (panelRef.current && !panelRef.current.contains(e.target as Node)) {
        onClose();
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [onClose]);

  const handleRefresh = () => {
    setRefreshing(true);
    onRefresh();
    setTimeout(() => setRefreshing(false), 1200);
  };

  return (
    <div
      ref={panelRef}
      role="dialog"
      aria-label="Antigravity model and effort"
      className="absolute bottom-full left-0 sm:left-[160px] mb-2 w-[316px] rounded-xl bg-[#171B20] border border-[#2A313C] shadow-[0_16px_40px_rgba(0,0,0,0.52)] p-2 z-50"
    >
      <div className="flex items-center justify-between px-2 pt-1 pb-2">
        <div className="flex items-center gap-2">
          <span className="text-[11px] font-semibold tracking-wide text-[#9AA4B2] uppercase">
            Antigravity
          </span>
          <span className="text-[10.5px] text-[#7F8A9A] tabular-nums">
            {families.length} models{liveDetected ? ' · live' : ''}
          </span>
        </div>
        <button
          type="button"
          onClick={handleRefresh}
          title="Refresh Antigravity models"
          className="w-6 h-6 flex items-center justify-center rounded-md text-[#8E98A8] hover:text-[#E6E9EE] hover:bg-[#1E232A] cursor-pointer"
        >
          <RefreshCw size={11} className={refreshing ? 'animate-spin' : ''} />
        </button>
      </div>

      <div className="space-y-0.5 max-h-[268px] overflow-y-auto pr-0.5">
        <button
          type="button"
          onClick={() => onSelectFamily('auto')}
          className={`w-full flex items-center justify-between gap-2 px-2.5 py-2 rounded-lg text-left transition-colors cursor-pointer ${
            parsed.familyId === 'auto'
              ? 'bg-[#252B34] text-[#F0F3F8]'
              : 'text-[#D8DEE9] hover:bg-[#1E232A]'
          }`}
        >
          <div className="min-w-0">
            <div className="text-[12.5px] font-medium truncate">Auto (Think First)</div>
            <div className="text-[11px] text-[#8E98A8] truncate mt-0.5">
              Picks the best model for each task automatically
            </div>
          </div>
          {parsed.familyId === 'auto' && <Check size={14} className="text-[#3B82F6] shrink-0" />}
        </button>

        <div className="my-1 border-t border-[#262C35]" />

        {families.map((fam) => {
          const selected = fam.familyId.toLowerCase() === parsed.familyId.toLowerCase();
          return (
            <button
              key={fam.familyId}
              type="button"
              onClick={() => onSelectFamily(fam.familyId)}
              className={`w-full flex items-center justify-between gap-2 px-2.5 py-2 rounded-lg text-left transition-colors cursor-pointer ${
                selected
                  ? 'bg-[#252B34] text-[#F0F3F8]'
                  : 'text-[#D8DEE9] hover:bg-[#1E232A]'
              }`}
            >
              <div className="min-w-0">
                <div className="text-[12.5px] font-medium truncate">{fam.label}</div>
                {fam.note && (
                  <div className="text-[11px] text-[#8E98A8] truncate mt-0.5">
                    {fam.note}
                  </div>
                )}
              </div>
              {selected && <Check size={14} className="text-[#3B82F6] shrink-0" />}
            </button>
          );
        })}
      </div>

      <div className="mt-2 pt-2.5 border-t border-[#262C35] px-1">
        <div className="flex items-center justify-between mb-1.5 px-1">
          <span className="text-[11px] font-medium text-[#9AA4B2]">Effort</span>
          <span className="text-[11px] text-[#7F8A9A]">
            {parsed.supportedEfforts.length > 0
              ? formatEffortLabel(displayEffort)
              : 'Managed automatically'}
          </span>
        </div>

        {parsed.supportedEfforts.length > 0 ? (
          <div
            className="grid gap-1 bg-[#121518] border border-[#262C35] rounded-lg p-0.5"
            style={{
              gridTemplateColumns: `repeat(${parsed.supportedEfforts.length}, minmax(0, 1fr))`,
            }}
          >
            {parsed.supportedEfforts.map((opt) => {
              const active = opt === displayEffort;
              return (
                <button
                  key={opt}
                  type="button"
                  onClick={() => onSelectEffort(opt)}
                  className={`h-7 rounded-md text-[11.5px] font-medium transition-colors cursor-pointer ${
                    active
                      ? 'bg-[#252B34] text-[#F0F3F8]'
                      : 'text-[#8E98A8] hover:text-[#E6E9EE]'
                  }`}
                >
                  {formatEffortLabel(opt)}
                </button>
              );
            })}
          </div>
        ) : (
          <div className="h-7 px-2.5 rounded-lg bg-[#121518] border border-[#262C35] flex items-center text-[11.5px] text-[#8E98A8]">
            {parsed.familyId === 'auto'
              ? 'Selected automatically per task'
              : 'Auto (built-in reasoning depth)'}
          </div>
        )}
      </div>
    </div>
  );
};

function renderPermissionIcon(mode: PermissionMode, size = 13) {
  switch (mode) {
    case 'plan':
      return <Eye size={size} />;
    case 'ask':
      return <Hand size={size} />;
    case 'auto':
      return <Zap size={size} />;
    default:
      return <ShieldCheck size={size} />;
  }
}

interface PermissionPickerTriggerProps {
  mode: PermissionMode;
  open: boolean;
  onClick: () => void;
}

export const PermissionPickerTrigger: React.FC<PermissionPickerTriggerProps> = ({
  mode,
  open,
  onClick,
}) => {
  const meta = PERMISSION_MODES.find((m) => m.id === mode) ?? PERMISSION_MODES[2];
  const isAuto = mode === 'auto';
  return (
    <button
      type="button"
      onClick={onClick}
      aria-haspopup="dialog"
      aria-expanded={open}
      title={`${meta.label}: ${meta.description}`}
      className={`flex items-center gap-1.5 h-7 px-2.5 rounded-lg border text-[12px] transition-colors cursor-pointer whitespace-nowrap ${
        open
          ? isAuto
            ? 'bg-[#F59E0B]/15 border-[#F59E0B]/60 text-[#FCD34D]'
            : 'bg-[#252B34] border-[#3B82F6]/70 text-[#F0F3F8]'
          : isAuto
            ? 'bg-[#F59E0B]/10 border-[#F59E0B]/35 hover:border-[#F59E0B]/55 text-[#F59E0B]'
            : 'bg-[#1E232A] border-[#262C35] hover:border-[#323A46] text-[#C4CBD6]'
      }`}
    >
      <span className={isAuto ? 'text-[#F59E0B]' : 'text-[#9AA4B2]'}>
        {renderPermissionIcon(mode, 12.5)}
      </span>
      <span>{meta.shortLabel}</span>
      <ChevronDown
        size={12}
        className={`transition-transform ${isAuto ? 'text-[#F59E0B]/80' : 'text-[#7F8A9A]'} ${open ? 'rotate-180' : ''}`}
      />
    </button>
  );
};

interface PermissionPopoverProps {
  mode: PermissionMode;
  onClose: () => void;
  onSelectMode: (mode: PermissionMode) => void;
}

export const PermissionPopover: React.FC<PermissionPopoverProps> = ({
  mode,
  onClose,
  onSelectMode,
}) => {
  const panelRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const onDown = (e: MouseEvent) => {
      const target = e.target as HTMLElement | null;
      if (target?.closest('[data-picker-trigger="permission"]')) return;
      if (panelRef.current && !panelRef.current.contains(e.target as Node)) {
        onClose();
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [onClose]);

  return (
    <div
      ref={panelRef}
      role="dialog"
      aria-label="Permissions mode"
      className="absolute bottom-full left-0 sm:left-[260px] mb-2 w-[316px] max-w-[calc(100vw-40px)] rounded-xl bg-[#171B20] border border-[#2A313C] shadow-[0_16px_40px_rgba(0,0,0,0.52)] p-2 z-50"
    >
      <div className="px-2 pt-1 pb-2">
        <span className="text-[11px] font-semibold tracking-wide text-[#9AA4B2] uppercase">
          Permissions
        </span>
      </div>

      <div className="space-y-0.5">
        {PERMISSION_MODES.map((item) => {
          const selected = item.id === mode;
          const isAuto = item.id === 'auto';
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => {
                onSelectMode(item.id);
                onClose();
              }}
              className={`w-full flex items-start justify-between gap-2.5 px-2.5 py-2 rounded-lg text-left transition-colors cursor-pointer ${
                selected
                  ? 'bg-[#252B34] text-[#F0F3F8]'
                  : 'text-[#D8DEE9] hover:bg-[#1E232A]'
              }`}
            >
              <div className="flex items-start gap-2.5 min-w-0">
                <span
                  className={`mt-0.5 shrink-0 ${
                    isAuto
                      ? 'text-[#F59E0B]'
                      : selected
                        ? 'text-[#E6E9EE]'
                        : 'text-[#9AA4B2]'
                  }`}
                >
                  {renderPermissionIcon(item.id, 14)}
                </span>
                <div className="min-w-0">
                  <div className={`text-[12.5px] font-medium truncate ${isAuto && selected ? 'text-[#FCD34D]' : ''}`}>
                    {item.label}
                  </div>
                  <div className="text-[11px] text-[#8E98A8] leading-snug mt-0.5">
                    {item.description}
                  </div>
                </div>
              </div>
              {selected && <Check size={14} className="text-[#3B82F6] shrink-0 mt-0.5" />}
            </button>
          );
        })}
      </div>
    </div>
  );
};

export {
  formatEffortShortLabel,
  formatGeminiModelLabel,
  formatGeminiShortLabel,
  parseAgyModelSelection,
};
