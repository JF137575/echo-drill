import { useEffect, useRef, useState } from 'react';
import { Check, ChevronRight, Copy } from 'lucide-react';

interface ExamQuestionEditorProps {
  text: string;
  error?: string;
  disabled: boolean;
  onChange: (text: string) => void;
}

const QUESTION_EXAMPLE = `第 1 段
题目：What did she order?
A. Coffee
B. Tea
C. Water
答案：A
解析：她点了咖啡。`;

export function ExamQuestionEditor({ text, error, disabled, onChange }: ExamQuestionEditorProps) {
  const editorRef = useRef<HTMLTextAreaElement | null>(null);
  const [expanded, setExpanded] = useState(false);
  const [copyFeedback, setCopyFeedback] = useState<{ text: string; status: 'copied' | 'selected' } | null>(null);
  const copyStatus = copyFeedback?.text === text ? copyFeedback.status : null;

  useEffect(() => {
    if (copyStatus !== 'selected') return;
    editorRef.current?.focus();
    editorRef.current?.select();
  }, [copyStatus, copyFeedback]);

  const copyQuestions = async () => {
    try {
      await navigator.clipboard.writeText(text);
      setCopyFeedback({ text, status: 'copied' });
    } catch {
      setExpanded(true);
      setCopyFeedback({ text, status: 'selected' });
    }
  };

  return (
    <section className="mt-4 space-y-2">
      <div className="flex items-center justify-between gap-2">
        <button
          type="button"
          aria-expanded={expanded}
          aria-controls="exam-question-text"
          onClick={() => setExpanded((open) => !open)}
          className="flex cursor-pointer items-center gap-1.5 rounded-md py-1 pr-2 text-[13px] font-medium text-zinc-200 hover:text-white"
        >
          <ChevronRight className={`h-3.5 w-3.5 text-zinc-500 ${expanded ? 'rotate-90' : ''}`} />
          试题
        </button>
        <button
          type="button"
          onClick={() => void copyQuestions()}
          disabled={!text.trim() || disabled}
          className="flex cursor-pointer items-center gap-1.5 rounded-md px-2 py-1 text-[12px] text-zinc-400 hover:bg-white/[0.06] hover:text-zinc-200 disabled:cursor-not-allowed disabled:opacity-40"
        >
          {copyStatus === 'copied' ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
          {copyStatus === 'copied' ? '已复制' : '复制试题'}
        </button>
      </div>
      <textarea
        id="exam-question-text"
        ref={editorRef}
        aria-label="试题"
        aria-describedby={error ? 'exam-question-text-error' : undefined}
        aria-invalid={Boolean(error)}
        hidden={!expanded}
        spellCheck={false}
        disabled={disabled}
        rows={8}
        value={text}
        placeholder={QUESTION_EXAMPLE}
        onChange={(event) => onChange(event.target.value)}
        className="w-full select-text rounded-lg border border-white/[0.08] bg-[#0D0E11] px-3.5 py-3 font-mono text-[13px] leading-relaxed text-zinc-200 outline-none placeholder:text-zinc-600 focus:border-emerald-500/50"
      />
      {expanded && copyStatus === 'selected' && <p role="status" className="text-[12px] text-zinc-400">已选中试题，按 Ctrl+C 复制。</p>}
      {error && <p id="exam-question-text-error" role="status" className="text-[12px] text-amber-300">{error}</p>}
    </section>
  );
}
