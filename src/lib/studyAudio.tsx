import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import type { AudioTrack } from '../data/safinatAudio.ts';
import { useStudy } from './studyProgress.tsx';

interface AudioCtx {
  track: AudioTrack | null;
  playing: boolean;
  currentTime: number;
  duration: number;
  rate: number;
  playTrack: (t: AudioTrack) => void;
  togglePlay: () => void;
  seekTo: (sec: number) => void;
  skip: (delta: number) => void;
  cycleRate: () => void;
  stopTrack: () => void;
}

const StudyAudioContext = createContext<AudioCtx | null>(null);

export function fmtAudioTime(sec: number): string {
  const s = Math.max(0, Math.floor(sec));
  const m = Math.floor(s / 60);
  const rem = s % 60;
  return `${m}:${String(rem).padStart(2, '0')}`;
}

export function StudyAudioProvider({ children }: { children: React.ReactNode }) {
  const { study, setAudioPos, logEvent } = useStudy();
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const [track, setTrack] = useState<AudioTrack | null>(null);
  const [playing, setPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [rate, setRate] = useState(1);

  useEffect(() => {
    const el = new Audio();
    el.preload = 'auto';
    audioRef.current = el;

    const onTime = () => {
      setCurrentTime(el.currentTime);
    };
    const onDur = () => {
      if (Number.isFinite(el.duration) && el.duration > 0) {
        setDuration(el.duration);
      }
    };
    const onPlay = () => setPlaying(true);
    const onPause = () => setPlaying(false);
    const onEnd = () => setPlaying(false);

    el.addEventListener('timeupdate', onTime);
    el.addEventListener('loadedmetadata', onDur);
    el.addEventListener('play', onPlay);
    el.addEventListener('pause', onPause);
    el.addEventListener('ended', onEnd);

    return () => {
      el.pause();
      el.removeEventListener('timeupdate', onTime);
      el.removeEventListener('loadedmetadata', onDur);
      el.removeEventListener('play', onPlay);
      el.removeEventListener('pause', onPause);
      el.removeEventListener('ended', onEnd);
    };
  }, []);

  useEffect(() => {
    if (track && playing) {
      setAudioPos(track.id, currentTime);
    }
  }, [track, playing, currentTime, setAudioPos]);

  const playTrack = useCallback(
    (nextTrack: AudioTrack) => {
      const el = audioRef.current;
      if (!el) return;
      if (track?.id === nextTrack.id) {
        if (el.paused) el.play().catch(() => {});
        else el.pause();
        return;
      }
      const savedPos = study?.progress.audioPos[nextTrack.id] ?? 0;
      el.preload = 'auto';
      el.src = nextTrack.src;
      el.playbackRate = rate;
      setTrack(nextTrack);
      setDuration(nextTrack.duration);
      setCurrentTime(savedPos);
      let seekApplied = false;
      const applySavedSeek = () => {
        if (seekApplied) return;
        seekApplied = true;
        if (Number.isFinite(el.duration) && el.duration > 0) setDuration(el.duration);
        if (savedPos > 2 && savedPos < (el.duration || nextTrack.duration) - 4) {
          try {
            el.currentTime = savedPos;
          } catch {
            // ignore seek before ready
          }
        }
      };
      el.onloadedmetadata = applySavedSeek;
      el.oncanplay = applySavedSeek;
      el.play().catch(() => {});
      logEvent('audio_play', nextTrack.id, { positionSec: savedPos });
    },
    [track?.id, study?.progress.audioPos, rate, logEvent]
  );

  const togglePlay = useCallback(() => {
    const el = audioRef.current;
    if (!el || !track) return;
    if (el.paused) el.play().catch(() => {});
    else el.pause();
  }, [track]);

  const seekTo = useCallback(
    (sec: number) => {
      const el = audioRef.current;
      if (!el) return;
      const clamped = Math.max(0, Math.min(sec, el.duration || duration || 99999));
      el.currentTime = clamped;
      setCurrentTime(clamped);
    },
    [duration]
  );

  const skip = useCallback(
    (delta: number) => {
      const el = audioRef.current;
      if (!el) return;
      seekTo(el.currentTime + delta);
    },
    [seekTo]
  );

  const cycleRate = useCallback(() => {
    const steps = [1, 1.25, 1.5, 0.75];
    const next = steps[(steps.indexOf(rate) + 1) % steps.length];
    setRate(next);
    if (audioRef.current) audioRef.current.playbackRate = next;
  }, [rate]);

  const stopTrack = useCallback(() => {
    const el = audioRef.current;
    if (el) {
      el.pause();
      if (track) setAudioPos(track.id, el.currentTime);
    }
    setTrack(null);
    setPlaying(false);
  }, [track, setAudioPos]);

  const value = useMemo<AudioCtx>(
    () => ({
      track,
      playing,
      currentTime,
      duration,
      rate,
      playTrack,
      togglePlay,
      seekTo,
      skip,
      cycleRate,
      stopTrack,
    }),
    [track, playing, currentTime, duration, rate, playTrack, togglePlay, seekTo, skip, cycleRate, stopTrack]
  );

  return <StudyAudioContext.Provider value={value}>{children}</StudyAudioContext.Provider>;
}

export function useStudyAudio(): AudioCtx {
  const ctx = useContext(StudyAudioContext);
  if (!ctx) throw new Error('useStudyAudio must be used inside StudyAudioProvider');
  return ctx;
}
