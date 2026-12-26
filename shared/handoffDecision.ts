import type { ParsedHandoff } from './types';

export type RoutingTier = 'fast' | 'balanced' | 'deep';

export interface RoutingDecision {
  action: 'direct' | 'build';
  tier: RoutingTier;
  reason: string;
  explicit: boolean;
}

const GREETING_RE =
  /^(?:hi|hello|hey|yo|sup|hola|salam|good\s+(?:morning|afternoon|evening)|thanks?|thank\s+you|ok|okay|cool|great|nice|got\s+it|ping|test|how\s+are\s+you)[!?. ]*$/i;

const FAST_META_CHAT_RE =
  /^(?:who\s+are\s+you|what\s+(?:can\s+you\s+do|are\s+you)|help|are\s+you\s+(?:there|ready|working))[!?. ]*$/i;

const TOOL_DOMAIN_MENTION_RE =
  /\b(?:mcp|skills?|rules?|plugins?|blender|godot|proteus|arduino|figma|mobbin|freefall|workflows?)\b/i;

const ANTIGRAVITY_CAPABILITY_INTENT_RE =
  /\b(?:mcp|skills?|rules?|plugins?|tools?|capabilities|installed|available|use|run|call|execute|connect|list|show|inspect|workflow|command)\b/i;

const STANDALONE_CODE_INTENT_RE =
  /\b(?:build|create|make|write|edit|modify|refactor|implement|fix|debug|patch|install|run|test|verify|project|folder|workspace|repo|file|html|css|js|ts|tsx|py|gd|dart|sql|json)\b/i;

const NO_EDIT_REPLY_RE =
  /no files (?:were|are|need to be) (?:created|updated|modified|changed)|no changes (?:were|are) (?:made|needed|required)|no code changes|nothing to (?:change|edit|modify)/i;

const ACTION_INTENT_RE =
  /\b(?:fix|build|create|add|update|edit|modify|refactor|implement|write|remove|delete|rename|move|install|run|test|verify|debug|patch|change|wire|replace|migrate|deploy|start|stop|generate)\b/i;

const DEEP_TASK_RE =
  /\b(?:architect|architecture|refactor|redesign|migrate|overhaul|rewrite|security|audit|performance|optimiz\w*|multi-?file|end-to-end|complex|root\s+cause|race\s+condition|deadlock|memory\s+leak)\b/i;

const FAST_TASK_RE =
  /\b(?:typo|rename|comment|jsdoc|color|label|text|copy|padding|margin|spacing|tweak|minor|small|quick|tiny|one-line|single)\b/i;

const QUESTION_ONLY_START_RE =
  /^(?:what|why|how|where|when|who|which|can you explain|could you explain|explain|describe|summarize|tell me|show me|list)\b/i;

const ROUTE_DIRECTIVE_RE = /<!--\s*twinpilot:route\b([^>]*)-->/gi;
const ASK_AGY_DIRECTIVE_RE = /<!--\s*twinpilot:ask_agy\b([^>]*)-->/gi;
const PARTIAL_TRAILING_COMMENT_RE = /<!--(?:[^>]*)?$/;
const THINKING_OPEN_RE = /<thinking>/i;
const THINKING_CLOSE_RE = /<\/thinking>/i;

export interface AskAgyDirective {
  skills: string[];
  mcp: string[];
  rules: boolean;
}

export interface ThinkingStreamSplit {
  thought: string;
  answer: string;
  isInsideThinking: boolean;
}

export function isTrivialGreeting(userTask: string): boolean {
  const trimmed = String(userTask ?? '').trim();
  if (!trimmed) return true;
  return GREETING_RE.test(trimmed);
}

/**
 * Identifies short greetings, acknowledgments, and casual meta-questions that
 * should bypass workspace scanning/git checks and answer immediately via the
 * warm Planner worker.
 */
export function isFastConversationalPrompt(userTask: string): boolean {
  const trimmed = String(userTask ?? '').trim();
  if (!trimmed) return true;
  if (trimmed.length > 80) return false;
  if (trimmed.includes('```') || trimmed.includes('/') || trimmed.includes('\\')) return false;
  if (/\.[a-z0-9]{1,8}\b/i.test(trimmed)) return false;
  if (ACTION_INTENT_RE.test(trimmed)) return false;
  return GREETING_RE.test(trimmed) || FAST_META_CHAT_RE.test(trimmed);
}

/**
 * Identifies general standalone questions that do not need workspace scans,
 * Antigravity skill/MCP manifests, or build-plan formatting rules.
 */
export function isLeanStandalonePrompt(userTask: string): boolean {
  const trimmed = String(userTask ?? '').trim();
  if (!trimmed) return true;
  if (trimmed.includes('```') || trimmed.includes('\\')) return false;
  if (/\.[a-z0-9]{1,8}\b/i.test(trimmed)) return false;
  if (mentionsAntigravityCapabilities(trimmed)) return false;
  if (QUESTION_ONLY_START_RE.test(trimmed) && !/\b(?:create|write|edit|modify|refactor|implement|patch|install|run|test|verify|repo|folder|workspace)\b/i.test(trimmed)) {
    return true;
  }
  if (STANDALONE_CODE_INTENT_RE.test(trimmed)) return false;
  return true;
}

export function mentionsAntigravityCapabilities(userTask: string): boolean {
  const text = String(userTask ?? '');
  if (TOOL_DOMAIN_MENTION_RE.test(text)) return true;
  return /\bantigravity\b/i.test(text) && ANTIGRAVITY_CAPABILITY_INTENT_RE.test(text);
}

/**
 * Extracts an explicit `<!-- twinpilot:route action=direct|build tier=fast|balanced|deep reason=... -->`
 * directive emitted by the Planner.
 */
export function parseRoutingDirective(markdown: string): RoutingDecision | null {
  const raw = String(markdown ?? '');
  if (!raw) return null;

  let lastMatch: RegExpExecArray | null = null;
  ROUTE_DIRECTIVE_RE.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = ROUTE_DIRECTIVE_RE.exec(raw)) !== null) {
    lastMatch = m;
  }
  if (!lastMatch) return null;

  const body = (lastMatch[1] ?? '').trim();
  const actionMatch = body.match(/\baction\s*=\s*(direct|build)\b/i);
  if (!actionMatch) return null;

  const tierMatch = body.match(/\btier\s*=\s*(fast|balanced|deep)\b/i);
  const reasonMatch = body.match(/\breason\s*=\s*([^\n]+?)\s*$/i);

  const action = actionMatch[1].toLowerCase() === 'build' ? 'build' : 'direct';
  const tierRaw = (tierMatch?.[1] ?? 'balanced').toLowerCase();
  const tier: RoutingTier =
    tierRaw === 'fast' ? 'fast' : tierRaw === 'deep' ? 'deep' : 'balanced';
  const reason = (reasonMatch?.[1] ?? '')
    .replace(/^["']|["']$/g, '')
    .trim()
    .slice(0, 120);

  return {
    action,
    tier,
    reason: reason || (action === 'direct' ? 'Direct answer' : `Build (${tier})`),
    explicit: true,
  };
}

/**
 * Strips any hidden `twinpilot:route` or `twinpilot:ask_agy` comment directive from Planner output.
 * When `isStreaming` is true, also trims an incomplete trailing `<!--` fragment
 * so partial tags never flicker during live streaming.
 */
export function stripRoutingDirective(markdown: string, isStreaming = false): string {
  let cleaned = String(markdown ?? '')
    .replace(ROUTE_DIRECTIVE_RE, '')
    .replace(ASK_AGY_DIRECTIVE_RE, '');
  if (isStreaming) {
    const tailMatch = cleaned.match(PARTIAL_TRAILING_COMMENT_RE);
    if (tailMatch) {
      const tail = tailMatch[0].toLowerCase();
      if (
        tail.length <= 4 ||
        tail.includes('twinpilot') ||
        '<!-- twinpilot:route'.startsWith(tail) ||
        '<!-- twinpilot:ask_agy'.startsWith(tail)
      ) {
        cleaned = cleaned.slice(0, tailMatch.index);
      }
    }
  }
  return cleaned.replace(/\n{3,}/g, '\n\n').trimEnd();
}

/**
 * Extracts a hidden `<!-- twinpilot:ask_agy skills=a,b mcp=blender rules=global -->`
 * directive emitted by Gemini Planner when it wants exact Antigravity capability details.
 */
export function parseAskAgyDirective(markdown: string): AskAgyDirective | null {
  const raw = String(markdown ?? '');
  if (!raw) return null;

  ASK_AGY_DIRECTIVE_RE.lastIndex = 0;
  let lastMatch: RegExpExecArray | null = null;
  let m: RegExpExecArray | null;
  while ((m = ASK_AGY_DIRECTIVE_RE.exec(raw)) !== null) {
    lastMatch = m;
  }
  if (!lastMatch) return null;

  const body = (lastMatch[1] ?? '').trim();
  const splitList = (val?: string) =>
    (val ?? '')
      .replace(/^["']|["']$/g, '')
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean)
      .slice(0, 6);

  const skillsMatch = body.match(/\bskills?\s*=\s*([^\s>]+)/i);
  const mcpMatch = body.match(/\bmcp\s*=\s*([^\s>]+)/i);
  const rulesMatch = body.match(/\brules?\s*=\s*([^\s>]+)/i);

  const skills = splitList(skillsMatch?.[1]);
  const mcp = splitList(mcpMatch?.[1]).filter((s) => s.toLowerCase() !== 'twinpilot-gemini');
  const rulesVal = (rulesMatch?.[1] ?? '').toLowerCase();
  const rules = rulesVal === 'global' || rulesVal === 'true' || rulesVal === 'yes' || rulesVal === 'all';

  if (skills.length === 0 && mcp.length === 0 && !rules) return null;
  return { skills, mcp, rules };
}

export function stripAskAgyDirective(markdown: string, isStreaming = false): string {
  return stripRoutingDirective(markdown, isStreaming);
}

/**
 * Splits a live or completed Planner response into `<thinking>...</thinking>` prose
 * and clean visible answer markdown without flashing partial tags while streaming.
 */
export function splitThinkingStream(
  rawText: string,
  isStreaming = false,
): ThinkingStreamSplit {
  const raw = String(rawText ?? '');
  if (!raw) {
    return { thought: '', answer: '', isInsideThinking: false };
  }

  const openMatch = raw.match(THINKING_OPEN_RE);
  if (!openMatch || openMatch.index === undefined) {
    // Suppress partial trailing "<thi..." while streaming so raw tags don't flicker
    if (isStreaming) {
      const partialOpen = raw.match(/<(?:t(?:h(?:i(?:n(?:k(?:i(?:n(?:g)?)?)?)?)?)?)?)?$/i);
      if (partialOpen && partialOpen.index !== undefined && partialOpen[0].length >= 2) {
        return {
          thought: '',
          answer: raw.slice(0, partialOpen.index).trimEnd(),
          isInsideThinking: false,
        };
      }
    }
    return { thought: '', answer: raw, isInsideThinking: false };
  }

  const beforeOpen = raw.slice(0, openMatch.index);
  const afterOpen = raw.slice(openMatch.index + openMatch[0].length);
  const closeMatch = afterOpen.match(THINKING_CLOSE_RE);

  if (!closeMatch || closeMatch.index === undefined) {
    let thought = afterOpen;
    if (isStreaming) {
      const partialClose = thought.match(/<\/(?:t(?:h(?:i(?:n(?:k(?:i(?:n(?:g)?)?)?)?)?)?)?)?$/i);
      if (partialClose && partialClose.index !== undefined && partialClose[0].length >= 2) {
        thought = thought.slice(0, partialClose.index);
      }
    }
    return {
      thought: thought.trim(),
      answer: beforeOpen.trimEnd(),
      isInsideThinking: true,
    };
  }

  const thought = afterOpen.slice(0, closeMatch.index).trim();
  const afterClose = afterOpen.slice(closeMatch.index + closeMatch[0].length);
  const answer = `${beforeOpen}${afterClose}`.replace(/^\s+/, '');
  return {
    thought,
    answer,
    isInsideThinking: false,
  };
}

/**
 * Decides whether a completed Gemini Planner reply should automatically hand off
 * to the Antigravity Builder process.
 */
export function shouldAutoHandoffToBuilder(
  userTask: string,
  parsed: ParsedHandoff,
): boolean {
  if (parsed.fileBlocks.length > 0 || parsed.shellCommands.length > 0) {
    return true;
  }

  if (NO_EDIT_REPLY_RE.test(parsed.rawMarkdown)) {
    return false;
  }

  const trimmedTask = String(userTask ?? '').trim();
  if (isTrivialGreeting(trimmedTask)) {
    return false;
  }

  if (parsed.steps.length === 0) {
    return false;
  }

  if (ACTION_INTENT_RE.test(trimmedTask)) {
    return true;
  }

  if (QUESTION_ONLY_START_RE.test(trimmedTask)) {
    return false;
  }

  return true;
}

function inferTierFromTask(userTask: string, parsed: ParsedHandoff): RoutingTier {
  const fileCount = parsed.fileBlocks.length;
  if (fileCount >= 4 || DEEP_TASK_RE.test(userTask)) {
    return 'deep';
  }
  if (fileCount <= 1 && parsed.steps.length <= 3 && FAST_TASK_RE.test(userTask)) {
    return 'fast';
  }
  if (fileCount === 1 && userTask.trim().length <= 120 && !DEEP_TASK_RE.test(userTask)) {
    return 'fast';
  }
  return 'balanced';
}

/**
 * Resolves the Think-First routing decision: explicit Planner directive first,
 * falling back safely to deterministic task/output heuristics.
 */
export function resolveTurnRoute(
  userTask: string,
  parsed: ParsedHandoff,
): RoutingDecision {
  const directive = parseRoutingDirective(parsed.rawMarkdown);
  const hasConcreteArtifacts = parsed.fileBlocks.length > 0 || parsed.shellCommands.length > 0;

  if (directive) {
    if (directive.action === 'direct' && !hasConcreteArtifacts) {
      return directive;
    }
    return {
      action: 'build',
      tier: directive.tier,
      reason: directive.reason,
      explicit: true,
    };
  }

  const shouldBuild = shouldAutoHandoffToBuilder(userTask, parsed);
  if (!shouldBuild) {
    return {
      action: 'direct',
      tier: 'fast',
      reason: 'Direct answer',
      explicit: false,
    };
  }

  const tier = inferTierFromTask(userTask, parsed);
  return {
    action: 'build',
    tier,
    reason: `Auto-selected (${tier})`,
    explicit: false,
  };
}
