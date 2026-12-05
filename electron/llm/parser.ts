import { LLMSettings, SemanticUnit } from '../types';
import { callLLMJson } from './provider';

const COMMON_PHRASES: Array<{ phrase: string; meaning: string }> = [
  { phrase: "i'm afraid not", meaning: '恐怕不是' },
  { phrase: 'in the middle of', meaning: '在……中间' },
  { phrase: 'turn out to be', meaning: '结果是' },
  { phrase: 'on the other hand', meaning: '另一方面' },
  { phrase: 'as a matter of fact', meaning: '事实上' },
  { phrase: 'take care of', meaning: '照顾；处理' },
  { phrase: 'come up with', meaning: '想出；提出' },
  { phrase: 'the way to', meaning: '去……的路' },
  { phrase: 'put in place', meaning: '落实；实施' },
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
];

const PARSE_SYSTEM_PROMPT = `You are an expert English linguistics & listening coach specializing in lexical chunking (phrase recognition) and concise contextual Chinese glossing.

Given an English sentence, split it into ordered semantic units for a listening training app:
1. STRICT PHRASE GRANULARITY (2–4 WORDS MAX):
   - Merge ONLY genuine fixed collocations, phrasal verbs, prepositional phrases, idioms, or 2-word proper nouns (e.g., "a bunch of", "the way to", "turn out to be", "in the middle of", "go over", "kind of", "Mavis Street").
   - NEVER merge an entire sentence, full clause, or subject+verb+object (like "Can you tell me the way to Mavis Street") into a single unit!
   - A phrase unit should almost always be 2 to 4 words long. Keep pronouns, auxiliary verbs, and ordinary words as individual word units.
   - Example: "Can you tell me the way to Mavis Street?" MUST be split into: "Can" (aux.), "you" (pron.), "tell" (v.), "me" (pron.), "the way to" (phr., 去……的路), "Mavis Street" (n., 梅维斯街), "?".
2. ABBREVIATIONS & NUMBERED CODES: NEVER split numbered codes, abbreviations, decimals, or times! Keep "No.4", "No. 4", "Mr.", "Mrs.", "Dr.", "U.S.", "a.m.", "p.m.", "3.14" as ONE intact unit (for example: "No.4" -> unit_type="phrase", pos="num.", meaning="第4号").
3. DISCONTINUOUS PHRASES: If a phrasal verb/idiom is split by an object (e.g., "put new policies in place"), keep the original word order! Emit "put" and "in place" at their exact positions, give BOTH the same "group_id" (e.g. "g1"), set both unit_type="phrase", pos="phr.", normalized="put ... in place", and the same holistic Chinese meaning (e.g. "落实；实施").
4. SINGLE WORDS: All remaining words have unit_type="word", standard short POS ("n.", "v.", "adj.", "adv.", "prep.", "pron.", "conj.", "det.", "aux.", "int."), and concise contextual Chinese meaning (2-6 Chinese characters, matching the exact meaning in THIS sentence).
5. EXACT COVERAGE: Concatenating all unit surfaces in order MUST match the original sentence faithfully without omitting or rewriting any words.

Return STRICT JSON ONLY with this exact schema:
{
  "units": [
    {
      "surface": "a bunch of",
      "normalized": "a bunch of",
      "unit_type": "phrase",
      "pos": "phr.",
      "meaning": "一群；一堆",
      "group_id": null
    }
  ]
}`;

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

/**
 * Fallback chunker: longest-match phrase dictionary + intact No.4/abbreviations + optional web dict lookup.
 */
export async function fallbackParseSentence(sentence: string): Promise<SemanticUnit[]> {
  const tokens = sentence.match(SMART_TOKEN_REGEX) || [];
  const sortedPhrases = [...COMMON_PHRASES].sort(
    (a, b) => b.phrase.split(' ').length - a.phrase.split(' ').length
  );

  const units: SemanticUnit[] = [];
  let i = 0;
  let seq = 1;

  while (i < tokens.length) {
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

    let matched = false;
    for (const entry of sortedPhrases) {
      const parts = entry.phrase.split(' ');
      if (i + parts.length <= tokens.length) {
        const slice = tokens.slice(i, i + parts.length);
        if (slice.map((s) => s.toLowerCase()).join(' ') === entry.phrase) {
          units.push({
            id: `u${seq++}`,
            surface: slice.join(' '),
            normalized: entry.phrase,
            unit_type: 'phrase',
            pos: 'phr.',
            meaning: entry.meaning,
          });
          i += parts.length;
          matched = true;
          break;
        }
      }
    }

    if (!matched) {
      units.push({
        id: `u${seq++}`,
        surface: tokens[i],
        normalized: tokens[i].toLowerCase(),
        unit_type: 'word',
        pos: '',
        meaning: '',
      });
      i++;
    }
  }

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
  settings: LLMSettings
): Promise<{ units: SemanticUnit[]; usedFallback: boolean; error?: string }> {
  const clean = sentence.trim();
  if (!clean) return { units: [], usedFallback: true };

  try {
    const parsed = await callLLMJson<{ units?: RawLLMUnit[] }>(
      settings,
      [
        { role: 'system', content: PARSE_SYSTEM_PROMPT },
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
