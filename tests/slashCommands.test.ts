import { describe, expect, it } from 'vitest';
import {
  buildAllSlashCommands,
  filterSlashCommands,
  getSlashAutocompleteQuery,
  parseSlashInput,
} from '../shared/slashCommands';

describe('slashCommands', () => {
  it('parses chained workflow commands cleanly', () => {
    const parsed = parseSlashInput('/plan /goal build a calculator app');
    expect(parsed.commands.map((c) => c.name)).toEqual(['plan', 'goal']);
    expect(parsed.remainder).toBe('build a calculator app');
  });

  it('parses /project sub-arguments and aliases', () => {
    expect(parseSlashInput('/project detach')).toMatchObject({
      commands: [{ name: 'project', arg: 'detach' }],
      remainder: '',
    });
    expect(parseSlashInput('/workspace new')).toMatchObject({
      commands: [{ name: 'project', arg: 'new' }],
      remainder: '',
    });
    expect(parseSlashInput('/skills')).toMatchObject({
      commands: [{ name: 'tools', arg: '' }],
      remainder: '',
    });
  });

  it('ignores normal file paths starting with slash', () => {
    const parsed = parseSlashInput('/src/index.ts fix typo');
    expect(parsed.commands).toEqual([]);
    expect(parsed.remainder).toBe('/src/index.ts fix typo');
  });

  it('supports autocomplete detection for leading and chained tokens', () => {
    expect(getSlashAutocompleteQuery('/', 1)).toEqual({ token: '', start: 0, end: 1 });
    expect(getSlashAutocompleteQuery('/co', 3)).toEqual({ token: 'co', start: 0, end: 3 });
    expect(getSlashAutocompleteQuery('/plan /g', 8)).toEqual({ token: 'g', start: 6, end: 8 });
    expect(getSlashAutocompleteQuery('hello /plan', 11)).toBeNull();
  });

  it('filters commands by name, alias, and description', () => {
    const byName = filterSlashCommands('com');
    expect(byName[0]?.name).toBe('compact');
    const byAlias = filterSlashCommands('mcp');
    expect(byAlias.some((c) => c.name === 'tools')).toBe(true);
  });

  it('merges custom workflows without shadowing built-ins', () => {
    const merged = buildAllSlashCommands([
      {
        name: 'deploy',
        description: 'Deploy production build',
        source: 'workspace',
        filePath: '/tmp/deploy.md',
        instructions: 'Run build then deploy.',
      },
      {
        name: 'plan',
        description: 'Should not override built-in',
        source: 'global',
        filePath: '/tmp/plan.md',
        instructions: 'Ignored',
      },
    ]);
    expect(merged.some((c) => c.name === 'deploy' && c.category === 'custom')).toBe(true);
    expect(merged.filter((c) => c.name === 'plan')).toHaveLength(1);
    expect(merged.find((c) => c.name === 'plan')?.category).toBe('workflow');
  });
});
