import { describe, expect, it } from 'vitest';
import {
  buildAgyBuilderStreamArgs,
  buildAgyPlannerStreamArgs,
  buildAgyRunArgs,
  normalizeAgyModelId,
  parseAgyLoginStatus,
  parseAgyUsageOutput,
} from '../electron/services/agyService';
import { AgyStreamParser } from '../electron/services/agyStreamParser';
import {
  buildGeminiModelsFromAgy,
  resolveUnifiedPlannerSlug,
} from '../shared/modelCatalog';

describe('agyService v1.6.0 helpers', () => {
  it('parses agy login --status output accurately', () => {
    expect(parseAgyLoginStatus('Signed in as user@example.com (Google OAuth).')).toEqual({
      signedIn: true,
      email: 'user@example.com',
    });
    expect(parseAgyLoginStatus('Not signed in.')).toEqual({
      signedIn: false,
      email: null,
    });
    expect(parseAgyLoginStatus('')).toEqual({
      signedIn: false,
      email: null,
    });
  });

  it('parses agy usage tab-separated output including disabled rows', () => {
    const sample = `Gemini Models\tWeekly Limit Remaining\t54%\t2026-12-30T18:20:42Z
Gemini Models\tFive Hour Limit Remaining\t94%\t2026-12-26T22:10:45Z
Claude and GPT models\tWeekly Limit Remaining\t0%\t2026-12-26T20:33:15Z
Claude and GPT models\tFive Hour Limit Remaining\tdisabled\t`;

    const items = parseAgyUsageOutput(sample);
    expect(items).toEqual([
      {
        group: 'Gemini Models',
        windowLabel: 'Weekly Limit Remaining',
        remainingPct: 54,
        statusText: '54%',
        resetsAt: '2026-12-30T18:20:42Z',
      },
      {
        group: 'Gemini Models',
        windowLabel: 'Five Hour Limit Remaining',
        remainingPct: 94,
        statusText: '94%',
        resetsAt: '2026-12-26T22:10:45Z',
      },
      {
        group: 'Claude and GPT models',
        windowLabel: 'Weekly Limit Remaining',
        remainingPct: 0,
        statusText: '0%',
        resetsAt: '2026-12-26T20:33:15Z',
      },
      {
        group: 'Claude and GPT models',
        windowLabel: 'Five Hour Limit Remaining',
        remainingPct: null,
        statusText: 'disabled',
        resetsAt: null,
      },
    ]);
  });

  it('omits --disable-slash-commands in plan mode so --mode plan stays active', () => {
    const planArgs = buildAgyRunArgs({
      prompt: 'Plan the feature',
      workspaceRoot: '',
      model: 'gemini-helium-medium',
      effort: 'medium',
      mode: 'plan',
    });
    expect(planArgs).toContain('--mode');
    expect(planArgs).toContain('plan');
    expect(planArgs).not.toContain('--disable-slash-commands');
    expect(planArgs[planArgs.indexOf('--print') + 1]).toBe('Plan the feature');

    const editArgs = buildAgyRunArgs({
      prompt: 'Apply the edit',
      workspaceRoot: '',
      model: 'gemini-helium-medium',
      effort: 'medium',
      mode: 'accept-edits',
    });
    expect(editArgs).toContain('--disable-slash-commands');
    expect(editArgs[editArgs.indexOf('--print') + 1]).toBe('Apply the edit');
  });

  it('builds Gemini planner families from agy models and resolves aliases', () => {
    const agyModels = [
      { id: 'gemini-helium-low', label: 'Gemini Helium (Low)', tier: 'balanced' as const },
      { id: 'gemini-helium-high', label: 'Gemini Helium (High)', tier: 'balanced' as const },
      { id: 'gemini-4-neon-high', label: 'Gemini Neon (High)', tier: 'flagship' as const },
      { id: 'claude-sonnet-5-5-medium', label: 'Claude Sonnet 5.5 (Medium)', tier: 'balanced' as const },
    ];
    const gemModels = buildGeminiModelsFromAgy(agyModels);
    expect(gemModels.map((m) => m.id)).toEqual(['gemini-helium', 'gemini-4-neon']);
    expect(resolveUnifiedPlannerSlug('gemini-neon', 'high', agyModels).slug).toBe('gemini-4-neon-high');
    expect(resolveUnifiedPlannerSlug('gemini-helium', 'low', agyModels).slug).toBe('gemini-helium-low');
  });

  it('builds stream-json planner worker args without --print or --disable-slash-commands', () => {
    const args = buildAgyPlannerStreamArgs({
      model: 'gemini-helium-low',
      effort: 'low',
    });
    expect(args).toEqual([
      '--input-format',
      'stream-json',
      '--output-format',
      'stream-json',
      '--mode',
      'plan',
      '--model',
      'gemini-helium-low',
      '--effort',
      'low',
    ]);
    expect(args).not.toContain('--disable-slash-commands');
    expect(args).not.toContain('--print');
    expect(args).not.toContain('--add-dir');
  });

  it('marks isFinalResult on both SUCCESS and ERROR result events', () => {
    const parser = new AgyStreamParser();
    const okEvents = parser.push(
      '{"event":"result","result":{"conversation_id":"c1","status":"SUCCESS","response":"Hello!"}}\n',
    );
    expect(okEvents).toHaveLength(1);
    expect(okEvents[0].kind).toBe('done');
    expect(okEvents[0].isFinalResult).toBe(true);
    expect(okEvents[0].text).toBe('Hello!');

    const errEvents = parser.push(
      '{"event":"result","result":{"conversation_id":"c1","status":"ERROR","error":"Rate limit"}}\n',
    );
    expect(errEvents).toHaveLength(1);
    expect(errEvents[0].kind).toBe('error');
    expect(errEvents[0].isFinalResult).toBe(true);
    expect(errEvents[0].text).toBe('Rate limit');
  });

  it('builds planner and builder stream-json args with conversation resume and auto fallback', () => {
    expect(normalizeAgyModelId('auto')).toBe('gemini-helium-medium');
    expect(
      buildAgyPlannerStreamArgs({
        model: 'gemini-4-hydrogen-low',
        effort: 'low',
        conversationId: 'conv_plan_1',
      }),
    ).toEqual([
      '--input-format',
      'stream-json',
      '--output-format',
      'stream-json',
      '--mode',
      'plan',
      '--model',
      'gemini-4-hydrogen-low',
      '--effort',
      'low',
      '--conversation',
      'conv_plan_1',
    ]);

    const builderArgs = buildAgyBuilderStreamArgs({
      model: 'gemini-helium-medium',
      effort: 'medium',
      mode: 'accept-edits',
      skipPermissions: false,
      conversationId: 'conv_build_1',
    });
    expect(builderArgs).toEqual([
      '--input-format',
      'stream-json',
      '--output-format',
      'stream-json',
      '--mode',
      'accept-edits',
      '--disable-slash-commands',
      '--model',
      'gemini-helium-medium',
      '--effort',
      'medium',
      '--conversation',
      'conv_build_1',
    ]);

    const autoArgs = buildAgyBuilderStreamArgs({
      model: 'auto',
      effort: 'high',
      mode: 'accept-edits',
      skipPermissions: true,
    });
    expect(autoArgs).toContain('--dangerously-skip-permissions');
    expect(autoArgs).toContain('gemini-helium-medium');
  });

  it('parses live tool_info.parameters and DONE tool updates without duplicate tool_use', () => {
    const parser = new AgyStreamParser();
    const active = parser.push(
      JSON.stringify({
        event: 'step_update',
        step_update: {
          conversation_id: 'c9',
          step_index: 4,
          state: 'ACTIVE',
          step_type: 'tool',
          tool_name: 'edit_file',
          tool_info: {
            name: 'edit_file',
            parameters: { Path: 'C:\\proj\\math.js' },
          },
        },
      }) + '\n',
    );
    expect(active).toHaveLength(1);
    expect(active[0].kind).toBe('tool_use');
    expect(active[0].stepIndex).toBe(4);
    expect(active[0].toolArgs).toContain('math.js');

    const done = parser.push(
      JSON.stringify({
        event: 'step_update',
        step_update: {
          conversation_id: 'c9',
          step_index: 4,
          state: 'DONE',
          step_type: 'tool',
          tool_name: 'edit_file',
          duration_seconds: 0.19,
          tool_info: {
            name: 'edit_file',
            parameters: { Path: 'C:\\proj\\math.js' },
          },
        },
      }) + '\n',
    );
    expect(done).toHaveLength(1);
    expect(done[0].kind).toBe('tool_result');
    expect(done[0].stepIndex).toBe(4);
    expect(done[0].durationSeconds).toBe(0.19);

    const stepErr = parser.push(
      JSON.stringify({
        event: 'step_update',
        step_update: {
          conversation_id: 'c9',
          step_index: 5,
          state: 'ERROR',
          step_type: 'tool',
          error: 'Permission denied in pilot mode',
        },
      }) + '\n',
    );
    expect(stepErr).toHaveLength(1);
    expect(stepErr[0].kind).toBe('error');
    expect(stepErr[0].isFinalResult).toBe(false);
    expect(stepErr[0].stepIndex).toBe(5);
  });

  it('forwards deduplicated --add-dir flags to planner and builder stream-json args', () => {
    const plannerArgs = buildAgyPlannerStreamArgs({
      model: 'gemini-helium-low',
      effort: 'low',
      workspaceRoot: 'C:\\ws',
      extraDirs: ['C:\\extA', 'C:\\extA', 'C:\\ws'],
    });
    expect(plannerArgs.filter((a) => a === '--add-dir')).toHaveLength(1);
    expect(plannerArgs).toContain('C:\\extA');

    const builderArgs = buildAgyBuilderStreamArgs({
      model: 'gemini-helium-medium',
      effort: 'medium',
      mode: 'accept-edits',
      workspaceRoot: 'C:\\ws',
      extraDirs: ['C:\\extB', 'C:\\extA'],
    });
    expect(builderArgs.filter((a) => a === '--add-dir')).toHaveLength(2);
    expect(builderArgs.indexOf('C:\\extA')).toBeLessThan(builderArgs.indexOf('C:\\extB'));
  });
});
