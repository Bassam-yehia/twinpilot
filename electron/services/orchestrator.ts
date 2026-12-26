import type {
  GeminiEffort,
  ParsedHandoff,
  WorkflowCombo,
} from '../../shared/types';
import {
  DEFAULT_HANDOFF_TEMPLATE,
  PROMPT_PRESETS,
  WORKFLOW_COMBOS,
} from '../../shared/presets';

export { DEFAULT_HANDOFF_TEMPLATE, PROMPT_PRESETS, WORKFLOW_COMBOS };

export interface PackPromptInput {
  userTask: string;
  combo: WorkflowCombo;
  workspaceName: string;
  fileTreeLines: string[];
  files: Array<{ path: string; content: string; truncated?: boolean }>;
  gitStatus?: string[];
  gitDiff?: string;
  lastError?: string;
  geminiEffort?: GeminiEffort;
  customTemplate?: string;
  projectRules?: string;
  projectBrief?: string;
  accountHandoffNote?: string;
  recentBuilderNote?: string;
  attachedItemsBlock?: string;
  capabilitiesBlock?: string;
  compactedContext?: string | null;
  commandMode?: 'plan' | 'goal' | 'review' | null;
  customWorkflowNote?: string | null;
  includeThinkingBlock?: boolean;
  isStandaloneChat?: boolean;
}

export function packPromptForGemini(input: PackPromptInput): string {
  const sections: string[] = [];
  const comboMeta = WORKFLOW_COMBOS.find((c) => c.id === input.combo);

  sections.push(
    `# TwinPilot Task (${comboMeta?.label ?? input.combo})\nWorkspace: \`${input.workspaceName}\``,
  );

  if (input.compactedContext && input.compactedContext.trim().length > 0) {
    sections.push(`## Compacted Earlier Context\n${input.compactedContext.trim()}`);
  }

  if (input.capabilitiesBlock && input.capabilitiesBlock.trim().length > 0) {
    sections.push(`## Antigravity Capabilities (Skills, Rules & MCP Servers)\n${input.capabilitiesBlock.trim()}`);
  }

  if (input.projectRules && input.projectRules.trim().length > 0) {
    sections.push(`## Project Rules\n${input.projectRules.trim()}`);
  }

  if (input.accountHandoffNote && input.accountHandoffNote.trim().length > 0) {
    sections.push(`## Account Switch Handoff\n${input.accountHandoffNote.trim()}`);
  }

  if (input.projectBrief && input.projectBrief.trim().length > 0) {
    sections.push(`## Project Brief\n${input.projectBrief.trim()}`);
  }

  if (input.recentBuilderNote && input.recentBuilderNote.trim().length > 0) {
    sections.push(`## Recent Changes Already Applied\n${input.recentBuilderNote.trim()}`);
  }

  if (input.attachedItemsBlock && input.attachedItemsBlock.trim().length > 0) {
    sections.push(`## Attached Items\n${input.attachedItemsBlock.trim()}`);
  }

  if (input.customWorkflowNote && input.customWorkflowNote.trim().length > 0) {
    sections.push(`## Active Workflow Instructions\n${input.customWorkflowNote.trim()}`);
  }

  if (input.commandMode === 'plan') {
    sections.push(
      '## Command Mode: /plan (Plan Only)\nDo NOT edit files yet. Produce a clear, concrete step-by-step plan (including which Antigravity skills, rules, or MCP tools should be used, files to touch, and verification checks) and wait for approval.',
    );
  } else if (input.commandMode === 'goal') {
    sections.push(
      '## Command Mode: /goal (Thorough Completion Loop)\nBe thorough and concrete. Plan the full solution, name exact files, skills/MCPs, and verification checks so Antigravity Builder can execute and verify end-to-end until the objective is completely done.',
    );
  } else if (input.commandMode === 'review') {
    sections.push(
      '## Command Mode: /review (Code & Diff Review)\nInspect the current changes carefully for bugs, edge cases, regressions, and security or UX issues. Suggest concrete fixes only if needed.',
    );
  }

  sections.push(`## Request\n${input.userTask.trim()}`);

  if (input.fileTreeLines.length > 0) {
    sections.push(
      `## Project Structure (excerpt)\n\`\`\`text\n${input.fileTreeLines.slice(0, 80).join('\n')}\n\`\`\``,
    );
  }

  if (input.gitStatus && input.gitStatus.length > 0) {
    sections.push(
      `## Git Status\n\`\`\`text\n${input.gitStatus.slice(0, 40).join('\n')}\n\`\`\``,
    );
  }

  if (input.gitDiff && input.gitDiff.trim().length > 0) {
    const cappedDiff =
      input.gitDiff.length > 18000
        ? `${input.gitDiff.slice(0, 18000)}\n... [diff truncated]`
        : input.gitDiff;
    sections.push(`## Current Git Diff\n\`\`\`diff\n${cappedDiff}\n\`\`\``);
  }

  if (input.lastError && input.lastError.trim().length > 0) {
    const cappedErr =
      input.lastError.length > 10000
        ? `${input.lastError.slice(-10000)}`
        : input.lastError;
    sections.push(`## Latest Terminal Error / Output\n\`\`\`text\n${cappedErr}\n\`\`\``);
  }

  if (input.files.length > 0) {
    const fileParts = input.files.map((f) => {
      const note = f.truncated ? ' (truncated)' : '';
      const ext = f.path.split('.').pop()?.toLowerCase() ?? 'text';
      return `### File: ${f.path}${note}\n\`\`\`${ext}\n${f.content.trimEnd()}\n\`\`\``;
    });
    sections.push(`## Attached Context Files\n\n${fileParts.join('\n\n')}`);
  }

  const isFastCombo = input.combo === 'fast-pair';
  const capHighEffort = isFastCombo && !input.commandMode;
  const effortDirective =
    capHighEffort ||
    input.geminiEffort === 'off' ||
    input.geminiEffort === 'minimal' ||
    input.geminiEffort === 'low'
      ? `Thinking Level: ${input.geminiEffort === 'off' ? 'Off' : input.geminiEffort === 'minimal' ? 'Minimal' : 'Low'} — Keep the plan brief and direct (max 3 steps) and emit only essential changes.`
      : input.geminiEffort === 'xhigh' || input.geminiEffort === 'max'
        ? `Thinking Level: ${input.geminiEffort === 'xhigh' ? 'XHigh' : 'Max'} — Perform deep architectural verification, trace cross-file impacts, types, error handling, and edge cases thoroughly before emitting final file blocks.`
        : input.geminiEffort === 'high'
          ? 'Thinking Level: High — Think carefully through edge cases, types, error handling, and potential regressions before writing final file blocks.'
          : '';

  const useCompactStandaloneRules =
    Boolean(input.isStandaloneChat) &&
    input.files.length === 0 &&
    !input.attachedItemsBlock &&
    !input.commandMode;
  const outputRules = useCompactStandaloneRules
    ? 'If code edits are requested, describe the plan concisely or provide clean code blocks; otherwise answer directly in plain markdown.'
    : (input.customTemplate?.trim() || DEFAULT_HANDOFF_TEMPLATE).trim();
  const thinkingRule = input.includeThinkingBlock !== false
    ? [
        'Visible Reasoning:',
        '- Start your reply with a brief `<thinking>...</thinking>` block (2-4 concise bullets: what the user needs, which Antigravity skills/rules/MCPs apply if any, and your approach). Then close `</thinking>` and write your normal response.',
      ].join('\n')
    : '';
  const routingRule = [
    "Think-First Routing:",
    "- If the user's message is a greeting, simple question, explanation, or review that does NOT need file edits or commands, reply directly and concisely in plain markdown (no numbered build steps or dummy code blocks), and end with:",
    "<!-- twinpilot:route action=direct tier=fast reason=direct answer -->",
    "- If workspace edits or commands are needed, write a brief clear plan (plus file blocks or steps) and end with:",
    "<!-- twinpilot:route action=build tier=fast|balanced|deep reason=short plain reason -->",
    "Choose tier=fast for a quick 1-file tweak/comment/copy fix, tier=balanced for a standard feature or bugfix, and tier=deep for multi-file architecture, refactors, or tricky debugging.",
  ].join('\n');
  const formatBlocks = [
    effortDirective,
    outputRules,
    thinkingRule,
    routingRule,
  ].filter(Boolean);
  sections.push(`## Output Format\n${formatBlocks.join('\n\n')}`);

  return sections.join('\n\n');
}

export function buildAgyExecutionPrompt(
  handoff: ParsedHandoff,
  selectedPaths: string[],
  combo: WorkflowCombo,
  verifyCommand?: string,
  projectContext?: {
    projectRules?: string;
    projectBrief?: string;
    accountHandoffNote?: string;
  },
): string {
  const chosenBlocks = handoff.fileBlocks.filter((b) =>
    selectedPaths.length === 0 ? true : selectedPaths.includes(b.path),
  );

  const lines: string[] = [
    `Execute the approved engineering plan from Gemini in this workspace.`,
    `Mode: ${combo}. Keep edits surgical and strictly preserve existing working code.`,
  ];

  if (projectContext?.projectRules?.trim()) {
    lines.push(`\n## Project Rules\n${projectContext.projectRules.trim()}`);
  }
  if (projectContext?.accountHandoffNote?.trim()) {
    lines.push(`\n## Account Switch Handoff\n${projectContext.accountHandoffNote.trim()}`);
  }
  if (projectContext?.projectBrief?.trim()) {
    lines.push(`\n## Project Brief\n${projectContext.projectBrief.trim()}`);
  }

  if (handoff.summary) {
    lines.push(`\nSummary:\n${handoff.summary}`);
  }

  if (handoff.steps.length > 0) {
    lines.push(`\nPlan Steps:\n${handoff.steps.map((s, idx) => `${idx + 1}. ${s}`).join('\n')}`);
  }

  if (chosenBlocks.length > 0) {
    lines.push(`\nTarget File Changes:`);
    for (const block of chosenBlocks) {
      const kind = block.isDiff ? 'diff' : block.language;
      lines.push(`\n### File: ${block.path}\n\`\`\`${kind}\n${block.content.trimEnd()}\n\`\`\``);
    }
  } else if (handoff.rawMarkdown.trim()) {
    lines.push(`\nReference Spec:\n${handoff.rawMarkdown.trim().slice(0, 20000)}`);
  }

  const commandsToRun = verifyCommand?.trim()
    ? [verifyCommand.trim()]
    : handoff.shellCommands.slice(0, 3);

  if (commandsToRun.length > 0) {
    lines.push(
      `\nVerification:\nRun these command(s) after applying edits and report exact pass/fail results:\n${commandsToRun.map((c) => `- \`${c}\``).join('\n')}`,
    );
  } else {
    lines.push(
      `\nVerification:\nBriefly report each modified file and whether any syntax/type issues remain.`,
    );
  }

  return lines.join('\n');
}

export function buildReviewFeedbackPrompt(args: {
  originalTask: string;
  gitDiff: string;
  terminalOutput: string;
  exitCode?: number | null;
}): string {
  const statusLine =
    args.exitCode === undefined || args.exitCode === null
      ? 'Review requested after Antigravity execution.'
      : args.exitCode === 0
        ? 'Verification passed (exit code 0). Please review the diff for quality or edge cases.'
        : `Verification FAILED (exit code ${args.exitCode}). Diagnose the root cause and emit exact fixed file blocks.`;

  return packPromptForGemini({
    userTask: `${statusLine}\n\nOriginal Task: ${args.originalTask || '(not specified)'}`,
    combo: 'think-build-review',
    workspaceName: 'Active Workspace',
    fileTreeLines: [],
    files: [],
    gitDiff: args.gitDiff,
    lastError: args.terminalOutput,
  });
}
