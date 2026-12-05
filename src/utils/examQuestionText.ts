import { EXAM_OPTION_KEYS, type ExamQuestion } from '../types';

const fieldNames = ['题目', ...EXAM_OPTION_KEYS, '答案', '解析', '原文'] as const;
type FieldName = (typeof fieldNames)[number];

interface QuestionBlock {
  sectionIndex: number;
  line: number;
  fields: Partial<Record<FieldName, string>>;
}

function formatField(name: FieldName, value: string): string {
  const text = value.trim().replace(/\r?\n/g, '\n  ');
  const separator = name.length === 1 ? '. ' : '：';
  return name + separator + text;
}

export function formatExamQuestions(questions: ExamQuestion[]): string {
  return questions.map((question) => [
    `第 ${question.sectionIndex + 1} 段`,
    formatField('题目', question.question),
    ...EXAM_OPTION_KEYS.map((key, index) => formatField(key, question.options[index])),
    formatField('答案', question.answer),
    ...(question.explanation.trim() ? [formatField('解析', question.explanation)] : []),
    ...(question.evidence?.trim() ? [formatField('原文', question.evidence)] : []),
  ].join('\n')).join('\n\n');
}

function readQuestion(block: QuestionBlock, number: number): ExamQuestion {
  const { fields, line, sectionIndex } = block;
  const question = fields.题目?.trim();
  const options = EXAM_OPTION_KEYS.map((key) => fields[key]?.trim());
  const [a, b, c] = options;
  const answer = EXAM_OPTION_KEYS.find((key) => key === fields.答案?.trim().toUpperCase());

  if (!question || !a || !b || !c) {
    throw new Error(`第 ${line} 行开始的试题缺少题目或 A、B、C 选项。`);
  }
  if (!answer) throw new Error(`第 ${line} 行开始的试题，答案须为 A、B 或 C。`);
  return {
    id: `question-${number}`,
    sectionIndex,
    number,
    question,
    options: [a, b, c],
    answer,
    explanation: fields.解析?.trim() ?? '',
    evidence: fields.原文?.trim() || undefined,
  };
}

export function parseExamQuestionText(text: string): ExamQuestion[] {
  const questions: ExamQuestion[] = [];
  let block: QuestionBlock | null = null;
  let currentField: FieldName | undefined;

  for (const [index, rawLine] of text.split(/\r\n?|\n/).entries()) {
    const line = rawLine.trim();
    if (block && currentField && /^(?: {2}|\t)/.test(rawLine)) {
      block.fields[currentField] += '\n' + rawLine.replace(/^(?: {2}|\t)/, '');
      continue;
    }
    if (!line) continue;

    const header = /^第\s*(\d+)\s*段$/.exec(line);
    if (header) {
      if (block) questions.push(readQuestion(block, questions.length + 1));
      const section = Number(header[1]);
      if (!Number.isSafeInteger(section) || section < 1) {
        throw new Error(`第 ${index + 1} 行的段落编号须为正整数。`);
      }
      block = { sectionIndex: section - 1, line: index + 1, fields: {} };
      currentField = undefined;
      continue;
    }

    if (!block) throw new Error(`第 ${index + 1} 行前应有“第 1 段”这样的段落标题。`);
    const entry = /^(题目|题干|解析|原文|依据|答案|[ABCabc])\s*[:：.．、)）]\s*(.*)$/.exec(line);
    if (!entry) throw new Error(`第 ${index + 1} 行无法识别。多行内容请用两个空格缩进续写。`);
    const label = entry[1].toUpperCase();
    const key = fieldNames.find((name) => name === (label === '题干' ? '题目' : label === '依据' ? '原文' : label));
    if (!key) continue;
    if (block.fields[key] !== undefined) throw new Error(`第 ${index + 1} 行的“${key}”重复了。`);
    block.fields[key] = entry[2];
    currentField = key;
  }

  if (block) questions.push(readQuestion(block, questions.length + 1));
  return questions;
}
