import React, { useEffect, useState } from 'react';
import { ShieldCheck } from 'lucide-react';
import { Link } from 'react-router-dom';
import { Button, Field, Input, LanguageSwitch } from '../components/ui.tsx';
import { apiFetch, useToast } from '../lib/api.tsx';
import { useI18n } from '../lib/i18n.tsx';

export function SetupPage() {
  const { t } = useI18n();
  const toast = useToast();
  const [hasAdmin, setHasAdmin] = useState<boolean | null>(null);
  const [setupKeyRequired, setSetupKeyRequired] = useState(false);
  const [done, setDone] = useState(false);
  const [busy, setBusy] = useState(false);
  const [form, setForm] = useState({ fullName: '', email: '', password: '', setupKey: '' });

  useEffect(() => {
    apiFetch<{ hasAdmin: boolean; setupKeyRequired?: boolean }>('/api/auth/setup-status')
      .then((res) => {
        setHasAdmin(res.hasAdmin);
        setSetupKeyRequired(Boolean(res.setupKeyRequired));
      })
      .catch(() => setHasAdmin(false));
  }, []);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    try {
      await apiFetch('/api/auth/setup', {
        method: 'POST',
        body: JSON.stringify(form),
      });
      setDone(true);
      toast.success(t('setupDone'));
    } catch (err) {
      const code = err instanceof Error ? err.message : String(err);
      toast.error(code === 'ADMIN_EMAIL_RESTRICTED' ? t('adminEmailRestrictedError') : code);
    } finally {
      setBusy(false);
    }
  }

  const closed = Boolean(hasAdmin && !done);

  return (
    <div className="flex min-h-screen flex-col bg-pattern">
      <div className="flex items-center justify-between p-5">
        <Link to="/" className="text-sm text-muted-foreground hover:text-foreground">
          {t('choosePortal')}
        </Link>
        <LanguageSwitch />
      </div>

      <div className="flex flex-1 items-center justify-center px-6 pb-16">
        <div className="w-full max-w-md rounded-2xl border border-border bg-card p-7 shadow-lift">
          <span className="mb-4 flex size-11 items-center justify-center rounded-xl bg-secondary text-primary">
            <ShieldCheck className="size-5" />
          </span>
          <h1 className="text-2xl font-semibold text-foreground">{t('firstSetup')}</h1>
          <p className="mb-6 mt-1 text-sm text-muted-foreground">{t('firstSetupSub')}</p>

          {closed || done ? (
            <div className="space-y-4">
              <p className="rounded-lg bg-secondary p-3 text-sm text-secondary-foreground">
                {t(done ? 'setupDone' : 'setupClosed')}
              </p>
              <Link
                to="/login/admin"
                className="inline-flex h-10 w-full items-center justify-center rounded-lg bg-primary px-4 text-sm font-medium text-primary-foreground hover:bg-primary/90"
              >
                {t('signIn')}
              </Link>
            </div>
          ) : (
            <form onSubmit={handleSubmit} className="space-y-4">
              <Field label={t('fullName')}>
                <Input
                  required
                  value={form.fullName}
                  onChange={(e) => setForm({ ...form, fullName: e.target.value })}
                />
              </Field>
              <Field label={t('email')}>
                <Input
                  type="email"
                  required
                  placeholder={t('adminEmailPlaceholder')}
                  value={form.email}
                  onChange={(e) => setForm({ ...form, email: e.target.value })}
                />
                <p className="mt-1 text-xs text-muted-foreground">{t('adminOnlyEmailNote')}</p>
              </Field>
              <Field label={t('password')}>
                <Input
                  type="password"
                  minLength={8}
                  required
                  value={form.password}
                  onChange={(e) => setForm({ ...form, password: e.target.value })}
                />
              </Field>
              <Field label="Initial setup key / የመጀመሪያ ማዋቀሪያ ቁልፍ">
                <Input
                  type="password"
                  autoComplete="off"
                  required={setupKeyRequired}
                  value={form.setupKey}
                  onChange={(e) => setForm({ ...form, setupKey: e.target.value })}
                />
              </Field>
              <Button type="submit" className="w-full" disabled={busy || hasAdmin === null}>
                {t('createAdmin')}
              </Button>
            </form>
          )}
        </div>
      </div>
    </div>
  );
}
