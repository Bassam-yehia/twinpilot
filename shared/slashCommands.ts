import type { CustomWorkflowCommand } from './types';

export type SlashCommandCategory = 'workflow' | 'session' | 'project' | 'tools' | 'custom';

export interface SlashCommandDef {
  name: string;
  aliases: string[];
  label: string;
  description: string;
  usage: string;
  category: SlashCommandCategory;
  immediate?: boolean;
  requiresWorkspace?: boolean;
  takesArgument?: boolean;
  workflowInstructions?: string;
}

export interface ParsedSlashCommand {
  name: string;
  arg: string;
  def?: SlashCommandDef;
}

export interface ParsedSlashInput {
  commands: ParsedSlashCommand[];
  remainder: string;
}

export interface SlashAutocompleteState {
  token: string;
  start: number;
  end: number;
}

export const BUILTIN_SLASH_COMMANDS: SlashCommandDef[] = [
  {
    name: 'plan',
    aliases: [],
    label: '/plan',
    description: 'Plan first without editing files, with 1-click Approve & Build.',
    usage: '/plan <task>',
    category: 'workflow',
    takesArgument: true,
  },
  {
    name: 'goal',
    aliases: [],
    label: '/goal',
    description: 'Goal-driven loop: plan, build, verify, and iterate until complete.',
    usage: '/goal <objective>',
    category: 'workflow',
    takesArgument: true,
  },
  {
    name: 'compact',
    aliases: [],
    label: '/compact',
    description: 'Summarize this chat into a clean context brief and reset context.',
    usage: '/compact',
    category: 'session',
    immediate: true,
  },
  {
    name: 'new',
    aliases: [],
    label: '/new',
    description: 'Start a fresh standalone chat with no workspace attached.',
    usage: '/new',
    category: 'session',
    immediate: true,
  },
  {
    name: 'project',
    aliases: ['workspace'],
    label: '/project',
    description: 'Connect, create (/project new), or detach (/project detach) a folder.',
    usage: '/project [new | detach]',
    category: 'project',
    immediate: true,
    takesArgument: true,
  },
  {
    name: 'brief',
    aliases: ['rules'],
    label: '/brief',
    description: 'Open Project Brief & Rules for the connected project.',
    usage: '/brief',
    category: 'project',
    immediate: true,
    requiresWorkspace: true,
  },
  {
    name: 'tools',
    aliases: ['capabilities', 'skills', 'mcp'],
    label: '/tools',
    description: "Inspect Antigravity's installed skills, rules, and MCP servers.",
    usage: '/tools',
    category: 'tools',
    immediate: true,
  },
  {
    name: 'review',
    aliases: [],
    label: '/review',
    description: 'Review current git diff and recent changes in this project.',
    usage: '/review [focus]',
    category: 'workflow',
    requiresWorkspace: true,
    takesArgument: true,
  },
];

export function buildAllSlashCommands(
  customWorkflows?: CustomWorkflowCommand[],
): SlashCommandDef[] {
  const result = [...BUILTIN_SLASH_COMMANDS];
  if (!customWorkflows || customWorkflows.length === 0) {
    return result;
  }
  const existingNames = new Set(
    result.flatMap((c) => [c.name.toLowerCase(), ...c.aliases.map((a) => a.toLowerCase())]),
  );
  for (const wf of customWorkflows) {
    const cleanName = wf.name.toLowerCase().replace(/[^a-z0-9_-]/g, '');
    if (!cleanName || existingNames.has(cleanName)) continue;
    existingNames.add(cleanName);
    result.push({
      name: cleanName,
      aliases: [],
      label: `/${cleanName}`,
      description: wf.description || `Run ${wf.source} workflow`,
      usage: `/${cleanName} [notes]`,
      category: 'custom',
      takesArgument: true,
      workflowInstructions: wf.instructions,
    });
  }
  return result;
}

function findCommandDef(rawName: string, defs: SlashCommandDef[]): SlashCommandDef | undefined {
  const target = rawName.toLowerCase();
  return defs.find(
    (c) =>
      c.name.toLowerCase() === target ||
      c.aliases.some((a) => a.toLowerCase() === target),
  );
}

/**
 * Parses leading slash commands (supports chaining such as "/plan /goal build a timer").
 * Only recognizes known commands so paths like "/src/index.ts" stay normal text.
 */
export function parseSlashInput(
  rawText: string,
  defs: SlashCommandDef[] = BUILTIN_SLASH_COMMANDS,
): ParsedSlashInput {
  const text = String(rawText ?? '');
  let cursor = 0;
  const commands: ParsedSlashCommand[] = [];

  while (cursor < text.length) {
    while (cursor < text.length && /\s/.test(text[cursor])) {
      cursor += 1;
    }
    if (text[cursor] !== '/') break;

    const rest = text.slice(cursor);
    const tokenMatch = rest.match(/^\/([a-zA-Z][a-zA-Z0-9_-]*)/);
    if (!tokenMatch) break;

    const rawName = tokenMatch[1];
    const def = findCommandDef(rawName, defs);
    if (!def) break;

    const afterToken = cursor + tokenMatch[0].length;
    if (afterToken < text.length && !/\s/.test(text[afterToken])) {
      // Looks like a path (/plan/foo) rather than a command
      break;
    }

    // For /project or /workspace, accept a single optional sub-arg (new|create|detach|connect)
    let arg = '';
    let nextCursor = afterToken;
    if (def.name === 'project') {
      const argRest = text.slice(afterToken);
      const subMatch = argRest.match(/^[ \t]+(new|create|detach|connect|open)(?=\s|$)/i);
      if (subMatch) {
        arg = subMatch[1].toLowerCase();
        nextCursor = afterToken + subMatch[0].length;
      }
    }

    commands.push({ name: def.name, arg, def });
    cursor = nextCursor;
  }

  return {
    commands,
    remainder: text.slice(cursor).trim(),
  };
}

/**
 * Returns the active `/` autocomplete token if the cursor is inside a leading command slot.
 */
export function getSlashAutocompleteQuery(
  text: string,
  cursorPos: number,
): SlashAutocompleteState | null {
  const safeCursor = Math.max(0, Math.min(cursorPos, text.length));
  const before = text.slice(0, safeCursor);

  // Only trigger at the very start of the message or immediately after another /command token
  const match = before.match(/^((?:\/[a-zA-Z][a-zA-Z0-9_-]*\s+)*)\/([a-zA-Z0-9_-]*)$/);
  if (!match) return null;

  const start = match[1].length;
  return {
    token: match[2].toLowerCase(),
    start,
    end: safeCursor,
  };
}

export function filterSlashCommands(
  query: string,
  defs: SlashCommandDef[] = BUILTIN_SLASH_COMMANDS,
): SlashCommandDef[] {
  const q = String(query ?? '').trim().toLowerCase();
  if (!q) return defs;

  const startsWith: SlashCommandDef[] = [];
  const includes: SlashCommandDef[] = [];

  for (const cmd of defs) {
    const names = [cmd.name.toLowerCase(), ...cmd.aliases.map((a) => a.toLowerCase())];
    if (names.some((n) => n.startsWith(q))) {
      startsWith.push(cmd);
    } else if (
      names.some((n) => n.includes(q)) ||
      cmd.description.toLowerCase().includes(q)
    ) {
      includes.push(cmd);
    }
  }

  return [...startsWith, ...includes];
}
