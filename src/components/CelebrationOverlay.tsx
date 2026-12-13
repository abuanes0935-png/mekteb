import React, { useEffect, useRef } from 'react';
import { Sparkles } from 'lucide-react';

export function playCelebrationSparkleSound(): void {
  if (typeof window === 'undefined') return;
  try {
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const notes = [523.25, 659.25, 783.99, 1046.5];
    const base = ctx.currentTime;
    notes.forEach((freq, idx) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(freq, base + idx * 0.08);
      gain.gain.setValueAtTime(0.001, base + idx * 0.08);
      gain.gain.exponentialRampToValueAtTime(0.09, base + idx * 0.08 + 0.03);
      gain.gain.exponentialRampToValueAtTime(0.001, base + idx * 0.08 + 0.34);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(base + idx * 0.08);
      osc.stop(base + idx * 0.08 + 0.38);
    });
    window.setTimeout(() => {
      ctx.close().catch(() => {});
    }, 1000);
  } catch {
    // ignore Web Audio errors
  }
}

interface CelebrationParticle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  size: number;
  rotation: number;
  vRot: number;
  color: string;
  alpha: number;
  decay: number;
  gravity: number;
  kind: 'flower' | 'petal' | 'firework';
  prevX: number;
  prevY: number;
}

const CELEBRATION_COLORS = [
  '#F43F5E', // rose blossom
  '#FB7185', // sakura pink
  '#F59E0B', // golden sparkle
  '#FACC15', // gold firework
  '#0284C7', // sky blue
  '#38BDF8', // bright sky
  '#10B981', // emerald
  '#EC4899', // magenta flower
];

export function CelebrationOverlay({
  burstId,
  lang,
  onComplete,
}: {
  burstId: number;
  lang: 'am' | 'ar' | 'en';
  onComplete?: () => void;
}) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    if (burstId <= 0) return;

    playCelebrationSparkleSound();

    const prefersReducedMotion =
      typeof window !== 'undefined' &&
      window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

    if (prefersReducedMotion) {
      const timer = window.setTimeout(() => onComplete?.(), 2200);
      return () => window.clearTimeout(timer);
    }

    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const resize = () => {
      canvas.width = Math.floor(window.innerWidth * dpr);
      canvas.height = Math.floor(window.innerHeight * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };
    resize();

    const particles: CelebrationParticle[] = [];
    const w = window.innerWidth;
    const h = window.innerHeight;

    const spawnFirework = (cx: number, cy: number, count: number) => {
      for (let i = 0; i < count; i++) {
        const angle = (Math.PI * 2 * i) / count + (Math.random() - 0.5) * 0.2;
        const speed = 3.2 + Math.random() * 6.8;
        particles.push({
          x: cx,
          y: cy,
          prevX: cx,
          prevY: cy,
          vx: Math.cos(angle) * speed,
          vy: Math.sin(angle) * speed - 1.2,
          size: 3 + Math.random() * 3.5,
          rotation: Math.random() * Math.PI * 2,
          vRot: (Math.random() - 0.5) * 0.2,
          color: CELEBRATION_COLORS[Math.floor(Math.random() * CELEBRATION_COLORS.length)],
          alpha: 1,
          decay: 0.009 + Math.random() * 0.008,
          gravity: 0.09,
          kind: i % 3 === 0 ? 'flower' : 'firework',
        });
      }
    };

    const spawnFlowerShower = (count: number) => {
      for (let i = 0; i < count; i++) {
        const x = Math.random() * w;
        const y = -20 - Math.random() * 140;
        particles.push({
          x,
          y,
          prevX: x,
          prevY: y,
          vx: (Math.random() - 0.5) * 2.4,
          vy: 1.8 + Math.random() * 2.6,
          size: 7 + Math.random() * 8,
          rotation: Math.random() * Math.PI * 2,
          vRot: (Math.random() - 0.5) * 0.08,
          color: CELEBRATION_COLORS[Math.floor(Math.random() * CELEBRATION_COLORS.length)],
          alpha: 1,
          decay: 0.0055 + Math.random() * 0.004,
          gravity: 0.018,
          kind: i % 2 === 0 ? 'flower' : 'petal',
        });
      }
    };

    // Launch left, right, and center fireworks + falling flowers
    spawnFirework(w * 0.26, h * 0.34, 34);
    spawnFirework(w * 0.74, h * 0.3, 34);
    spawnFlowerShower(42);

    const secondBurstTimer = window.setTimeout(() => {
      spawnFirework(w * 0.5, h * 0.24, 38);
      spawnFlowerShower(24);
    }, 360);

    let rafId = 0;
    const drawFlower = (p: CelebrationParticle) => {
      ctx.save();
      ctx.translate(p.x, p.y);
      ctx.rotate(p.rotation);
      ctx.globalAlpha = Math.max(0, p.alpha);
      ctx.fillStyle = p.color;
      for (let k = 0; k < 5; k++) {
        ctx.rotate((Math.PI * 2) / 5);
        ctx.beginPath();
        ctx.ellipse(p.size * 0.52, 0, p.size * 0.45, p.size * 0.26, 0, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.fillStyle = '#FEF08A';
      ctx.beginPath();
      ctx.arc(0, 0, p.size * 0.24, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    };

    const drawPetal = (p: CelebrationParticle) => {
      ctx.save();
      ctx.translate(p.x, p.y);
      ctx.rotate(p.rotation);
      ctx.globalAlpha = Math.max(0, p.alpha);
      ctx.fillStyle = p.color;
      ctx.beginPath();
      ctx.ellipse(0, 0, p.size * 0.55, p.size * 0.3, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    };

    const drawFirework = (p: CelebrationParticle) => {
      ctx.save();
      ctx.globalAlpha = Math.max(0, p.alpha);
      ctx.strokeStyle = p.color;
      ctx.lineWidth = p.size * 0.65;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(p.prevX, p.prevY);
      ctx.lineTo(p.x, p.y);
      ctx.stroke();

      ctx.fillStyle = '#FFFFFF';
      ctx.beginPath();
      ctx.arc(p.x, p.y, p.size * 0.35, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    };

    const startTime = performance.now();
    const tick = (now: number) => {
      ctx.clearRect(0, 0, window.innerWidth, window.innerHeight);

      for (let i = particles.length - 1; i >= 0; i--) {
        const p = particles[i];
        p.prevX = p.x;
        p.prevY = p.y;
        p.x += p.vx;
        p.y += p.vy;
        p.vy += p.gravity;
        if (p.kind === 'firework') {
          p.vx *= 0.97;
          p.vy *= 0.97;
        } else {
          p.vx += Math.sin(now * 0.004 + i) * 0.03;
        }
        p.rotation += p.vRot;
        p.alpha -= p.decay;

        if (p.alpha <= 0 || p.y > window.innerHeight + 60) {
          particles.splice(i, 1);
          continue;
        }

        if (p.kind === 'flower') {
          drawFlower(p);
        } else if (p.kind === 'petal') {
          drawPetal(p);
        } else {
          drawFirework(p);
        }
      }

      if (particles.length > 0 && now - startTime < 3400) {
        rafId = window.requestAnimationFrame(tick);
      } else {
        ctx.clearRect(0, 0, window.innerWidth, window.innerHeight);
        onComplete?.();
      }
    };

    rafId = window.requestAnimationFrame(tick);

    return () => {
      window.clearTimeout(secondBurstTimer);
      window.cancelAnimationFrame(rafId);
      ctx.clearRect(0, 0, window.innerWidth, window.innerHeight);
    };
  }, [burstId, onComplete]);

  if (burstId <= 0) return null;

  const badgeText =
    lang === 'ar'
      ? 'ما شاء الله! قراءة صحيحة وممتازة'
      : lang === 'en'
        ? 'MashaAllah! Accurate Recitation'
        : 'ማሻአላህ! በትክክል አንብበዋል';

  return (
    <div
      aria-live="polite"
      className="pointer-events-none fixed inset-0 z-50 overflow-hidden"
    >
      <canvas ref={canvasRef} className="h-full w-full" />
      <div className="absolute inset-x-0 top-16 flex justify-center px-4">
        <div className="animate-rise inline-flex items-center gap-2.5 rounded-2xl border-2 border-amber-300 bg-white/95 px-5 py-2.5 text-sm font-bold text-slate-900 shadow-lift backdrop-blur-sm">
          <Sparkles className="size-5 shrink-0 text-amber-500" />
          <span>{badgeText}</span>
        </div>
      </div>
    </div>
  );
}
