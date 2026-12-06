import type { DictionaryLookupResult } from './types';

type DictionaryEntry = Extract<DictionaryLookupResult, { status: 'found' }>;

interface YoudaoResponse {
  ec?: {
    word?: Array<{
      ukphone?: string;
      usphone?: string;
      trs?: Array<{ tr?: Array<{ l?: { i?: string[] } }> }>;
    }>;
  };
}

const CACHE_LIMIT = 800;
const cache = new Map<string, DictionaryEntry>();
const activeLookups = new Map<string, Promise<DictionaryLookupResult>>();

function normalizeDictionaryWord(input: unknown): string | null {
  const word = typeof input === 'string' ? input.trim().replaceAll('’', "'").toLowerCase() : '';
  return /^[a-z][a-z'-]{0,39}$/.test(word) ? word : null;
}

export async function lookupDictionaryWord(input: unknown): Promise<DictionaryLookupResult> {
  const word = normalizeDictionaryWord(input);
  if (!word) return { status: 'invalid' };

  const cached = cache.get(word);
  if (cached) return cached;

  const active = activeLookups.get(word);
  if (active) return active;
  const pending = fetchDictionaryEntry(word).finally(() => activeLookups.delete(word));
  activeLookups.set(word, pending);
  return pending;
}

async function fetchDictionaryEntry(word: string): Promise<DictionaryLookupResult> {
  try {
    const url = new URL('https://dict.youdao.com/jsonapi');
    url.searchParams.set('q', word);
    const response = await fetch(url, {
      headers: { 'User-Agent': 'Mozilla/5.0', Referer: 'https://dict.youdao.com/' },
      signal: AbortSignal.timeout(10_000),
    });
    if (response.status === 404) return { status: 'not_found' };
    if (!response.ok) return { status: 'unavailable' };

    const data = await response.json() as YoudaoResponse;
    const info = data.ec?.word?.[0];
    const meanings = new Set<string>();
    for (const group of info?.trs ?? []) {
      for (const translation of group.tr ?? []) {
        for (const value of translation.l?.i ?? []) {
          if (typeof value !== 'string') continue;
          const meaning = value.replace(/<[^>]*>/g, '').trim();
          if (meaning) meanings.add(meaning);
        }
      }
    }
    if (!meanings.size) return { status: 'not_found' };

    const entry: DictionaryEntry = {
      status: 'found',
      word,
      uk: typeof info?.ukphone === 'string' ? info.ukphone : '',
      us: typeof info?.usphone === 'string' ? info.usphone : '',
      meanings: [...meanings].slice(0, 5),
    };
    if (cache.size >= CACHE_LIMIT) {
      const oldest = cache.keys().next();
      if (!oldest.done) cache.delete(oldest.value);
    }
    cache.set(word, entry);
    return entry;
  } catch {
    return { status: 'unavailable' };
  }
}

export async function getDictionaryPronunciation(input: unknown, accent: unknown): Promise<string | null> {
  const word = normalizeDictionaryWord(input);
  if (!word || (accent !== 'uk' && accent !== 'us')) return null;

  try {
    const url = new URL('https://dict.youdao.com/dictvoice');
    url.searchParams.set('audio', word);
    url.searchParams.set('type', accent === 'uk' ? '1' : '0');
    const response = await fetch(url, { signal: AbortSignal.timeout(8_000) });
    if (!response.ok || !response.headers.get('content-type')?.startsWith('audio/')) return null;
    const audio = Buffer.from(await response.arrayBuffer());
    return audio.length > 0 ? `data:audio/mpeg;base64,${audio.toString('base64')}` : null;
  } catch {
    return null;
  }
}
