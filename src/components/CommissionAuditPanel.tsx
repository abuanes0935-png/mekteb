import React, { useCallback, useEffect, useState } from 'react';
import { apiFetch, formatDate } from '../lib/api.tsx';
import type { Role } from '../shared/types.ts';

type AuditEvent = {
  id: string;
  actor_id: string;
  action: string;
  entity_type: 'rule' | 'source_event' | 'earning' | 'adjustment';
  entity_id: string;
  metadata: Record<string, unknown>;
  created_at: string;
};

export function CommissionAuditPanel({ role }: { role: Role }) {
  const [events, setEvents] = useState<AuditEvent[]>([]);
  const [loading, setLoading] = useState(true);
  const [unavailable, setUnavailable] = useState(false);
  const [entityType, setEntityType] = useState('');
  const [action, setAction] = useState('');
  const [entityId, setEntityId] = useState('');
  const [appliedEntityType, setAppliedEntityType] = useState('');
  const [appliedEntityId, setAppliedEntityId] = useState('');
  const [appliedAction, setAppliedAction] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const params = new URLSearchParams();
      if (appliedEntityType) params.set('entity_type', appliedEntityType);
      if (appliedEntityId.trim()) params.set('entity_id', appliedEntityId.trim());
      if (appliedAction.trim()) params.set('action', appliedAction.trim());
      const query = params.toString();
      const result = await apiFetch<{ events: AuditEvent[] }>(
        `/api/commission/audit${query ? `?${query}` : ''}`,
        { role },
      );
      setEvents(result.events ?? []);
      setUnavailable(false);
    } catch {
      setUnavailable(true);
    } finally {
      setLoading(false);
    }
  }, [role, appliedEntityType, appliedEntityId, appliedAction]);

  useEffect(() => { void load(); }, [load]);

  return (
    <section className="space-y-3 border-t border-border pt-5">
      <div>
        <h3 className="text-sm font-semibold text-foreground">Commission audit log</h3>
        <p className="mt-1 text-xs text-muted-foreground">Finance/Admin only. Records show who changed a rule, source event, earning or adjustment, when it happened, and the reason/evidence metadata.</p>
      </div>
      <div className="grid gap-2 sm:grid-cols-[1fr_1fr_1fr_auto]">
        <label className="space-y-1 text-xs"><span className="text-muted-foreground">Entity type</span>
          <select value={entityType} onChange={(e) => setEntityType(e.target.value)} className="w-full rounded-md border border-border bg-background p-2 text-sm">
            <option value="">All entities</option><option value="rule">Rule</option><option value="source_event">Source event</option><option value="earning">Earning</option><option value="adjustment">Adjustment</option>
          </select>
        </label>
        <label className="space-y-1 text-xs"><span className="text-muted-foreground">Entity ID</span>
          <input maxLength={256} value={entityId} onChange={(e) => setEntityId(e.target.value)} placeholder="Exact event / earning / rule ID" className="w-full rounded-md border border-border bg-background p-2 text-sm" />
        </label>
        <label className="space-y-1 text-xs"><span className="text-muted-foreground">Action filter</span>
          <input maxLength={128} value={action} onChange={(e) => setAction(e.target.value)} placeholder="e.g. source_event_corrected" className="w-full rounded-md border border-border bg-background p-2 text-sm" />
        </label>
        <div className="flex items-end"><button type="button" onClick={() => { setAppliedEntityType(entityType); setAppliedEntityId(entityId.trim()); setAppliedAction(action.trim()); }} disabled={loading} className="w-full rounded-md border border-border px-3 py-2 text-sm hover:bg-muted disabled:opacity-50">Apply filters</button></div>
      </div>
      {loading ? <p className="text-sm text-muted-foreground">Loading audit events…</p> : unavailable ? (
        <p role="status" className="rounded-lg border border-amber-500/40 bg-amber-500/10 p-3 text-sm">Commission audit log is unavailable.</p>
      ) : events.length === 0 ? (
        <p className="text-sm text-muted-foreground">No commission audit events match the current filters.</p>
      ) : (
        <div className="max-h-[420px] overflow-auto rounded-lg border border-border">
          <table className="w-full min-w-[900px] text-left text-xs">
            <thead className="bg-muted text-muted-foreground"><tr><th className="p-3">Date/time</th><th className="p-3">Actor</th><th className="p-3">Action</th><th className="p-3">Entity</th><th className="p-3">Reason / metadata</th></tr></thead>
            <tbody>
              {events.map((item) => {
                const metadataText = JSON.stringify(item.metadata ?? {});
                return (
                  <tr key={item.id} className="border-t border-border">
                    <td className="p-3">{formatDate(item.created_at)}<br /><span className="text-muted-foreground">{new Date(item.created_at).toLocaleTimeString()}</span></td>
                    <td className="p-3">{item.actor_id}</td>
                    <td className="p-3">{item.action}</td>
                    <td className="p-3">{item.entity_type}<br /><span className="text-muted-foreground">{item.entity_id}</span></td>
                    <td className="max-w-[420px] whitespace-pre-wrap break-words p-3">{metadataText}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      <p className="text-xs text-muted-foreground">Up to the latest 500 audit events are returned by the service. Older events remain stored; use a narrower entity/action filter for investigation.</p>
    </section>
  );
}
