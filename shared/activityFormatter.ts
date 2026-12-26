import type { AgyModelInfo, AgyStreamEvent, ChatWorkStep } from './types';

const KNOWN_MODEL_LABELS: Record<string, string> = {
  'gemini-4-hydrogen-low': 'Hydrogen (Light)',
  'gemini-4-hydrogen-medium': 'Hydrogen (Fast)',
  'gemini-4-hydrogen-high': 'Hydrogen (Fast+)',
  'gemini-4-hydrogen-xhigh': 'Hydrogen (Max)',
  'gemini-4-carbon-low': 'Carbon (Light)',
  'gemini-4-carbon-medium': 'Carbon (Balanced)',
  'gemini-4-carbon-high': 'Carbon (Deep)',
  'gemini-4-neon-low': 'Neon (Light)',
  'gemini-4-neon-medium': 'Neon (Balanced)',
  'gemini-4-neon-high': 'Neon (Deep)',
  'gemini-4-neon-xhigh': 'Neon (Max)',
  'gemini-helium-low': 'Helium (Light)',
  'gemini-helium-medium': 'Helium (Balanced)',
  'gemini-helium-high': 'Helium (Deep)',
  'gemini-helium-xhigh': 'Helium (Max)',
  'gemini-pro-orchestrator': 'Orchestrator (Carbon)',
  'gemini-pro-orchestrator-neon': 'Orchestrator (Neon)',
  flash: 'Fast',
  flash_lite: 'Lite',
  pro: 'Pro',
};

export function formatFriendlyModelLabel(
  modelId: string,
  models?: AgyModelInfo[],
): string {
  const raw = String(modelId ?? '').trim();
  if (!raw || raw.toLowerCase() === 'auto') return 'Auto';
  const known = KNOWN_MODEL_LABELS[raw.toLowerCase()];
  if (known) return known;

  const matched = models?.find((m) => m.id === raw);
  if (matched?.label) {
    return matched.label
      .replace(/^Gemini\s+/i, '')
      .replace(/\s*\(alias\)\s*$/i, '')
      .trim();
  }

  return raw
    .replace(/^gemini-[0-9.]+-/i, '')
    .replace(/^gemini-/i, '')
    .replace(/[-_]+/g, ' ')
    .replace(/\b\w/g, (ch) => ch.toUpperCase())
    .trim();
}

function parseArgsObject(rawArgs?: string): Record<string, unknown> | null {
  if (!rawArgs) return null;
  try {
    const parsed = JSON.parse(rawArgs);
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

function fullPathFromArgs(rawArgs?: string): string | null {
  const parsed = parseArgsObject(rawArgs);
  if (parsed) {
    const val =
      parsed.Path ??
      parsed.path ??
      parsed.TargetFile ??
      parsed.file ??
      parsed.filePath ??
      parsed.DirectoryPath ??
      parsed.SearchPath ??
      parsed.AbsolutePath;
    if (typeof val === 'string' && val.trim()) {
      return val.trim().replace(/^['"]|['"]$/g, '');
    }
  }
  if (!rawArgs) return null;
  const m = rawArgs.match(/["']?([A-Za-z]:[\\/][^"'\n]+|[\w./-]+\.[A-Za-z0-9]{1,8})["']?/);
  return m?.[1] ? m[1].trim().replace(/^['"]|['"]$/g, '') : null;
}

function shortPathFromArgs(rawArgs?: string): string | null {
  const full = fullPathFromArgs(rawArgs);
  if (!full) return null;
  const segments = full.split(/[\\/]/).filter(Boolean);
  if (segments.length <= 2) return segments.join('/');
  return segments.slice(-2).join('/');
}

function extractSkillNameFromPath(fullPath?: string | null): string | null {
  if (!fullPath) return null;
  const m = fullPath.match(/[\\/]([^\\/]+)[\\/]SKILL\.md$/i);
  return m?.[1] ?? null;
}

function isKnownMcpTool(name: string): { isMcp: boolean; server?: string; tool?: string } {
  const lower = name.toLowerCase();
  if (lower === 'call_mcp_tool' || lower === 'list_resources' || lower === 'read_resource') {
    return { isMcp: true };
  }
  if (lower.startsWith('mcp_')) {
    const rest = name.slice(4);
    const sep = rest.indexOf('_');
    return sep > 0
      ? { isMcp: true, server: rest.slice(0, sep), tool: rest.slice(sep + 1) }
      : { isMcp: true, tool: rest };
  }
  const knownPrefixes: Array<{ prefix: string; server: string }> = [
    { prefix: 'arduino_', server: 'arduino-ide' },
    { prefix: 'freefall_', server: 'freefall' },
    { prefix: 'blender_', server: 'blender' },
    { prefix: 'pcb_', server: 'proteus' },
    { prefix: 'probe_', server: 'proteus' },
    { prefix: 'figma_', server: 'figma' },
    { prefix: 'weave_', server: 'figma' },
    { prefix: 'mobbin_', server: 'mobbin' },
  ];
  for (const kp of knownPrefixes) {
    if (lower.startsWith(kp.prefix)) {
      return { isMcp: true, server: kp.server, tool: name };
    }
  }
  return { isMcp: false };
}

export function formatAgyEventToWorkStep(
  evt: AgyStreamEvent,
  runIdPrefix?: string,
): ChatWorkStep | null {
  const timestamp = evt.timestamp || Date.now();
  const stableId =
    evt.stepIndex !== undefined
      ? `${runIdPrefix || 'agy'}_step_${evt.stepIndex}`
      : evt.id;

  if (evt.kind === 'thought') {
    const detail = (evt.text ?? '').trim();
    if (!detail) return null;
    return {
      id: evt.stepIndex !== undefined ? `${runIdPrefix || 'agy'}_thought_${evt.stepIndex}` : evt.id,
      phase: 'thinking',
      kind: 'thought',
      title: 'Reasoning through changes',
      detail,
      status: 'running',
      timestamp,
      startedAt: timestamp,
      durationSeconds: evt.durationSeconds,
      meta: evt.thinkingTokens ? `${evt.thinkingTokens} tokens` : undefined,
    };
  }

  if (evt.kind === 'tool_use') {
    const rawName = (evt.toolName ?? '').trim();
    const name = rawName.toLowerCase();
    const parsedArgs = parseArgsObject(evt.toolArgs);
    const fullPath = fullPathFromArgs(evt.toolArgs);
    const target = shortPathFromArgs(evt.toolArgs);

    // MCP Tool calls
    const mcpInfo = isKnownMcpTool(rawName);
    if (mcpInfo.isMcp) {
      const serverName =
        (typeof parsedArgs?.ServerName === 'string' && parsedArgs.ServerName.trim()) ||
        (typeof parsedArgs?.server_name === 'string' && parsedArgs.server_name.trim()) ||
        mcpInfo.server ||
        'MCP';
      const toolName =
        (typeof parsedArgs?.ToolName === 'string' && parsedArgs.ToolName.trim()) ||
        (typeof parsedArgs?.tool_name === 'string' && parsedArgs.tool_name.trim()) ||
        mcpInfo.tool ||
        rawName;
      const argSnippet =
        parsedArgs?.Arguments && typeof parsedArgs.Arguments === 'object'
          ? JSON.stringify(parsedArgs.Arguments, null, 2).slice(0, 1000)
          : evt.toolArgs?.slice(0, 1000) || undefined;
      return {
        id: stableId,
        phase: 'working',
        kind: 'mcp',
        title: `MCP · ${serverName} / ${toolName}`,
        detail: argSnippet,
        meta: serverName,
        status: 'running',
        timestamp,
        startedAt: timestamp,
      };
    }

    // Skill reads (SKILL.md)
    if (/read_file|view_file|read|open_file|get_file/.test(name)) {
      const skillName = extractSkillNameFromPath(fullPath);
      if (skillName) {
        return {
          id: stableId,
          phase: 'context',
          kind: 'skill',
          title: `Loading skill · ${skillName}`,
          detail: fullPath || undefined,
          meta: skillName,
          status: 'running',
          timestamp,
          startedAt: timestamp,
        };
      }
      return {
        id: stableId,
        phase: 'context',
        kind: 'read',
        title: target ? `Reading ${target}` : 'Reading project file',
        detail: fullPath || undefined,
        status: 'running',
        timestamp,
        startedAt: timestamp,
      };
    }

    if (/write_file|write_to_file|edit_file|replace_file|multi_replace|apply_patch|create_file|patch/.test(name)) {
      return {
        id: stableId,
        phase: 'applying',
        kind: 'edit',
        title: target ? `Editing ${target}` : 'Editing project file',
        detail: fullPath || undefined,
        status: 'running',
        timestamp,
        startedAt: timestamp,
      };
    }

    if (/run_command|shell|bash|powershell|exec|terminal/.test(name)) {
      const summaryLabel =
        typeof parsedArgs?.toolSummary === 'string' ? parsedArgs.toolSummary.trim() : '';
      const cmdPreview =
        typeof parsedArgs?.CommandLine === 'string'
          ? parsedArgs.CommandLine.trim().slice(0, 500)
          : undefined;
      return {
        id: stableId,
        phase: 'checking',
        kind: 'command',
        title: summaryLabel ? `Running ${summaryLabel}` : 'Running verification check',
        detail: cmdPreview,
        status: 'running',
        timestamp,
        startedAt: timestamp,
      };
    }

    if (/grep|find|search|list_dir|glob|ls/.test(name)) {
      const query =
        typeof parsedArgs?.Query === 'string'
          ? parsedArgs.Query.trim()
          : typeof parsedArgs?.query === 'string'
            ? parsedArgs.query.trim()
            : '';
      return {
        id: stableId,
        phase: 'context',
        kind: 'search',
        title: query
          ? `Searching "${query.slice(0, 42)}"`
          : target
            ? `Searching ${target}`
            : 'Searching project files',
        detail: fullPath || query || undefined,
        status: 'running',
        timestamp,
        startedAt: timestamp,
      };
    }

    if (/delete|remove/.test(name)) {
      return {
        id: stableId,
        phase: 'applying',
        kind: 'edit',
        title: target ? `Removing ${target}` : 'Removing file',
        detail: fullPath || undefined,
        status: 'running',
        timestamp,
        startedAt: timestamp,
      };
    }

    return {
      id: stableId,
      phase: 'working',
      kind: 'context',
      title: target ? `Working on ${target}` : rawName ? `Using ${rawName}` : 'Working on project',
      detail: evt.toolArgs?.slice(0, 800) || undefined,
      status: 'running',
      timestamp,
      startedAt: timestamp,
    };
  }

  if (evt.kind === 'error') {
    const detail = (evt.text ?? '').trim();
    return {
      id: evt.id,
      phase: 'error',
      kind: 'error',
      title: 'Ran into an issue',
      detail: detail || 'Something interrupted the task.',
      status: 'error',
      timestamp,
      durationSeconds: evt.durationSeconds,
    };
  }

  // tool_result, meta, done, and text are handled separately by the store
  // so raw CLI logs and JSON outputs stay out of the normal-user timeline.
  return null;
}

export function formatStepDuration(seconds?: number): string | null {
  if (typeof seconds !== 'number' || !Number.isFinite(seconds) || seconds <= 0) {
    return null;
  }
  if (seconds < 10) return `${seconds.toFixed(1)}s`;
  if (seconds < 60) return `${Math.round(seconds)}s`;
  const mins = Math.floor(seconds / 60);
  const rem = Math.round(seconds % 60);
  return rem === 0 ? `${mins}m` : `${mins}m ${rem}s`;
}

export function summarizeDuration(startMs: number, endMs?: number): string {
  const secs = Math.max(1, Math.round(((endMs ?? Date.now()) - startMs) / 1000));
  if (secs < 60) return `${secs}s`;
  const mins = Math.floor(secs / 60);
  const rem = secs % 60;
  return rem === 0 ? `${mins}m` : `${mins}m ${rem}s`;
}
