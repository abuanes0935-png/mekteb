export interface NooraniyaItem { id: string; arabic: string; phonetic?: string; spellingArabic?: string; ttsArabic: string; rule?: string; ruleFocus?: string; note_ar?: string; note_en?: string; note_am?: string; desc_ar?: string; desc_en?: string; desc_am?: string; [key: string]: any; }
export interface NooraniyaLesson { number: number; title_ar?: string; title_en?: string; title_am?: string; items: NooraniyaItem[]; [key: string]: any; }
export type NooraniyaRuleTag = string;
export const NOORANIYA_LESSONS: NooraniyaLesson[] = [];
export const NOORANIYA_RULE_META: Record<string, { color: string; darkColor: string }> = {};
export function colorizeNooraniyaWord(_word: string): Array<{text:string;color:string;darkColor:string}> { return []; }
