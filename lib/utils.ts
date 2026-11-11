import { StoredQuestion } from './types';

export function hashQuestion(question: string): string {
  let hash = 0;
  const str = normalizeText(question);
  for (let i = 0; i < str.length; i++) {
    const char = str.charCodeAt(i);
    hash = ((hash << 5) - hash) + char;
    hash = hash & hash;
  }
  return hash.toString(36);
}

export function normalizeText(text: string): string {
  return text
    .toLowerCase()
    .replace(/[^\w\s]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

export function calculateSimilarity(text1: string, text2: string): number {
  const words1 = new Set(normalizeText(text1).split(' '));
  const words2 = new Set(normalizeText(text2).split(' '));
  const intersection = new Set([...words1].filter(x => words2.has(x)));
  const union = new Set([...words1, ...words2]);
  return union.size > 0 ? intersection.size / union.size : 0;
}

export function checkQuestionSimilarity(
  newQuestion: string,
  storedQuestions: StoredQuestion[],
  threshold: number = 0.6
): { isSimilar: boolean; similarity: number; similarTo?: string } {
  let maxSimilarity = 0;
  let mostSimilar: string | undefined;

  for (const stored of storedQuestions) {
    const similarity = calculateSimilarity(newQuestion, stored.questionText);
    if (similarity > maxSimilarity) {
      maxSimilarity = similarity;
      mostSimilar = stored.questionText;
    }
  }

  return {
    isSimilar: maxSimilarity >= threshold,
    similarity: maxSimilarity,
    similarTo: mostSimilar,
  };
}

export function generateUniqueId(prefix: string): string {
  return `${prefix}-${Date.now()}-${Math.random().toString(36).substring(2, 11)}`;
}

export function shuffleArray<T>(array: T[]): T[] {
  const shuffled = [...array];
  for (let i = shuffled.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
  }
  return shuffled;
}

export function formatFileSize(bytes: number): string {
  if (bytes === 0) return '0 Bytes';
  const k = 1024;
  const sizes = ['Bytes', 'KB', 'MB'];
  const i = Math.floor(Math.log(bytes) / Math.log(k));
  return parseFloat((bytes / Math.pow(k, i)).toFixed(2)) + ' ' + sizes[i];
}

export function formatTime(seconds: number): string {
  const mins = Math.floor(seconds / 60);
  const secs = seconds % 60;
  return `${mins.toString().padStart(2, '0')}:${secs.toString().padStart(2, '0')}`;
}

export function shuffleQuestionOptions(question: { options: string[]; correctAnswer: number; optionsEn?: string[]; correctAnswerEn?: number }): {
  options: string[];
  correctAnswer: number;
  optionsEn?: string[];
  correctAnswerEn?: number;
} {
  const entries = question.options.map((option, index) => ({ option, originalIndex: index }));
  const shuffled = shuffleArray(entries);
  const newIdx = shuffled.findIndex(e => e.originalIndex === question.correctAnswer);
  const result: ReturnType<typeof shuffleQuestionOptions> = {
    options: shuffled.map(e => e.option),
    // Out-of-bounds correctAnswer → findIndex returns -1 → question permanently ungradable
    correctAnswer: newIdx >= 0 ? newIdx : 0,
  };
  // EN mirror rides the SAME permutation — keeps optionsEn[i] === options[i]'s translation,
  // so the HI/EN toggle can never point the glow at a different option than the Hindi one.
  if (question.optionsEn) {
    result.optionsEn = shuffled.map(e => (e.originalIndex < question.optionsEn!.length ? question.optionsEn![e.originalIndex] : ''));
    const enIdx = question.correctAnswerEn !== undefined
      ? shuffled.findIndex(e => e.originalIndex === question.correctAnswerEn)
      : newIdx; // no separate EN answer → same slot as Hindi (indexes are parallel)
    result.correctAnswerEn = (enIdx >= 0 ? enIdx : 0);
  }
  return result;
}

/** Safe percentage: 0-total → 0% (never NaN). Use everywhere instead of raw score/total math. */
export function pct(score: number, total: number): number {
  return total > 0 ? Math.round((score / total) * 100) : 0;
}

/** Clamp AI/n8n answer index into [0, optionCount-1]; anything invalid → 0. */
export function clampAnswerIndex(index: unknown, optionCount: number): number {
  const n = typeof index === 'number' ? index : Math.floor(Number(index));
  if (!Number.isFinite(n) || !Number.isInteger(n) || n < 0 || n >= optionCount) return 0;
  return n;
}

/**
 * ONE grading scale for the whole app. 45% is "F / Try Again!" everywhere —
 * not "F" on one screen and "Fair" on another.
 * tone keys map onto theme colours (C.success / C.primary / C.warning / C.destructive).
 */
export type GradeTone = 'success' | 'primary' | 'warning' | 'destructive';
export interface Grade {
  letter: string;   // A+ / A / B / C / D / F
  label: string;    // Excellent / Great / Good / Fair / Needs Improvement / Try Again
  tone: GradeTone;
}

// ─── Question flags (n8n `flag` column) ───

export type FlagColor = 'red' | 'blue' | 'green' | 'gray';

/** red = most important, blue = normal, green = newly added, gray = NO flag = bug. */
export const FLAG_COLORS: FlagColor[] = ['red', 'blue', 'green', 'gray'];

export const FLAG_META: Record<FlagColor, { label: string; hex: string; desc: string }> = {
  red: { label: 'Important', hex: '#EF4444', desc: 'Most important' },
  blue: { label: 'Normal', hex: '#3B82F6', desc: 'Regular question' },
  green: { label: 'New', hex: '#22C55E', desc: 'Just added' },
  gray: { label: 'No Flag', hex: '#6B7280', desc: 'Missing from n8n — bug' },
};

/**
 * n8n payload → one of the 4 flags. Empty/unknown = gray (user rule: no flag = bug,
 * so it must stay visible instead of silently defaulting to blue).
 */
export function normalizeFlag(raw: unknown): FlagColor {
  const s = String(raw ?? '').trim().toLowerCase();
  if (s === 'red' || s === 'blue' || s === 'green' || s === 'gray') return s;
  if (['r', '1', 'imp', 'important', 'most_important', 'star'].includes(s)) return 'red';
  if (['b', '0', 'normal', 'default', 'regular'].includes(s)) return 'blue';
  if (['g', '2', 'new', 'newly', 'latest'].includes(s)) return 'green';
  if (['n', 'none', '', '-', 'null', 'undefined'].includes(s)) return 'gray';
  return 'gray';
}

/** Only red/blue/green are settable — gray is the "broken" state, never a choice. */
export function isSettableFlag(raw: unknown): raw is Exclude<FlagColor, 'gray'> {
  return raw === 'red' || raw === 'blue' || raw === 'green';
}

export function grade(percent: number): Grade {
  if (percent >= 90) return { letter: 'A+', label: 'Excellent', tone: 'success' };
  if (percent >= 80) return { letter: 'A', label: 'Great', tone: 'success' };
  if (percent >= 70) return { letter: 'B', label: 'Good', tone: 'primary' };
  if (percent >= 60) return { letter: 'C', label: 'Fair', tone: 'primary' };
  if (percent >= 50) return { letter: 'D', label: 'Needs Improvement', tone: 'warning' };
  return { letter: 'F', label: 'Try Again', tone: 'destructive' };
}
