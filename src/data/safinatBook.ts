export interface SafinatBookPage { number: number; [key: string]: any; }
export interface SafinatTranslitLine { ar: string; am: string; }
// Verified book pages/PDF are not present; keep the module contract without inventing content.
// Preserve the typed import contract in the PR merge result.
export const SAFINAT_BOOK_PAGES: SafinatBookPage[] = [];
export const SAFINAT_BOOK_TRANSLIT: Record<string, SafinatTranslitLine[]> = {};
export const SAFINAT_PDF_URL = '';
