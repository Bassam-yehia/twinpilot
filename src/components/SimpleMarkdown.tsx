import React, { useState } from 'react';
import { Check, Copy } from 'lucide-react';

interface SimpleMarkdownProps {
  text: string;
  className?: string;
}

type Block =
  | { type: 'code'; lang: string; code: string }
  | { type: 'heading'; level: number; text: string }
  | { type: 'ul'; items: string[] }
  | { type: 'ol'; items: string[] }
  | { type: 'p'; text: string };

function parseBlocks(markdown: string): Block[] {
  const lines = markdown.replace(/\r\n/g, '\n').split('\n');
  const blocks: Block[] = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];

    // Fenced code block
    const fenceMatch = line.match(/^```([\w.+#-]*)\s*$/);
    if (fenceMatch) {
      const lang = fenceMatch[1] || 'text';
      const codeLines: string[] = [];
      i += 1;
      while (i < lines.length && !/^```\s*$/.test(lines[i])) {
        codeLines.push(lines[i]);
        i += 1;
      }
      if (i < lines.length) i += 1;
      blocks.push({ type: 'code', lang, code: codeLines.join('\n') });
      continue;
    }

    if (!line.trim()) {
      i += 1;
      continue;
    }

    const headingMatch = line.match(/^(#{1,4})\s+(.*)$/);
    if (headingMatch) {
      blocks.push({
        type: 'heading',
        level: headingMatch[1].length,
        text: headingMatch[2].trim(),
      });
      i += 1;
      continue;
    }

    if (/^\s*[-*]\s+/.test(line)) {
      const items: string[] = [];
      while (i < lines.length && /^\s*[-*]\s+/.test(lines[i])) {
        items.push(lines[i].replace(/^\s*[-*]\s+/, '').trim());
        i += 1;
      }
      blocks.push({ type: 'ul', items });
      continue;
    }

    if (/^\s*\d+[.)]\s+/.test(line)) {
      const items: string[] = [];
      while (i < lines.length && /^\s*\d+[.)]\s+/.test(lines[i])) {
        items.push(lines[i].replace(/^\s*\d+[.)]\s+/, '').trim());
        i += 1;
      }
      blocks.push({ type: 'ol', items });
      continue;
    }

    const paraLines: string[] = [];
    while (
      i < lines.length &&
      lines[i].trim() !== '' &&
      !/^```/.test(lines[i]) &&
      !/^#{1,4}\s+/.test(lines[i]) &&
      !/^\s*[-*]\s+/.test(lines[i]) &&
      !/^\s*\d+[.)]\s+/.test(lines[i])
    ) {
      paraLines.push(lines[i]);
      i += 1;
    }
    if (paraLines.length > 0) {
      blocks.push({ type: 'p', text: paraLines.join('\n') });
    }
  }

  return blocks;
}

export function renderInline(text: string): React.ReactNode[] {
  const tokens = text.split(/(`[^`]+`|\*\*[^*]+\*\*|\*[^*]+\*)/g);
  return tokens.map((tok, idx) => {
    if (!tok) return null;
    if (tok.startsWith('`') && tok.endsWith('`') && tok.length >= 2) {
      return (
        <code
          key={idx}
          className="font-mono-code text-[12.5px] px-1.5 py-0.5 rounded bg-[#1B2028] border border-[#262C35] text-[#D8DEE9]"
        >
          {tok.slice(1, -1)}
        </code>
      );
    }
    if (tok.startsWith('**') && tok.endsWith('**') && tok.length >= 4) {
      return (
        <strong key={idx} className="font-semibold text-[#F0F3F8]">
          {renderInline(tok.slice(2, -2))}
        </strong>
      );
    }
    if (tok.startsWith('*') && tok.endsWith('*') && tok.length >= 3) {
      return (
        <em key={idx} className="italic text-[#D2D7E0]">
          {renderInline(tok.slice(1, -1))}
        </em>
      );
    }
    return <React.Fragment key={idx}>{tok}</React.Fragment>;
  });
}

const CodeBlock: React.FC<{ lang: string; code: string }> = ({ lang, code }) => {
  const [copied, setCopied] = useState(false);

  const handleCopy = () => {
    void navigator.clipboard?.writeText(code);
    setCopied(true);
    setTimeout(() => setCopied(false), 1600);
  };

  return (
    <div className="my-2.5 rounded-lg border border-[#262C35] bg-[#0E1012] overflow-hidden">
      <div className="flex items-center justify-between h-8 px-3 bg-[#171B20] border-b border-[#262C35]">
        <span className="font-mono-code text-[11px] text-[#8E98A8]">{lang}</span>
        <button
          type="button"
          onClick={handleCopy}
          className="flex items-center gap-1 text-[11px] text-[#9AA4B2] hover:text-[#E6E9EE] cursor-pointer"
        >
          {copied ? <Check size={12} className="text-[#22C55E]" /> : <Copy size={12} />}
          <span>{copied ? 'Copied' : 'Copy'}</span>
        </button>
      </div>
      <pre className="m-0 p-3 overflow-x-auto font-mono-code text-[12px] leading-[1.55] text-[#D8DEE9]">
        <code>{code}</code>
      </pre>
    </div>
  );
};

export const SimpleMarkdown: React.FC<SimpleMarkdownProps> = ({ text, className = '' }) => {
  const blocks = parseBlocks(text);
  if (blocks.length === 0) return null;

  return (
    <div className={`space-y-2.5 text-[14px] leading-[1.6] text-[#E6E9EE] ${className}`}>
      {blocks.map((block, idx) => {
        if (block.type === 'code') {
          return <CodeBlock key={idx} lang={block.lang} code={block.code} />;
        }
        if (block.type === 'heading') {
          const cls =
            block.level === 1
              ? 'text-[17px] font-semibold text-[#F0F3F8] pt-2'
              : block.level === 2
                ? 'text-[15px] font-semibold text-[#F0F3F8] pt-1.5'
                : 'text-[14px] font-semibold text-[#E6E9EE] pt-1';
          return (
            <div key={idx} className={cls}>
              {renderInline(block.text)}
            </div>
          );
        }
        if (block.type === 'ul') {
          return (
            <ul key={idx} className="list-disc pl-5 space-y-1 text-[#D8DEE9]">
              {block.items.map((item, k) => (
                <li key={k}>{renderInline(item)}</li>
              ))}
            </ul>
          );
        }
        if (block.type === 'ol') {
          return (
            <ol key={idx} className="list-decimal pl-5 space-y-1 text-[#D8DEE9]">
              {block.items.map((item, k) => (
                <li key={k}>{renderInline(item)}</li>
              ))}
            </ol>
          );
        }
        return (
          <p key={idx} className="whitespace-pre-wrap text-[#E6E9EE]">
            {renderInline(block.text)}
          </p>
        );
      })}
    </div>
  );
};
