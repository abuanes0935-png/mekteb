export interface AudioTrack { [key: string]: any }
export const SAFINAT_AUDIO_PARTS: AudioTrack[] = [];
export const SAFINAT_FULL_AUDIO: AudioTrack = { id: 'unavailable', title: 'Audio unavailable', titleEn: 'Audio unavailable', subtitle: '', subtitleEn: '', shortLabel: '', duration: 0, startPage: 1, endPage: 1 };
export function findAudioPartForPage(_page: number): AudioTrack | undefined { return undefined; }
export function findAudioTrack(_id: string): AudioTrack | undefined { return undefined; }
export function syncedPageForTrackTime(_track: AudioTrack, _time: number): number { return 1; }
