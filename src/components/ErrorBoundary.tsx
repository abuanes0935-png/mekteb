import React from 'react';
import { AlertTriangle, RefreshCw } from 'lucide-react';
import { Button, Card } from './ui.tsx';

interface ErrorBoundaryState {
  hasError: boolean;
  message: string;
}

export class ErrorBoundary extends React.Component<
  { children: React.ReactNode },
  ErrorBoundaryState
> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false, message: '' };
  }

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return {
      hasError: true,
      message: error?.message || 'Unexpected application error',
    };
  }

  componentDidCatch(error: Error): void {
    console.error('Application ErrorBoundary caught:', error);
    const msg = error?.message || '';
    const isStale =
      msg.includes('Failed to fetch dynamically imported module') ||
      msg.includes('Importing a module script failed') ||
      msg.includes('Loading chunk') ||
      msg.includes("Cannot read properties of undefined (reading 'admin')") ||
      msg.includes("Cannot read properties of undefined (reading 'student')");
    if (isStale && typeof window !== 'undefined') {
      try {
        if (!window.sessionStorage.getItem('alfewz_eb_heal')) {
          window.sessionStorage.setItem('alfewz_eb_heal', '1');
          const tasks: Promise<unknown>[] = [];
          if ('serviceWorker' in navigator && navigator.serviceWorker.getRegistrations) {
            tasks.push(
              navigator.serviceWorker
                .getRegistrations()
                .then((regs) => Promise.all(regs.map((r) => r.unregister())))
            );
          }
          if ('caches' in window && caches.keys) {
            tasks.push(
              caches.keys().then((keys) => Promise.all(keys.map((k) => caches.delete(k))))
            );
          }
          void Promise.all(tasks).finally(() => {
            window.location.reload();
          });
        }
      } catch {
        // ignore storage/cleanup error
      }
    }
  }

  render() {
    if (this.state.hasError) {
      let friendly = this.state.message;
      try {
        const parsed = JSON.parse(this.state.message) as { error?: string; operationType?: string; path?: string };
        if (parsed?.error) {
          friendly = `${parsed.error}${parsed.path ? ` (${parsed.operationType} ${parsed.path})` : ''}`;
        }
      } catch {
        // Keep plain string message
      }

      return (
        <div className="flex min-h-screen items-center justify-center bg-background p-6">
          <Card className="w-full max-w-md space-y-4 border-destructive/30 p-6">
            <div className="flex items-center gap-3 text-destructive">
              <AlertTriangle className="size-6 shrink-0" />
              <h1 className="font-display text-lg font-semibold text-foreground">
                ዳታ ቤዝ / የስርዓት ስህተት (Error)
              </h1>
            </div>
            <p className="break-words rounded-lg bg-muted/60 p-3 font-mono text-xs text-muted-foreground">
              {friendly}
            </p>
            <Button
              onClick={async () => {
                try {
                  window.sessionStorage.removeItem('alfewz_eb_heal');
                  window.sessionStorage.removeItem('alfewz_cache_heal');
                  window.sessionStorage.removeItem('alfewz_sw_reloaded');
                  window.sessionStorage.removeItem('alfewz_sw_killed');
                  if ('serviceWorker' in navigator) {
                    const regs = await navigator.serviceWorker.getRegistrations();
                    await Promise.all(regs.map((r) => r.unregister()));
                  }
                  if ('caches' in window) {
                    const keys = await caches.keys();
                    await Promise.all(keys.map((k) => caches.delete(k)));
                  }
                } catch {
                  // ignore cleanup errors
                }
                this.setState({ hasError: false, message: '' });
                window.location.reload();
              }}
              className="w-full"
            >
              <RefreshCw className="size-4" />
              እንደገና ሞክር / Reload
            </Button>
          </Card>
        </div>
      );
    }

    return this.props.children;
  }
}
