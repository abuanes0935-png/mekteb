import { useCallback, useEffect, useState } from 'react';
import { ChevronDown, Sparkles } from 'lucide-react';
import { useParams } from 'react-router-dom';
import {
  Button,
  Card,
  DataTable,
  EmptyState,
  Field,
  PageHeader,
  StatusTag,
  Textarea,
  cn,
} from '../components/ui.tsx';
import { apiFetch, formatDateTime, useToast } from '../lib/api.tsx';
import { useI18n } from '../lib/i18n.tsx';
import { isValidRole } from '../shared/roles.ts';
import type { AiCheckResult, AiStudentCheck } from '../shared/types.ts';

function ResultPanel({ result }: { result: AiCheckResult }) {
  const { t } = useI18n();
  return (
    <div className="space-y-4">
      <div>
        <p className="mb-1 text-xs font-semibold text-muted-foreground">{t('aiSummary')}</p>
        <p className="text-sm text-foreground">{result.summary}</p>
      </div>
      <div>
        <p className="mb-2 text-xs font-semibold text-muted-foreground">{t('atRiskStudents')}</p>
        {result.atRisk.length === 0 ? (
          <p className="text-sm text-muted-foreground">{t('noAtRisk')}</p>
        ) : (
          <DataTable
            rows={result.atRisk}
            searchable={false}
            cols={[
              { key: 'name', label: t('name'), value: (r) => r.name },
              {
                key: 'risk',
                label: t('status'),
                value: (r) => t(`risk_${r.risk}`),
                render: (r) => <StatusTag status={r.risk} label={t(`risk_${r.risk}`)} />,
              },
              { key: 'reason', label: t('reason'), value: (r) => r.reason },
            ]}
          />
        )}
      </div>
      <div>
        <p className="mb-1 text-xs font-semibold text-muted-foreground">{t('actionTips')}</p>
        <ul className="list-disc space-y-1 ps-5 text-sm text-foreground">
          {result.tips.map((tip, i) => (
            <li key={i}>{tip}</li>
          ))}
        </ul>
      </div>
    </div>
  );
}

export function AiCheckPage() {
  const { role } = useParams<{ role: string }>();
  const { t, lang } = useI18n();
  const toast = useToast();

  const activeRole = isValidRole(role) ? role : 'supervisor';
  const [checks, setChecks] = useState<AiStudentCheck[]>([]);
  const [input, setInput] = useState('');
  const [running, setRunning] = useState(false);
  const [latest, setLatest] = useState<AiCheckResult | null>(null);
  const [expandedId, setExpandedId] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const res = await apiFetch<{ checks: AiStudentCheck[] }>('/api/ai-checks', {
        role: activeRole,
      });
      setChecks(res.checks);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    }
  }, [activeRole, toast]);

  useEffect(() => {
    load();
  }, [load]);

  async function runCheck() {
    if (input.trim().length < 10) {
      toast.error(t('inputTooShort'));
      return;
    }
    setRunning(true);
    try {
      const res = await apiFetch<{ check: AiStudentCheck }>('/api/ai-checks', {
        method: 'POST',
        role: activeRole,
        body: JSON.stringify({ input: input.trim(), lang }),
      });
      setLatest(res.check.result);
      setInput('');
      toast.success(t('saved'));
      await load();
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (msg === 'AI_CREDITS') toast.error(t('aiCreditsError'));
      else if (msg === 'AI_BUSY') toast.error(t('aiBusyError'));
      else toast.error(msg);
    } finally {
      setRunning(false);
    }
  }

  return (
    <div>
      <PageHeader title={t('aiCheck')} sub={t('aiCheckSub')} />

      <Card className="mb-6">
        <Field label={t('aiInputLabel')}>
          <Textarea
            rows={5}
            maxLength={8000}
            value={input}
            onChange={(e) => setInput(e.target.value)}
            placeholder={t('aiInputPlaceholder')}
          />
        </Field>
        <div className="mt-3 flex justify-end">
          <Button onClick={runCheck} disabled={running}>
            <Sparkles className="size-4" />
            {running ? t('running') : t('runCheck')}
          </Button>
        </div>
      </Card>

      {latest && (
        <Card className="mb-6 border-primary/40">
          <ResultPanel result={latest} />
        </Card>
      )}

      <h2 className="mb-3 text-sm font-semibold text-muted-foreground">{t('checkHistory')}</h2>
      <div className="space-y-2">
        {checks.length === 0 ? (
          <Card>
            <EmptyState />
          </Card>
        ) : (
          checks.map((item) => {
            const open = expandedId === item.id;
            return (
              <Card key={item.id} className="p-0 overflow-hidden">
                <button
                  type="button"
                  onClick={() => setExpandedId(open ? null : item.id)}
                  aria-expanded={open}
                  className="flex w-full items-center gap-3 px-5 py-3.5 text-left hover:bg-muted/30"
                >
                  <Sparkles className="size-4 shrink-0 text-primary" />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm font-medium text-foreground">
                      {item.input}
                    </span>
                    <span className="font-mono text-xs text-muted-foreground">
                      {formatDateTime(item.created_at)}
                    </span>
                  </span>
                  <span className="text-xs text-muted-foreground">{t('viewResult')}</span>
                  <ChevronDown
                    className={cn(
                      'size-4 text-muted-foreground transition-transform',
                      open && 'rotate-180'
                    )}
                  />
                </button>
                {open && (
                  <div className="border-t border-border px-5 py-4">
                    <ResultPanel result={item.result} />
                  </div>
                )}
              </Card>
            );
          })
        )}
      </div>
    </div>
  );
}
