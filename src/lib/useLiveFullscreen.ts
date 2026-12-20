import { useCallback, useEffect, useRef, useState } from 'react';

export function useLiveFullscreen() {
  const stageRef = useRef<HTMLDivElement | null>(null);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [fillScreen, setFillScreen] = useState(false);

  const exitFullscreen = useCallback(() => {
    setIsFullscreen(false);
    try {
      const doc = document as Document & {
        webkitFullscreenElement?: Element | null;
        webkitExitFullscreen?: () => Promise<void> | void;
      };
      if (doc.fullscreenElement || doc.webkitFullscreenElement) {
        if (doc.exitFullscreen) {
          void Promise.resolve(doc.exitFullscreen()).catch(() => {});
        } else if (doc.webkitExitFullscreen) {
          void Promise.resolve(doc.webkitExitFullscreen()).catch(() => {});
        }
      }
    } catch {
      // ignore iframe / iOS restrictions
    }
  }, []);

  const enterFullscreen = useCallback(() => {
    setIsFullscreen(true);
    try {
      const el = stageRef.current as
        | (HTMLDivElement & { webkitRequestFullscreen?: () => Promise<void> | void })
        | null;
      if (!el) return;
      if (el.requestFullscreen) {
        void Promise.resolve(el.requestFullscreen()).catch(() => {});
      } else if (el.webkitRequestFullscreen) {
        void Promise.resolve(el.webkitRequestFullscreen()).catch(() => {});
      }
    } catch {
      // CSS viewport fullscreen remains active as universal fallback
    }
  }, []);

  const toggleFullscreen = useCallback(() => {
    if (isFullscreen) {
      exitFullscreen();
    } else {
      enterFullscreen();
    }
  }, [isFullscreen, enterFullscreen, exitFullscreen]);

  const toggleFillScreen = useCallback(() => {
    setFillScreen((prev) => !prev);
  }, []);

  useEffect(() => {
    if (!isFullscreen) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';

    const onKeyDown = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape') {
        exitFullscreen();
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [isFullscreen, exitFullscreen]);

  // If the browser entered native FS successfully and later exits (e.g. Android back / Esc), sync state back
  const nativeEnteredRef = useRef(false);
  useEffect(() => {
    const syncNative = () => {
      const doc = document as Document & { webkitFullscreenElement?: Element | null };
      const active = Boolean(doc.fullscreenElement || doc.webkitFullscreenElement);
      if (active) {
        nativeEnteredRef.current = true;
      } else if (nativeEnteredRef.current) {
        nativeEnteredRef.current = false;
        setIsFullscreen(false);
      }
    };
    document.addEventListener('fullscreenchange', syncNative);
    document.addEventListener('webkitfullscreenchange', syncNative);
    return () => {
      document.removeEventListener('fullscreenchange', syncNative);
      document.removeEventListener('webkitfullscreenchange', syncNative);
    };
  }, []);

  return {
    stageRef,
    isFullscreen,
    fillScreen,
    toggleFullscreen,
    toggleFillScreen,
    enterFullscreen,
    exitFullscreen,
  };
}
