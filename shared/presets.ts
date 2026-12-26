import type {
  AgyMode,
  PermissionMode,
  PermissionModeMeta,
  PromptPreset,
  WorkflowComboMeta,
} from './types';

export const PERMISSION_MODES: PermissionModeMeta[] = [
  {
    id: 'plan',
    label: 'Plan Only',
    shortLabel: 'Plan Only',
    description: 'Read-only analysis and plans. Never edits files or runs commands.',
    agyMode: 'plan',
    autoHandoff: false,
    skipPermissions: false,
  },
  {
    id: 'ask',
    label: 'Ask First',
    shortLabel: 'Ask',
    description: 'Shows proposed diffs and waits for your approval before editing files.',
    agyMode: 'accept-edits',
    autoHandoff: false,
    skipPermissions: false,
  },
  {
    id: 'pilot',
    label: 'Pilot',
    shortLabel: 'Pilot',
    description: 'Edits project files automatically while staying cautious with commands.',
    agyMode: 'accept-edits',
    autoHandoff: true,
    skipPermissions: false,
  },
  {
    id: 'auto',
    label: 'Full Auto',
    shortLabel: 'Full Auto',
    description: 'Full autopilot — edits files and runs verification commands without asking.',
    agyMode: 'auto',
    autoHandoff: true,
    skipPermissions: true,
    caution: true,
  },
];

export function derivePermissionMode(settings: {
  permissionMode?: PermissionMode;
  agyMode?: AgyMode;
  autoHandoff?: boolean;
}): PermissionMode {
  if (
    settings.permissionMode === 'plan' ||
    settings.permissionMode === 'ask' ||
    settings.permissionMode === 'pilot' ||
    settings.permissionMode === 'auto'
  ) {
    return settings.permissionMode;
  }
  if (settings.agyMode === 'plan') return 'plan';
  if (settings.autoHandoff === false) return 'ask';
  if (settings.agyMode === 'auto') return 'auto';
  return 'pilot';
}

export const DEFAULT_HANDOFF_TEMPLATE = `Format your output so TwinPilot can parse and apply it cleanly:
1. Start with a concise numbered execution plan (max 6 steps).
2. For each file you create or update, put a heading immediately above its fenced code block using the exact relative path:
### File: relative/path/to/file.ext
\`\`\`lang
<complete file contents>
\`\`\`
3. End with a short \`bash\` or \`powershell\` fenced block listing the verification command(s) to run.`;

export const WORKFLOW_COMBOS: WorkflowComboMeta[] = [
  {
    id: 'architect-execute',
    label: 'Smart (Auto)',
    shortLabel: 'Smart',
    description: 'Planner thinks first and picks the best Builder model automatically.',
    bestFor: 'Everyday building & edits',
    usesGemini: true,
    usesAgy: true,
    defaultGeminiModel: 'gemini-helium',
    defaultGeminiEffort: 'medium',
    defaultAgyModel: 'auto',
    defaultAgyEffort: 'medium',
  },
  {
    id: 'fast-pair',
    label: 'Fast',
    shortLabel: 'Fast',
    description: 'Quick Gemini answer paired with fast Antigravity edits.',
    bestFor: 'Small fixes & quick iterations',
    usesGemini: true,
    usesAgy: true,
    defaultGeminiModel: 'gemini-helium',
    defaultGeminiEffort: 'low',
    defaultAgyModel: 'gemini-4-hydrogen-low',
    defaultAgyEffort: 'low',
  },
  {
    id: 'think-build-review',
    label: 'Deep Review',
    shortLabel: 'Deep',
    description: 'Deep planning, careful edits, and automatic review.',
    bestFor: 'Complex changes & tricky bugs',
    usesGemini: true,
    usesAgy: true,
    defaultGeminiModel: 'gemini-neon',
    defaultGeminiEffort: 'high',
    defaultAgyModel: 'gemini-4-neon-high',
    defaultAgyEffort: 'high',
  },
  {
    id: 'direct-apply',
    label: 'Direct Edit',
    shortLabel: 'Direct Edit',
    description: 'Gemini writes files directly with 1-click Undo (saves Antigravity usage).',
    bestFor: 'Lightweight edits saving Antigravity usage',
    usesGemini: true,
    usesAgy: false,
    defaultGeminiModel: 'gemini-helium',
    defaultGeminiEffort: 'medium',
    defaultAgyModel: 'gemini-helium-medium',
    defaultAgyEffort: 'low',
  },
  {
    id: 'agy-solo',
    label: 'Antigravity Only',
    shortLabel: 'Antigravity Only',
    description: 'Antigravity handles edits directly without waiting on Gemini.',
    bestFor: 'Fast direct repo tasks',
    usesGemini: false,
    usesAgy: true,
    defaultGeminiModel: 'gemini-helium',
    defaultGeminiEffort: 'low',
    defaultAgyModel: 'gemini-helium-high',
    defaultAgyEffort: 'high',
  },
];

export const PROMPT_PRESETS: PromptPreset[] = [
  {
    id: 'architect-feature',
    label: 'Architect Feature',
    description: 'Plan + complete implementation files',
    template:
      'Design and implement the following feature cleanly using existing project conventions:\n\n[Describe your feature here]',
    recommendedCombo: 'architect-execute',
    recommendedGeminiModel: 'gemini-helium',
    recommendedAgyEffort: 'medium',
  },
  {
    id: 'debug-root-cause',
    label: 'Debug Root Cause',
    description: 'Diagnose failing logs and emit minimal fix',
    template:
      'Analyze the root cause of the attached error/behavior. Explain briefly why it happens and provide the minimal safe fix.',
    recommendedCombo: 'think-build-review',
    recommendedGeminiModel: 'gemini-neon',
    recommendedAgyEffort: 'high',
  },
  {
    id: 'refactor-safely',
    label: 'Refactor Safely',
    description: 'Simplify without changing behavior',
    template:
      'Refactor the attached code to improve readability, modularity, and strict typing without changing existing behavior.',
    recommendedCombo: 'direct-apply',
    recommendedGeminiModel: 'gemini-neon',
    recommendedAgyEffort: 'low',
  },
  {
    id: 'code-review',
    label: 'Code Review',
    description: 'Audit git diff for bugs & edge cases',
    template:
      'Perform a strict senior code review on the attached git diff. Call out bugs, edge cases, security risks, and missing tests with concrete fixes.',
    recommendedCombo: 'think-build-review',
    recommendedGeminiModel: 'gemini-neon',
    recommendedAgyEffort: 'high',
  },
];

export const GEMINI_MODEL_OPTIONS = ['gemini-helium', 'gemini-neon'] as const;
export const GEMINI_EFFORT_OPTIONS = ['low', 'medium', 'high', 'max'] as const;
export const AGY_EFFORT_OPTIONS = ['low', 'medium', 'high', 'xhigh', 'max'] as const;
export const AGY_MODE_OPTIONS = ['accept-edits', 'auto', 'plan'] as const;
