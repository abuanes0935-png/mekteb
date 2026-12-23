export type AdhkarPeriod = 'morning' | 'evening';
export interface DhikrItem {
  id: string; arabic: string; transliteration?: string; translation?: string;
  count: number; reference?: string; audioUrl?: string; [key: string]: any;
}
// Learning content is intentionally unavailable until the verified source data is restored.
// Keep this typed module in the merge result: public pages still import its contract.
export function getAdhkarForPeriod(_period: AdhkarPeriod): DhikrItem[] { return []; }
