export interface SafinatBookPage { number: number; [key: string]: any; }
export interface SafinatTranslitLine { ar: string; am: string; }
export const SAFINAT_BOOK_PAGES: SafinatBookPage[] = [];
export const SAFINAT_BOOK_TRANSLIT: Record<string, SafinatTranslitLine[]> = {};
export const SAFINAT_PDF_URL = '';
