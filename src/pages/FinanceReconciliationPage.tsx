import { useCallback, useEffect, useState } from 'react';
import { RefreshCw, ShieldCheck } from 'lucide-react';
import { useParams } from 'react-router-dom';
import { Button, Card, EmptyState, PageHeader, StatCard, StatusTag } from '../components/ui.tsx';
import { apiFetch, useToast } from '../lib/api.tsx';
import { isValidRole } from '../shared/roles.ts';
import type { FinanceReconciliationResult, FinanceReconciliationRow, FinanceReconciliationFlag } from '../shared/financeReconciliation.ts';

interface ReconciliationResponse {
  report: FinanceReconciliationResult;
  consistency: 'single_json_snapshot' | 'single_postgresql_snapshot';
  read_only: true;
  limitations?: string[];
}

const flagLabels: Record<FinanceReconciliationFlag, string> = {
  matched: 'ተዛማጅ',
  missing_ledger: 'የገንዘብ መዝገብ ጎድሏል',
  duplicate: 'ተደጋጋሚ መዝገብ',
  amount_mismatch: 'የገንዘብ መጠን አልተዛመደም',
  category_mismatch: 'የLedger ምድብ አልተዛመደም',
  type_mismatch: 'የገቢ/ወጪ አይነት አልተዛመደም',
  date_mismatch: 'ቀን አልተዛመደም',
  orphan_ledger: 'ምንጭ የሌለው የገንዘብ መዝገብ',
  review_required: 'በእጅ ምርመራ ያስፈልጋል',
};

const sourceLabels: Record<FinanceReconciliationRow['source_type'], string> = {
  tuition: 'የትምህርት ክፍያ',
  exam: 'የፈተና ክፍያ',
  payroll: 'ደመወዝ',
  ledger: 'የገንዘብ መዝገብ',
};

const money = (value: number | null) =>
  value === null ? '—' : new Intl.NumberFormat('am-ET', { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(value) + ' ብር';

export function FinanceReconciliationPage() {
  const { role } = useParams<{ role: string }>();
  const activeRole = isValidRole(role) ? role : 'finance';
  const toast = useToast();
  const [report, setReport] = useState<FinanceReconciliationResult | null>(null);
  const [limitations, setLimitations] = useState<string[]>([]);
  const [source, setSource] = useState<'json' | 'database'>('json');
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const endpoint = source === 'database' ? '/api/finance/reconciliation/database' : '/api/finance/reconciliation';
      const response = await apiFetch<ReconciliationResponse>(endpoint, { role: activeRole });
      const expectedConsistency = source === 'database' ? 'single_postgresql_snapshot' : 'single_json_snapshot';
      if (response.consistency !== expectedConsistency || response.read_only !== true) {
        throw new Error('የሪፖርቱ የመረጃ ቅጂ ደህንነት አልተረጋገጠም።');
      }
      setReport(response.report);
      setLimitations(response.limitations ?? []);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      toast.error(message);
      setReport(null);
      setLimitations([]);
    } finally {
      setLoading(false);
    }
  }, [activeRole, source, toast]);

  useEffect(() => { void load(); }, [load]);

  const title = 'የፋይናንስ መዝገብ ማመሳከሪያ';
  return (
    <div>
      <PageHeader
        title={title}
        sub="የክፍያ ምንጮችን ከየገንዘብ መዝገቡ ጋር ያነጻጽራል። ይህ ሪፖርት መረጃን አይቀይርም።"
        actions={<Button variant="outline" onClick={() => void load()} disabled={loading}><RefreshCw className="size-4" /> እንደገና አድስ</Button>}
      />
      <div className="mb-4 flex flex-wrap gap-2">
        <Button variant={source === 'json' ? 'primary' : 'outline'} onClick={() => setSource('json')} disabled={loading}>የስርዓቱ መረጃ</Button>
        <Button variant={source === 'database' ? 'primary' : 'outline'} onClick={() => setSource('database')} disabled={loading}>የዳታቤዝ መረጃ</Button>
      </div>
      <Card className="mb-5">
        <div className="flex items-start gap-3 text-sm text-muted-foreground">
          <ShieldCheck className="mt-0.5 size-5 shrink-0 text-primary" />
          <p>{source === 'database' ? 'ሪፖርቱ ከአንድ የዳታቤዝ ቅጂ ተዘጋጅቷል።' : 'ሪፖርቱ ከአንድ የስርዓቱ መረጃ ቅጂ ተዘጋጅቷል።'} ምንም መዝገብ አይፈጥርም፣ አይሰርዝም፣ አያስተካክልም። ልዩነቶች በኃላፊ ሰው ተመርምረው በተለየ ሂደት መፍታት አለባቸው።</p>
        </div>
      </Card>
      {loading ? <Card><EmptyState message="ሪፖርቱ በመዘጋጀት ላይ ነው…" /></Card> : !report ? <Card><EmptyState message="ሪፖርቱን ማምጣት አልተቻለም። እንደገና ይሞክሩ።" /></Card> : (
        <div className="space-y-5">
          {limitations.length > 0 && (
            <Card className="border-amber-500/40">
              <h2 className="mb-2 font-semibold text-amber-700">የሪፖርቱ ገደቦች</h2>
              <ul className="list-disc space-y-1 pl-5 text-sm text-muted-foreground">
                {limitations.map((item, index) => <li key={index}>{item}</li>)}
              </ul>
            </Card>
          )}
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <StatCard label="ተዛማጅ መዝገቦች" value={report.matched} />
            <StatCard label="ልዩነት ያላቸው" value={report.discrepancies} />
            <StatCard label="የተፈተሹ የገንዘብ መዝገቦች" value={report.ledger_rows_checked} />
            <StatCard label="ዜሮ ደመወዝ ያላቸው ዙሮች" value={report.source_counts.zero_value_payroll_excluded} />
          </div>
          <Card>
            <h2 className="mb-3 font-semibold">የምንጭ መዝገቦች ብዛት</h2>
            <div className="grid grid-cols-3 gap-3 text-sm">
              <div><p className="text-muted-foreground">የትምህርት ክፍያ</p><p className="mt-1 text-xl font-semibold tabular-nums">{report.source_availability.tuition ? report.source_counts.tuition : 'አልተደገፈም'}</p></div>
              <div><p className="text-muted-foreground">የፈተና ክፍያ</p><p className="mt-1 text-xl font-semibold tabular-nums">{report.source_availability.exam ? report.source_counts.exam : 'አልተደገፈም'}</p></div>
              <div><p className="text-muted-foreground">የደመወዝ ዙሮች</p><p className="mt-1 text-xl font-semibold tabular-nums">{report.source_availability.payroll ? report.source_counts.payroll : 'አልተደገፈም'}</p></div>
            </div>
            <p className="mt-4 text-xs text-muted-foreground">የሪፖርት ሰዓት፦ {new Date(report.generated_at).toLocaleString('am-ET', { timeZone: report.timezone })} · የጊዜ ክልል፦ አዲስ አበባ · ምንዛሬ፦ ብር</p>
          </Card>
          <Card>
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
              <h2 className="font-semibold">የልዩነት ዝርዝር</h2>
              <span className="text-xs text-muted-foreground">{report.rows.length} መዝገቦች</span>
            </div>
            {report.rows.length === 0 ? <EmptyState message="ለማመሳከር የሚያስፈልግ መዝገብ አልተገኘም።" /> : (
              <div className="overflow-x-auto">
                <table className="w-full min-w-[900px] text-left text-sm">
                  <thead><tr className="border-b border-border text-xs text-muted-foreground">
                    <th className="px-2 py-2">ምንጭ</th><th className="px-2 py-2">የማጣቀሻ ቁጥር</th><th className="px-2 py-2 text-right">የሚጠበቅ መጠን</th><th className="px-2 py-2 text-right">የተመዘገበ መጠን</th><th className="px-2 py-2">የሚጠበቅ ቀን</th><th className="px-2 py-2">የመዝገብ ቀን</th><th className="px-2 py-2">የሚጠበቅ ምድብ</th><th className="px-2 py-2">የLedger ምድብ</th><th className="px-2 py-2">ሁኔታ</th>
                  </tr></thead>
                  <tbody>{report.rows.map((row, index) => (
                    <tr key={row.reference + ':' + index} className="border-b border-border/70 last:border-0">
                      <td className="px-2 py-3 whitespace-nowrap">{sourceLabels[row.source_type]}</td>
                      <td className="px-2 py-3 font-mono text-xs">{row.reference}</td>
                      <td className="px-2 py-3 text-right tabular-nums">{money(row.expected_amount_etb)}</td>
                      <td className="px-2 py-3 text-right tabular-nums">{money(row.ledger_amount_etb)}</td>
                      <td className="px-2 py-3 whitespace-nowrap">{row.expected_date ?? '—'}</td>
                      <td className="px-2 py-3 whitespace-nowrap">{row.ledger_date ?? '—'}</td>
                      <td className="px-2 py-3">{row.expected_category ?? '—'}</td>
                      <td className="px-2 py-3">{row.ledger_category ?? '—'}</td>
                      <td className="px-2 py-3"><div className="flex flex-wrap gap-1">{row.flags.map((flag) => <StatusTag key={flag} status={flag} label={flagLabels[flag]} />)}</div></td>
                    </tr>
                  ))}</tbody>
                </table>
              </div>
            )}
          </Card>
        </div>
      )}
    </div>
  );
}
