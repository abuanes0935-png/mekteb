import React, { useEffect, useRef } from 'react';

export interface LiveAnnotationStroke {
  id: string;
  color: string;
  width: number;
  points: Array<{ x: number; y: number }>;
}

export function drawStrokesOnCanvas(
  ctx: CanvasRenderingContext2D,
  widthPx: number,
  heightPx: number,
  strokes: LiveAnnotationStroke[]
) {
  if (widthPx <= 0 || heightPx <= 0) return;
  const minDim = Math.min(widthPx, heightPx);
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  for (const stroke of strokes) {
    if (!stroke.points || stroke.points.length === 0) continue;
    ctx.strokeStyle = stroke.color || '#ef4444';
    ctx.fillStyle = stroke.color || '#ef4444';
    const pxWidth = Math.max(2, (stroke.width || 0.005) * minDim);
    ctx.lineWidth = pxWidth;

    if (stroke.points.length === 1) {
      const p = stroke.points[0];
      ctx.beginPath();
      ctx.arc(p.x * widthPx, p.y * heightPx, pxWidth / 2, 0, Math.PI * 2);
      ctx.fill();
      continue;
    }

    ctx.beginPath();
    ctx.moveTo(stroke.points[0].x * widthPx, stroke.points[0].y * heightPx);
    for (let i = 1; i < stroke.points.length; i++) {
      const prev = stroke.points[i - 1];
      const curr = stroke.points[i];
      const midX = ((prev.x + curr.x) / 2) * widthPx;
      const midY = ((prev.y + curr.y) / 2) * heightPx;
      ctx.quadraticCurveTo(prev.x * widthPx, prev.y * heightPx, midX, midY);
    }
    const last = stroke.points[stroke.points.length - 1];
    ctx.lineTo(last.x * widthPx, last.y * heightPx);
    ctx.stroke();
  }
}

interface LivePenCanvasProps {
  strokes: LiveAnnotationStroke[];
  interactive: boolean;
  color: string;
  strokeWidth: number;
  onCommitStroke?: (stroke: LiveAnnotationStroke) => void;
  className?: string;
}

export function LivePenCanvas({
  strokes,
  interactive,
  color,
  strokeWidth,
  onCommitStroke,
  className = '',
}: LivePenCanvasProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const activeStrokeRef = useRef<LiveAnnotationStroke | null>(null);
  const strokesRef = useRef<LiveAnnotationStroke[]>(strokes);
  strokesRef.current = strokes;

  const redraw = () => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const rect = canvas.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;

    const dpr = window.devicePixelRatio || 1;
    const targetW = Math.round(rect.width * dpr);
    const targetH = Math.round(rect.height * dpr);
    if (canvas.width !== targetW || canvas.height !== targetH) {
      canvas.width = targetW;
      canvas.height = targetH;
    }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, rect.width, rect.height);
    const all = activeStrokeRef.current
      ? [...strokesRef.current, activeStrokeRef.current]
      : strokesRef.current;
    drawStrokesOnCanvas(ctx, rect.width, rect.height, all);
  };

  useEffect(() => {
    redraw();
  }, [strokes]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(() => redraw());
    ro.observe(canvas);
    return () => ro.disconnect();
  }, []);

  const toNormPoint = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const x = rect.width > 0 ? Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width)) : 0;
    const y = rect.height > 0 ? Math.max(0, Math.min(1, (e.clientY - rect.top) / rect.height)) : 0;
    return { x, y };
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!interactive) return;
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    const pt = toNormPoint(e);
    activeStrokeRef.current = {
      id: `st-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`,
      color,
      width: strokeWidth,
      points: [pt],
    };
    redraw();
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!interactive || !activeStrokeRef.current) return;
    e.preventDefault();
    const pts = activeStrokeRef.current.points;
    const nextPt = toNormPoint(e);
    const last = pts[pts.length - 1];
    if (last && Math.hypot(nextPt.x - last.x, nextPt.y - last.y) < 0.003) return;
    pts.push(nextPt);
    redraw();
  };

  const finishStroke = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!activeStrokeRef.current) return;
    const completed = activeStrokeRef.current;
    activeStrokeRef.current = null;
    try {
      if (e.currentTarget.hasPointerCapture(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId);
      }
    } catch {
      // ignore
    }
    redraw();
    if (completed.points.length > 0 && onCommitStroke) {
      onCommitStroke(completed);
    }
  };

  return (
    <canvas
      ref={canvasRef}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={finishStroke}
      onPointerCancel={finishStroke}
      className={`${
        interactive ? 'pointer-events-auto cursor-crosshair touch-none' : 'pointer-events-none'
      } ${className}`}
    />
  );
}
