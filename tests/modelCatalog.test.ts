import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  DEFAULT_GEMINI_MODELS,
  DEFAULT_GEMINI_THINKING_LEVELS,
  formatGeminiModelLabel,
  formatGeminiShortLabel,
  getSupportedGeminiThinkingLevels,
  groupAgyModelsByFamily,
  mergeGeminiModels,
  normalizeGeminiModelId,
  parseAgyModelSelection,
  resolveAgyModelSlug,
  resolveGeminiWebSwitchTarget,
  resolvePreferredAgyModel,
  resolvePreferredGeminiModel,
  resolveThinkingLevelSwitchTargets,
  selectBestBuilderForTier,
} from '../shared/modelCatalog';
import { FALLBACK_AGY_MODELS } from '../electron/services/agyService';
import { normalizeGeminiRoleModel } from '../electron/services/accountManager';
import { normalizeModelBucketKey } from '../electron/services/telemetryStore';
import { parseDiscoveredGeminiDom } from '../electron/services/geminiEmbeddedService';
import { PERMISSION_MODES, WORKFLOW_COMBOS, derivePermissionMode } from '../shared/presets';

describe('modelCatalog — Antigravity families & Helium', () => {
  it('groups all 23 live Antigravity models cleanly with Helium first', () => {
    expect(FALLBACK_AGY_MODELS).toHaveLength(23);
    const families = groupAgyModelsByFamily(FALLBACK_AGY_MODELS);
    expect(families[0].familyId).toBe('gemini-helium');
    expect(families[0].label).toBe('Gemini Helium');
    expect(families[0].supportedEfforts).toEqual(['low', 'medium', 'high', 'xhigh']);

    const ids = families.map((f) => f.familyId);
    expect(ids).toEqual([
      'gemini-helium',
      'gemini-4-hydrogen',
      'gemini-4-carbon',
      'gemini-4-neon',
      'gemini-pro-orchestrator',
      'gemini-pro-orchestrator-neon',
      'claude-sonnet-5-5',
      'claude-opus-5-5',
    ]);
  });

  it('resolves exact slug and falls back to nearest effort when unsupported', () => {
    expect(resolveAgyModelSlug('gemini-helium', 'xhigh', FALLBACK_AGY_MODELS)).toEqual({
      slug: 'gemini-helium-xhigh',
      effort: 'xhigh',
    });
    // Carbon only supports low/medium/high -> xhigh steps down cleanly to high
    expect(resolveAgyModelSlug('gemini-4-carbon', 'xhigh', FALLBACK_AGY_MODELS)).toEqual({
      slug: 'gemini-4-carbon-high',
      effort: 'high',
    });
    // Orchestrator has no effort suffix
    expect(resolveAgyModelSlug('gemini-pro-orchestrator', 'high', FALLBACK_AGY_MODELS).slug).toBe(
      'gemini-pro-orchestrator',
    );
  });

  it('parses active slug into family and supported efforts', () => {
    const parsed = parseAgyModelSelection('gemini-helium-high', FALLBACK_AGY_MODELS);
    expect(parsed.familyId).toBe('gemini-helium');
    expect(parsed.shortLabel).toBe('Helium');
    expect(parsed.effort).toBe('high');
    expect(parsed.supportedEfforts).toEqual(['low', 'medium', 'high', 'xhigh']);
  });

  it('preserves unknown future live models without hiding them', () => {
    const extended = [
      ...FALLBACK_AGY_MODELS,
      { id: 'gemini-5-quartz-low', label: 'Gemini Quartz (Low)', tier: 'balanced' as const },
      { id: 'gemini-5-quartz-high', label: 'Gemini Quartz (High)', tier: 'balanced' as const },
    ];
    const families = groupAgyModelsByFamily(extended);
    const quartz = families.find((f) => f.familyId === 'gemini-5-quartz');
    expect(quartz).toBeDefined();
    expect(quartz?.supportedEfforts).toEqual(['low', 'high']);
  });

  it('resolves preferred preset slugs against available models', () => {
    expect(
      resolvePreferredAgyModel(['gemini-helium-medium', 'gemini-4-hydrogen-medium'], 'medium', FALLBACK_AGY_MODELS),
    ).toEqual({ slug: 'gemini-helium-medium', effort: 'medium' });

    const withoutHelium = FALLBACK_AGY_MODELS.filter((m) => !m.id.includes('helium'));
    expect(
      resolvePreferredAgyModel(['gemini-helium-medium', 'gemini-4-hydrogen-medium'], 'medium', withoutHelium),
    ).toEqual({ slug: 'gemini-4-hydrogen-medium', effort: 'medium' });
  });
});

describe('modelCatalog — Gemini Helium, Neon, thinking levels & live discovery', () => {
  it('exposes Gemini Helium and Neon with thinking levels by default', () => {
    expect(DEFAULT_GEMINI_MODELS.map((m) => m.label)).toEqual([
      'Gemini Helium',
      'Gemini Neon',
    ]);
    expect(DEFAULT_GEMINI_THINKING_LEVELS).toEqual(['low', 'medium', 'high', 'max']);
    expect(DEFAULT_GEMINI_MODELS[0].thinkingLevels).toEqual(['low', 'medium', 'high', 'max']);
    expect(DEFAULT_GEMINI_MODELS[1].thinkingLevels).toEqual(['low', 'medium', 'high', 'max']);
  });

  it('migrates legacy Gemini names cleanly while preserving live-discovered IDs', () => {
    expect(normalizeGeminiModelId('Thinking')).toBe('gemini-helium');
    expect(normalizeGeminiModelId('Fast')).toBe('gemini-helium');
    expect(normalizeGeminiModelId('gemini-3-flash')).toBe('gemini-helium');
    expect(normalizeGeminiModelId('gemini-2.5-flash')).toBe('gemini-helium');
    expect(normalizeGeminiModelId('Pro')).toBe('gemini-neon');
    expect(normalizeGeminiModelId('gemini-3-pro')).toBe('gemini-neon');
    expect(normalizeGeminiModelId('gemini-2.5-pro')).toBe('gemini-neon');
    expect(formatGeminiModelLabel('Thinking')).toBe('Gemini Helium');
    expect(formatGeminiShortLabel('gemini-neon')).toBe('Neon');
    expect(
      normalizeGeminiModelId('gemini-3-pro', [
        {
          id: 'gemini-3-pro',
          label: 'Gemini 3 Pro',
          tier: 'flagship',
          switcherMatch: ['3 pro'],
        },
      ]),
    ).toBe('gemini-3-pro');
  });

  it('returns only live-discovered Gemini models when non-empty (no stale defaults)', () => {
    const merged = mergeGeminiModels([
      {
        id: 'helium',
        label: 'Helium',
        subtitle: 'Fast everyday reasoning',
        tier: 'balanced',
        switcherMatch: ['helium'],
        thinkingLevels: ['low', 'medium', 'high'],
      },
      {
        id: 'neon',
        label: 'Neon',
        subtitle: 'Deep reasoning',
        tier: 'flagship',
        switcherMatch: ['neon'],
        thinkingLevels: ['low', 'medium', 'high', 'max'],
      },
    ]);
    expect(merged.map((m) => m.label)).toEqual(['Helium', 'Neon']);
    expect(merged.every((m) => m.liveDetected)).toBe(true);
    expect(merged.some((m) => m.id === 'gemini-helium')).toBe(false);
    expect(getSupportedGeminiThinkingLevels('helium', merged)).toEqual(['low', 'medium', 'high']);
    expect(getSupportedGeminiThinkingLevels('neon', merged)).toEqual(['low', 'medium', 'high', 'max']);
  });

  it('parses live Gemini DOM menus into Helium, Neon, and thinking levels while skipping UI chrome', () => {
    const parsed = parseDiscoveredGeminiDom({
      menuItems: [
        { title: 'Sign in', subtitle: '' },
        { title: 'Get App', subtitle: '' },
        { title: 'Upload files', subtitle: 'Documents, data, code files' },
        { title: 'Chat', subtitle: '' },
        { title: 'Task', subtitle: '' },
        { title: 'Subscriptions', subtitle: '' },
        { title: 'Helium', subtitle: 'Fast & sharp' },
        { title: 'Neon', subtitle: 'Flagship reasoning' },
        { title: 'Minimal', subtitle: '' },
        { title: 'Medium', subtitle: '' },
        { title: 'High', subtitle: '' },
      ],
      thinkingItems: ['Low', 'Max'],
    });
    expect(parsed.models.map((m) => m.label)).toEqual(['Helium', 'Neon']);
    expect(parsed.models[0].tier).toBe('balanced');
    expect(parsed.models[1].tier).toBe('flagship');
    expect(parsed.thinkingLevels).toEqual(['low', 'max', 'minimal', 'medium', 'high']);
    expect(parsed.models[0].thinkingLevels).toEqual(parsed.thinkingLevels);
  });

  it('resolves preferred Gemini model and web switch targets for Helium, Neon, and thinking levels', () => {
    const live = [
      {
        id: 'helium',
        label: 'Helium',
        tier: 'balanced' as const,
        switcherMatch: ['helium'],
        thinkingLevels: ['minimal', 'low', 'medium', 'high'],
      },
      {
        id: 'neon',
        label: 'Neon',
        tier: 'flagship' as const,
        switcherMatch: ['neon'],
        thinkingLevels: ['low', 'medium', 'high', 'max'],
      },
    ];
    expect(resolvePreferredGeminiModel(['gemini-neon', 'neon'], 'high', live)).toEqual({
      modelId: 'neon',
      thinkingLevel: 'high',
    });
    expect(resolvePreferredGeminiModel(['gemini-helium', 'helium'], 'max', live)).toEqual({
      modelId: 'helium',
      thinkingLevel: 'high',
    });
    expect(resolveGeminiWebSwitchTarget('gemini-neon', 'high')[0]).toBe('gemini neon');
    expect(resolveGeminiWebSwitchTarget('gemini-helium', 'low')[0]).toBe('gemini helium');
    expect(resolveGeminiWebSwitchTarget('helium', 'medium', live)).toEqual(['helium']);
    expect(resolveGeminiWebSwitchTarget('gemini-adaptive', 'low')).toEqual(['adaptive', 'المُتكيّف', 'المتكيف']);
    expect(resolveThinkingLevelSwitchTargets('max')).toEqual(['max', 'xhigh', 'extra high', 'high', 'مرتفع', 'أقصى']);
    expect(resolveThinkingLevelSwitchTargets('minimal')).toEqual(['minimal', 'min', 'off', 'low', 'الحد الأدنى', 'منخفض']);
    expect(resolveThinkingLevelSwitchTargets('low')).toEqual(['low', 'minimal', 'fast', 'منخفض']);
    expect(resolveThinkingLevelSwitchTargets('medium')).toEqual(['medium', 'balanced', 'default', 'متوسط']);
    expect(resolveThinkingLevelSwitchTargets('high')).toEqual(['high', 'deep', 'مرتفع', 'عالي']);
  });

  it('parses Arabic <gem-menu> models and thinking levels while skipping Ultra upsell Carbon', () => {
    const parsed = parseDiscoveredGeminiDom({
      menuItems: [
        { title: 'تحميل ملفات', subtitle: '', dataTestId: 'local-images-files-uploader-button' },
        { title: 'المُتكيّف يتكيّف حسب احتياجاتك', subtitle: '', dataTestId: 'bard-mode-option-8c46e95b1a07cecc' },
        { title: 'مساعدة يومية Helium', subtitle: '', dataTestId: 'bard-mode-option-56fdd199312815e2' },
        { title: 'تحليل أعمق Neon', subtitle: '', dataTestId: 'bard-mode-option-e6fa609c3fa255c0' },
        { title: 'برمجة ومهام معقّدة Carbon', subtitle: '', dataTestId: 'bard-mode-option-upsell_MODE_CATEGORY_ULTRA' },
        { title: 'مستوى التفكير', subtitle: '' },
      ],
      thinkingItems: ['منخفض سرعة وكفاءة', 'متوسط عمق معتدل', 'مرتفع دقة عالية'],
    });
    expect(parsed.models.map((m) => m.label)).toEqual(['Adaptive', 'Helium', 'Neon']);
    expect(parsed.models.some((m) => /carbon/i.test(m.label))).toBe(false);
    expect(parsed.thinkingLevels).toEqual(['low', 'medium', 'high']);
    expect(parsed.models[1].thinkingLevels).toEqual(['low', 'medium', 'high']);
  });

  it('routes and buckets Gemini Helium and Neon consistently', () => {
    expect(normalizeGeminiRoleModel('gemini-helium')).toBe('Thinking');
    expect(normalizeGeminiRoleModel('Gemini Neon')).toBe('Pro');
    expect(normalizeGeminiRoleModel('gemini-4-hydrogen')).toBe('Fast');
    expect(normalizeModelBucketKey('gemini-helium')).toBe('Thinking');
    expect(normalizeModelBucketKey('gemini-neon')).toBe('Pro');
    expect(normalizeModelBucketKey('Hydrogen')).toBe('Fast');
  });

  it('keeps executeJavaScript scripts free of unescaped ServiceLogin regex literals', () => {
    for (const rel of [
      'electron/services/geminiEmbeddedService.ts',
      'electron/services/unifiedAuthService.ts',
    ]) {
      const content = fs.readFileSync(path.resolve(process.cwd(), rel), 'utf8');
      expect(content).not.toContain('accounts\\.google\\.com\\/ServiceLogin');
    }
  });
});

describe('WORKFLOW_COMBOS quick-pick presets', () => {
  it('defines 5 presets pairing both Gemini and Antigravity models and efforts', () => {
    expect(WORKFLOW_COMBOS.map((c) => c.id)).toEqual([
      'architect-execute',
      'fast-pair',
      'think-build-review',
      'direct-apply',
      'agy-solo',
    ]);
    const smart = WORKFLOW_COMBOS.find((c) => c.id === 'architect-execute')!;
    expect(smart.defaultGeminiModel).toBe('gemini-helium');
    expect(smart.defaultGeminiEffort).toBe('medium');
    expect(smart.defaultAgyModel).toBe('auto');
    expect(smart.defaultAgyEffort).toBe('medium');

    const fast = WORKFLOW_COMBOS.find((c) => c.id === 'fast-pair')!;
    expect(fast.defaultGeminiModel).toBe('gemini-helium');
    expect(fast.defaultGeminiEffort).toBe('low');
    expect(fast.defaultAgyModel).toBe('gemini-4-hydrogen-low');
    expect(fast.defaultAgyEffort).toBe('low');

    const deep = WORKFLOW_COMBOS.find((c) => c.id === 'think-build-review')!;
    expect(deep.defaultGeminiModel).toBe('gemini-neon');
    expect(deep.defaultGeminiEffort).toBe('high');
    expect(deep.defaultAgyModel).toBe('gemini-4-neon-high');
    expect(deep.defaultAgyEffort).toBe('high');
  });
});

describe('PERMISSION_MODES & legacy migration', () => {
  it('defines all 4 permission modes with expected flags', () => {
    expect(PERMISSION_MODES.map((m) => m.id)).toEqual(['plan', 'ask', 'pilot', 'auto']);
    const byId = Object.fromEntries(PERMISSION_MODES.map((m) => [m.id, m]));
    expect(byId.plan).toMatchObject({ agyMode: 'plan', autoHandoff: false, skipPermissions: false });
    expect(byId.ask).toMatchObject({ agyMode: 'accept-edits', autoHandoff: false, skipPermissions: false });
    expect(byId.pilot).toMatchObject({ agyMode: 'accept-edits', autoHandoff: true, skipPermissions: false });
    expect(byId.auto).toMatchObject({ agyMode: 'auto', autoHandoff: true, skipPermissions: true });
  });

  it('derives permissionMode cleanly from explicit or legacy settings', () => {
    expect(derivePermissionMode({ permissionMode: 'ask', agyMode: 'auto', autoHandoff: true })).toBe('ask');
    expect(derivePermissionMode({ agyMode: 'plan', autoHandoff: true })).toBe('plan');
    expect(derivePermissionMode({ agyMode: 'accept-edits', autoHandoff: false })).toBe('ask');
    expect(derivePermissionMode({ agyMode: 'auto', autoHandoff: true })).toBe('auto');
    expect(derivePermissionMode({ agyMode: 'accept-edits', autoHandoff: true })).toBe('pilot');
    expect(derivePermissionMode({})).toBe('pilot');
  });

  it('parses auto mode and selects the best Builder model for each tier', () => {
    expect(parseAgyModelSelection('auto', FALLBACK_AGY_MODELS)).toEqual({
      familyId: 'auto',
      familyLabel: 'Auto (Think First)',
      shortLabel: 'Auto',
      effort: null,
      supportedEfforts: [],
    });
    expect(selectBestBuilderForTier('fast', FALLBACK_AGY_MODELS).slug).toBe('gemini-4-hydrogen-low');
    expect(selectBestBuilderForTier('balanced', FALLBACK_AGY_MODELS).slug).toBe('gemini-helium-medium');
    expect(selectBestBuilderForTier('deep', FALLBACK_AGY_MODELS).slug).toBe('gemini-4-neon-high');
  });
});
