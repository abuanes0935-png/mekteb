export interface QuizQuestion { id: string; chapter: string; type: 'mcq' | 'flashcard' | string; question: string; options?: string[]; answer: string; explanation?: string; [key: string]: any; }
// Questions are intentionally not recreated from memory or guesswork.
// Preserve the typed import contract in the PR merge result.
export const SAFINAT_QUESTIONS: QuizQuestion[] = [];
export function pickBalancedSample(items: QuizQuestion[], count: number): QuizQuestion[] { return items.slice(0, count); }
