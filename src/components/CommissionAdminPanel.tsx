import React, { useCallback, useEffect, useState } from 'react';
import { apiFetch, formatDate, useToast } from '../lib/api.tsx';
import type { Role } from '../shared/types.ts';
import { CommissionSourceEventPanel } from './CommissionSourceEventPanel.tsx';
import { CommissionEmploymentPanel } from './CommissionEmploymentPanel.tsx';
import { CommissionReviewPanel } from './CommissionReviewPanel.tsx';
import { CommissionAuditPanel } from './CommissionAuditPanel.tsx';
import { CommissionRoleHistoryPanel } from './CommissionRoleHistoryPanel.tsx';

type CommissionRule = {
  id: string;
  source_type: 'registration' | 'performance';
  enabled: boolean;
  calculation_method: 'fixed_etb' | 'percentage';
  fixed_amount_etb: string | number | null;
  percentage_rate: string | number | null;
  eligible_roles: Role[];
  effective_from: string;
  effective_to: string | null;
};

const STAFF_COMMISSION_ROLES: Role[] = ['operator', 'supervisor', 'media_officer', 'qa', 'ustaz'];
const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Addis_Ababa' }).format(new Date());

export function CommissionAdminPanel({ role }: { role: Role }) {
  const toast = useToast();
  const [rules, setRules] = useState<CommissionRule[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [unavailable, setUnavailable] = useState(false);
  const [form, setForm] = useState({
    source_type: 'registration' as 'registration' | 'performance',
    calculation_method: 'fixed_etb' as 'fixed_etb' | 'percentage',
    fixed_amount_etb: '',
    percentage_rate: '',
    eligible_roles: ['operator', 'supervisor'] as Role[],
    effective_from: today(),
    enabled: false,
  });

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const result = await apiFetch<{ rules: CommissionRule[] }>('/api/commission/rules', { role });
      setRules(result.rules ?? []);
      setUnavailable(false);
    } catch {
      setUnavailable(true);
    } finally {
      setLoading(false);
    }
  }, [role]);

  useEffect(() => { void load(); }, [load]);

  const toggleRole = (selected: Role) => {
    setForm((current) => ({
      ...current,
      eligible_roles: current.eligible_roles.includes(selected)
        ? current.eligible_roles.filter((item) => item !== selected)
        : [...current.eligible_roles, selected],
    }));
  };

  async function createRule(event: React.FormEvent) {
    event.preventDefault();
    if (!form.eligible_roles.length) {
      toast.error('Select at least one eligible staff role.');
      return;
    }
    setBusy(true);
    try {
      await apiFetch('/api/commission/rules', {
        method: 'POST',
        role,
        body: JSON.stringify({
          source_type: form.source_type,
          calculation_method: form.calculation_method,
          fixed_amount_etb: form.calculation_method === 'fixed_etb' ? Number(form.fixed_amount_etb) : null,
          percentage_rate: form.calculation_method === 'percentage' ? Number(form.percentage_rate) : null,
          eligible_roles: form.eligible_roles,
          effective_from: form.effective_from,
          effective_to: null,
          enabled: form.enabled,
        }),
      });
      toast.success('Commission rule saved.');
      setForm((current) => ({ ...current, fixed_amount_etb: '', percentage_rate: '', enabled: false }));
      await load();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : String(error));
    } finally {
      setBusy(false);
    }
  }

  async function disableRule(ruleId: string) {
    setBusy(true);
    try {
      await apiFetch(`/api/commission/rules/${encodeURIComponent(ruleId)}/disable`, { method: 'POST', role, body: '{}' });
      toast.success('Commission rule disabled. Historical earning snapshots remain unchanged.');
      await load();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : String(error));
    } finally {
      setBusy(false);
    }
  }

  async function closeRule(ruleId: string) {
    const effectiveTo = window.prompt('Enter the first date the rule should no longer apply (YYYY-MM-DD):');
    if (!effectiveTo) return;
    setBusy(true);
    try {
      await apiFetch(`/api/commission/rules/${encodeURIComponent(ruleId)}/close`, {
        method: 'POST',
        role,
        body: JSON.stringify({ effective_to: effectiveTo }),
      });
      toast.success('Commission rule effective period closed.');
      await load();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : String(error));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="mt-5 space-y-5 border-t border-border pt-5">
      <div>
        <h3 className="text-sm font-semibold text-foreground">Commission rule administration</h3>
        <p className="mt-1 text-xs text-muted-foreground">Finance/Admin only. Rates are not pre-filled; configure only approved amounts and criteria. New rules are disabled by default.</p>
      </div>

      {loading ? (
        <p className="text-sm text-muted-foreground">Loading commission rules…</p>
      ) : unavailable ? (
        <p role="status" className="rounded-lg border border-amber-500/40 bg-amber-500/10 p-3 text-sm">Commission service is unavailable or its feature flag/database is not enabled.</p>
      ) : rules.length === 0 ? (
        <p className="text-sm text-muted-foreground">No commission rules have been configured.</p>
      ) : (
        <div className="overflow-x-auto rounded-lg border border-border">
          <table className="w-full min-w-[680px] text-left text-xs">
            <thead className="bg-muted text-muted-foreground">
              <tr><th className="p-3">Source</th><th className="p-3">Calculation</th><th className="p-3">Eligible roles</th><th className="p-3">Effective period</th><th className="p-3">Status</th><th className="p-3">Actions</th></tr>
            </thead>
            <tbody>
              {rules.map((rule) => (
                <tr key={rule.id} className="border-t border-border">
                  <td className="p-3">{rule.source_type === 'registration' ? 'New enrollment' : 'Monthly performance'}</td>
                  <td className="p-3">{rule.calculation_method === 'fixed_etb' ? `${Number(rule.fixed_amount_etb).toLocaleString()} ETB fixed` : `${Number(rule.percentage_rate).toLocaleString()}%`}</td>
                  <td className="p-3">{rule.eligible_roles.map((item) => item.replace('_', ' ')).join(', ')}</td>
                  <td className="p-3">{formatDate(rule.effective_from)} – {rule.effective_to ? formatDate(rule.effective_to) : 'Open'}</td>
                  <td className="p-3"><span className={rule.enabled ? 'font-medium text-emerald-600' : 'text-muted-foreground'}>{rule.enabled ? 'Enabled' : 'Disabled'}</span></td>
                  <td className="p-3">
                    {rule.enabled && <div className="flex flex-wrap gap-2">
                      {!rule.effective_to && <button type="button" disabled={busy} onClick={() => void closeRule(rule.id)} className="rounded-md border border-border px-2 py-1 hover:bg-muted disabled:opacity-50">Close period</button>}
                      <button type="button" disabled={busy} onClick={() => void disableRule(rule.id)} className="rounded-md border border-border px-2 py-1 hover:bg-muted disabled:opacity-50">Disable</button>
                    </div>}
                    {!rule.enabled && <span className="text-muted-foreground">No action</span>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <form onSubmit={createRule} className="rounded-lg border border-border p-4">
        <h4 className="mb-3 text-sm font-semibold">Create commission rule</h4>
        <div className="grid gap-3 sm:grid-cols-2">
          <label className="space-y-1 text-xs"><span className="text-muted-foreground">Commission source</span>
            <select value={form.source_type} onChange={(e) => setForm({ ...form, source_type: e.target.value as typeof form.source_type })} className="w-full rounded-md border border-border bg-background p-2 text-sm">
              <option value="registration">New student enrollment</option><option value="performance">Monthly staff performance</option>
            </select>
          </label>
          <label className="space-y-1 text-xs"><span className="text-muted-foreground">Calculation method</span>
            <select value={form.calculation_method} onChange={(e) => setForm({ ...form, calculation_method: e.target.value as typeof form.calculation_method })} className="w-full rounded-md border border-border bg-background p-2 text-sm">
              <option value="fixed_etb">Fixed ETB</option><option value="percentage">Percentage</option>
            </select>
          </label>
          {form.calculation_method === 'fixed_etb' ? (
            <label className="space-y-1 text-xs"><span className="text-muted-foreground">Fixed amount (ETB)</span><input required min="0.01" step="0.01" type="number" value={form.fixed_amount_etb} onChange={(e) => setForm({ ...form, fixed_amount_etb: e.target.value })} className="w-full rounded-md border border-border bg-background p-2 text-sm" /></label>
          ) : (
            <label className="space-y-1 text-xs"><span className="text-muted-foreground">Percentage rate (%)</span><input required min="0" max="100" step="0.01" type="number" value={form.percentage_rate} onChange={(e) => setForm({ ...form, percentage_rate: e.target.value })} className="w-full rounded-md border border-border bg-background p-2 text-sm" /></label>
          )}
          <label className="space-y-1 text-xs"><span className="text-muted-foreground">Effective from</span><input required type="date" value={form.effective_from} onChange={(e) => setForm({ ...form, effective_from: e.target.value })} className="w-full rounded-md border border-border bg-background p-2 text-sm" /></label>
        </div>
        <div className="mt-3">
          <p className="mb-2 text-xs text-muted-foreground">Eligible staff roles</p>
          <div className="flex flex-wrap gap-3">
            {STAFF_COMMISSION_ROLES.map((item) => <label key={item} className="flex items-center gap-2 text-xs"><input type="checkbox" checked={form.eligible_roles.includes(item)} onChange={() => toggleRole(item)} />{item.replace('_', ' ')}</label>)}
          </div>
        </div>
        <label className="mt-3 flex items-start gap-2 text-xs"><input type="checkbox" checked={form.enabled} onChange={(e) => setForm({ ...form, enabled: e.target.checked })} /><span>Enable immediately (only if no overlapping enabled rule exists)</span></label>
        <div className="mt-4 flex justify-end"><button type="submit" disabled={busy} className="rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground disabled:opacity-50">{busy ? 'Saving…' : 'Save commission rule'}</button></div>
      </form>
      <CommissionEmploymentPanel role={role} />
      <CommissionRoleHistoryPanel role={role} />
      <CommissionSourceEventPanel role={role} />
      <CommissionReviewPanel role={role} />
      <CommissionAuditPanel role={role} />
    </div>
  );
}
