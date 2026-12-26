import { describe, expect, it } from 'vitest';
import {
  formatAgyEventToWorkStep,
  formatFriendlyModelLabel,
  formatStepDuration,
  summarizeDuration,
} from '../shared/activityFormatter';
import type { AgyStreamEvent } from '../shared/types';

describe('formatFriendlyModelLabel', () => {
  it('maps known internal slugs to calm human names', () => {
    expect(formatFriendlyModelLabel('gemini-4-hydrogen-medium')).toBe('Hydrogen (Fast)');
    expect(formatFriendlyModelLabel('gemini-4-carbon-medium')).toBe('Carbon (Balanced)');
    expect(formatFriendlyModelLabel('gemini-4-neon-high')).toBe('Neon (Deep)');
    expect(formatFriendlyModelLabel('gemini-pro-orchestrator')).toBe('Orchestrator (Carbon)');
  });

  it('uses model list labels or formats unknown slugs cleanly', () => {
    expect(
      formatFriendlyModelLabel('claude-opus-5-5-high', [
        { id: 'claude-opus-5-5-high', label: 'Claude Opus 5.5 (High)', tier: 'balanced' },
      ]),
    ).toBe('Claude Opus 5.5 (High)');
    expect(formatFriendlyModelLabel('gemini-4-zeta-low')).toBe('Zeta Low');
    expect(formatFriendlyModelLabel('')).toBe('Auto');
  });
});

describe('formatAgyEventToWorkStep', () => {
  const base = { id: 'e1', timestamp: 1000 };

  it('formats file reading and editing tool events without raw JSON', () => {
    const readEvt: AgyStreamEvent = {
      ...base,
      kind: 'tool_use',
      toolName: 'read_file',
      toolArgs: JSON.stringify({ Path: 'C:\\repo\\src\\components\\App.tsx' }),
    };
    expect(formatAgyEventToWorkStep(readEvt)?.title).toBe('Reading components/App.tsx');

    const editEvt: AgyStreamEvent = {
      ...base,
      kind: 'tool_use',
      toolName: 'edit_file',
      toolArgs: JSON.stringify({ TargetFile: 'src/store/useStudioStore.tsx' }),
    };
    const editStep = formatAgyEventToWorkStep(editEvt);
    expect(editStep?.phase).toBe('applying');
    expect(editStep?.kind).toBe('edit');
    expect(editStep?.title).toBe('Editing store/useStudioStore.tsx');
  });

  it('formats MCP tool calls, skill reads, and step durations cleanly', () => {
    const mcpStep = formatAgyEventToWorkStep({
      ...base,
      kind: 'tool_use',
      toolName: 'call_mcp_tool',
      toolArgs: JSON.stringify({ ServerName: 'blender', ToolName: 'mesh_model', Arguments: { op: 'bevel' } }),
    });
    expect(mcpStep?.kind).toBe('mcp');
    expect(mcpStep?.title).toBe('MCP · blender / mesh_model');

    const skillStep = formatAgyEventToWorkStep({
      ...base,
      kind: 'tool_use',
      toolName: 'read_file',
      toolArgs: JSON.stringify({ Path: 'C:\\Users\\Bassam\\.gemini\\config\\skills\\authentic-human-design\\SKILL.md' }),
    });
    expect(skillStep?.kind).toBe('skill');
    expect(skillStep?.title).toBe('Loading skill · authentic-human-design');

    expect(formatStepDuration(0.42)).toBe('0.4s');
    expect(formatStepDuration(3.17)).toBe('3.2s');
    expect(formatStepDuration(14.8)).toBe('15s');
    expect(formatStepDuration(75)).toBe('1m 15s');
  });

  it('formats command and search tool events plainly', () => {
    expect(
      formatAgyEventToWorkStep({
        ...base,
        kind: 'tool_use',
        toolName: 'run_command',
        toolArgs: '{"CommandLine":"npm test"}',
      })?.title,
    ).toBe('Running verification check');

    expect(
      formatAgyEventToWorkStep({
        ...base,
        kind: 'tool_use',
        toolName: 'grep_search',
        toolArgs: '{"SearchPath":"C:/proj/src"}',
      })?.title,
    ).toBe('Searching proj/src');
  });

  it('formats thoughts and errors cleanly and skips raw CLI meta/done noise', () => {
    const thought = formatAgyEventToWorkStep({
      ...base,
      kind: 'thought',
      text: 'Check auth flow before updating button.',
    });
    expect(thought?.phase).toBe('thinking');
    expect(thought?.title).toBe('Reasoning through changes');

    const err = formatAgyEventToWorkStep({
      ...base,
      kind: 'error',
      text: 'Permission denied',
    });
    expect(err?.phase).toBe('error');
    expect(err?.status).toBe('error');

    expect(formatAgyEventToWorkStep({ ...base, kind: 'meta', text: 'Running agy' })).toBeNull();
    expect(formatAgyEventToWorkStep({ ...base, kind: 'done', exitCode: 0 })).toBeNull();
    expect(formatAgyEventToWorkStep({ ...base, kind: 'text', text: 'Done!' })).toBeNull();
    expect(formatAgyEventToWorkStep({ ...base, kind: 'tool_result', toolResult: 'ok' })).toBeNull();
  });
});

describe('summarizeDuration', () => {
  it('formats seconds and minutes cleanly', () => {
    expect(summarizeDuration(0, 8400)).toBe('8s');
    expect(summarizeDuration(0, 60000)).toBe('1m');
    expect(summarizeDuration(0, 75000)).toBe('1m 15s');
  });
});
