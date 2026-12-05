import { LLMSettings } from '../types';
import { callLLMJson } from './provider';

const FORMAT_SYSTEM_PROMPT = `You are a precision English listening transcript formatter.

Convert messy raw listening exam transcripts into clean EchoDrill Exam Mode format:

STRICT RULES:
1. PRESERVE EXACT CHRONOLOGICAL ORDER: NEVER swap, reorder, or rearrange lines or speakers! If "M:" speaks before "W:", "M:" MUST remain first.
2. REMOVE all section headers and non-spoken metadata: "Text 1", "Text 2", "Text 3", "Section A", "Conversation 1", "听下面一段对话...", "(停顿...)", multiple-choice questions/options (e.g. "1. What... A. ... B. ... C. ..."), etc.
3. INSERT a standalone line containing ONLY "$" between different listening sections/dialogues (NEVER put "$" before the first section or after the last section).
4. STANDARDIZE speaker labels:
   - Female speaker ("W:", "W：", "Woman:", "Female:", "Girl:") -> "W: "
   - Male speaker ("M:", "M：", "Man:", "Male:", "Boy:") -> "M: "
   - Monologues / announcements without a speaker label -> keep NO prefix.
5. MERGE accidental line breaks inside the same speaker's turn into a single line.
6. DO NOT rewrite, summarize, translate, or omit ANY spoken English words!

Return STRICT JSON ONLY:
{
  "formatted": "M: ...\\nW: ...\\n$\\nW: ...\\nM: ..."
}`;

const SECTION_HEADER_REGEX =
  /^(?:text|conversation|dialogue|passage|section|part|question|q|音频|听力|材料|对话|独白)\s*[\d一二三四五六七八九十]+[\s.:：\-—]*$/i;

const CHINESE_NOISE_REGEX =
  /^(?:听下面|请听|回答第|每段对话|每段独白|你将有|现在你有|停顿|（停顿|\(停顿)/;

const MCQ_OPTION_REGEX = /^[A-D]\s*[.、)）]\s+/;

/**
 * Deterministic rule-based formatter (instant, 100% lossless, strictly preserves line order).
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
    if (!trimmed) continue;

    if (trimmed === '$' || SECTION_HEADER_REGEX.test(trimmed)) {
      flushSection();
      continue;
    }

    if (CHINESE_NOISE_REGEX.test(trimmed) || MCQ_OPTION_REGEX.test(trimmed)) {
      continue;
    }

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

    // Merge wrapped continuation lines belonging to the previous speaker
    if (current.length > 0 && /^[WM]:\s/.test(current[current.length - 1])) {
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

/**
 * Checks whether the transcript already has clean Text N / W: / M: structure
 * (no multiple-choice questions or unknown custom speaker labels), where deterministic
 * formatting is 100% accurate, instant, and immune to LLM reordering.
 */
function isCleanStructuredTranscript(raw: string): boolean {
  const nonEmpty = raw
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  if (nonEmpty.length === 0) return false;

  const hasSectionHeader = nonEmpty.some((l) => l === '$' || SECTION_HEADER_REGEX.test(l));
  const hasStandardSpeakers = nonEmpty.some((l) =>
    /^(?:W|M|Woman|Man|Female|Male)\s*[:：]\s+/i.test(l)
  );
  const hasMcqNoise = nonEmpty.some((l) => MCQ_OPTION_REGEX.test(l) || /^\d+\.\s+/.test(l));

  return hasSectionHeader && hasStandardSpeakers && !hasMcqNoise;
}

/**
 * Verifies that the LLM output did not swap or reorder lines relative to the original input.
 */
function preservesOrder(originalRaw: string, formatted: string): boolean {
  const lowerOrig = originalRaw.toLowerCase();
  const outLines = formatted
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length > 0 && l !== '$');

  let lastPos = -1;
  for (const line of outLines) {
    const body = line.replace(/^[WM]:\s*/i, '').trim().toLowerCase();
    // Match first 24 chars of the line inside the original text
    const probe = body.slice(0, Math.min(24, body.length));
    if (probe.length < 8) continue;
    const pos = lowerOrig.indexOf(probe);
    if (pos !== -1) {
      if (pos < lastPos) {
        return false; // Detected line reordering/swapping!
      }
      lastPos = pos;
    }
  }
  return true;
}

export async function formatExamTranscriptWithLLM(
  rawText: string,
  settings: LLMSettings
): Promise<{ formatted: string; usedFallback: boolean; error?: string }> {
  const clean = rawText.trim();
  if (!clean) return { formatted: '', usedFallback: true };

  const ruleResult = fallbackFormatExamTranscript(clean);

  // Fast, 100% lossless path for standard Text 1/2 + W:/M: exam transcripts
  if (isCleanStructuredTranscript(clean)) {
    return { formatted: ruleResult, usedFallback: true };
  }

  try {
    const resp = await callLLMJson<{ formatted?: string }>(
      settings,
      [
        { role: 'system', content: FORMAT_SYSTEM_PROMPT },
        { role: 'user', content: clean },
      ],
      { temperature: 0.0, timeoutMs: 60000 }
    );

    const formatted = (resp?.formatted || '').trim();
    if (!formatted) throw new Error('Empty formatted output');

    const ruleWords = countEnglishWords(ruleResult);
    const llmWords = countEnglishWords(formatted);

    // Guard against truncation OR speaker/line reordering
    if (
      (ruleWords > 20 && llmWords < ruleWords * 0.75) ||
      !preservesOrder(clean, formatted)
    ) {
      console.warn('[ExamFormatter] LLM output truncated or reordered, using lossless rule result');
      return { formatted: ruleResult, usedFallback: true };
    }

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
