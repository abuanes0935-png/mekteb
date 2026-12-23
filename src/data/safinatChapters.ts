export interface KitabSection { [key: string]: any }
export interface KitabChapter { id: string; title: string; arabicTitle: string; summary: string; sections: KitabSection[]; [key: string]: any }
// No lesson text is fabricated. The content pages are routed to a maintenance notice.
// Preserve the typed import contract in the PR merge result.
export const SAFINAT_CHAPTERS: KitabChapter[] = [{ id: 'content-unavailable', title: 'የትምህርት ይዘቱ ለጊዜው አይገኝም', arabicTitle: '', summary: 'Verified source content is being restored.', sections: [] }];
