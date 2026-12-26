import { describe, expect, it } from 'vitest';
import {
  detectAgyQuotaError,
  detectGeminiRateLimit,
  ensureAccountRouting,
  ensureDefaultAccounts,
  isAgyAccountMismatch,
  normalizeGeminiRoleModel,
  parseGoogleAccountAriaLabel,
  pickNextAvailableAccount,
  resolveGeminiAccountForModel,
} from '../electron/services/accountManager';
import type { AccountRoutingConfig, GeminiAccountProfile } from '../shared/types';

describe('accountManager', () => {
  it('parses Google Account aria-labels into email and name', () => {
    expect(parseGoogleAccountAriaLabel('Google Account: Bassam Ali\n(bassam.ali@gmail.com)')).toEqual({
      email: 'bassam.ali@gmail.com',
      name: 'Bassam Ali',
    });
    expect(parseGoogleAccountAriaLabel('Google Account: second@work.org')).toEqual({
      email: 'second@work.org',
      name: null,
    });
    expect(parseGoogleAccountAriaLabel('Sign in')).toEqual({
      email: null,
      name: null,
    });
  });

  it('detects real Gemini rate limit notices without false positives on code blocks', () => {
    expect(detectGeminiRateLimit("You've reached your limit for Thinking. Try again later.")).toMatchObject({
      limited: true,
    });
    expect(detectGeminiRateLimit('Out of messages for Gemini Pro. Limit resets at 5:00 PM.')).toMatchObject({
      limited: true,
    });

    const codeAnswer = `Here is a middleware for API rate limiting:
\`\`\`ts
if (count > limit) {
  throw new Error("You've reached your limit. Too many requests, try again later.");
}
\`\`\`
Done.`;
    expect(detectGeminiRateLimit(codeAnswer).limited).toBe(false);
  });

  it('rotates round-robin across available accounts, skipping signed_out and active cooldowns, and auto-expiring old cooldowns', () => {
    const now = 1_000_000;
    const accounts: GeminiAccountProfile[] = [
      { id: 'acct-1', label: 'Account 1', partition: 'persist:gemini', email: 'a@gmail.com', status: 'rate_limited', rateLimitedUntil: now + 50000, lastUsedAt: null },
      { id: 'acct-2', label: 'Account 2', partition: 'persist:gemini-2', email: 'b@gmail.com', status: 'signed_out', rateLimitedUntil: null, lastUsedAt: null },
      { id: 'acct-3', label: 'Account 3', partition: 'persist:gemini-3', email: 'c@gmail.com', status: 'rate_limited', rateLimitedUntil: now - 1000, lastUsedAt: null },
    ];

    const picked = pickNextAvailableAccount(accounts, 'acct-1', now);
    expect(picked?.id).toBe('acct-3');
    expect(picked?.status).toBe('unknown');

    const allBlocked: GeminiAccountProfile[] = [
      { ...accounts[0] },
      { ...accounts[1] },
      { ...accounts[2], rateLimitedUntil: now + 50000 },
    ];
    expect(pickNextAvailableAccount(allBlocked, 'acct-1', now)).toBeNull();
  });

  it('ensures a default Account 1 using persist:gemini', () => {
    const defaults = ensureDefaultAccounts([]);
    expect(defaults).toHaveLength(1);
    expect(defaults[0].partition).toBe('persist:gemini');
    expect(defaults[0].agyConnected).toBe(false);
  });

  it('normalizes routing defaults and clears dangling account IDs', () => {
    const accounts: GeminiAccountProfile[] = [
      { id: 'acct-1', label: 'A', partition: 'persist:gemini', email: 'a@gmail.com', status: 'signed_in', rateLimitedUntil: null, lastUsedAt: null },
      { id: 'acct-2', label: 'B', partition: 'persist:gemini-2', email: 'b@gmail.com', status: 'signed_in', rateLimitedUntil: null, lastUsedAt: null },
    ];
    const clean = ensureAccountRouting(
      {
        syncMode: 'split',
        executorAccountId: 'deleted-id',
        activeAgyAccountId: 'acct-1',
        modelAccounts: { Thinking: 'acct-2', Pro: 'deleted-id', Fast: 'acct-1' },
      },
      accounts,
      'acct-1',
    );
    expect(clean.executorAccountId).toBeNull();
    expect(clean.activeAgyAccountId).toBe('acct-1');
    expect(clean.modelAccounts).toEqual({ Thinking: 'acct-2', Pro: null, Fast: 'acct-1' });

    const fresh = ensureAccountRouting(undefined, accounts, 'acct-1');
    expect(fresh.syncMode).toBe('split');
    expect(fresh.executorAccountId).toBe('acct-1');
    expect(fresh.activeAgyAccountId).toBeNull();
    expect(fresh.modelAccounts).toEqual({ Thinking: null, Pro: null, Fast: null });
  });

  it('routes Gemini models to bound accounts in split mode, synced account in synced mode, and fails over on limit', () => {
    const now = 5_000_000;
    const accounts: GeminiAccountProfile[] = [
      { id: 'acct-a', label: 'A', partition: 'persist:gemini', email: 'a@gmail.com', status: 'signed_in', rateLimitedUntil: null, lastUsedAt: null },
      { id: 'acct-b', label: 'B', partition: 'persist:gemini-2', email: 'b@gmail.com', status: 'signed_in', rateLimitedUntil: null, lastUsedAt: null },
      { id: 'acct-c', label: 'C', partition: 'persist:gemini-3', email: 'c@gmail.com', status: 'signed_in', rateLimitedUntil: null, lastUsedAt: null },
    ];
    const splitRouting: AccountRoutingConfig = {
      syncMode: 'split',
      executorAccountId: 'acct-a',
      activeAgyAccountId: 'acct-a',
      modelAccounts: { Thinking: 'acct-b', Pro: 'acct-c', Fast: 'acct-a' },
    };

    expect(normalizeGeminiRoleModel('Thinking')).toBe('Thinking');
    expect(normalizeGeminiRoleModel('Gemini 2.5 Pro')).toBe('Pro');
    expect(normalizeGeminiRoleModel('Flash')).toBe('Fast');

    expect(resolveGeminiAccountForModel(accounts, splitRouting, 'Thinking', 'acct-a', true, now)).toMatchObject({
      account: { id: 'acct-b' },
      reason: 'model_binding',
    });
    expect(resolveGeminiAccountForModel(accounts, splitRouting, 'Pro', 'acct-a', true, now)).toMatchObject({
      account: { id: 'acct-c' },
      reason: 'model_binding',
    });
    expect(resolveGeminiAccountForModel(accounts, splitRouting, 'Fast', 'acct-b', true, now)).toMatchObject({
      account: { id: 'acct-a' },
      reason: 'model_binding',
    });

    const syncedRouting: AccountRoutingConfig = { ...splitRouting, syncMode: 'synced' };
    expect(resolveGeminiAccountForModel(accounts, syncedRouting, 'Thinking', 'acct-b', true, now)).toMatchObject({
      account: { id: 'acct-a' },
      reason: 'synced',
    });

    const limitedAccounts: GeminiAccountProfile[] = [
      accounts[0],
      { ...accounts[1], status: 'rate_limited', rateLimitedUntil: now + 60_000 },
      accounts[2],
    ];
    expect(resolveGeminiAccountForModel(limitedAccounts, splitRouting, 'Thinking', 'acct-a', true, now)).toMatchObject({
      account: { id: 'acct-c' },
      reason: 'failover',
    });
    expect(resolveGeminiAccountForModel(limitedAccounts, splitRouting, 'Thinking', 'acct-a', false, now)).toMatchObject({
      account: { id: 'acct-b' },
      reason: 'rate_limited',
    });
  });

  it('detects AGY account mismatch and concise AGY quota errors', () => {
    expect(isAgyAccountMismatch({
      syncMode: 'split',
      executorAccountId: 'acct-a',
      activeAgyAccountId: 'acct-b',
      modelAccounts: { Thinking: null, Pro: null, Fast: null },
    })).toBe(true);
    expect(isAgyAccountMismatch({
      syncMode: 'split',
      executorAccountId: 'acct-a',
      activeAgyAccountId: 'acct-a',
      modelAccounts: { Thinking: null, Pro: null, Fast: null },
    })).toBe(false);
    expect(isAgyAccountMismatch({
      syncMode: 'split',
      executorAccountId: 'acct-a',
      activeAgyAccountId: null,
      modelAccounts: { Thinking: null, Pro: null, Fast: null },
    })).toBe(false);

    expect(detectAgyQuotaError('Error: RESOURCE_EXHAUSTED (429) quota exceeded').limited).toBe(true);
    expect(detectAgyQuotaError('SyntaxError: unexpected token in foo.ts').limited).toBe(false);
  });
});
