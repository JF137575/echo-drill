import { LLMSettings } from '../types';
import { callLLMJson } from './provider';

const FORMAT_SYSTEM_PROMPT = `You are a precision English listening transcript formatter.

Convert messy raw listening exam transcripts (e.g. containing "Text 1", "Text 2", "Conversation 1", "Passage 1", Chinese instructions, question/answer sections, "Woman:", "Man:", broken line wraps) into clean EchoDrill Exam Mode format:

STRICT RULES:
1. REMOVE all section headers and non-spoken metadata: "Text 1", "Text 2", "Text 3", "Section A", "Conversation 1", "听下面一段对话...", "(停顿...)", multiple-choice questions/options, etc.
2. INSERT a standalone line containing ONLY "$" between different listening sections/dialogues (NEVER put "$" before the first section or after the last section).
3. STANDARDIZE speaker labels:
   - Female speaker ("W:", "W：", "Woman:", "Female:", "Girl:") -> "W: "
   - Male speaker ("M:", "M：", "Man:", "Male:", "Boy:") -> "M: "
   - Monologues / announcements without a speaker label -> keep NO prefix.
4. MERGE accidental line breaks inside the same speaker's turn into a single line.
5. DO NOT rewrite, summarize, translate, or omit ANY spoken English words! Preserve the exact original English text faithfully.

Return STRICT JSON ONLY:
{
  "formatted": "W: ...\\nM: ...\\n$\\nW: ...\\nM: ..."
}`;

const SECTION_HEADER_REGEX =
  /^(?:text|conversation|dialogue|passage|section|part|question|q|音频|听力|材料|对话|独白)\s*[\d一二三四五六七八九十]+[\s.:：\-—]*$/i;

const CHINESE_NOISE_REGEX = /^(?:听下面|请听|回答第|每段对话|每段独白|你将有|现在你有|停顿|（停顿|\(停顿)/;

/**
 * Deterministic rule-based formatter (instant, lossless, works even when LLM is offline).
 */
export function fallbackFormatExamTranscript(raw: string): string {
  const lines = raw.split(/\r?\n/);
  const sections: string[][] = [];
  let current: string[] = [];

  const flushSection = () => {
    if (current.length > 0) {
      sections.push(current);
      current = [];
    }
  };

  for (const rawLine of lines) {
    const trimmed = rawLine.trim();

    if (!trimmed) {
      // Blank line between turns or sections: if previous was a full dialogue and next starts with header, header handles split
      continue;
    }

    if (trimmed === '$' || SECTION_HEADER_REGEX.test(trimmed)) {
      flushSection();
      continue;
    }

    if (CHINESE_NOISE_REGEX.test(trimmed)) {
      continue;
    }

    // Normalize speaker prefixes
    const femaleMatch = trimmed.match(/^(?:W|Woman|Female|Girl)\s*[:：]\s*(.+)$/i);
    if (femaleMatch) {
      current.push(`W: ${femaleMatch[1].trim()}`);
      continue;
    }

    const maleMatch = trimmed.match(/^(?:M|Man|Male|Boy)\s*[:：]\s*(.+)$/i);
    if (maleMatch) {
      current.push(`M: ${maleMatch[1].trim()}`);
      continue;
    }

    // Continuation line of a wrapped speaker turn (if current line has no speaker label and previous line has W:/M: and didn't look like a monologue)
    if (
      current.length > 0 &&
      /^[WM]:\s/.test(current[current.length - 1]) &&
      !/^[A-Z]\.\s/.test(trimmed)
    ) {
      current[current.length - 1] = `${current[current.length - 1]} ${trimmed}`;
    } else {
      current.push(trimmed);
    }
  }

  flushSection();
  return sections.map((sec) => sec.join('\n')).join('\n$\n');
}

function countEnglishWords(text: string): number {
  return (text.match(/[A-Za-z]+/g) || []).length;
}

export async function formatExamTranscriptWithLLM(
  rawText: string,
  settings: LLMSettings
): Promise<{ formatted: string; usedFallback: boolean; error?: string }> {
  const clean = rawText.trim();
  if (!clean) return { formatted: '', usedFallback: true };

  // Pre-compute deterministic fallback as safety net
  const ruleResult = fallbackFormatExamTranscript(clean);

  try {
    const resp = await callLLMJson<{ formatted?: string }>(
      settings,
      [
        { role: 'system', content: FORMAT_SYSTEM_PROMPT },
        { role: 'user', content: clean },
      ],
      { temperature: 0.05, timeoutMs: 60000 }
    );

    const formatted = (resp?.formatted || '').trim();
    if (!formatted) throw new Error('Empty formatted output');

    // Guard against LLM truncation on long transcripts:
    // if LLM dropped more than 25% of the English words compared to ruleResult, prefer lossless ruleResult
    const ruleWords = countEnglishWords(ruleResult);
    const llmWords = countEnglishWords(formatted);
    if (ruleWords > 20 && llmWords < ruleWords * 0.75) {
      console.warn(
        `[ExamFormatter] LLM output truncated (${llmWords}/${ruleWords} words), using lossless rule formatter`
      );
      return { formatted: ruleResult, usedFallback: true };
    }

    // Clean up any accidental leading/trailing $ lines
    const normalized = formatted
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter((l) => l.length > 0)
      .join('\n')
      .replace(/^\$\n+/, '')
      .replace(/\n+\$$/, '');

    return { formatted: normalized, usedFallback: false };
  } catch (err: any) {
    console.warn('[ExamFormatter] LLM failed, using rule fallback:', err?.message);
    return {
      formatted: ruleResult,
      usedFallback: true,
      error: err?.message,
    };
  }
}
