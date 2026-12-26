import { describe, expect, it } from 'vitest';
import { parseGeminiResponse } from '../electron/services/handoffParser';

describe('parseGeminiResponse', () => {
  it('extracts summary, numbered plan steps, heading-annotated files, and shell commands', () => {
    const md = `Here is a minimal implementation of the greeting helper.

1. Create the utility function in \`src/greet.ts\`.
2. Wire it in \`src/index.ts\`.

### File: src/greet.ts
\`\`\`ts
export function greet(name: string): string {
  return \`Hello, \${name}\`;
}
\`\`\`

#### \`src/index.ts\`
\`\`\`ts
import { greet } from './greet';
console.log(greet('World'));
\`\`\`

\`\`\`bash
npm test
npm run build
\`\`\`
`;
    const parsed = parseGeminiResponse(md);
    expect(parsed.summary).toContain('minimal implementation');
    expect(parsed.steps).toHaveLength(2);
    expect(parsed.fileBlocks).toHaveLength(2);
    expect(parsed.fileBlocks[0].path).toBe('src/greet.ts');
    expect(parsed.fileBlocks[0].sourceHint).toBe('heading');
    expect(parsed.fileBlocks[1].path).toBe('src/index.ts');
    expect(parsed.shellCommands).toEqual(['npm test', 'npm run build']);
  });

  it('supports fence info paths (lang:path and file=attr) and comment headers', () => {
    const md = `
\`\`\`ts:src/a.ts
export const a = 1;
\`\`\`

\`\`\`python file="scripts/tool.py"
print("ok")
\`\`\`

\`\`\`js
// File: src/b.js
module.exports = 42;
\`\`\`
`;
    const parsed = parseGeminiResponse(md);
    expect(parsed.fileBlocks.map((f) => f.path)).toEqual([
      'src/a.ts',
      'scripts/tool.py',
      'src/b.js',
    ]);
    expect(parsed.fileBlocks[2].content).toBe('module.exports = 42;\n');
  });

  it('parses unified diff blocks and deduplicates repeated file paths keeping latest', () => {
    const md = `
### File: src/app.ts
\`\`\`ts
export const version = 1;
\`\`\`

\`\`\`ts:src/app.ts
export const version = 2;
\`\`\`

\`\`\`diff
--- a/src/util.ts
+++ b/src/util.ts
@@ -1 +1 @@
-export const x = 1;
+export const x = 2;
\`\`\`
`;
    const parsed = parseGeminiResponse(md);
    expect(parsed.fileBlocks).toHaveLength(2);
    const appBlock = parsed.fileBlocks.find((b) => b.path === 'src/app.ts');
    const utilBlock = parsed.fileBlocks.find((b) => b.path === 'src/util.ts');
    expect(appBlock?.content).toContain('version = 2');
    expect(utilBlock?.isDiff).toBe(true);
    expect(utilBlock?.sourceHint).toBe('diff-header');
  });

  it('ignores non-file headings like Example or Output', () => {
    const md = `
### Example
\`\`\`ts
const x = 1;
\`\`\`
`;
    const parsed = parseGeminiResponse(md);
    expect(parsed.fileBlocks).toHaveLength(0);
  });
});
