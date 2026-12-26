import type { AgyEffort, AgyModelInfo, GeminiEffort, GeminiModelInfo } from './types';

export interface AgyModelFamily {
  familyId: string;
  label: string;
  shortLabel: string;
  provider: 'gemini' | 'claude' | 'orchestrator' | 'other';
  tier: AgyModelInfo['tier'];
  note?: string;
  supportedEfforts: AgyEffort[];
  variants: Partial<Record<AgyEffort, string>>;
  defaultSlug: string;
}

const EFFORT_SUFFIX_RE = /-(low|medium|high|xhigh|max)$/i;
const EFFORT_ORDER: AgyEffort[] = ['low', 'medium', 'high', 'xhigh', 'max'];

const FAMILY_META: Record<
  string,
  {
    order: number;
    label: string;
    shortLabel: string;
    provider: AgyModelFamily['provider'];
    note: string;
    tier: AgyModelInfo['tier'];
  }
> = {
  'gemini-helium': {
    order: 1,
    label: 'Gemini Helium',
    shortLabel: 'Helium',
    provider: 'gemini',
    note: 'Fast & sharp',
    tier: 'balanced',
  },
  'gemini-4-hydrogen': {
    order: 2,
    label: 'Gemini Hydrogen',
    shortLabel: 'Hydrogen',
    provider: 'gemini',
    note: 'Ultra-fast',
    tier: 'fast',
  },
  'gemini-4-carbon': {
    order: 3,
    label: 'Gemini Carbon',
    shortLabel: 'Carbon',
    provider: 'gemini',
    note: 'Balanced coding',
    tier: 'balanced',
  },
  'gemini-4-neon': {
    order: 4,
    label: 'Gemini Neon',
    shortLabel: 'Neon',
    provider: 'gemini',
    note: 'Flagship reasoning',
    tier: 'flagship',
  },
  'gemini-pro-orchestrator': {
    order: 5,
    label: 'Orchestrator (Carbon)',
    shortLabel: 'Orchestrator',
    provider: 'orchestrator',
    note: 'Auto planner + builder',
    tier: 'orchestrator',
  },
  'gemini-pro-orchestrator-neon': {
    order: 6,
    label: 'Orchestrator (Neon)',
    shortLabel: 'Orch. Neon',
    provider: 'orchestrator',
    note: 'Deep planner + builder',
    tier: 'orchestrator',
  },
  'claude-sonnet-5-5': {
    order: 7,
    label: 'Claude Sonnet 5.5',
    shortLabel: 'Sonnet 5.5',
    provider: 'claude',
    note: 'Strong everyday coding',
    tier: 'balanced',
  },
  'claude-opus-5-5': {
    order: 8,
    label: 'Claude Opus 5.5',
    shortLabel: 'Opus 5.5',
    provider: 'claude',
    note: 'Deep complex edits',
    tier: 'flagship',
  },
};

export function formatEffortLabel(effort?: string | null): string {
  const raw = String(effort ?? '').trim();
  switch (raw.toLowerCase()) {
    case 'off':
    case 'none':
      return 'Off';
    case 'minimal':
    case 'min':
      return 'Minimal';
    case 'low':
      return 'Low';
    case 'medium':
    case 'balanced':
      return 'Medium';
    case 'high':
      return 'High';
    case 'xhigh':
      return 'XHigh';
    case 'max':
      return 'Max';
    case '':
      return 'Auto';
    default:
      return raw
        .replace(/[-_]+/g, ' ')
        .replace(/\b\w/g, (ch) => ch.toUpperCase());
  }
}

export function formatEffortShortLabel(effort?: string | null): string {
  const raw = String(effort ?? '').trim();
  switch (raw.toLowerCase()) {
    case 'off':
    case 'none':
      return 'Off';
    case 'minimal':
    case 'min':
      return 'Min';
    case 'low':
      return 'Low';
    case 'medium':
    case 'balanced':
      return 'Med';
    case 'high':
      return 'High';
    case 'xhigh':
      return 'XHigh';
    case 'max':
      return 'Max';
    case '':
      return 'Auto';
    default:
      return raw
        .replace(/[-_]+/g, ' ')
        .replace(/\b\w/g, (ch) => ch.toUpperCase());
  }
}

function humanizeFamilyId(familyId: string): { label: string; shortLabel: string; provider: AgyModelFamily['provider'] } {
  const lower = familyId.toLowerCase();
  const provider: AgyModelFamily['provider'] = lower.includes('orchestrator')
    ? 'orchestrator'
    : lower.includes('claude')
      ? 'claude'
      : lower.includes('gemini')
        ? 'gemini'
        : 'other';
  const pretty = familyId
    .replace(/^gemini-\d+(?:\.\d+)?-/i, 'Gemini ')
    .replace(/^gemini-/i, 'Gemini ')
    .replace(/[-_]+/g, ' ')
    .replace(/\b\w/g, (ch) => ch.toUpperCase())
    .trim();
  const shortLabel = pretty.replace(/^Gemini\s+/i, '').trim() || pretty;
  return { label: pretty || familyId, shortLabel, provider };
}

function isBareAlias(model: AgyModelInfo): boolean {
  const lower = model.id.toLowerCase();
  return model.tier === 'alias' || lower === 'flash' || lower === 'pro' || lower === 'flash_lite';
}

export function groupAgyModelsByFamily(models: AgyModelInfo[]): AgyModelFamily[] {
  const concrete = models.filter((m) => !isBareAlias(m));
  const source = concrete.length > 0 ? concrete : models;
  const map = new Map<string, AgyModelFamily>();

  for (const model of source) {
    const id = model.id.trim();
    if (!id) continue;
    const match = id.match(EFFORT_SUFFIX_RE);
    const effort = match ? (match[1].toLowerCase() as AgyEffort) : null;
    const familyId = effort ? id.replace(EFFORT_SUFFIX_RE, '') : id;
    const meta = FAMILY_META[familyId.toLowerCase()];

    let family = map.get(familyId);
    if (!family) {
      const derived = meta
        ? { label: meta.label, shortLabel: meta.shortLabel, provider: meta.provider }
        : humanizeFamilyId(familyId);
      const cleanedLabel =
        meta?.label ??
        model.label
          .replace(/\s*\((low|medium|high|xhigh|max)\)\s*$/i, '')
          .replace(/\s*\(alias\)\s*$/i, '')
          .trim() ??
        derived.label;
      family = {
        familyId,
        label: cleanedLabel || derived.label,
        shortLabel: meta?.shortLabel ?? (cleanedLabel.replace(/^Gemini\s+/i, '').trim() || derived.shortLabel),
        provider: derived.provider,
        tier: meta?.tier ?? model.tier,
        note: meta?.note ?? model.note,
        supportedEfforts: [],
        variants: {},
        defaultSlug: id,
      };
      map.set(familyId, family);
    }

    if (effort) {
      if (!family.variants[effort]) {
        family.variants[effort] = id;
        family.supportedEfforts.push(effort);
      }
    } else if (!family.defaultSlug) {
      family.defaultSlug = id;
    }
  }

  const families = Array.from(map.values()).map((fam) => {
    const sortedEfforts = EFFORT_ORDER.filter((e) => fam.supportedEfforts.includes(e));
    const defaultSlug =
      fam.variants.medium ??
      fam.variants.high ??
      fam.variants.low ??
      fam.variants[sortedEfforts[0]] ??
      fam.defaultSlug;
    return {
      ...fam,
      supportedEfforts: sortedEfforts,
      defaultSlug,
    };
  });

  families.sort((a, b) => {
    const oa = FAMILY_META[a.familyId.toLowerCase()]?.order ?? 100;
    const ob = FAMILY_META[b.familyId.toLowerCase()]?.order ?? 100;
    if (oa !== ob) return oa - ob;
    return a.label.localeCompare(b.label);
  });

  return families;
}

export function parseAgyModelSelection(
  modelId: string,
  models: AgyModelInfo[],
): {
  familyId: string;
  familyLabel: string;
  shortLabel: string;
  effort: AgyEffort | null;
  supportedEfforts: AgyEffort[];
} {
  const raw = String(modelId ?? '').trim();
  if (raw.toLowerCase() === 'auto') {
    return {
      familyId: 'auto',
      familyLabel: 'Auto (Think First)',
      shortLabel: 'Auto',
      effort: null,
      supportedEfforts: [],
    };
  }
  const families = groupAgyModelsByFamily(models);
  const match = raw.match(EFFORT_SUFFIX_RE);
  const rawEffort = match ? (match[1].toLowerCase() as AgyEffort) : null;
  const rawFamilyId = rawEffort ? raw.replace(EFFORT_SUFFIX_RE, '') : raw;

  const found =
    families.find((f) => f.familyId.toLowerCase() === rawFamilyId.toLowerCase()) ??
    families.find((f) => Object.values(f.variants).includes(raw) || f.defaultSlug === raw) ??
    families[0];

  if (!found) {
    return {
      familyId: rawFamilyId || 'gemini-helium',
      familyLabel: raw || 'Gemini Helium',
      shortLabel: 'Helium',
      effort: rawEffort,
      supportedEfforts: rawEffort ? [rawEffort] : [],
    };
  }

  let effectiveEffort: AgyEffort | null = null;
  if (found.supportedEfforts.length > 0) {
    if (rawEffort && found.supportedEfforts.includes(rawEffort)) {
      effectiveEffort = rawEffort;
    } else if (found.supportedEfforts.includes('medium')) {
      effectiveEffort = 'medium';
    } else if (found.supportedEfforts.includes('high')) {
      effectiveEffort = 'high';
    } else {
      effectiveEffort = found.supportedEfforts[0];
    }
  }

  return {
    familyId: found.familyId,
    familyLabel: found.label,
    shortLabel: found.shortLabel,
    effort: effectiveEffort,
    supportedEfforts: found.supportedEfforts,
  };
}

function pickNearestEffort(desired: AgyEffort, supported: AgyEffort[]): AgyEffort {
  if (supported.length === 0) return desired;
  if (supported.includes(desired)) return desired;
  const targetIdx = EFFORT_ORDER.indexOf(desired);
  let best = supported[0];
  let bestDist = Math.abs(EFFORT_ORDER.indexOf(best) - targetIdx);
  for (const candidate of supported) {
    const dist = Math.abs(EFFORT_ORDER.indexOf(candidate) - targetIdx);
    // Prefer lower-or-equal index on tie when stepping down from xhigh/max -> high
    if (dist < bestDist || (dist === bestDist && EFFORT_ORDER.indexOf(candidate) < EFFORT_ORDER.indexOf(best))) {
      best = candidate;
      bestDist = dist;
    }
  }
  return best;
}

export function resolveAgyModelSlug(
  familyId: string,
  desiredEffort: AgyEffort,
  models: AgyModelInfo[],
): { slug: string; effort: AgyEffort } {
  const families = groupAgyModelsByFamily(models);
  const fam =
    families.find((f) => f.familyId.toLowerCase() === familyId.toLowerCase()) ??
    families[0];
  if (!fam) {
    return { slug: `${familyId}-${desiredEffort}`, effort: desiredEffort };
  }
  if (fam.supportedEfforts.length === 0) {
    return { slug: fam.defaultSlug, effort: desiredEffort };
  }
  const effort = pickNearestEffort(desiredEffort, fam.supportedEfforts);
  return {
    slug: fam.variants[effort] ?? fam.defaultSlug,
    effort,
  };
}

export function resolvePreferredAgyModel(
  preferredSlugs: string[],
  desiredEffort: AgyEffort,
  models: AgyModelInfo[],
): { slug: string; effort: AgyEffort } {
  const ids = new Set(models.map((m) => m.id));
  for (const pref of preferredSlugs) {
    if (ids.has(pref)) {
      const parsed = parseAgyModelSelection(pref, models);
      return {
        slug: pref,
        effort: parsed.effort ?? desiredEffort,
      };
    }
    const baseFamily = pref.replace(EFFORT_SUFFIX_RE, '');
    const families = groupAgyModelsByFamily(models);
    if (families.some((f) => f.familyId.toLowerCase() === baseFamily.toLowerCase())) {
      return resolveAgyModelSlug(baseFamily, desiredEffort, models);
    }
  }
  const families = groupAgyModelsByFamily(models);
  if (families[0]) {
    return resolveAgyModelSlug(families[0].familyId, desiredEffort, models);
  }
  return { slug: preferredSlugs[0] || 'gemini-helium-medium', effort: desiredEffort };
}

export function selectBestBuilderForTier(
  tier: 'fast' | 'balanced' | 'deep',
  models: AgyModelInfo[],
): { slug: string; effort: AgyEffort; label: string } {
  const preferred: Record<'fast' | 'balanced' | 'deep', { slugs: string[]; effort: AgyEffort }> = {
    fast: {
      slugs: ['gemini-4-hydrogen-low', 'gemini-helium-low', 'gemini-4-hydrogen-medium'],
      effort: 'low',
    },
    balanced: {
      slugs: ['gemini-helium-medium', 'gemini-4-carbon-medium', 'gemini-4-hydrogen-medium'],
      effort: 'medium',
    },
    deep: {
      slugs: ['gemini-4-neon-high', 'gemini-4-carbon-high', 'gemini-helium-high', 'claude-opus-5-5-high'],
      effort: 'high',
    },
  };
  const cfg = preferred[tier];
  const resolved = resolvePreferredAgyModel(cfg.slugs, cfg.effort, models);
  const parsed = parseAgyModelSelection(resolved.slug, models);
  return {
    slug: resolved.slug,
    effort: resolved.effort,
    label: parsed.shortLabel,
  };
}

const THINKING_LEVEL_ORDER = ['off', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max'];

export const DEFAULT_GEMINI_THINKING_LEVELS: GeminiEffort[] = ['low', 'medium', 'high', 'max'];

export const DEFAULT_GEMINI_MODELS: GeminiModelInfo[] = [
  {
    id: 'gemini-helium',
    label: 'Gemini Helium',
    subtitle: 'Fast everyday reasoning (~3–6s)',
    tier: 'balanced',
    switcherMatch: ['helium', 'gemini helium', 'fast', 'thinking'],
    thinkingLevels: [...DEFAULT_GEMINI_THINKING_LEVELS],
  },
  {
    id: 'gemini-neon',
    label: 'Gemini Neon',
    subtitle: 'Deep flagship analysis (~1–2 min)',
    tier: 'flagship',
    switcherMatch: ['neon', 'gemini neon', 'pro', 'deep'],
    thinkingLevels: [...DEFAULT_GEMINI_THINKING_LEVELS],
  },
];

const LEGACY_GEMINI_MODEL_MAP: Record<string, string> = {
  thinking: 'gemini-helium',
  fast: 'gemini-helium',
  'gemini-3-flash': 'gemini-helium',
  'gemini-2.5-flash': 'gemini-helium',
  pro: 'gemini-neon',
  'gemini-3-pro': 'gemini-neon',
  'gemini-2.5-pro': 'gemini-neon',
};

const GEMINI_FAMILY_ALIAS_MAP: Record<string, string[]> = {
  'gemini-neon': ['gemini-4-neon', 'gemini-neon'],
  'gemini-4-neon': ['gemini-4-neon', 'gemini-neon'],
  'gemini-carbon': ['gemini-4-carbon', 'gemini-carbon'],
  'gemini-4-carbon': ['gemini-4-carbon', 'gemini-carbon'],
  'gemini-hydrogen': ['gemini-4-hydrogen', 'gemini-hydrogen'],
  'gemini-4-hydrogen': ['gemini-4-hydrogen', 'gemini-hydrogen'],
  'gemini-helium': ['gemini-helium'],
};

export function buildGeminiModelsFromAgy(agyModels: AgyModelInfo[]): GeminiModelInfo[] {
  const families = groupAgyModelsByFamily(agyModels).filter((fam) => fam.provider === 'gemini');
  if (families.length === 0) {
    return DEFAULT_GEMINI_MODELS;
  }
  return families.map((fam) => ({
    id: fam.familyId,
    label: fam.label,
    subtitle: fam.note,
    tier:
      fam.tier === 'flagship'
        ? 'flagship'
        : fam.tier === 'fast'
          ? 'fast'
          : 'balanced',
    switcherMatch: Array.from(
      new Set([fam.label.toLowerCase(), fam.shortLabel.toLowerCase()].filter(Boolean)),
    ),
    thinkingLevels: fam.supportedEfforts.length > 0 ? [...fam.supportedEfforts] : [...DEFAULT_GEMINI_THINKING_LEVELS],
    liveDetected: true,
  }));
}

export function resolveUnifiedPlannerSlug(
  geminiModelId: string,
  effort: GeminiEffort,
  agyModels: AgyModelInfo[],
): { slug: string; effort: AgyEffort; label: string } {
  const families = groupAgyModelsByFamily(agyModels).filter((f) => f.provider === 'gemini');
  const pool = families.length > 0 ? agyModels : [];
  const raw = String(geminiModelId ?? '').trim().toLowerCase();
  const candidates = GEMINI_FAMILY_ALIAS_MAP[raw] ?? [raw];

  let targetFamily = families.find((f) => candidates.includes(f.familyId.toLowerCase()));
  if (!targetFamily) {
    const short = raw.replace(/^gemini-(\d+-)?/, '');
    targetFamily = families.find(
      (f) =>
        f.familyId.toLowerCase().includes(short) ||
        f.shortLabel.toLowerCase() === short ||
        f.label.toLowerCase() === raw,
    );
  }
  const familyId = targetFamily?.familyId ?? (raw.includes('neon') ? 'gemini-4-neon' : raw.includes('carbon') ? 'gemini-4-carbon' : raw.includes('hydrogen') ? 'gemini-4-hydrogen' : 'gemini-helium');

  const rawEff = String(effort ?? 'medium').toLowerCase();
  const mappedEffort: AgyEffort =
    rawEff === 'off' || rawEff === 'minimal' || rawEff === 'low'
      ? 'low'
      : rawEff === 'high'
        ? 'high'
        : rawEff === 'xhigh' || rawEff === 'max'
          ? 'xhigh'
          : 'medium';

  if (pool.length > 0) {
    const resolved = resolveAgyModelSlug(familyId, mappedEffort, pool);
    const label = targetFamily?.label ?? formatGeminiModelLabel(familyId);
    return { slug: resolved.slug, effort: resolved.effort, label };
  }
  return {
    slug: `${familyId}-${mappedEffort === 'xhigh' ? 'high' : mappedEffort}`,
    effort: mappedEffort === 'xhigh' ? 'high' : mappedEffort,
    label: formatGeminiModelLabel(familyId),
  };
}

export function normalizeGeminiModelId(
  raw?: string | null,
  discoveredModels?: GeminiModelInfo[],
): string {
  const trimmed = String(raw ?? '').trim();
  if (!trimmed) return 'gemini-helium';
  const lower = trimmed.toLowerCase();

  if (Array.isArray(discoveredModels) && discoveredModels.length > 0) {
    const exactMatch = discoveredModels.find(
      (m) => m.id.toLowerCase() === lower || m.label.toLowerCase() === lower,
    );
    if (exactMatch) return exactMatch.id;

    const aliases = GEMINI_FAMILY_ALIAS_MAP[lower];
    if (aliases) {
      const aliasMatch = discoveredModels.find((m) => aliases.includes(m.id.toLowerCase()));
      if (aliasMatch) return aliasMatch.id;
    }

    const legacyTarget = LEGACY_GEMINI_MODEL_MAP[lower];
    if (legacyTarget) {
      const legAliases = GEMINI_FAMILY_ALIAS_MAP[legacyTarget] ?? [legacyTarget];
      const legMatch = discoveredModels.find((m) => legAliases.includes(m.id.toLowerCase()));
      if (legMatch) return legMatch.id;
    }
  }

  const legacy = LEGACY_GEMINI_MODEL_MAP[lower];
  if (legacy) return legacy;
  return trimmed;
}

export function mergeGeminiModels(discovered?: GeminiModelInfo[]): GeminiModelInfo[] {
  const valid = (discovered ?? []).filter(
    (m) =>
      Boolean(m) &&
      typeof m.id === 'string' &&
      m.id.trim().length > 0 &&
      typeof m.label === 'string' &&
      m.label.trim().length > 0,
  );
  if (valid.length === 0) {
    return DEFAULT_GEMINI_MODELS;
  }
  const seen = new Set<string>();
  const out: GeminiModelInfo[] = [];
  for (const m of valid) {
    const key = m.id.trim().toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({
      ...m,
      id: m.id.trim(),
      label: m.label.trim(),
      liveDetected: true,
    });
  }
  return out.length > 0 ? out : DEFAULT_GEMINI_MODELS;
}

export function formatGeminiModelLabel(modelId: string, models?: GeminiModelInfo[]): string {
  const normalized = normalizeGeminiModelId(modelId, models);
  const pool = mergeGeminiModels(models);
  const matched = pool.find(
    (m) => m.id.toLowerCase() === normalized.toLowerCase() || m.label.toLowerCase() === normalized.toLowerCase(),
  );
  if (matched) return matched.label;
  return normalized
    .replace(/[-_]+/g, ' ')
    .replace(/\b\w/g, (ch) => ch.toUpperCase())
    .trim();
}

export function formatGeminiShortLabel(modelId: string, models?: GeminiModelInfo[]): string {
  const full = formatGeminiModelLabel(modelId, models);
  const stripped = full.replace(/^Gemini\s+/i, '').trim();
  return stripped || full;
}

export function getSupportedGeminiThinkingLevels(
  modelId: string,
  discoveredModels?: GeminiModelInfo[],
  globalLevels?: string[],
): string[] {
  const pool = mergeGeminiModels(discoveredModels);
  const normalized = normalizeGeminiModelId(modelId, discoveredModels).toLowerCase();
  const matched = pool.find(
    (m) => m.id.toLowerCase() === normalized || m.label.toLowerCase() === normalized,
  );
  const source =
    matched?.thinkingLevels && matched.thinkingLevels.length > 0
      ? matched.thinkingLevels
      : globalLevels && globalLevels.length > 0
        ? globalLevels
        : DEFAULT_GEMINI_THINKING_LEVELS;

  const dedup: string[] = [];
  const seen = new Set<string>();
  for (const lvl of source) {
    const key = String(lvl ?? '').trim().toLowerCase();
    if (!key || seen.has(key)) continue;
    seen.add(key);
    dedup.push(key);
  }
  if (dedup.length === 0) return [...DEFAULT_GEMINI_THINKING_LEVELS];
  return dedup.sort((a, b) => {
    const ia = THINKING_LEVEL_ORDER.indexOf(a);
    const ib = THINKING_LEVEL_ORDER.indexOf(b);
    if (ia >= 0 && ib >= 0) return ia - ib;
    if (ia >= 0) return -1;
    if (ib >= 0) return 1;
    return 0;
  });
}

export function pickNearestThinkingLevel(desired: string, supported: string[]): GeminiEffort {
  const want = String(desired ?? '').trim().toLowerCase();
  if (supported.length === 0) return (want || 'medium') as GeminiEffort;
  const exact = supported.find((s) => s.toLowerCase() === want);
  if (exact) return exact as GeminiEffort;

  const targetIdx = THINKING_LEVEL_ORDER.indexOf(want);
  if (targetIdx < 0) return (supported.includes('medium') ? 'medium' : supported[0]) as GeminiEffort;

  let best = supported[0];
  let bestDist = Number.POSITIVE_INFINITY;
  for (const candidate of supported) {
    const idx = THINKING_LEVEL_ORDER.indexOf(candidate.toLowerCase());
    if (idx < 0) continue;
    const dist = Math.abs(idx - targetIdx);
    const bestIdx = THINKING_LEVEL_ORDER.indexOf(best.toLowerCase());
    if (dist < bestDist || (dist === bestDist && (bestIdx < 0 || idx < bestIdx))) {
      best = candidate;
      bestDist = dist;
    }
  }
  return best as GeminiEffort;
}

export function resolvePreferredGeminiModel(
  preferredIds: string[],
  desiredLevel: GeminiEffort,
  discoveredModels?: GeminiModelInfo[],
  globalLevels?: string[],
): { modelId: string; thinkingLevel: GeminiEffort } {
  const pool = mergeGeminiModels(discoveredModels);
  for (const pref of preferredIds) {
    const pLower = pref.toLowerCase();
    const shortToken = pLower.replace(/^gemini-/, '').replace(/-/g, ' ');
    const found =
      pool.find((m) => m.id.toLowerCase() === pLower || m.label.toLowerCase() === pLower) ??
      pool.find(
        (m) =>
          m.id.toLowerCase().includes(pLower) ||
          (shortToken.length >= 3 && m.label.toLowerCase().includes(shortToken)) ||
          m.switcherMatch.some((term) => term.toLowerCase() === shortToken),
      );
    if (found) {
      const levels = getSupportedGeminiThinkingLevels(found.id, pool, globalLevels);
      return {
        modelId: found.id,
        thinkingLevel: pickNearestThinkingLevel(desiredLevel, levels),
      };
    }
  }

  const wantTier: GeminiModelInfo['tier'] = preferredIds.some((id) => /neon|pro/i.test(id))
    ? 'flagship'
    : 'balanced';
  const fallback = pool.find((m) => m.tier === wantTier) ?? pool[0];
  const fallbackId = fallback?.id ?? 'gemini-helium';
  const levels = getSupportedGeminiThinkingLevels(fallbackId, pool, globalLevels);
  return {
    modelId: fallbackId,
    thinkingLevel: pickNearestThinkingLevel(desiredLevel, levels),
  };
}

export function resolveGeminiWebSwitchTarget(
  modelId: string,
  effort: GeminiEffort = 'medium',
  discoveredModels?: GeminiModelInfo[],
): string[] {
  const out: string[] = [];
  const pushUnique = (term: string) => {
    const t = term.trim().toLowerCase();
    if (t && !out.includes(t)) out.push(t);
  };

  if (Array.isArray(discoveredModels) && discoveredModels.length > 0) {
    const rawLower = String(modelId ?? '').trim().toLowerCase();
    const found = discoveredModels.find(
      (m) => m.id.toLowerCase() === rawLower || m.label.toLowerCase() === rawLower,
    );
    if (found) {
      pushUnique(found.label);
      const short = found.label.replace(/^gemini\s+/i, '');
      pushUnique(short);
      for (const term of found.switcherMatch ?? []) {
        pushUnique(term);
      }
      return out;
    }
  }

  const normalized = normalizeGeminiModelId(modelId, discoveredModels).toLowerCase();
  if (normalized === 'gemini-adaptive' || normalized.includes('adaptive') || normalized.includes('متكي')) {
    ['adaptive', 'المُتكيّف', 'المتكيف'].forEach(pushUnique);
    return out;
  }
  if (normalized === 'gemini-neon' || normalized.includes('neon')) {
    ['gemini neon', 'neon', 'تحليل أعمق', 'pro'].forEach(pushUnique);
    return out;
  }
  if (normalized === 'gemini-helium' || normalized.includes('helium')) {
    const list =
      effort === 'low' || effort === 'minimal' || effort === 'off'
        ? ['gemini helium', 'helium', 'مساعدة يومية', 'fast', 'thinking']
        : ['gemini helium', 'helium', 'مساعدة يومية', 'thinking', 'fast'];
    list.forEach(pushUnique);
    return out;
  }
  if (normalized.includes('pro')) {
    ['gemini neon', 'neon', normalized.replace(/-/g, ' '), 'pro', 'thinking'].forEach(pushUnique);
    return out;
  }
  if (normalized.includes('flash') || normalized.includes('hydrogen')) {
    [normalized.replace(/-/g, ' '), 'gemini helium', 'helium', 'fast', 'thinking'].forEach(pushUnique);
    return out;
  }
  pushUnique(normalized.replace(/-/g, ' '));
  pushUnique(normalized);
  return out;
}

export function resolveThinkingLevelSwitchTargets(level: string): string[] {
  const norm = String(level ?? '').trim().toLowerCase();
  switch (norm) {
    case 'off':
    case 'none':
      return ['off', 'none', 'minimal', 'إيقاف'];
    case 'minimal':
    case 'min':
      return ['minimal', 'min', 'off', 'low', 'الحد الأدنى', 'منخفض'];
    case 'low':
      return ['low', 'minimal', 'fast', 'منخفض'];
    case 'medium':
    case 'balanced':
      return ['medium', 'balanced', 'default', 'متوسط'];
    case 'high':
      return ['high', 'deep', 'مرتفع', 'عالي'];
    case 'xhigh':
    case 'extra high':
      return ['xhigh', 'extra high', 'max', 'high', 'مرتفع', 'أقصى'];
    case 'max':
      return ['max', 'xhigh', 'extra high', 'high', 'مرتفع', 'أقصى'];
    default:
      return norm ? [norm.replace(/[-_]+/g, ' '), norm] : [];
  }
}

const NON_MODEL_LABEL_RE =
  /^(sign in|get app|upgrade|subscriptions?|settings|about gemini|for business|help|learn more|upload(?: files)?|add from drive|more uploads|dictate|send|stop|chat|task|new chat|temporary chat|manage|feedback|privacy|terms|close sidebar|open sidebar|menu|cancel|close|done|save|back|more|مستوى التفكير|دردشة|مهمة|تحميل ملفات|إضافة ملفات|تسجيل الدخول|الإعدادات)$/i;

const THINKING_LEVEL_LABEL_RE =
  /^(?:thinking(?:\s+level)?\s*[:\-]\s*)?(off|none|minimal|min|low|medium|balanced|high|xhigh|extra\s*high|max|dynamic)$/i;

export function normalizeDiscoveredThinkingToken(raw: string): string | null {
  const cleaned = String(raw ?? '').replace(/\s+/g, ' ').trim();
  if (!cleaned) return null;
  const m = cleaned.match(THINKING_LEVEL_LABEL_RE);
  if (m) {
    const token = m[1].toLowerCase().replace(/\s+/g, ' ');
    if (token === 'none') return 'off';
    if (token === 'min') return 'minimal';
    if (token === 'balanced') return 'medium';
    if (token === 'extra high') return 'xhigh';
    return token;
  }
  // Recognize Arabic thinking level radio items (including subtitles like "منخفض سرعة وكفاءة")
  if (/^(?:مستوى\s*التفكير\s*[:\-]\s*)?منخفض(?:\s|$)/.test(cleaned) || cleaned.includes('منخفض')) {
    return 'low';
  }
  if (/^(?:مستوى\s*التفكير\s*[:\-]\s*)?متوسط(?:\s|$)/.test(cleaned) || cleaned.includes('متوسط')) {
    return 'medium';
  }
  if (/^(?:مستوى\s*التفكير\s*[:\-]\s*)?مرتفع(?:\s|$)/.test(cleaned) || cleaned.includes('مرتفع') || /^عالي(?:\s|$)/.test(cleaned)) {
    return 'high';
  }
  // Recognize English thinking level labels with trailing subtitles (e.g. "Low Fast and efficient")
  const leadEn = cleaned.match(/^(off|none|minimal|low|medium|balanced|high|xhigh|extra\s*high|max)\s+\S/i);
  if (leadEn) {
    const token = leadEn[1].toLowerCase().replace(/\s+/g, ' ');
    if (token === 'none') return 'off';
    if (token === 'balanced') return 'medium';
    if (token === 'extra high') return 'xhigh';
    return token;
  }
  return null;
}

export function parseDiscoveredGeminiDom(input: {
  menuItems?: Array<{ title: string; subtitle?: string; dataTestId?: string; disabled?: boolean }>;
  thinkingItems?: string[];
}): {
  models: GeminiModelInfo[];
  thinkingLevels: string[];
} {
  const thinkingLevels: string[] = [];
  const seenLevels = new Set<string>();
  const addLevel = (raw: string) => {
    const norm = normalizeDiscoveredThinkingToken(raw);
    if (!norm || seenLevels.has(norm)) return;
    seenLevels.add(norm);
    thinkingLevels.push(norm);
  };

  for (const item of input.thinkingItems ?? []) {
    addLevel(item);
  }

  const parsedModels: GeminiModelInfo[] = [];
  const seenModels = new Set<string>();

  for (const item of input.menuItems ?? []) {
    const tid = String(item?.dataTestId ?? '').toLowerCase();
    // Skip locked upsell models (e.g. Ultra-only Carbon) and uploader/action rows
    if (tid.includes('upsell') || tid.includes('uploader') || tid.includes('upload')) continue;
    if (item?.disabled) continue;

    const rawTitle = String(item?.title ?? '').replace(/\s+/g, ' ').trim();
    const rawSubtitle = String(item?.subtitle ?? '').replace(/\s+/g, ' ').trim();
    if (!rawTitle && !rawSubtitle) continue;
    const combined = `${rawTitle} ${rawSubtitle}`.replace(/\s+/g, ' ').trim();
    if (combined.length < 2 || combined.length > 100) continue;
    if (NON_MODEL_LABEL_RE.test(rawTitle) || /^(thinking level|reasoning level|effort|mode|model|مستوى التفكير)$/i.test(rawTitle)) {
      continue;
    }
    if (/^upload\s+files\b|^add\s+from\s+drive\b|^upgrade\s+to\b|^try\s+google\s+ai\b/i.test(rawTitle)) {
      continue;
    }

    const levelToken = normalizeDiscoveredThinkingToken(rawTitle);
    if (levelToken) {
      addLevel(rawTitle);
      continue;
    }

    // Handle localized Adaptive mode ("المُتكيّف يتكيّف حسب احتياجاتك" or "Adaptive")
    const isAdaptive =
      /المُ?تكي[ّ]?ف/i.test(combined) ||
      /\badaptive\b/i.test(combined) ||
      tid === 'bard-mode-option-8c46e95b1a07cecc';
    if (isAdaptive) {
      if (!seenModels.has('gemini-adaptive')) {
        seenModels.add('gemini-adaptive');
        parsedModels.push({
          id: 'gemini-adaptive',
          label: 'Adaptive',
          subtitle: 'Auto-picks speed vs depth (~3–8s)',
          tier: 'balanced',
          switcherMatch: Array.from(
            new Set(['adaptive', 'المُتكيّف', 'المتكيف', rawTitle.toLowerCase()].filter((s) => s.length >= 2)),
          ),
          liveDetected: true,
        });
      }
      continue;
    }

    // Extract canonical Latin model name when localized description precedes it
    // e.g. "مساعدة يومية Helium" or title="مساعدة يومية", subtitle="Helium"
    const embeddedMatch = combined.match(/\b(Helium|Neon|Hydrogen|Carbon|Gemini\s+\d+(?:\.\d+)?(?:\s+(?:Pro|Flash|Ultra|Nano|Thinking))?)\b/i);
    let label = rawTitle;
    let subtitle = rawSubtitle && !NON_MODEL_LABEL_RE.test(rawSubtitle) ? rawSubtitle : undefined;
    const extraMatches: string[] = [];

    if (embeddedMatch && !/[a-z]/i.test(rawTitle)) {
      label = embeddedMatch[1].replace(/\s+/g, ' ').trim();
      subtitle = /helium/i.test(label)
        ? 'Fast everyday reasoning (~3–6s)'
        : /neon/i.test(label)
          ? 'Deep flagship analysis (~1–2 min)'
          : rawTitle;
      extraMatches.push(rawTitle.toLowerCase());
    } else if (embeddedMatch && /[\u0600-\u06FF]/.test(rawTitle)) {
      label = embeddedMatch[1].replace(/\s+/g, ' ').trim();
      const arDesc = rawTitle.replace(embeddedMatch[0], '').replace(/\s+/g, ' ').trim();
      subtitle = /helium/i.test(label)
        ? 'Fast everyday reasoning (~3–6s)'
        : /neon/i.test(label)
          ? 'Deep flagship analysis (~1–2 min)'
          : arDesc || subtitle;
      if (arDesc) extraMatches.push(arDesc.toLowerCase());
    }

    if (label.length < 2 || label.length > 64) continue;
    if (!/[a-z]/i.test(label)) continue;
    if (/^(thinking level|reasoning level|effort|mode|model)$/i.test(label)) continue;

    const id = label
      .toLowerCase()
      .replace(/[^a-z0-9.]+/g, '-')
      .replace(/^-+|-+$/g, '');
    if (!id || seenModels.has(id)) continue;
    seenModels.add(id);

    const lower = label.toLowerCase();
    const shortName = lower.replace(/^gemini\s+/i, '').trim();
    const tier: GeminiModelInfo['tier'] =
      /neon|pro|ultra|deep/.test(lower)
        ? 'flagship'
        : /hydrogen|flash|fast|lite/.test(lower)
          ? 'fast'
          : 'balanced';

    const switcherMatch = Array.from(
      new Set([lower, shortName, ...extraMatches].filter((s) => s.length >= 2)),
    );

    parsedModels.push({
      id,
      label,
      subtitle,
      tier,
      switcherMatch,
      liveDetected: true,
    });
  }

  const finalModels =
    thinkingLevels.length > 0
      ? parsedModels.map((m) => ({ ...m, thinkingLevels: [...thinkingLevels] }))
      : parsedModels;

  return { models: finalModels, thinkingLevels };
}
