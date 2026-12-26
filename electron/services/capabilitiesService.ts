import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type {
  AntigravityCapabilitiesSnapshot,
  CapabilitiesInspectQuery,
  CapabilitiesInspectResult,
  CustomWorkflowCommand,
  DiscoveredMcpServer,
  DiscoveredPlugin,
  DiscoveredRule,
  DiscoveredSkill,
} from '../../shared/types';

const CACHE_TTL_MS = 60_000;
const MAX_SKILL_HEADER_BYTES = 2048;
const MAX_INSPECT_BYTES = 12_000;
const MAX_MCP_SCHEMA_PER_TOOL = 900;

interface CacheEntry {
  key: string;
  at: number;
  snapshot: AntigravityCapabilitiesSnapshot;
}

let cached: CacheEntry | null = null;

function defaultGeminiHome(): string {
  return path.join(os.homedir(), '.gemini');
}

function safeReadText(filePath: string, maxBytes?: number): string | null {
  try {
    if (!fs.existsSync(filePath)) return null;
    if (maxBytes && maxBytes > 0) {
      const fd = fs.openSync(filePath, 'r');
      try {
        const buf = Buffer.alloc(maxBytes);
        const read = fs.readSync(fd, buf, 0, maxBytes, 0);
        return buf.subarray(0, read).toString('utf8').replace(/^\uFEFF/, '');
      } finally {
        fs.closeSync(fd);
      }
    }
    return fs.readFileSync(filePath, 'utf8').replace(/^\uFEFF/, '');
  } catch {
    return null;
  }
}

function safeReadJson(filePath: string): Record<string, unknown> | null {
  const raw = safeReadText(filePath);
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

function parseFrontmatter(content: string): { name?: string; description?: string } {
  const m = content.match(/^---\r?\n([\s\S]*?)\r?\n---/);
  if (!m) return {};
  const fm = m[1];
  let name: string | undefined;
  let description: string | undefined;

  const lines = fm.split(/\r?\n/);
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    const nameMatch = line.match(/^name:\s*(.+)$/);
    if (nameMatch) {
      name = nameMatch[1].trim().replace(/^['"]|['"]$/g, '');
      continue;
    }
    const descMatch = line.match(/^description:\s*(.*)$/);
    if (descMatch) {
      const rest = descMatch[1].trim();
      if (rest === '>' || rest === '|-' || rest === '|' || rest === '>-') {
        const parts: string[] = [];
        for (let j = i + 1; j < lines.length; j += 1) {
          if (/^\s+/.test(lines[j])) {
            parts.push(lines[j].trim());
            i = j;
          } else {
            break;
          }
        }
        description = parts.join(' ').replace(/\s+/g, ' ').trim();
      } else {
        description = rest.replace(/^['"]|['"]$/g, '');
      }
    }
  }

  return { name, description };
}

function oneLine(text: string, maxLen = 140): string {
  const collapsed = String(text ?? '').replace(/\s+/g, ' ').trim();
  if (collapsed.length <= maxLen) return collapsed;
  return `${collapsed.slice(0, Math.max(1, maxLen - 1)).trimEnd()}…`;
}

function extractHeadingsAndExcerpt(content: string): { title: string; headings: string[]; excerpt: string } {
  const lines = content.split(/\r?\n/);
  const headings: string[] = [];
  let title = '';
  for (const line of lines) {
    const h = line.match(/^(#{1,3})\s+(.+)$/);
    if (h) {
      const txt = h[2].trim();
      if (!title && h[1] === '#') title = txt;
      headings.push(txt);
    }
  }
  const excerpt = oneLine(
    lines
      .filter((l) => l.trim().length > 0 && !l.trim().startsWith('---'))
      .slice(0, 8)
      .join(' '),
    280,
  );
  return {
    title: title || headings[0] || 'Rules',
    headings: headings.slice(0, 12),
    excerpt,
  };
}

function scanMcpToolSchemas(mcpCacheRoot: string): Map<string, string[]> {
  const map = new Map<string, string[]>();
  if (!fs.existsSync(mcpCacheRoot)) return map;
  let dirs: fs.Dirent[];
  try {
    dirs = fs.readdirSync(mcpCacheRoot, { withFileTypes: true });
  } catch {
    return map;
  }
  for (const d of dirs) {
    if (!d.isDirectory()) continue;
    const serverDir = path.join(mcpCacheRoot, d.name);
    let entries: string[];
    try {
      entries = fs.readdirSync(serverDir);
    } catch {
      continue;
    }
    const tools = entries
      .filter((f) => f.endsWith('.json') && f !== 'package.json')
      .map((f) => f.slice(0, -5))
      .sort((a, b) => a.localeCompare(b));
    if (tools.length > 0) {
      map.set(d.name, tools);
    }
  }
  return map;
}

function findMatchingTools(serverName: string, pluginName: string | undefined, schemaMap: Map<string, string[]>): string[] {
  const exact = schemaMap.get(serverName);
  if (exact) return exact;
  if (pluginName) {
    const combined = schemaMap.get(`${pluginName}_${serverName}`);
    if (combined) return combined;
    for (const [k, v] of schemaMap.entries()) {
      if (k.toLowerCase() === `${pluginName}_${pluginName}`.toLowerCase() || k.toLowerCase().startsWith(`${pluginName.toLowerCase()}_`)) {
        return v;
      }
    }
  }
  const lower = serverName.toLowerCase();
  for (const [k, v] of schemaMap.entries()) {
    if (k.toLowerCase() === lower || k.toLowerCase().includes(lower)) {
      return v;
    }
  }
  return [];
}

function scanSkillDirectory(
  rootDir: string,
  source: DiscoveredSkill['source'],
  pluginName?: string,
  out: DiscoveredSkill[] = [],
  seenIds: Set<string> = new Set(),
): DiscoveredSkill[] {
  if (!rootDir || !fs.existsSync(rootDir)) return out;
  let entries: fs.Dirent[];
  try {
    entries = fs.readdirSync(rootDir, { withFileTypes: true });
  } catch {
    return out;
  }
  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    const skillPath = path.join(rootDir, entry.name, 'SKILL.md');
    if (!fs.existsSync(skillPath)) continue;
    const header = safeReadText(skillPath, MAX_SKILL_HEADER_BYTES) ?? '';
    const fm = parseFrontmatter(header);
    const name = fm.name || entry.name;
    const id = name.toLowerCase();
    if (seenIds.has(id)) continue;
    seenIds.add(id);
    out.push({
      id,
      name,
      description: oneLine(fm.description || 'Skill instructions', 180),
      source,
      pluginName,
      skillPath,
    });
  }
  return out;
}

function scanWorkflowDirectory(
  dirPath: string,
  source: CustomWorkflowCommand['source'],
  out: CustomWorkflowCommand[] = [],
): CustomWorkflowCommand[] {
  if (!dirPath || !fs.existsSync(dirPath)) return out;
  let entries: fs.Dirent[];
  try {
    entries = fs.readdirSync(dirPath, { withFileTypes: true });
  } catch {
    return out;
  }
  for (const entry of entries) {
    if (!entry.isFile() || !entry.name.toLowerCase().endsWith('.md')) continue;
    const filePath = path.join(dirPath, entry.name);
    const raw = safeReadText(filePath, 6000);
    if (!raw) continue;
    const fm = parseFrontmatter(raw);
    const base = entry.name.slice(0, -3).toLowerCase().replace(/[^a-z0-9_-]/g, '');
    if (!base) continue;
    const body = raw.replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n?/, '').trim();
    const firstLine = body.split(/\r?\n/).find((l) => l.trim().length > 0) ?? '';
    out.push({
      name: fm.name ? fm.name.toLowerCase().replace(/[^a-z0-9_-]/g, '') || base : base,
      description: oneLine(fm.description || firstLine.replace(/^#+\s*/, '') || 'Custom workflow', 120),
      source,
      filePath,
      instructions: body.slice(0, 4000),
    });
  }
  return out;
}

export function scanAntigravityCapabilities(opts?: {
  geminiHome?: string;
  workspaceRoot?: string | null;
  forceRefresh?: boolean;
}): AntigravityCapabilitiesSnapshot {
  const geminiHome = opts?.geminiHome ?? defaultGeminiHome();
  const wsRoot = opts?.workspaceRoot?.trim() ? path.resolve(opts.workspaceRoot) : null;
  const cacheKey = `${geminiHome.toLowerCase()}::${(wsRoot ?? '').toLowerCase()}`;

  if (
    !opts?.forceRefresh &&
    cached &&
    cached.key === cacheKey &&
    Date.now() - cached.at < CACHE_TTL_MS
  ) {
    return cached.snapshot;
  }

  const configDir = path.join(geminiHome, 'config');
  const mcpCacheDir = path.join(geminiHome, 'antigravity', 'mcp');
  const schemaMap = scanMcpToolSchemas(mcpCacheDir);

  // 1. Discover MCP Servers from global mcp_config.json
  const mcpServers: DiscoveredMcpServer[] = [];
  const seenMcp = new Set<string>();
  const globalMcpCfg = safeReadJson(path.join(configDir, 'mcp_config.json'));
  const globalMap =
    globalMcpCfg?.mcpServers && typeof globalMcpCfg.mcpServers === 'object'
      ? (globalMcpCfg.mcpServers as Record<string, Record<string, unknown>>)
      : {};
  for (const [name, cfg] of Object.entries(globalMap)) {
    const tools = findMatchingTools(name, undefined, schemaMap);
    const cmd = typeof cfg?.command === 'string' ? path.basename(cfg.command) : '';
    const argsStr = Array.isArray(cfg?.args)
      ? cfg.args
          .slice(0, 2)
          .map((a) => (typeof a === 'string' ? path.basename(a) : ''))
          .filter(Boolean)
          .join(' ')
      : '';
    const url = typeof cfg?.url === 'string' ? cfg.url : '';
    mcpServers.push({
      name,
      type: url ? 'http' : 'stdio',
      enabled: cfg?.disabled !== true,
      source: 'global',
      commandSummary: url || [cmd, argsStr].filter(Boolean).join(' ') || undefined,
      tools,
      toolCount: tools.length,
    });
    seenMcp.add(name.toLowerCase());
  }

  // 2. Discover Plugins + plugin MCP servers + plugin skills
  const plugins: DiscoveredPlugin[] = [];
  const pluginSkills: Array<{ dir: string; pluginName: string }> = [];
  const pluginsDir = path.join(configDir, 'plugins');
  if (fs.existsSync(pluginsDir)) {
    let entries: fs.Dirent[] = [];
    try {
      entries = fs.readdirSync(pluginsDir, { withFileTypes: true });
    } catch {
      entries = [];
    }
    for (const d of entries) {
      if (!d.isDirectory()) continue;
      const pDir = path.join(pluginsDir, d.name);
      const pluginJson = safeReadJson(path.join(pDir, 'plugin.json'));
      const skillsDir = path.join(pDir, 'skills');
      let skillCount = 0;
      if (fs.existsSync(skillsDir)) {
        try {
          skillCount = fs
            .readdirSync(skillsDir, { withFileTypes: true })
            .filter((e) => e.isDirectory() && fs.existsSync(path.join(skillsDir, e.name, 'SKILL.md')))
            .length;
        } catch {
          skillCount = 0;
        }
        if (skillCount > 0) {
          pluginSkills.push({ dir: skillsDir, pluginName: d.name });
        }
      }

      let mcpCount = 0;
      for (const cfgFile of ['mcp_config.json', 'mcp.json']) {
        const pMcp = safeReadJson(path.join(pDir, cfgFile));
        const serversObj =
          pMcp?.mcpServers && typeof pMcp.mcpServers === 'object'
            ? (pMcp.mcpServers as Record<string, Record<string, unknown>>)
            : null;
        if (!serversObj) continue;
        for (const [sName, sCfg] of Object.entries(serversObj)) {
          const displayKey = sName.toLowerCase() === d.name.toLowerCase() ? `${d.name}_${sName}` : sName;
          if (seenMcp.has(displayKey.toLowerCase()) || seenMcp.has(sName.toLowerCase())) continue;
          const tools = findMatchingTools(sName, d.name, schemaMap);
          mcpServers.push({
            name: schemaMap.has(`${d.name}_${sName}`) ? `${d.name}_${sName}` : sName,
            type: 'plugin',
            enabled: sCfg?.disabled !== true,
            source: 'plugin',
            pluginName: d.name,
            commandSummary: typeof sCfg?.url === 'string' ? sCfg.url : `plugin:${d.name}`,
            tools,
            toolCount: tools.length,
          });
          seenMcp.add(displayKey.toLowerCase());
          seenMcp.add(sName.toLowerCase());
          mcpCount += 1;
        }
      }

      // If a plugin has cached MCP tools under <plugin>_* not listed in its mcp_config.json
      if (mcpCount === 0) {
        for (const [k, tools] of schemaMap.entries()) {
          if (k.toLowerCase().startsWith(`${d.name.toLowerCase()}_`) && !seenMcp.has(k.toLowerCase())) {
            mcpServers.push({
              name: k,
              type: 'plugin',
              enabled: true,
              source: 'plugin',
              pluginName: d.name,
              commandSummary: `plugin:${d.name}`,
              tools,
              toolCount: tools.length,
            });
            seenMcp.add(k.toLowerCase());
            mcpCount += 1;
          }
        }
      }

      plugins.push({
        name: typeof pluginJson?.name === 'string' ? pluginJson.name : d.name,
        version: typeof pluginJson?.version === 'string' ? pluginJson.version : undefined,
        enabled: true,
        skillCount,
        mcpCount,
        path: pDir,
      });
    }
  }

  mcpServers.sort((a, b) => a.name.localeCompare(b.name));
  plugins.sort((a, b) => a.name.localeCompare(b.name));

  // 3. Discover Skills from workspace, skills.json, default roots, and plugins
  const skills: DiscoveredSkill[] = [];
  const seenSkills = new Set<string>();

  if (wsRoot) {
    scanSkillDirectory(path.join(wsRoot, '.agents', 'skills'), 'workspace', undefined, skills, seenSkills);
    scanSkillDirectory(path.join(wsRoot, '.gemini', 'skills'), 'workspace', undefined, skills, seenSkills);
  }

  const skillsJson = safeReadJson(path.join(configDir, 'skills.json'));
  const configuredEntries = Array.isArray(skillsJson?.entries)
    ? (skillsJson!.entries as Array<{ path?: string }>)
        .map((e) => (typeof e?.path === 'string' ? e.path : ''))
        .filter(Boolean)
    : [];

  const candidateSkillRoots =
    configuredEntries.length > 0
      ? configuredEntries
      : [
          path.join(configDir, 'skills'),
          path.join(geminiHome, 'antigravity', 'builtin', 'skills'),
        ];

  for (const root of candidateSkillRoots) {
    const isBuiltin = root.toLowerCase().includes(`${path.sep}builtin${path.sep}`);
    scanSkillDirectory(root, isBuiltin ? 'builtin' : 'user', undefined, skills, seenSkills);
  }

  for (const ps of pluginSkills) {
    scanSkillDirectory(ps.dir, 'plugin', ps.pluginName, skills, seenSkills);
  }

  skills.sort((a, b) => a.name.localeCompare(b.name));

  // 4. Discover Rules (global AGENTS.md/GEMINI.md + workspace AGENTS.md/GEMINI.md/DESIGN.md)
  const rules: DiscoveredRule[] = [];
  const ruleCandidates: Array<{ filePath: string; source: DiscoveredRule['source']; fallbackTitle: string }> = [
    { filePath: path.join(configDir, 'AGENTS.md'), source: 'global', fallbackTitle: 'Global Engineering Standards (AGENTS.md)' },
    { filePath: path.join(configDir, 'GEMINI.md'), source: 'global', fallbackTitle: 'Global Project Standards (GEMINI.md)' },
  ];
  if (wsRoot) {
    ruleCandidates.push(
      { filePath: path.join(wsRoot, 'AGENTS.md'), source: 'workspace', fallbackTitle: 'Workspace AGENTS.md' },
      { filePath: path.join(wsRoot, 'GEMINI.md'), source: 'workspace', fallbackTitle: 'Workspace GEMINI.md' },
      { filePath: path.join(wsRoot, 'DESIGN.md'), source: 'workspace', fallbackTitle: 'Workspace DESIGN.md' },
    );
  }
  for (const rc of ruleCandidates) {
    const raw = safeReadText(rc.filePath, 16_000);
    if (!raw || !raw.trim()) continue;
    const parsed = extractHeadingsAndExcerpt(raw);
    rules.push({
      id: `${rc.source}:${path.basename(rc.filePath).toLowerCase()}`,
      title: parsed.title || rc.fallbackTitle,
      source: rc.source,
      filePath: rc.filePath,
      headings: parsed.headings,
      excerpt: parsed.excerpt,
      charCount: raw.length,
    });
  }

  // 5. Discover custom markdown workflows
  const customWorkflows: CustomWorkflowCommand[] = [];
  scanWorkflowDirectory(path.join(configDir, 'workflows'), 'global', customWorkflows);
  if (wsRoot) {
    scanWorkflowDirectory(path.join(wsRoot, '.agents', 'workflows'), 'workspace', customWorkflows);
    scanWorkflowDirectory(path.join(wsRoot, '.gemini', 'workflows'), 'workspace', customWorkflows);
  }

  const snapshot: AntigravityCapabilitiesSnapshot = {
    scannedAt: Date.now(),
    workspaceRoot: wsRoot,
    mcpServers,
    skills,
    rules,
    plugins,
    customWorkflows,
  };

  if (opts?.geminiHome === undefined) {
    cached = { key: cacheKey, at: Date.now(), snapshot };
  }
  return snapshot;
}

function scoreSkillRelevance(
  skill: DiscoveredSkill,
  keywords: string[],
  stackHints: string[],
): number {
  const hayName = skill.name.toLowerCase();
  const hayDesc = skill.description.toLowerCase();
  let score = skill.source === 'workspace' ? 8 : 0;

  for (const kw of keywords) {
    if (hayName === kw) score += 20;
    else if (hayName.includes(kw)) score += 10;
    else if (hayDesc.includes(kw)) score += 4;
  }

  for (const hint of stackHints) {
    if (hayName.includes(hint) || hayDesc.includes(hint)) score += 7;
  }

  if (hayName === 'authentic-human-design' && keywords.some((k) => /ui|ux|design|menu|screen|card|app|web/.test(k))) {
    score += 12;
  }
  return score;
}

function detectWorkspaceStackHints(workspaceRoot?: string | null): string[] {
  if (!workspaceRoot || !fs.existsSync(workspaceRoot)) return [];
  const hints: string[] = [];
  if (fs.existsSync(path.join(workspaceRoot, 'project.godot'))) hints.push('godot', 'game');
  if (fs.existsSync(path.join(workspaceRoot, 'pubspec.yaml'))) hints.push('flutter', 'dart');
  if (fs.existsSync(path.join(workspaceRoot, 'package.json'))) hints.push('react', 'web', 'typescript');
  if (fs.existsSync(path.join(workspaceRoot, 'ProjectSettings', 'ProjectVersion.txt'))) hints.push('unity', 'game');
  return hints;
}

/**
 * Builds a concise, token-budgeted manifest of Antigravity's real MCP servers,
 * active rules, and skills so Gemini Planner knows exactly what Antigravity can do.
 * Excludes `twinpilot-gemini` to prevent self-recursive delegation.
 */
export function buildCapabilitiesManifestForPrompt(
  snapshot: AntigravityCapabilitiesSnapshot,
  userTask: string,
  workspaceRoot?: string | null,
): string {
  const lines: string[] = [];
  const externalMcp = snapshot.mcpServers.filter(
    (m) => m.enabled && m.name.toLowerCase() !== 'twinpilot-gemini',
  );

  if (externalMcp.length > 0) {
    lines.push('### Installed MCP Servers');
    for (const m of externalMcp) {
      const topTools = m.tools.slice(0, 8).join(', ');
      const suffix = m.tools.length > 8 ? `, +${m.tools.length - 8} more` : '';
      lines.push(
        topTools
          ? `- **${m.name}** (${m.toolCount} tools): ${topTools}${suffix}`
          : `- **${m.name}** (${m.source})`,
      );
    }
  }

  if (snapshot.rules.length > 0) {
    lines.push('\n### Active Antigravity Rules');
    for (const r of snapshot.rules.slice(0, 5)) {
      const headingPreview = r.headings.slice(0, 4).join(' · ');
      lines.push(
        `- **${path.basename(r.filePath)}** (${r.source}): ${headingPreview || r.excerpt.slice(0, 120)}`,
      );
    }
  }

  if (snapshot.skills.length > 0) {
    const keywords = String(userTask ?? '')
      .toLowerCase()
      .split(/[^a-z0-9_-]+/)
      .filter((w) => w.length >= 3);
    const stackHints = detectWorkspaceStackHints(workspaceRoot ?? snapshot.workspaceRoot);

    const ranked = snapshot.skills
      .map((skill) => ({ skill, score: scoreSkillRelevance(skill, keywords, stackHints) }))
      .sort((a, b) => b.score - a.score || a.skill.name.localeCompare(b.skill.name));

    const matched = ranked.filter((r) => r.score > 0).slice(0, 8);
    const topList = matched.length > 0 ? matched : ranked.slice(0, 6);
    const topIds = new Set(topList.map((t) => t.skill.id));
    const remainingNames = snapshot.skills
      .filter((s) => !topIds.has(s.id))
      .map((s) => s.name);

    lines.push(`\n### Installed Skills (${snapshot.skills.length} total)`);
    for (const item of topList) {
      lines.push(`- **${item.skill.name}**: ${oneLine(item.skill.description, 110)}`);
    }
    if (remainingNames.length > 0) {
      const compact = remainingNames.slice(0, 45).join(', ');
      const extra = remainingNames.length > 45 ? `, +${remainingNames.length - 45} more` : '';
      lines.push(`- Other available skills: ${compact}${extra}`);
    }
  }

  if (lines.length === 0) return '';

  lines.push(
    '\n### Coordinating With Antigravity',
    '- Whenever a skill, rule, or MCP server above helps with the task, explicitly name it in your plan so Antigravity Builder uses it.',
    '- If you need the full instructions for specific skills, MCP tool schemas, or global rules before answering, emit ONLY this tag on its own line and stop:',
    '<!-- twinpilot:ask_agy skills=skill-a,skill-b mcp=server-name rules=global -->',
  );

  return lines.join('\n');
}

export function inspectCapabilitiesDetail(
  snapshot: AntigravityCapabilitiesSnapshot,
  query: CapabilitiesInspectQuery,
  geminiHome: string = defaultGeminiHome(),
): CapabilitiesInspectResult {
  const sections: string[] = [];
  const loadedSkills: string[] = [];
  const loadedMcp: string[] = [];
  let loadedRules = false;
  let remaining = MAX_INSPECT_BYTES;

  const pushSection = (text: string) => {
    if (!text || remaining <= 0) return;
    const chunk = text.length > remaining ? `${text.slice(0, remaining)}\n... [truncated]` : text;
    sections.push(chunk);
    remaining -= chunk.length;
  };

  if (query.rules) {
    const ruleTexts: string[] = [];
    for (const r of snapshot.rules) {
      const content = safeReadText(r.filePath, 3000);
      if (content) {
        ruleTexts.push(`### Rule: ${path.basename(r.filePath)} (${r.source})\n${content.trim()}`);
      }
    }
    if (ruleTexts.length > 0) {
      loadedRules = true;
      pushSection(ruleTexts.join('\n\n'));
    }
  }

  if (Array.isArray(query.skills) && query.skills.length > 0) {
    for (const requested of query.skills.slice(0, 4)) {
      const q = requested.trim().toLowerCase();
      if (!q) continue;
      const skill =
        snapshot.skills.find((s) => s.id === q || s.name.toLowerCase() === q) ??
        snapshot.skills.find((s) => s.id.includes(q) || s.name.toLowerCase().includes(q));
      if (!skill) continue;
      const content = safeReadText(skill.skillPath, 3500);
      if (!content) continue;
      loadedSkills.push(skill.name);
      pushSection(`### Skill: ${skill.name}\n${content.trim()}`);
    }
  }

  if (Array.isArray(query.mcp) && query.mcp.length > 0) {
    const mcpCacheRoot = path.join(geminiHome, 'antigravity', 'mcp');
    for (const requested of query.mcp.slice(0, 4)) {
      const q = requested.trim().toLowerCase();
      if (!q || q === 'twinpilot-gemini') continue;
      const server =
        snapshot.mcpServers.find((m) => m.name.toLowerCase() === q) ??
        snapshot.mcpServers.find((m) => m.name.toLowerCase().includes(q));
      if (!server) continue;
      const dir = path.join(mcpCacheRoot, server.name);
      const toolLines: string[] = [];
      if (fs.existsSync(dir)) {
        for (const t of server.tools.slice(0, 14)) {
          const schemaRaw = safeReadJson(path.join(dir, `${t}.json`));
          const desc =
            typeof schemaRaw?.description === 'string'
              ? oneLine(schemaRaw.description, MAX_MCP_SCHEMA_PER_TOOL)
              : '';
          toolLines.push(desc ? `- \`${t}\`: ${desc}` : `- \`${t}\``);
        }
      } else if (server.tools.length > 0) {
        toolLines.push(server.tools.map((t) => `- \`${t}\``).join('\n'));
      }
      loadedMcp.push(server.name);
      pushSection(
        `### MCP Server: ${server.name} (${server.toolCount} tools)\n${toolLines.join('\n') || '(no cached tool schemas)'}`,
      );
    }
  }

  const parts: string[] = [];
  if (loadedSkills.length > 0) parts.push(`${loadedSkills.length} skill${loadedSkills.length === 1 ? '' : 's'}`);
  if (loadedMcp.length > 0) parts.push(`${loadedMcp.length} MCP server${loadedMcp.length === 1 ? '' : 's'}`);
  if (loadedRules) parts.push('rules');

  return {
    ok: sections.length > 0,
    summary:
      parts.length > 0
        ? `Loaded ${parts.join(', ')} from Antigravity`
        : 'No matching Antigravity details found',
    markdown: sections.join('\n\n'),
    loadedSkills,
    loadedMcp,
    loadedRules,
  };
}

export function clearCapabilitiesCache(): void {
  cached = null;
}
