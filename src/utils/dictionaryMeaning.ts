export const dictionaryWord = /^[a-z][a-z'’-]{0,39}$/i;

const partOfSpeech = /^(?:(?:[a-z]+\/)*\b(?:pron|prep|conj|det|art|aux|modal|interj|int|num|phr|adj|adv|abbr|n|vt|vi|v|a|pl|sing)[.．])\s*/i;

export function meaningWithoutPartOfSpeech(meaning: string): string {
  return meaning.split(/\s+\/\s+/).map((candidate) => candidate.trim().replace(partOfSpeech, '')).join(' / ');
}
