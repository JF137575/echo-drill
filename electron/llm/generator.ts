import {
  ExamOptionKey,
  ExamQuestion,
  LLMSettings,
  MaterialGenerateRequest,
  MaterialGenerateResult,
  PromptSettings,
  WeaknessItem,
} from '../types';
import { countEnglishWords, DIFFICULTY_PROFILES } from './difficulty';
import { DEFAULT_PROMPTS, resolvePrompt } from './prompts';
import { callLLMJson } from './provider';

const STYLE_DESC: Record<MaterialGenerateRequest['style'], string> = {
  sentences:
    'Standalone listening sentences (one sentence per line, no speaker prefixes)',
  dialogue:
    'Gaokao Text 1–5 short dialogue style (2–3 crisp alternating "W: " and "M: " turns per section; 1 question per section)',
  long_dialogue:
    'Gaokao Text 6–9 extended conversation style (6–10 alternating "W: " and "M: " turns per section; 2–3 questions per section)',
  monologue:
    'Gaokao Text 10 monologue / campus announcement / museum or lecture introduction (4–7 natural spoken sentences per section, no speaker prefixes; 3–4 questions per section)',
  mixed:
    'Realistic Gaokao listening test mix: short dialogues (W:/M:, 1 question each) first, then extended dialogues (2–3 questions each), and ending with a monologue/announcement (3–4 questions)',
};

const EXAM_QUESTIONS_SYSTEM_PROMPT = `You are an experienced Chinese senior high school English listening exam writer (Gaokao standard).
Given numbered listening script sections (Text 1, Text 2, ...), write authentic 3-option (A/B/C) multiple-choice listening comprehension questions for EVERY section.

RULES:
1. Follow Gaokao question counts based on section length:
   - Short dialogue (2–4 lines): 1 question
   - Long dialogue (5+ lines): 2–3 questions
   - Monologue / announcement (without W:/M:): 2–4 questions (1 question if only 1–2 short sentences)
2. Write natural Gaokao English question stems ("What...", "Where...", "Why...", "When...", "How...", "What does the man mean?", "What is the probable relationship...").
3. Provide EXACTLY 3 concise English options per question WITHOUT "A./B./C." prefixes.
4. Set "answer" to "A", "B", or "C" with balanced distribution and ONE unambiguously correct answer.
5. Give a concise Chinese "explanation" (1–2 sentences) and a short verbatim English "evidence" quote from that section's script.
6. Match every section by its 0-based "sectionIndex" (Text 1 -> 0, Text 2 -> 1, ...).

Return STRICT JSON ONLY:
{
  "questions": [
    {
      "sectionIndex": 0,
      "question": "Where should the woman get off?",
      "options": [
        "At Central Station.",
        "At Platform No.4.",
        "At the last stop."
      ],
      "answer": "B",
      "explanation": "男士说明这是快车，女士需在4号站台下车换乘慢车。",
      "evidence": "You'll need to get off at Platform No.4 and transfer to the local train."
    }
  ]
}`;

function cleanReadingLine(line: string, allowSpeaker: boolean): string {
  let out = line.trim();
  if (!out || out === '$') return '';
  // Strip accidental list numbering like "1. " or "- "
  out = out.replace(/^(?:\d+[.)、]\s*|[-*•]\s+)/, '').trim();
  if (!allowSpeaker) {
    out = out.replace(/^(?:W|M|Woman|Man|Speaker\s*\d*)\s*[:：]\s*/i, '').trim();
  } else {
    out = out
      .replace(/^(?:W|Woman|Female|Girl)\s*[:：]\s*/i, 'W: ')
      .replace(/^(?:M|Man|Male|Boy)\s*[:：]\s*/i, 'M: ');
  }
  return out;
}

function cleanSectionScript(raw: string): string {
  return raw
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length > 0 && l !== '$')
    .filter((l) => !/^(?:text|section|part|conversation|dialogue|passage)\s*\d+[\s.:：-]*$/i.test(l))
    .map((l) => {
      const cleaned = l.replace(/^(?:\d+[.)、]\s*|[-*•]\s+)/, '').trim();
      return cleaned
        .replace(/^(?:W|Woman|Female|Girl)\s*[:：]\s*/i, 'W: ')
        .replace(/^(?:M|Man|Male|Boy)\s*[:：]\s*/i, 'M: ');
    })
    .filter((l) => l.length > 0)
    .join('\n');
}

function cleanExamContent(raw: string): string {
  const lines = raw
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length > 0)
    .filter((l) => !/^(?:text|section|part|conversation|dialogue|passage)\s*\d+[\s.:：-]*$/i.test(l))
    .map((l) => {
      if (l === '$') return '$';
      const cleaned = l.replace(/^(?:\d+[.)、]\s*|[-*•]\s+)/, '').trim();
      return cleaned
        .replace(/^(?:W|Woman|Female|Girl)\s*[:：]\s*/i, 'W: ')
        .replace(/^(?:M|Man|Male|Boy)\s*[:：]\s*/i, 'M: ');
    });

  // Deduplicate consecutive "$" and trim leading/trailing "$"
  const normalized: string[] = [];
  for (const line of lines) {
    if (line === '$' && (normalized.length === 0 || normalized[normalized.length - 1] === '$')) {
      continue;
    }
    normalized.push(line);
  }
  while (normalized.length > 0 && normalized[normalized.length - 1] === '$') {
    normalized.pop();
  }
  return normalized.join('\n');
}

function cleanOptionText(raw: unknown): string {
  return String(raw ?? '')
    .trim()
    .replace(/^[A-Ca-c]\s*[.、:：)\]]\s*/, '')
    .trim();
}

function parseOptions(rawOptions: unknown): [string, string, string] | null {
  let list: string[] = [];
  if (Array.isArray(rawOptions)) {
    list = rawOptions.map(cleanOptionText).filter(Boolean);
  } else if (rawOptions && typeof rawOptions === 'object') {
    const obj = rawOptions as Record<string, unknown>;
    const a = cleanOptionText(obj.A ?? obj.a);
    const b = cleanOptionText(obj.B ?? obj.b);
    const c = cleanOptionText(obj.C ?? obj.c);
    list = [a, b, c].filter(Boolean);
  }
  if (list.length < 3) return null;
  return [list[0], list[1], list[2]];
}

function parseAnswerKey(rawAnswer: unknown, options: [string, string, string]): ExamOptionKey {
  if (typeof rawAnswer === 'number') {
    if (rawAnswer === 0) return 'A';
    if (rawAnswer === 1) return 'B';
    if (rawAnswer === 2) return 'C';
  }
  const str = String(rawAnswer ?? '').trim();
  const letterMatch = str.match(/^([A-Ca-c])(?:\s*[.、:：)\]]|\b)/);
  if (letterMatch) {
    return letterMatch[1].toUpperCase() as ExamOptionKey;
  }
  const normalized = cleanOptionText(str).toLowerCase();
  if (normalized) {
    const exactIdx = options.findIndex((opt) => opt.toLowerCase() === normalized);
    if (exactIdx === 0) return 'A';
    if (exactIdx === 1) return 'B';
    if (exactIdx === 2) return 'C';
  }
  return 'A';
}

function normalizeQuestion(
  raw: any,
  sectionIndex: number,
  number: number
): ExamQuestion | null {
  if (!raw || typeof raw !== 'object') return null;
  const questionText = String(raw.question ?? raw.stem ?? raw.prompt ?? '')
    .trim()
    .replace(/^\d+\s*[.、:：)]\s*/, '')
    .trim();
  if (!questionText) return null;

  const options = parseOptions(raw.options ?? raw.choices);
  if (!options) return null;

  const answer = parseAnswerKey(raw.answer ?? raw.correct ?? raw.correctAnswer, options);
  const explanation = String(raw.explanation ?? raw.analysis ?? raw.reason ?? '').trim();
  const evidence = String(raw.evidence ?? raw.quote ?? '').trim() || undefined;

  return {
    id: `eq_${sectionIndex}_${number}_${Date.now().toString(36)}`,
    sectionIndex,
    number,
    question: questionText,
    options,
    answer,
    explanation: explanation || '请结合本段听力原稿核对关键信息。',
    evidence,
  };
}

function splitScriptSections(scriptText: string): string[] {
  const sections: string[] = [];
  let current: string[] = [];
  for (const rawLine of scriptText.split(/\r?\n/)) {
    const trimmed = rawLine.trim();
    if (!trimmed) continue;
    if (trimmed === '$') {
      if (current.length > 0) {
        sections.push(current.join('\n'));
        current = [];
      }
      continue;
    }
    current.push(trimmed);
  }
  if (current.length > 0) {
    sections.push(current.join('\n'));
  }
  return sections;
}

export async function generateExamQuestionsWithLLM(
  scriptText: string,
  llmSettings: LLMSettings,
  difficulty?: MaterialGenerateRequest['difficulty']
): Promise<ExamQuestion[]> {
  const sections = splitScriptSections(scriptText);
  if (sections.length === 0) {
    throw new Error('请先输入有效的听力文本再生成题目');
  }

  const numberedScript = sections
    .map((sec, idx) => `Text ${idx + 1} (sectionIndex: ${idx}):\n${sec}`)
    .join('\n\n');

  const userPrompt = [
    difficulty ? `Question difficulty ${DIFFICULTY_PROFILES[difficulty].label}: ${DIFFICULTY_PROFILES[difficulty].questions}` : '',
    'Use the script as given. Apply the difficulty to what the listener must understand, the wording of stems and options, and the plausibility of distractors. Keep every answer grounded in the script. Use a simpler question if the script has insufficient evidence for a harder inference.',
    `Total sections: ${sections.length}`,
    '',
    numberedScript,
  ]
    .filter(Boolean)
    .join('\n');

  const resp = await callLLMJson<{
    questions?: any[];
    sections?: Array<{ sectionIndex?: number; questions?: any[] }>;
  }>(
    llmSettings,
    [
      { role: 'system', content: EXAM_QUESTIONS_SYSTEM_PROMPT },
      { role: 'user', content: userPrompt },
    ],
    { temperature: 0.5, timeoutMs: 150000 }
  );

  const normalized: ExamQuestion[] = [];
  let seq = 1;

  if (Array.isArray(resp?.questions)) {
    for (const rawQ of resp.questions) {
      const rawIdx = Number(rawQ?.sectionIndex ?? rawQ?.section ?? 0);
      const secIdx = Number.isFinite(rawIdx)
        ? Math.max(0, Math.min(sections.length - 1, Math.floor(rawIdx)))
        : 0;
      const q = normalizeQuestion(rawQ, secIdx, seq);
      if (q) {
        normalized.push(q);
        seq++;
      }
    }
  } else if (Array.isArray(resp?.sections)) {
    resp.sections.forEach((sec, idx) => {
      const secIdx = Math.max(0, Math.min(sections.length - 1, Number(sec?.sectionIndex ?? idx)));
      if (!Array.isArray(sec?.questions)) return;
      for (const rawQ of sec.questions) {
        const q = normalizeQuestion(rawQ, secIdx, seq);
        if (q) {
          normalized.push(q);
          seq++;
        }
      }
    });
  }

  // Sort by sectionIndex while keeping original relative order, then re-number 1..N
  normalized.sort((a, b) => a.sectionIndex - b.sectionIndex || a.number - b.number);
  normalized.forEach((q, idx) => {
    q.number = idx + 1;
  });

  if (normalized.length === 0) {
    throw new Error('模型未返回有效题目，请重试或检查模型连接');
  }

  return normalized;
}

export async function generateMaterialWithLLM(
  req: MaterialGenerateRequest,
  llmSettings: LLMSettings,
  prompts: PromptSettings,
  weaknesses: WeaknessItem[]
): Promise<MaterialGenerateResult> {
  const topic = (req.topic || '').trim();
  const count = Math.max(1, Math.min(req.mode === 'reading' ? 20 : 10, Math.floor(req.count) || 6));
  const includeQuestions = req.mode === 'exam' && req.includeQuestions !== false;
  const profile = DIFFICULTY_PROFILES[req.difficulty];
  const [minWords, maxWords] = profile.words;
  const standaloneReading = req.mode === 'reading' && req.style === 'sentences';
  const wordLimit = standaloneReading
    ? `Each line must contain one sentence of ${minWords}–${maxWords} words. Count the words in each line before returning JSON.`
    : `Aim for ${minWords}–${maxWords} words per complete sentence. Keep every complete sentence at or below ${maxWords} words. Brief, natural dialogue replies may be shorter.`;

  const pickedWeaknesses = req.includeWeaknesses
    ? [...weaknesses]
        .sort((a, b) => a.accuracy - b.accuracy || b.total_missed - a.total_missed)
        .slice(0, 6)
        .map((w) => w.text)
    : [];

  const systemPrompt =
    req.mode === 'reading'
      ? resolvePrompt(prompts.readingGenerate, DEFAULT_PROMPTS.readingGenerate)
      : resolvePrompt(prompts.examGenerate, DEFAULT_PROMPTS.examGenerate);

  const userPrompt = [
    `Mode: ${req.mode === 'reading' ? 'Reading sentence drill' : 'Multi-section listening exam script'}`,
    topic
      ? `Topic / Scenario focus: ${topic}`
      : req.mode === 'exam'
      ? ['b2_c1', 'c1', 'c1_c2', 'c2', 'nether'].includes(req.difficulty)
        ? 'Scenario Diversity: Every section MUST cover a distinct, mature scenario fitting the advanced tier (e.g. workplace negotiation, academic seminar, podcast interview, policy/tech debate, legal/financial briefing, cultural critique). Do NOT repeat topics.'
        : 'Scenario Diversity: Every section MUST cover a completely different realistic everyday/campus scenario (e.g. daily plans, campus life, travel/transport, shopping/dining, booking/services, health/lifestyle, arts/culture, science/nature). Do NOT repeat topics.'
      : 'Scenario Diversity: Vary scenarios naturally across lines to match the requested difficulty tier.',
    `Audio language at ${profile.label}: ${profile.language}`,
    wordLimit,
    req.mode === 'exam' && req.style === 'dialogue'
      ? `Keep each short-dialogue turn to at most ${maxWords} words total, excluding the speaker label.`
      : '',
    req.mode === 'reading'
      ? req.style === 'dialogue'
        ? 'Style: Natural short conversation. Put one W: or M: turn on each line and alternate speakers.'
        : 'Style: Independent sentences written to be heard. Use no speaker labels.'
      : `Style: ${STYLE_DESC[req.style]}. Use the selected difficulty for the language and questions throughout.`,
    req.mode === 'reading'
      ? `Target count: exactly ${count} lines.`
      : `Target count: exactly ${count} sections.`,
    req.mode === 'exam'
      ? includeQuestions
        ? `Questions at ${profile.label}: ${profile.questions} Use the requested exam format with three options, Chinese explanations and verbatim English evidence for every section.`
        : 'Questions: NO — Do NOT generate questions (leave "questions": [] for every section).'
      : '',
    pickedWeaknesses.length > 0
      ? `Target words/phrases to weave in naturally: ${pickedWeaknesses.join(', ')}`
      : '',
    req.extraInstruction?.trim()
      ? `Additional requirements: ${req.extraInstruction.trim()}`
      : '',
  ]
    .filter(Boolean)
    .join('\n');

  const generate = (reminder = '') => callLLMJson<{
    lines?: string[];
    content?: string;
    text?: string;
    sections?: Array<{ script?: string; content?: string; text?: string; lines?: string[]; questions?: any[] }>;
    questions?: any[];
  }>(
    llmSettings,
    [
      { role: 'system', content: systemPrompt },
      { role: 'user', content: reminder ? `${userPrompt}\n${reminder}` : userPrompt },
    ],
    { temperature: 0.72, timeoutMs: includeQuestions ? 180000 : 120000 }
  );
  const resp = await generate();

  if (req.mode === 'reading') {
    const allowSpeaker = req.style === 'dialogue';
    const getReadingLines = (response: typeof resp): string[] => {
      const rawLines = Array.isArray(response?.lines)
        ? response.lines
        : typeof response?.content === 'string'
          ? response.content.split(/\r?\n/)
          : typeof response?.text === 'string'
            ? response.text.split(/\r?\n/)
            : [];
      return rawLines.map((line) => cleanReadingLine(String(line ?? ''), allowSpeaker)).filter(Boolean);
    };

    let cleanedLines = getReadingLines(resp);
    if (standaloneReading && Array.isArray(resp?.lines) && cleanedLines.length > 0 && !req.extraInstruction?.trim()) {
      const wordsOutsideRange = (lines: string[]) => lines.reduce((total, line) => {
        const words = countEnglishWords(line);
        return total + Math.max(0, minWords - words, words - maxWords);
      }, 0);
      const initialDeviation = wordsOutsideRange(cleanedLines);
      if (initialDeviation > 0) {
        try {
          const retry = await generate(`Check each draft sentence by counting its words. Shorten or expand it as needed to fit ${minWords}–${maxWords} words. Return all ${count} lines in JSON after checking each one.`);
          const retryLines = getReadingLines(retry);
          if (retryLines.length === count && wordsOutsideRange(retryLines) < initialDeviation) {
            cleanedLines = retryLines;
          }
        } catch (err) {
          console.warn('[Generator] Difficulty retry failed:', err);
        }
      }
    }

    if (cleanedLines.length === 0) {
      throw new Error('模型未返回有效句子，请检查模型状态或提示词格式');
    }

    const text = cleanedLines.join('\n');
    const lower = text.toLowerCase();
    const usedWeaknesses = pickedWeaknesses.filter((w) =>
      lower.includes(w.replace(/\.\.\./g, '').trim().toLowerCase())
    );
    return { text, itemCount: cleanedLines.length, usedWeaknesses };
  }

  // Exam mode: prefer structured "sections" response (script + matching questions)
  let text = '';
  let questions: ExamQuestion[] = [];

  if (Array.isArray(resp?.sections) && resp.sections.length > 0) {
    const cleanedSections: string[] = [];
    let qSeq = 1;

    for (const sec of resp.sections) {
      const rawSecScript =
        typeof sec?.script === 'string'
          ? sec.script
          : typeof sec?.content === 'string'
          ? sec.content
          : typeof sec?.text === 'string'
          ? sec.text
          : Array.isArray(sec?.lines)
          ? sec.lines.map((l) => String(l ?? '')).join('\n')
          : '';

      const cleaned = cleanSectionScript(rawSecScript);
      if (!cleaned) continue;

      const secIdx = cleanedSections.length;
      cleanedSections.push(cleaned);

      if (includeQuestions && Array.isArray(sec?.questions)) {
        for (const rawQ of sec.questions) {
          const q = normalizeQuestion(rawQ, secIdx, qSeq);
          if (q) {
            questions.push(q);
            qSeq++;
          }
        }
      }
    }

    text = cleanedSections.join('\n$\n');
  } else {
    const rawContent =
      typeof resp?.content === 'string'
        ? resp.content
        : Array.isArray(resp?.lines)
        ? resp.lines.map((l) => String(l ?? '')).join('\n')
        : typeof resp?.text === 'string'
        ? resp.text
        : '';

    text = cleanExamContent(rawContent);

    if (includeQuestions && Array.isArray(resp?.questions) && text) {
      const secCount = splitScriptSections(text).length;
      let qSeq = 1;
      for (const rawQ of resp.questions) {
        const rawIdx = Number(rawQ?.sectionIndex ?? rawQ?.section ?? 0);
        const secIdx = Number.isFinite(rawIdx)
          ? Math.max(0, Math.min(secCount - 1, Math.floor(rawIdx)))
          : 0;
        const q = normalizeQuestion(rawQ, secIdx, qSeq);
        if (q) {
          questions.push(q);
          qSeq++;
        }
      }
    }
  }

  if (!text) {
    throw new Error('模型未返回有效听力文本，请检查模型状态或提示词格式');
  }

  // Seamless fallback: if user wants questions (e.g. customized older examGenerate prompt), generate them now
  if (includeQuestions && questions.length === 0) {
    try {
      questions = await generateExamQuestionsWithLLM(text, llmSettings, req.difficulty);
    } catch (err) {
      console.warn('[Generator] Fallback question generation failed:', err);
    }
  }

  const sectionCount = splitScriptSections(text).length;
  const lower = text.toLowerCase();
  const usedWeaknesses = pickedWeaknesses.filter((w) =>
    lower.includes(w.replace(/\.\.\./g, '').trim().toLowerCase())
  );

  return {
    text,
    itemCount: sectionCount,
    usedWeaknesses,
    questions: includeQuestions ? questions : undefined,
  };
}
