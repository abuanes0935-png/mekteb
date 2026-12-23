export interface AudioTrack { id: string; title: string; titleEn: string; subtitle: string; subtitleEn: string; shortLabel: string; duration: number; startPage: number; endPage: number; partNumber: number | null; src: string; [key: string]: any; }
const UNAVAILABLE_TRACK: AudioTrack = { id: 'unavailable', title: 'Audio unavailable', titleEn: 'Audio unavailable', subtitle: '', subtitleEn: '', shortLabel: '—', duration: 0, startPage: 1, endPage: 1, partNumber: null, src: '' };
// Audio source assets are not fabricated; public pages show an unavailable state.
// Preserve the typed import contract in the PR merge result.
export const SAFINAT_AUDIO_PARTS: AudioTrack[] = [];
export const SAFINAT_FULL_AUDIO: AudioTrack = UNAVAILABLE_TRACK;
export function findAudioPartForPage(_page: number): AudioTrack { return UNAVAILABLE_TRACK; }
export function findAudioTrack(_id: string): AudioTrack { return UNAVAILABLE_TRACK; }
export function syncedPageForTrackTime(_track: AudioTrack, _time: number): number { return 1; }
