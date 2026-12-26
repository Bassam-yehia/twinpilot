import type { ParsedFileBlock, ParsedHandoff } from '../../shared/types';

const SHELL_LANGUAGES = new Set([
  'bash',
  'sh',
  'shell',
  'zsh',
  'powershell',
  'ps1',
  'pwsh',
  'cmd',
  'bat',
  'batch',
  'console',
  'terminal',
]);

const NON_FILE_HEADER_WORDS = new Set([
  'example',
  'output',
  'usage',
  'note',
  'warning',
  'tip',
  'summary',
  'plan',
  'steps',
  'install',
  'run',
  'verify',
  'test',
  'command',
  'commands',
]);

function normalizeRelPath(raw: string): string | null {
  let cleaned = raw
    .trim()
    .replace(/^['"`]+|['"`]+$/g, '')
    .replace(/^[ab]\//, '')
    .replace(/\\/g, '/')
    .replace(/^\.\//, '')
    .replace(/:\d+(?:-\d+)?$/, '')
    .trim();

  if (!cleaned || cleaned.length > 260) return null;
  if (cleaned.includes('\0')) return null;
  if (cleaned.includes(' ') && !cleaned.includes('/')) return null;
  if (cleaned.startsWith('http://') || cleaned.startsWith('https://')) return null;
  const lower = cleaned.toLowerCase();
  if (NON_FILE_HEADER_WORDS.has(lower)) return null;

  // Must look like a file path (has extension or known dotfile/Makefile/Dockerfile or slash + filename)
  const base = cleaned.split('/').pop() ?? cleaned;
  const looksLikeFile =
    /\.[a-zA-Z0-9]{1,12}$/.test(base) ||
    /^(Dockerfile|Makefile|LICENSE|README|Procfile|Gemfile|Rakefile)$/i.test(base) ||
    /^\.[a-zA-Z0-9_-]+$/.test(base);

  if (!looksLikeFile) return null;
  return cleaned;
}

function parseInfoStringPath(info: string): { language: string; filePath: string | null } {
  const trimmed = info.trim();
  if (!trimmed) return { language: 'text', filePath: null };

  // Pattern: lang:path/to/file.ts
  const colonMatch = trimmed.match(/^([a-zA-Z0-9_+#-]+):(.+)$/);
  if (colonMatch) {
    const lang = colonMatch[1].toLowerCase();
    const candidate = normalizeRelPath(colonMatch[2]);
    if (candidate) return { language: lang, filePath: candidate };
  }

  // Pattern: lang file="path/to/file.ts" or path="path" or title="path"
  const kvMatch = trimmed.match(
    /^([a-zA-Z0-9_+#-]*)\s*(?:file|path|title|filename)\s*=\s*(?:"([^"]+)"|'([^']+)'|(\S+))/i,
  );
  if (kvMatch) {
    const lang = (kvMatch[1] || 'text').toLowerCase();
    const candidate = normalizeRelPath(kvMatch[2] || kvMatch[3] || kvMatch[4] || '');
    if (candidate) return { language: lang, filePath: candidate };
  }

  // Pattern: lang path/to/file.ts
  const parts = trimmed.split(/\s+/);
  const lang = parts[0].toLowerCase();
  if (parts.length >= 2) {
    const candidate = normalizeRelPath(parts.slice(1).join(' '));
    if (candidate) return { language: lang, filePath: candidate };
  }

  // Single token that is itself a path (rare)
  const selfPath = normalizeRelPath(parts[0]);
  if (selfPath && parts[0].includes('.')) {
    return { language: inferLanguage(selfPath), filePath: selfPath };
  }

  return { language: lang, filePath: null };
}

function inferLanguage(filePath: string): string {
  const ext = filePath.split('.').pop()?.toLowerCase() ?? '';
  const map: Record<string, string> = {
    ts: 'ts',
    tsx: 'tsx',
    js: 'js',
    jsx: 'jsx',
    mjs: 'js',
    cjs: 'js',
    json: 'json',
    css: 'css',
    scss: 'scss',
    html: 'html',
    md: 'markdown',
    py: 'python',
    rs: 'rust',
    go: 'go',
    cs: 'csharp',
    gd: 'gdscript',
    dart: 'dart',
    yml: 'yaml',
    yaml: 'yaml',
    toml: 'toml',
    xml: 'xml',
    sql: 'sql',
    sh: 'bash',
    ps1: 'powershell',
  };
  return map[ext] ?? 'text';
}

function extractHeadingPath(precedingLines: string[]): string | null {
  for (let i = precedingLines.length - 1; i >= 0 && i >= precedingLines.length - 4; i--) {
    const line = precedingLines[i].trim();
    if (!line) continue;

    // Heading: ### File: src/foo.ts or ### `src/foo.ts` or #### Update src/foo.ts
    const headingPatterns = [
      /^#{1,6}\s*(?:file|path|create|modify|update|edit|add|replace)?\s*[:\-]?\s*`?([^`]+?)`?\s*$/i,
      /^\*\*(?:file|path|create|modify|update|edit)?\s*[:\-]?\s*`?([^`*]+?)`?\*\*\s*:?$/i,
      /^(?:file|path)\s*:\s*`?([^`]+?)`?\s*$/i,
      /^`([^`]+)`\s*:?$/,
    ];

    for (const pattern of headingPatterns) {
      const m = line.match(pattern);
      if (m) {
        // Strip leading markdown verbs or brackets like [NEW]
        const raw = m[1]
          .replace(/^\[(?:NEW|MODIFY|EDIT|CREATE|DELETE|UPDATE)\]\s*/i, '')
          .replace(/\s*\((?:new|updated?|modified?|create)\)\s*$/i, '')
          .trim();
        const normalized = normalizeRelPath(raw);
        if (normalized) return normalized;
      }
    }

    // Stop searching earlier if we hit a sentence that isn't a heading/file label
    if (line.length > 100 || line.startsWith('```')) break;
  }
  return null;
}

function extractFirstLineCommentPath(code: string): string | null {
  const firstLines = code.split(/\r?\n/).slice(0, 3);
  const patterns = [
    /^\s*\/\/\s*(?:file|filepath|path)?\s*[:\-]?\s*(\S+)\s*$/i,
    /^\s*#\s*(?:file|filepath|path)?\s*[:\-]?\s*(\S+)\s*$/i,
    /^\s*\/\*\s*(?:file|filepath|path)?\s*[:\-]?\s*(\S+)\s*\*\/\s*$/i,
    /^\s*<!--\s*(?:file|filepath|path)?\s*[:\-]?\s*(\S+)\s*-->\s*$/i,
    /^\s*;\s*(?:file|filepath|path)?\s*[:\-]?\s*(\S+)\s*$/i,
  ];
  for (const line of firstLines) {
    for (const p of patterns) {
      const m = line.match(p);
      if (m) {
        const candidate = normalizeRelPath(m[1]);
        // Avoid matching normal comments like "# install deps" or "// helper"
        if (candidate && (candidate.includes('/') || /\.[a-z0-9]{1,8}$/i.test(candidate))) {
          return candidate;
        }
      }
    }
  }
  return null;
}

function extractDiffTargetPath(code: string): string | null {
  const plusMatch = code.match(/^\+\+\+\s+(?:b\/)?(.+)$/m);
  if (plusMatch && plusMatch[1].trim() !== '/dev/null') {
    const normalized = normalizeRelPath(plusMatch[1].trim());
    if (normalized) return normalized;
  }
  const gitMatch = code.match(/^diff --git\s+a\/\S+\s+b\/(\S+)/m);
  if (gitMatch) {
    return normalizeRelPath(gitMatch[1]);
  }
  return null;
}

function stripLeadingFileComment(code: string, targetPath: string): string {
  const lines = code.split(/\r?\n/);
  if (lines.length === 0) return code;
  const first = lines[0];
  if (first.includes(targetPath) && /^\s*(?:\/\/|#|\/\*|<!--|;)/.test(first)) {
    const rest = lines.slice(1);
    return rest.join('\n').replace(/^\n+/, '');
  }
  return code;
}

function extractShellCommands(code: string): string[] {
  return code
    .split(/\r?\n/)
    .map((l) => l.trim().replace(/^\$\s+/, ''))
    .filter((l) => l.length > 0 && !l.startsWith('#') && !l.startsWith('//'));
}

export function parseGeminiResponse(markdown: string): ParsedHandoff {
  const text = markdown.replace(/\r\n/g, '\n');
  const lines = text.split('\n');

  const fileBlockMap = new Map<string, ParsedFileBlock>();
  const shellCommands: string[] = [];
  const steps: string[] = [];
  const summaryLines: string[] = [];

  let inFence = false;
  let fenceMarker = '```';
  let fenceInfo = '';
  let fenceContent: string[] = [];
  let fenceStartLine = 0;
  let capturedSummary = false;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];

    if (!inFence) {
      const openMatch = line.match(/^(`{3,}|~{3,})(.*)$/);
      if (openMatch) {
        inFence = true;
        fenceMarker = openMatch[1];
        fenceInfo = openMatch[2] ?? '';
        fenceContent = [];
        fenceStartLine = i;
        capturedSummary = true;
        continue;
      }

      // Extract numbered or checklist plan steps outside code blocks
      const stepMatch = line.match(/^\s*(?:\d+[.)]|[-*]\s+\[[ xX]?\])\s+(.+)$/);
      if (stepMatch) {
        const cleanedStep = stepMatch[1].trim();
        if (cleanedStep.length > 3 && cleanedStep.length < 320) {
          steps.push(cleanedStep);
        }
        capturedSummary = true;
        continue;
      }

      if (!capturedSummary) {
        const trimmed = line.trim();
        if (trimmed && !trimmed.startsWith('#')) {
          summaryLines.push(trimmed);
        }
        if (summaryLines.join(' ').length > 360) {
          capturedSummary = true;
        }
      }
      continue;
    }

    // Check fence close
    const closePattern = new RegExp(`^\\s*${fenceMarker[0]}{${fenceMarker.length},}\\s*$`);
    if (closePattern.test(line)) {
      const code = fenceContent.join('\n');
      const { language, filePath: fencePath } = parseInfoStringPath(fenceInfo);
      const isDiffLang = language === 'diff' || language === 'patch';
      const preceding = lines.slice(Math.max(0, fenceStartLine - 5), fenceStartLine);

      let resolvedPath: string | null = fencePath;
      let sourceHint: ParsedFileBlock['sourceHint'] = 'fence';

      if (!resolvedPath && isDiffLang) {
        resolvedPath = extractDiffTargetPath(code);
        sourceHint = 'diff-header';
      }
      if (!resolvedPath) {
        resolvedPath = extractHeadingPath(preceding);
        sourceHint = 'heading';
      }
      if (!resolvedPath) {
        resolvedPath = extractFirstLineCommentPath(code);
        sourceHint = 'comment';
      }

      if (resolvedPath) {
        const finalContent =
          sourceHint === 'comment' && !isDiffLang
            ? stripLeadingFileComment(code, resolvedPath)
            : code;

        const block: ParsedFileBlock = {
          id: `file_${resolvedPath}`,
          path: resolvedPath,
          language: language === 'text' ? inferLanguage(resolvedPath) : language,
          content: finalContent.endsWith('\n') ? finalContent : `${finalContent}\n`,
          isDiff: isDiffLang,
          sourceHint,
        };
        fileBlockMap.set(resolvedPath, block);
      } else if (SHELL_LANGUAGES.has(language)) {
        for (const cmd of extractShellCommands(code)) {
          if (!shellCommands.includes(cmd)) {
            shellCommands.push(cmd);
          }
        }
      }

      inFence = false;
      fenceInfo = '';
      fenceContent = [];
      continue;
    }

    fenceContent.push(line);
  }

  return {
    rawMarkdown: markdown,
    summary: summaryLines.join(' ').slice(0, 420).trim(),
    steps: steps.slice(0, 20),
    fileBlocks: Array.from(fileBlockMap.values()),
    shellCommands: shellCommands.slice(0, 12),
    parsedAt: Date.now(),
  };
}
