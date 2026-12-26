import type {
  AccountRoutingConfig,
  GeminiAccountProfile,
  GeminiRoleModelKey,
} from '../../shared/types';

const DEFAULT_COOLDOWN_MS = 60 * 60 * 1000; // 60 minutes

export function ensureDefaultAccounts(
  existing?: GeminiAccountProfile[],
): GeminiAccountProfile[] {
  if (Array.isArray(existing) && existing.length > 0) {
    return existing.map((a, idx) => ({
      id: a.id || `acct-${idx + 1}`,
      label: a.label || `Account ${idx + 1}`,
      partition: a.partition || (idx === 0 ? 'persist:gemini' : `persist:gemini-${idx + 1}`),
      email: a.email ?? null,
      status: a.status ?? 'unknown',
      rateLimitedUntil: typeof a.rateLimitedUntil === 'number' ? a.rateLimitedUntil : null,
      lastUsedAt: typeof a.lastUsedAt === 'number' ? a.lastUsedAt : null,
      agyConnected: Boolean(a.agyConnected),
    }));
  }
  return [
    {
      id: 'acct-1',
      label: 'Account 1',
      partition: 'persist:gemini',
      email: null,
      status: 'unknown',
      rateLimitedUntil: null,
      lastUsedAt: null,
      agyConnected: false,
    },
  ];
}

export function normalizeGeminiRoleModel(model?: string | null): GeminiRoleModelKey | null {
  const lower = String(model ?? '').toLowerCase();
  if (!lower) return null;
  if (lower.includes('neon') || lower.includes('pro')) return 'Pro';
  if (lower.includes('helium') || lower.includes('think') || lower.includes('3-flash') || lower.includes('3 flash')) return 'Thinking';
  if (lower.includes('hydrogen') || lower.includes('fast') || lower.includes('flash')) return 'Fast';
  return null;
}

export function ensureAccountRouting(
  existing: Partial<AccountRoutingConfig> | undefined,
  accounts: GeminiAccountProfile[],
  _activeGeminiId: string,
): AccountRoutingConfig {
  const validIds = new Set(accounts.map((a) => a.id));
  const pickValid = (id: string | null | undefined): string | null =>
    id && validIds.has(id) ? id : null;

  const syncMode = existing?.syncMode === 'synced' ? 'synced' : 'split';
  const executorAccountId =
    existing && 'executorAccountId' in existing
      ? pickValid(existing.executorAccountId)
      : accounts[0]?.id ?? null;
  const activeAgyAccountId = pickValid(existing?.activeAgyAccountId);

  return {
    syncMode,
    executorAccountId,
    activeAgyAccountId,
    modelAccounts: {
      Thinking: pickValid(existing?.modelAccounts?.Thinking),
      Pro: pickValid(existing?.modelAccounts?.Pro),
      Fast: pickValid(existing?.modelAccounts?.Fast),
    },
  };
}

export function resolveGeminiAccountForModel(
  accounts: GeminiAccountProfile[],
  routing: AccountRoutingConfig,
  model: string | null | undefined,
  activeGeminiId: string,
  autoFailover: boolean,
  now = Date.now(),
): { account: GeminiAccountProfile | null; reason: 'synced' | 'model_binding' | 'active' | 'failover' | 'rate_limited' } {
  if (accounts.length === 0) {
    return { account: null, reason: 'active' };
  }

  const findById = (id: string | null | undefined) =>
    id ? accounts.find((a) => a.id === id) ?? null : null;

  let desired: GeminiAccountProfile | null = null;
  let baseReason: 'synced' | 'model_binding' | 'active' = 'active';

  if (routing.syncMode === 'synced') {
    const syncedAcct = findById(routing.executorAccountId);
    if (syncedAcct) {
      desired = syncedAcct;
      baseReason = 'synced';
    }
  } else {
    const roleKey = normalizeGeminiRoleModel(model);
    if (roleKey) {
      const boundAcct = findById(routing.modelAccounts[roleKey]);
      if (boundAcct) {
        desired = boundAcct;
        baseReason = 'model_binding';
      }
    }
  }

  if (!desired) {
    desired = findById(activeGeminiId) ?? accounts[0];
    baseReason = 'active';
  }

  const isRateLimited =
    desired.status === 'rate_limited' &&
    desired.rateLimitedUntil !== null &&
    desired.rateLimitedUntil > now;

  if (isRateLimited) {
    if (autoFailover) {
      const fallback = pickNextAvailableAccount(accounts, desired.id, now);
      if (fallback) {
        return { account: fallback, reason: 'failover' };
      }
    }
    return { account: desired, reason: 'rate_limited' };
  }

  return { account: desired, reason: baseReason };
}

export function isAgyAccountMismatch(routing: AccountRoutingConfig): boolean {
  return Boolean(
    routing.executorAccountId &&
      routing.activeAgyAccountId &&
      routing.executorAccountId !== routing.activeAgyAccountId,
  );
}

export function detectAgyQuotaError(text: string): {
  limited: boolean;
  reason: string | null;
} {
  const raw = String(text ?? '').trim();
  if (!raw || raw.length > 1500) {
    return { limited: false, reason: null };
  }
  const patterns: Array<{ re: RegExp; label: string }> = [
    { re: /resource_exhausted/i, label: 'Antigravity quota exhausted' },
    { re: /quota\s+exceeded/i, label: 'Antigravity quota exceeded' },
    { re: /usage\s+limit\s+reached/i, label: 'Antigravity usage limit reached' },
    { re: /rate\s+limit(?:ed|\s+exceeded)?/i, label: 'Antigravity rate limit hit' },
    { re: /\b(?:http\s*|status\s*|code\s*)?429\b/i, label: 'Antigravity returned 429 rate limit' },
  ];
  for (const { re, label } of patterns) {
    if (re.test(raw)) return { limited: true, reason: label };
  }
  return { limited: false, reason: null };
}

/**
 * Extracts display name and email from Google Account avatar labels such as:
 *   "Google Account: Bassam Ali\n(bassam@gmail.com)"
 *   "Google Account: bassam@gmail.com"
 *   "bassam@example.org"
 */
export function parseGoogleAccountAriaLabel(label: string): {
  email: string | null;
  name: string | null;
} {
  const cleaned = String(label || '').replace(/\s+/g, ' ').trim();
  if (!cleaned) return { email: null, name: null };

  const emailMatch = cleaned.match(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/);
  const email = emailMatch ? emailMatch[0].toLowerCase() : null;

  let name: string | null = null;
  const afterPrefix = cleaned.replace(/^google\s+account\s*[:\-]\s*/i, '').trim();
  if (email) {
    const withoutEmail = afterPrefix
      .replace(new RegExp(`\\(?${escapeRegex(emailMatch![0])}\\)?`, 'i'), '')
      .replace(/[\(\),]+/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
    if (withoutEmail.length >= 2 && withoutEmail.length <= 64) {
      name = withoutEmail;
    }
  } else if (
    afterPrefix.length >= 2 &&
    afterPrefix.length <= 64 &&
    !/^(sign in|account)$/i.test(afterPrefix)
  ) {
    name = afterPrefix;
  }

  return { email, name };
}

/**
 * Detects genuine Gemini quota/rate-limit notices without false positives on
 * normal coding answers that discuss rate limiting inside code blocks.
 */
export function detectGeminiRateLimit(text: string): {
  limited: boolean;
  reason: string | null;
} {
  const raw = String(text || '').trim();
  if (!raw) return { limited: false, reason: null };

  // Strip fenced code blocks and inline code so code explanations never trigger failover
  const prose = raw
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/`[^`]*`/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  if (!prose || prose.length > 900) {
    // Real Gemini limit banners/messages are concise system notices, never long tutorials
    return { limited: false, reason: null };
  }

  const patterns: Array<{ re: RegExp; label: string }> = [
    { re: /you['’]?ve\s+reached\s+your\s+(?:daily\s+|hourly\s+|usage\s+)?limit/i, label: 'Reached Gemini usage limit' },
    { re: /reached\s+your\s+(?:limit|quota)\s+(?:for|on)\s+gemini/i, label: 'Reached Gemini model limit' },
    { re: /limit\s+resets?\s+(?:at|in|on)\b/i, label: 'Limit resets later' },
    { re: /out\s+of\s+(?:messages|prompts|queries|requests)/i, label: 'Out of messages for current model' },
    { re: /too\s+many\s+requests.*try\s+again\s+later/i, label: 'Rate limited — try again later' },
    { re: /upgrade\s+to\s+google\s+ai\s+(?:pro|ultra).*(?:higher|more)\s+limits?/i, label: 'Quota limit — upgrade or switch account' },
    { re: /usage\s+limit\s+for\s+(?:thinking|pro|gemini)/i, label: 'Model usage limit reached' },
  ];

  for (const { re, label } of patterns) {
    if (re.test(prose)) {
      return { limited: true, reason: label };
    }
  }
  return { limited: false, reason: null };
}

/**
 * Picks the next usable Gemini profile in round-robin order after `currentId`.
 * Clears expired cooldowns automatically. Returns null if no other account is usable.
 */
export function pickNextAvailableAccount(
  accounts: GeminiAccountProfile[],
  currentId: string,
  now = Date.now(),
): GeminiAccountProfile | null {
  if (accounts.length <= 1) return null;
  const startIdx = Math.max(
    0,
    accounts.findIndex((a) => a.id === currentId),
  );

  for (let offset = 1; offset < accounts.length; offset += 1) {
    const candidate = accounts[(startIdx + offset) % accounts.length];
    const cooldownExpired =
      candidate.rateLimitedUntil !== null && candidate.rateLimitedUntil <= now;
    const isLimited =
      candidate.status === 'rate_limited' && !cooldownExpired;
    if (isLimited) continue;
    if (candidate.status === 'signed_out') continue;
    return cooldownExpired
      ? { ...candidate, status: 'unknown', rateLimitedUntil: null }
      : candidate;
  }

  return null;
}

export function getDefaultCooldownMs(): number {
  return DEFAULT_COOLDOWN_MS;
}

function escapeRegex(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}
