import { useEffect, useRef, useState } from 'react';
import * as pdfjsLib from 'pdfjs-dist';
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import { ChevronLeft, ChevronRight, RotateCcw, ZoomIn, ZoomOut } from 'lucide-react';
import { Button, cn } from './ui.tsx';
import { useI18n } from '../lib/i18n.tsx';

pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;

interface PdfCanvasViewerProps {
  url: string;
  fallbackUrl?: string;
  page: number;
  onPageChange: (page: number) => void;
  onTotalPages?: (total: number) => void;
  className?: string;
}

export function PdfCanvasViewer({
  url,
  fallbackUrl,
  page,
  onPageChange,
  onTotalPages,
  className,
}: PdfCanvasViewerProps) {
  const { lang } = useI18n();
  const containerRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const docRef = useRef<pdfjsLib.PDFDocumentProxy | null>(null);
  const renderTaskRef = useRef<pdfjsLib.RenderTask | null>(null);
  const onTotalPagesRef = useRef(onTotalPages);
  onTotalPagesRef.current = onTotalPages;

  const [numPages, setNumPages] = useState<number>(78);
  const [loadingDoc, setLoadingDoc] = useState<boolean>(true);
  const [renderingPage, setRenderingPage] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);
  const [zoomScale, setZoomScale] = useState<number>(1);
  const [containerWidth, setContainerWidth] = useState<number>(860);

  // Measure available width responsively for fit-to-width rendering
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const updateWidth = () => {
      const w = el.clientWidth;
      if (w > 120) setContainerWidth(w - 24);
    };
    updateWidth();
    const ro = new ResizeObserver(updateWidth);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // Load PDF document once with full WASM/CMap/Font decoders (required for JBIG2 pages)
  useEffect(() => {
    let active = true;
    let loadedTask: pdfjsLib.PDFDocumentLoadingTask | null = null;

    async function loadPdf(sourceUrl: string, allowFallback: boolean) {
      setLoadingDoc(true);
      setError(null);
      try {
        const origin = typeof window !== 'undefined' ? window.location.origin : '';
        loadedTask = pdfjsLib.getDocument({
          url: sourceUrl,
          wasmUrl: `${origin}/pdfjs-assets/wasm/`,
          cMapUrl: `${origin}/pdfjs-assets/cmaps/`,
          cMapPacked: true,
          standardFontDataUrl: `${origin}/pdfjs-assets/standard_fonts/`,
          iccUrl: `${origin}/pdfjs-assets/iccs/`,
          useWorkerFetch: true,
          useWasm: true,
        });
        const pdf = await loadedTask.promise;
        if (!active) {
          void loadedTask.destroy();
          return;
        }
        docRef.current = pdf;
        setNumPages(pdf.numPages);
        onTotalPagesRef.current?.(pdf.numPages);
        setLoadingDoc(false);
      } catch {
        if (!active) return;
        if (allowFallback && fallbackUrl && fallbackUrl !== sourceUrl) {
          await loadPdf(fallbackUrl, false);
          return;
        }
        setLoadingDoc(false);
        setError(
          lang === 'am'
            ? 'PDF መጫን አልተቻለም። እባክዎ ገጹን ያድሱ ወይም "PDF አውርድ" የሚለውን ይጠቀሙ።'
            : lang === 'ar'
            ? 'تعذر تحميل ملف PDF. يرجى تحديث الصفحة أو استخدام زر التنزيل.'
            : 'Unable to load the PDF file. Please refresh or use Download PDF.'
        );
      }
    }

    void loadPdf(url, true);

    return () => {
      active = false;
      if (renderTaskRef.current) {
        renderTaskRef.current.cancel();
        renderTaskRef.current = null;
      }
      if (loadedTask) {
        void loadedTask.destroy();
      }
      if (docRef.current) {
        void docRef.current.cleanup();
        docRef.current = null;
      }
    };
  }, [url, fallbackUrl, lang]);

  // Render active page onto HiDPI canvas using pdfjs-dist v5 canonical RenderParameters
  useEffect(() => {
    const pdf = docRef.current;
    const canvas = canvasRef.current;
    if (!pdf || !canvas || loadingDoc) return;

    let cancelled = false;
    const safePage = Math.max(1, Math.min(pdf.numPages, page));

    async function renderCurrentPage() {
      if (!pdf || !canvas) return;
      if (renderTaskRef.current) {
        renderTaskRef.current.cancel();
        renderTaskRef.current = null;
      }
      setRenderingPage(true);
      setError(null);
      try {
        const pdfPage = await pdf.getPage(safePage);
        if (cancelled) return;

        const baseViewport = pdfPage.getViewport({ scale: 1 });
        const fitWidth = Math.max(320, Math.min(1100, containerWidth));
        const cssScale = (fitWidth / baseViewport.width) * zoomScale;
        const outputScale = Math.min(window.devicePixelRatio || 1, 2.5);

        const viewport = pdfPage.getViewport({ scale: cssScale });
        canvas.width = Math.floor(viewport.width * outputScale);
        canvas.height = Math.floor(viewport.height * outputScale);
        canvas.style.width = `${Math.floor(viewport.width)}px`;
        canvas.style.height = `${Math.floor(viewport.height)}px`;

        const transform = outputScale !== 1 ? [outputScale, 0, 0, outputScale, 0, 0] : undefined;
        const task = pdfPage.render({
          canvas,
          viewport,
          transform,
          background: '#ffffff',
        });
        renderTaskRef.current = task;
        await task.promise;
        if (!cancelled) {
          setRenderingPage(false);
        }
      } catch (err) {
        const name =
          err && typeof err === 'object' && 'name' in err
            ? String((err as { name?: unknown }).name)
            : '';
        if (name !== 'RenderingCancelledException' && !cancelled) {
          setRenderingPage(false);
          setError(
            lang === 'am'
              ? `ገጽ ${safePage} ማሳየት አልተቻለም።`
              : lang === 'ar'
              ? `تعذر عرض الصفحة ${safePage} من ملف PDF.`
              : `Unable to render PDF page ${safePage}.`
          );
        }
      }
    }

    void renderCurrentPage();
    return () => {
      cancelled = true;
      if (renderTaskRef.current) {
        renderTaskRef.current.cancel();
        renderTaskRef.current = null;
      }
    };
  }, [page, zoomScale, containerWidth, loadingDoc, lang]);

  const safePage = Math.max(1, Math.min(numPages, page));

  return (
    <div className={cn('flex flex-col overflow-hidden rounded-xl border border-border bg-muted/35', className)}>
      {/* Top PDF Canvas Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border bg-card px-3 py-2">
        <div className="flex items-center gap-1.5">
          <Button
            variant="outline"
            size="sm"
            onClick={() => onPageChange(safePage - 1)}
            disabled={safePage <= 1}
          >
            <ChevronLeft className="size-4 rtl:rotate-180" />
            <span className="hidden sm:inline">
              {lang === 'am' ? 'ቀዳሚ' : lang === 'ar' ? 'السابق' : 'Prev'}
            </span>
          </Button>

          <div className="flex items-center gap-1.5 px-1 font-mono text-xs font-semibold tabular-nums text-foreground">
            <input
              type="number"
              min={1}
              max={numPages}
              value={safePage}
              onChange={(e) => {
                const v = Number(e.target.value);
                if (Number.isFinite(v) && v >= 1 && v <= numPages) {
                  onPageChange(Math.floor(v));
                }
              }}
              aria-label="PDF page number"
              className="h-8 w-14 rounded-lg border border-border bg-background px-2 text-center font-mono text-xs font-semibold text-foreground"
            />
            <span className="text-muted-foreground">/ {numPages}</span>
          </div>

          <Button
            variant="outline"
            size="sm"
            onClick={() => onPageChange(safePage + 1)}
            disabled={safePage >= numPages}
          >
            <span className="hidden sm:inline">
              {lang === 'am' ? 'ቀጣይ' : lang === 'ar' ? 'التالي' : 'Next'}
            </span>
            <ChevronRight className="size-4 rtl:rotate-180" />
          </Button>
        </div>

        <input
          type="range"
          min={1}
          max={numPages}
          value={safePage}
          onChange={(e) => onPageChange(Number(e.target.value))}
          aria-label="PDF page slider"
          className="order-3 w-full cursor-pointer accent-[var(--primary)] md:order-2 md:w-56"
        />

        <div className="order-2 flex items-center gap-1 md:order-3">
          <Button
            variant="outline"
            size="sm"
            onClick={() => setZoomScale((z) => Math.max(0.6, Number((z - 0.15).toFixed(2))))}
            title="Zoom out"
          >
            <ZoomOut className="size-4" />
          </Button>
          <span className="w-12 text-center font-mono text-xs font-semibold tabular-nums text-muted-foreground">
            {Math.round(zoomScale * 100)}%
          </span>
          <Button
            variant="outline"
            size="sm"
            onClick={() => setZoomScale((z) => Math.min(2.2, Number((z + 0.15).toFixed(2))))}
            title="Zoom in"
          >
            <ZoomIn className="size-4" />
          </Button>
          {zoomScale !== 1 && (
            <Button variant="outline" size="sm" onClick={() => setZoomScale(1)} title="Reset zoom">
              <RotateCcw className="size-3.5" />
            </Button>
          )}
        </div>
      </div>

      {/* Canvas Viewport */}
      <div
        ref={containerRef}
        className="relative flex min-h-[70vh] flex-1 items-start justify-center overflow-auto bg-neutral-100 p-3 dark:bg-neutral-900"
      >
        {loadingDoc ? (
          <div className="flex flex-col items-center justify-center gap-2 py-24 text-sm text-muted-foreground">
            <div className="size-7 animate-spin rounded-full border-2 border-primary border-t-transparent" />
            <span>
              {lang === 'am'
                ? 'PDF በመጫን ላይ ነው...'
                : lang === 'ar'
                ? 'جارٍ تحميل الكتاب PDF...'
                : 'Loading Kitab PDF...'}
            </span>
          </div>
        ) : error ? (
          <div className="max-w-md py-20 text-center text-sm text-destructive">{error}</div>
        ) : (
          <div className="relative flex justify-center">
            <canvas
              ref={canvasRef}
              className={cn(
                'rounded-lg bg-white shadow-md transition-opacity',
                renderingPage ? 'opacity-80' : 'opacity-100'
              )}
            />
          </div>
        )}
      </div>
    </div>
  );
}
