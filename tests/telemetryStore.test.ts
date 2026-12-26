import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { getLocalDateKey, TelemetryStore } from '../electron/services/telemetryStore';

const tempDirs: string[] = [];

function makeTempDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'twinpilot-telemetry-'));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir && fs.existsSync(dir)) {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }
});

describe('TelemetryStore usage tracking', () => {
  it('migrates legacy state into allTime while keeping session at zero', () => {
    const dir = makeTempDir();
    const stateFile = path.join(dir, 'twinpilot-state.json');
    fs.writeFileSync(
      stateFile,
      JSON.stringify({
        settings: {},
        telemetry: {
          promptsToGemini: 7,
          promptsToAgy: 4,
          directApplies: 2,
          filesDirectlyPatched: 5,
          estimatedTokensOffloaded: 12500,
          reviewLoopsCompleted: 1,
          sessionStartedAt: 1000,
        },
      }),
      'utf8',
    );

    const store = new TelemetryStore(dir, () => new Date(2026, 11, 26, 14, 0, 0).getTime());
    const snap = store.getTelemetry();

    expect(snap.allTime.promptsToGemini).toBe(7);
    expect(snap.allTime.promptsToAgy).toBe(4);
    expect(snap.allTime.directApplies).toBe(2);
    expect(snap.allTime.filesDirectlyPatched).toBe(5);
    expect(snap.allTime.estimatedTokensOffloaded).toBe(12500);
    expect(snap.allTime.reviewLoopsCompleted).toBe(1);
    expect(snap.promptsToGemini).toBe(7);

    expect(snap.session.promptsToGemini).toBe(0);
    expect(snap.session.promptsToAgy).toBe(0);
    expect(snap.today.promptsToGemini).toBe(0);
  });

  it('tracks Gemini requests across session, today, allTime, models, and accounts', () => {
    const dir = makeTempDir();
    const now = new Date(2026, 11, 26, 15, 30, 0).getTime();
    const store = new TelemetryStore(dir, () => now);

    store.recordGeminiPrompt(1200, { accountId: 'acct-1', model: 'Thinking' });
    store.recordGeminiPrompt(800, { accountId: 'acct-2', model: 'Pro' });
    store.recordGeminiPrompt(300, { accountId: 'acct-1', model: 'Fast' });
    store.recordGeminiPrompt(150, { accountId: 'acct-1', model: 'Custom Experimental' });

    const snap = store.getTelemetry();
    expect(snap.session.promptsToGemini).toBe(4);
    expect(snap.today.promptsToGemini).toBe(4);
    expect(snap.allTime.promptsToGemini).toBe(4);
    expect(snap.session.estimatedTokensOffloaded).toBe(2450);

    expect(snap.today.geminiByModel).toEqual({
      Thinking: 1,
      Pro: 1,
      Fast: 1,
      Other: 1,
    });

    expect(snap.byAccount['acct-1'].geminiToday).toBe(3);
    expect(snap.byAccount['acct-1'].geminiTotal).toBe(3);
    expect(snap.byAccount['acct-1'].estimatedTokensToday).toBe(1650);
    expect(snap.byAccount['acct-1'].lastUsedAt).toBe(now);

    expect(snap.byAccount['acct-2'].geminiToday).toBe(1);
    expect(snap.byAccount['acct-2'].geminiTotal).toBe(1);
    expect(snap.byAccount['acct-2'].estimatedTokensToday).toBe(800);
  });

  it('tracks Antigravity runs, direct edits, review loops, and rate limit hits', () => {
    const dir = makeTempDir();
    const now = new Date(2026, 11, 26, 16, 0, 0).getTime();
    const store = new TelemetryStore(dir, () => now);

    store.recordAgyPrompt({ accountId: 'acct-1' });
    store.recordDirectApply(3);
    store.recordReviewLoop();
    store.markRateLimited('acct-1', 60_000);

    const snap = store.getTelemetry();
    expect(snap.today.promptsToAgy).toBe(1);
    expect(snap.today.directApplies).toBe(1);
    expect(snap.today.filesDirectlyPatched).toBe(3);
    expect(snap.today.reviewLoopsCompleted).toBe(1);

    expect(snap.byAccount['acct-1'].agyToday).toBe(1);
    expect(snap.byAccount['acct-1'].agyTotal).toBe(1);
    expect(snap.byAccount['acct-1'].rateLimitHitsToday).toBe(1);
    expect(snap.byAccount['acct-1'].rateLimitHitsTotal).toBe(1);

    const { accounts } = store.getAccounts();
    expect(accounts[0].status).toBe('rate_limited');
    expect(accounts[0].rateLimitedUntil).toBe(now + 60_000);
  });

  it('rolls over daily counters at midnight while preserving allTime totals', () => {
    const dir = makeTempDir();
    let clock = new Date(2026, 11, 26, 23, 55, 0).getTime();
    const store = new TelemetryStore(dir, () => clock);

    store.recordGeminiPrompt(1000, { accountId: 'acct-1', model: 'Thinking' });
    store.recordAgyPrompt({ accountId: 'acct-1' });
    store.markRateLimited('acct-1', 30_000);

    expect(store.getTelemetry().todayDate).toBe(getLocalDateKey(clock));

    // Advance past midnight
    clock = new Date(2026, 11, 27, 0, 10, 0).getTime();
    const rolled = store.getTelemetry();

    expect(rolled.todayDate).toBe(getLocalDateKey(clock));
    expect(rolled.today.promptsToGemini).toBe(0);
    expect(rolled.today.promptsToAgy).toBe(0);
    expect(rolled.today.geminiByModel.Thinking).toBe(0);

    expect(rolled.allTime.promptsToGemini).toBe(1);
    expect(rolled.allTime.promptsToAgy).toBe(1);
    expect(rolled.allTime.geminiByModel.Thinking).toBe(1);

    expect(rolled.byAccount['acct-1'].geminiToday).toBe(0);
    expect(rolled.byAccount['acct-1'].geminiTotal).toBe(1);
    expect(rolled.byAccount['acct-1'].agyToday).toBe(0);
    expect(rolled.byAccount['acct-1'].agyTotal).toBe(1);
    expect(rolled.byAccount['acct-1'].rateLimitHitsToday).toBe(0);
    expect(rolled.byAccount['acct-1'].rateLimitHitsTotal).toBe(1);
  });

  it('migrates legacy unified-oauth/carbon settings to gemini-web/helium once on load', () => {
    const dir = makeTempDir();
    const stateFile = path.join(dir, 'twinpilot-state.json');
    fs.writeFileSync(
      stateFile,
      JSON.stringify({
        settings: {
          geminiConnector: 'unified-oauth',
          geminiModel: 'gemini-4-carbon',
          migratedUnifiedOAuthV16: true,
        },
        telemetry: {},
      }),
      'utf8',
    );
    const store = new TelemetryStore(dir);
    expect(store.getSettings().geminiConnector).toBe('gemini-web');
    expect(store.getSettings().geminiModel).toBe('gemini-helium');
    expect(store.getSettings().migratedGeminiWebV20).toBe(true);

    // Explicit user override afterward persists
    store.updateSettings({ geminiConnector: 'gemini-cli' });
    const reloaded = new TelemetryStore(dir);
    expect(reloaded.getSettings().geminiConnector).toBe('gemini-cli');
  });

  it('resets all counters cleanly with resetTelemetry()', () => {
    const dir = makeTempDir();
    const store = new TelemetryStore(dir, () => new Date(2026, 11, 26, 12, 0, 0).getTime());

    store.recordGeminiPrompt(500, { accountId: 'acct-1', model: 'Pro' });
    store.recordAgyPrompt({ accountId: 'acct-1' });
    store.recordDirectApply(2);
    store.recordReviewLoop();

    const reset = store.resetTelemetry();
    expect(reset.promptsToGemini).toBe(0);
    expect(reset.session.promptsToGemini).toBe(0);
    expect(reset.today.promptsToGemini).toBe(0);
    expect(reset.allTime.promptsToGemini).toBe(0);
    expect(reset.allTime.promptsToAgy).toBe(0);
    expect(reset.allTime.directApplies).toBe(0);
    expect(reset.allTime.filesDirectlyPatched).toBe(0);
    expect(reset.allTime.reviewLoopsCompleted).toBe(0);
    expect(reset.byAccount).toEqual({});
  });
});
