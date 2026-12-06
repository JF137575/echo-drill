import type { DifficultyLevel } from '../types';

interface DifficultyProfile {
  label: string;
  words: readonly [number, number];
  language: string;
  questions: string;
}

export const DIFFICULTY_PROFILES: Record<DifficultyLevel, DifficultyProfile> = {
  a1: {
    label: 'A1', words: [5, 8],
    language: 'Use concrete everyday words and one simple clause. Prefer basic present or past forms. Avoid idioms, subordinate clauses and figurative meanings.',
    questions: 'Ask for one plainly stated fact. Use short stems and options, echoing the key word in the audio. Avoid inference or competing plans.',
  },
  a1_a2: {
    label: 'A1–A2', words: [7, 11],
    language: 'Use familiar words for people, places and routines. Use simple clauses and at most one basic link such as and or but.',
    questions: 'Ask for a stated fact such as a time, place or action. Allow a simple contrast, with clearly distinct options.',
  },
  a2: {
    label: 'A2', words: [9, 13],
    language: 'Use everyday routines and plans, common time and place expressions, and simple connectors such as when, before or so.',
    questions: 'Test one stated detail, possibly with a clearly signposted correction. Use everyday wording and lightly paraphrase when helpful.',
  },
  a2_b1: {
    label: 'A2–B1', words: [10, 15],
    language: 'Use familiar school or daily situations, basic phrasal verbs and one clear reason, condition or time clause.',
    questions: 'Test a stated reason or a changed time, price or plan. Use one plausible distractor mentioned and clearly ruled out in the audio.',
  },
  b1: {
    label: 'B1', words: [11, 16],
    language: 'Use common spoken phrasal verbs, familiar situations and straightforward relative, time or reason clauses.',
    questions: 'Use a simple paraphrase of a stated action, reason or outcome. Make one distractor plausible until the listener hears the deciding detail.',
  },
  b1_b2: {
    label: 'B1–B2', words: [12, 18],
    language: 'Use varied conversational clauses, common collocations and idiomatic but widely understood wording.',
    questions: 'Test a paraphrased decision, reason or plan change. Where the script supports it, require one clear inference from the exchange.',
  },
  b2: {
    label: 'B2', words: [14, 22],
    language: 'Use precise everyday or workplace vocabulary, natural conditionals or embedded clauses, and some implied attitude.',
    questions: 'Test an implied attitude or a conclusion that combines two details. Use plausible alternatives based on partial readings of the audio.',
  },
  b2_c1: {
    label: 'B2–C1', words: [15, 24],
    language: 'Use natural hedging, less predictable collocations and linked clauses that qualify what was just said.',
    questions: 'Test a speaker’s qualified stance or what they imply rather than state. Distinguish plausible options through the relevant qualification.',
  },
  c1: {
    label: 'C1', words: [17, 26],
    language: 'Use precise idiomatic phrasing and sophisticated spoken syntax. Convey nuance through concession, understatement or a shift in stance.',
    questions: 'Test intent, attitude or a constraint inferred across clauses or turns. Use distractors that each fit part of the evidence.',
  },
  c1_c2: {
    label: 'C1–C2', words: [18, 28],
    language: 'Use dense but natural speech, subtle shifts in commitment and nuanced implications. Vary emphasis and clause placement.',
    questions: 'Test a qualified implication that depends on multiple cues. Let the distractors reflect credible readings that miss one of those cues.',
  },
  c2: {
    label: 'C2', words: [20, 30],
    language: 'Use idiomatic native speech with embedded qualifications, rhetorical understatement or subtle shifts in register and emphasis.',
    questions: 'Prioritize pragmatic inference. Ask what the speaker is actually implying, conceding or rejecting when the script supports it. Make options distinguishable by the evidence.',
  },
  nether: {
    label: 'Nether', words: [22, 34],
    language: 'Keep the density of unsimplified native speech. In each standalone sentence or across each dialogue, use a recognizable native idiom, compressed reference or marked register shift, and let context convey an unstated attitude such as dry irony or indirect criticism. Stay within the word limit.',
    questions: 'Prioritize layered subtext, such as a deadpan remark whose intent is clarified by another turn. Give closely competing readings with one defensible answer grounded in the script.',
  },
};

export function countEnglishWords(text: string): number {
  // Contractions and hyphenated words count as one.
  return text.match(/[A-Za-z0-9]+(?:['’-][A-Za-z0-9]+)*/g)?.length ?? 0;
}
