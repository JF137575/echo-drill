import { LLMSettings, SemanticUnit } from '../types';
import { DEFAULT_PROMPTS, resolvePrompt } from './prompts';
import { callLLMJson } from './provider';

const putInPlaceMeaning = '落实；实施；放到位';
const COMMON_PHRASES: Array<{ phrase: string; meaning: string; inflections?: string[] }> = [
  { phrase: "i'm afraid not", meaning: '恐怕不是' },
  { phrase: 'in the middle of', meaning: '在……中间' },
  { phrase: 'turn out to be', meaning: '结果是', inflections: ['turned', 'turns', 'turning'] },
  { phrase: 'on the other hand', meaning: '另一方面' },
  { phrase: 'as a matter of fact', meaning: '事实上' },
  { phrase: 'take care of', meaning: '照顾；处理' },
  { phrase: 'come up with', meaning: '想出；提出' },
  { phrase: 'the way to', meaning: '去……的路' },
  { phrase: 'put in place', meaning: putInPlaceMeaning, inflections: ['puts', 'putting'] },
  { phrase: 'a bunch of', meaning: '一群；一堆' },
  { phrase: 'a couple of', meaning: '几个；一对' },
  { phrase: 'a lot of', meaning: '许多' },
  { phrase: 'as well as', meaning: '以及；和' },
  { phrase: 'in order to', meaning: '为了' },
  { phrase: 'instead of', meaning: '而不是' },
  { phrase: 'kind of', meaning: '有点儿' },
  { phrase: 'sort of', meaning: '有几分' },
  { phrase: 'figure out', meaning: '弄清楚' },
  { phrase: 'go over', meaning: '仔细检查' },
  { phrase: 'end up', meaning: '最终成为' },
  { phrase: 'give up', meaning: '放弃' },
  { phrase: 'look for', meaning: '寻找' },
  { phrase: 'at least', meaning: '至少' },
  { phrase: 'right now', meaning: '现在；立刻' },
  { phrase: 'so far', meaning: '到目前为止' },
  { phrase: 'make sense', meaning: '讲得通' },
  { phrase: 'used to', meaning: '过去常常' },
  { phrase: 'no matter', meaning: '无论' },
  { phrase: 'deal with', meaning: '处理；应对' },
  { phrase: 'point out', meaning: '指出' },
  { phrase: 'carry out', meaning: '执行' },
  { phrase: 'find out', meaning: '查明' },
  { phrase: 'get rid of', meaning: '摆脱' },
  { phrase: 'in fact', meaning: '事实上' },
  { phrase: 'of course', meaning: '当然' },
  { phrase: 'by the way', meaning: '顺便说一下' },
  { phrase: 'all of a sudden', meaning: '突然' },
  { phrase: 'put off', meaning: '推迟；使反感' },
  { phrase: 'turn off', meaning: '关闭；使反感', inflections: ['turned', 'turns', 'turning'] },
];

const phrasePatterns = COMMON_PHRASES.map(({ phrase, meaning, inflections = [] }) => {
  const [head, ...tail] = phrase.split(' ');
  return { phrase, meaning, heads: new Set([head, ...inflections]), tail };
}).sort((a, b) => b.tail.length - a.tail.length);

const PUNCT_REGEX = /^[.,!?;:"'()[\]{}—–\-…]+$/;

// Preserves No.4 / No. 4 / U.S. / Mr. / Dr. / 3.14 / a.m. / contractions as intact tokens
const SMART_TOKEN_REGEX =
  /\b(?:No|Num|Fig|Vol|Ch|Sec)\.\s?\d+|\b(?:Mr|Mrs|Ms|Dr|Prof|Jr|Sr|St|vs|etc|e\.g|i\.e)\.|(?:\b[A-Za-z]\.){2,}|\d+(?:\.\d+)+|[A-Za-z0-9]+(?:['’-][A-Za-z0-9]+)*|[^\sA-Za-z0-9]+/gi;

const ABBREV_END_REGEX = /\b(?:Mr|Mrs|Ms|Dr|Prof|Jr|Sr|St|vs|etc|No|Fig|Vol|U\.S|U\.K|a\.m|p\.m|e\.g|i\.e)\.$/i;

interface RawLLMUnit {
  surface: string;
  normalized?: string;
  unit_type?: string;
  pos?: string;
  meaning?: string;
  group_id?: string | null;
}

/**
 * Aligns LLM-produced semantic units against the exact original sentence string
 * so no characters are dropped, duplicated, or altered, and punctuation is cleanly separated
 * while preserving intact expressions like No.4, Mr., U.S., 3.14.
 */
export function alignUnitsToSentence(sentence: string, rawUnits: RawLLMUnit[]): SemanticUnit[] {
  const result: SemanticUnit[] = [];
  let cursor = 0;
  let seq = 1;

  const pushPunctOrGap = (segment: string) => {
    const trimmed = segment.trim();
    if (!trimmed) return;
    const tokens = trimmed.match(SMART_TOKEN_REGEX) || [];
    for (const tok of tokens) {
      const isPunct = PUNCT_REGEX.test(tok);
      const isNumberCode = /^(?:No|Num|Fig|Vol|Ch|Sec)\.\s?\d+$/i.test(tok);
      result.push({
        id: `u${seq++}`,
        surface: tok,
        normalized: tok.toLowerCase().replace(/\s+/g, ''),
        unit_type: isNumberCode ? 'phrase' : 'word',
        pos: isPunct ? '' : isNumberCode ? 'num.' : '',
        meaning: isPunct ? '' : isNumberCode ? `第${tok.replace(/[^\d]/g, '')}号` : '',
        isPunctuation: isPunct,
      });
    }
  };

  for (const raw of rawUnits) {
    if (!raw || typeof raw.surface !== 'string') continue;
    let surface = raw.surface.trim();
    if (!surface) continue;

    // Strip leading punctuation
    const leadMatch = surface.match(/^([("'[“‘—–\-]+)(.+)$/);
    let leadingPunct = '';
    if (leadMatch && !PUNCT_REGEX.test(surface)) {
      leadingPunct = leadMatch[1];
      surface = leadMatch[2];
    }

    // Strip trailing punctuation ONLY if it is NOT an abbreviation like Mr. / U.S. / a.m.
    let trailingPunct = '';
    if (!PUNCT_REGEX.test(surface) && !ABBREV_END_REGEX.test(surface)) {
      const trailMatch = surface.match(/^(.+?)([.,!?;:)"'\]”’…]+)$/);
      if (trailMatch) {
        surface = trailMatch[1];
        trailingPunct = trailMatch[2];
      }
    }

    const searchTarget = leadingPunct + surface;
    const idx = sentence.toLowerCase().indexOf(searchTarget.toLowerCase(), cursor);

    if (idx === -1) {
      const idx2 = sentence.toLowerCase().indexOf(surface.toLowerCase(), cursor);
      if (idx2 === -1) continue;
      if (idx2 > cursor) {
        pushPunctOrGap(sentence.slice(cursor, idx2));
      }
      const exactSurface = sentence.slice(idx2, idx2 + surface.length);
      cursor = idx2 + surface.length;
      if (PUNCT_REGEX.test(exactSurface)) {
        result.push({
          id: `u${seq++}`,
          surface: exactSurface,
          normalized: exactSurface,
          unit_type: 'word',
          pos: '',
          meaning: '',
          isPunctuation: true,
        });
      } else {
        const isPhrase =
          raw.unit_type === 'phrase' || exactSurface.includes(' ') || Boolean(raw.group_id);
        result.push({
          id: `u${seq++}`,
          surface: exactSurface,
          normalized: (raw.normalized || exactSurface).trim().toLowerCase(),
          unit_type: isPhrase ? 'phrase' : 'word',
          pos: raw.pos || (isPhrase ? 'phr.' : ''),
          meaning: (raw.meaning || '').trim(),
          group_id: raw.group_id || undefined,
        });
      }
      continue;
    }

    if (idx > cursor) {
      pushPunctOrGap(sentence.slice(cursor, idx));
    }

    if (leadingPunct) {
      result.push({
        id: `u${seq++}`,
        surface: sentence.slice(idx, idx + leadingPunct.length),
        normalized: leadingPunct,
        unit_type: 'word',
        pos: '',
        meaning: '',
        isPunctuation: true,
      });
    }

    const bodyStart = idx + leadingPunct.length;
    const exactSurface = sentence.slice(bodyStart, bodyStart + surface.length);
    cursor = bodyStart + surface.length;

    if (PUNCT_REGEX.test(exactSurface)) {
      result.push({
        id: `u${seq++}`,
        surface: exactSurface,
        normalized: exactSurface,
        unit_type: 'word',
        pos: '',
        meaning: '',
        isPunctuation: true,
      });
    } else {
      const isPhrase =
        raw.unit_type === 'phrase' || exactSurface.includes(' ') || Boolean(raw.group_id);
      result.push({
        id: `u${seq++}`,
        surface: exactSurface,
        normalized: (raw.normalized || exactSurface).trim().toLowerCase(),
        unit_type: isPhrase ? 'phrase' : 'word',
        pos: raw.pos || (isPhrase ? 'phr.' : ''),
        meaning: (raw.meaning || '').trim(),
        group_id: raw.group_id || undefined,
      });
    }

    if (trailingPunct && sentence.slice(cursor, cursor + trailingPunct.length) === trailingPunct) {
      result.push({
        id: `u${seq++}`,
        surface: trailingPunct,
        normalized: trailingPunct,
        unit_type: 'word',
        pos: '',
        meaning: '',
        isPunctuation: true,
      });
      cursor += trailingPunct.length;
    }
  }

  if (cursor < sentence.length) {
    pushPunctOrGap(sentence.slice(cursor));
  }

  return result;
}

const webDictCache = new Map<string, { pos: string; meaning: string }>();

/**
 * Lightweight web dictionary lookup (Youdao suggest API) used ONLY if local LLM is unavailable,
 * so words still get real Chinese meanings instead of showing "离线模式".
 */
async function lookupWebDict(word: string): Promise<{ pos: string; meaning: string } | null> {
  const key = word.toLowerCase();
  if (webDictCache.has(key)) return webDictCache.get(key)!;
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 3000);
    const res = await fetch(
      `https://dict.youdao.com/suggest?num=1&ver=3.0&doctype=json&cache=false&le=en&q=${encodeURIComponent(key)}`,
      { signal: controller.signal }
    );
    clearTimeout(timer);
    if (!res.ok) return null;
    const data = (await res.json()) as any;
    const explain: string = data?.data?.entries?.[0]?.explain || '';
    if (!explain) return null;
    const posMatch = explain.match(/^([a-z]+\.)\s*(.+)$/i);
    const pos = posMatch ? posMatch[1] : '';
    const rawMeaning = (posMatch ? posMatch[2] : explain).split(/[；;，,]/)[0].trim().slice(0, 8);
    const hit = { pos, meaning: rawMeaning };
    webDictCache.set(key, hit);
    return hit;
  } catch {
    return null;
  }
}

function findPutInPlaceTail(tokens: string[], head: number): number | undefined {
  if (!['put', 'puts', 'putting'].includes(tokens[head])) return;
  for (let i = head + 1; i <= head + 9 && /^[a-z0-9]/.test(tokens[i] ?? ''); i++) {
    if (i > head + 1 && tokens[i] === 'in' && tokens[i + 1] === 'place' && tokens[i + 2] !== 'of') return i;
  }
}

/** Longest-match phrase dictionary with intact No.4 and abbreviations. */
export function parseLocalSentence(sentence: string): SemanticUnit[] {
  const tokens = sentence.match(SMART_TOKEN_REGEX) || [];
  const normalizedTokens = tokens.map((token) => token.toLowerCase().replaceAll('’', "'"));
  const units: SemanticUnit[] = [];
  let putInPlace: { tail: number; group: string } | undefined;
  let i = 0;
  let seq = 1;

  while (i < tokens.length) {
    if (putInPlace?.tail === i) {
      units.push({
        id: `u${seq++}`,
        surface: tokens.slice(i, i + 2).join(' '),
        normalized: 'put ... in place',
        unit_type: 'phrase',
        pos: '',
        meaning: '',
        group_id: putInPlace.group,
      });
      putInPlace = undefined;
      i += 2;
      continue;
    }

    if (PUNCT_REGEX.test(tokens[i])) {
      units.push({
        id: `u${seq++}`,
        surface: tokens[i],
        normalized: tokens[i],
        unit_type: 'word',
        pos: '',
        meaning: '',
        isPunctuation: true,
      });
      i++;
      continue;
    }

    if (/^(?:No|Num|Fig|Vol|Ch|Sec)\.\s?\d+$/i.test(tokens[i])) {
      units.push({
        id: `u${seq++}`,
        surface: tokens[i],
        normalized: tokens[i].toLowerCase().replace(/\s+/g, ''),
        unit_type: 'phrase',
        pos: 'num.',
        meaning: `第${tokens[i].replace(/[^\d]/g, '')}号`,
      });
      i++;
      continue;
    }

    const entry = phrasePatterns.find(({ heads, tail, phrase }) => (
      heads.has(normalizedTokens[i]) &&
      (!putInPlace || i + tail.length < putInPlace.tail) &&
      (phrase !== 'put in place' || normalizedTokens[i + 3] !== 'of') &&
      tail.every((word, index) => word === normalizedTokens[i + index + 1])
    ));
    if (entry) {
      const end = i + entry.tail.length + 1;
      units.push({
        id: `u${seq++}`,
        surface: tokens.slice(i, end).join(' '),
        normalized: entry.phrase,
        unit_type: 'phrase',
        pos: 'phr.',
        meaning: entry.meaning,
      });
      i = end;
      continue;
    }

    const tail = putInPlace ? undefined : findPutInPlaceTail(normalizedTokens, i);
    if (tail !== undefined) {
      putInPlace = { tail, group: `local_${seq}` };
      units.push({
        id: `u${seq++}`,
        surface: tokens[i],
        normalized: 'put ... in place',
        unit_type: 'phrase',
        pos: 'phr.',
        meaning: putInPlaceMeaning,
        group_id: putInPlace.group,
      });
    } else {
      units.push({
        id: `u${seq++}`,
        surface: tokens[i],
        normalized: normalizedTokens[i],
        unit_type: 'word',
        pos: '',
        meaning: '',
      });
    }
    i++;
  }

  return units;
}

export async function fallbackParseSentence(sentence: string): Promise<SemanticUnit[]> {
  const units = parseLocalSentence(sentence);
  // Enrich missing word meanings via lightweight web dictionary in parallel
  await Promise.all(
    units.map(async (u) => {
      if (u.isPunctuation || u.meaning) return;
      const hit = await lookupWebDict(u.normalized);
      if (hit) {
        u.pos = hit.pos || u.pos;
        u.meaning = hit.meaning;
      }
    })
  );

  return units;
}

/**
 * Post-processing guardrail: if the LLM over-merged a whole clause/sentence (>= 5 words)
 * into a single unit, break that oversized unit down cleanly via fallbackParseSentence.
 */
export async function sanitizeOverMergedUnits(units: SemanticUnit[]): Promise<SemanticUnit[]> {
  const out: SemanticUnit[] = [];
  let seq = 1;
  for (const u of units) {
    const wordCount = u.isPunctuation ? 0 : u.surface.trim().split(/\s+/).filter(Boolean).length;
    if (!u.isPunctuation && wordCount >= 5) {
      const subUnits = await fallbackParseSentence(u.surface);
      for (const su of subUnits) {
        out.push({ ...su, id: `u${seq++}` });
      }
    } else {
      out.push({ ...u, id: `u${seq++}` });
    }
  }
  return out;
}

export async function parseSentenceWithLLM(
  sentence: string,
  settings: LLMSettings,
  customPrompt?: string
): Promise<{ units: SemanticUnit[]; usedFallback: boolean; error?: string }> {
  const clean = sentence.trim();
  if (!clean) return { units: [], usedFallback: true };

  try {
    const parsed = await callLLMJson<{ units?: RawLLMUnit[] }>(
      settings,
      [
        { role: 'system', content: resolvePrompt(customPrompt, DEFAULT_PROMPTS.parse) },
        { role: 'user', content: `Sentence: "${clean}"` },
      ],
      { temperature: 0.15, timeoutMs: 60000 }
    );

    if (!Array.isArray(parsed?.units) || parsed.units.length === 0) {
      throw new Error('LLM returned empty units array');
    }

    const aligned = await sanitizeOverMergedUnits(alignUnitsToSentence(clean, parsed.units));
    if (aligned.length === 0) {
      throw new Error('Alignment produced empty units');
    }
    return { units: aligned, usedFallback: false };
  } catch (err: any) {
    console.warn('[Parser] LLM failed, using web-dict fallback:', err?.message);
    return {
      units: await fallbackParseSentence(clean),
      usedFallback: true,
      error: err?.message,
    };
  }
}
