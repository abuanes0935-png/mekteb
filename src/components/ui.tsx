import React, { useMemo, useState } from 'react';
import {
  ArrowUpDown,
  BookOpen,
  Briefcase,
  Calculator,
  Crown,
  Eye,
  GraduationCap,
  Headset,
  Megaphone,
  ShieldCheck,
  X,
} from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import type { Role } from '../shared/types.ts';
import { useI18n } from '../lib/i18n.tsx';

export const ROLE_ICONS: Record<Role, LucideIcon> = {
  owner: Crown,
  admin: ShieldCheck,
  finance: Calculator,
  supervisor: Eye,
  operator: Headset,
  media_officer: Megaphone,
  qa: BookOpen,
  ustaz: Briefcase,
  student: GraduationCap,
};

export function cn(...parts: Array<string | false | null | undefined>): string {
  return parts.filter(Boolean).join(' ');
}

export function LanguageSwitch({
  className,
  tone = 'light',
}: {
  className?: string;
  tone?: 'light' | 'dark';
}) {
  const { lang, setLang } = useI18n();
  const options: Array<{ code: 'am' | 'en' | 'ar'; label: string }> = [
    { code: 'am', label: 'አማርኛ' },
    { code: 'en', label: 'English' },
    { code: 'ar', label: 'العربية' },
  ];
  return (
    <div
      role="group"
      aria-label="Language"
      className={cn(
        'inline-flex rounded-xl border p-0.5 text-xs font-semibold',
        tone === 'dark'
          ? 'border-[#F0CE68]/30 bg-[#1E325C]/85 text-white'
          : 'border-border bg-muted text-muted-foreground',
        className
      )}
    >
      {options.map(({ code, label }) => (
        <button
          key={code}
          type="button"
          onClick={() => setLang(code)}
          aria-pressed={lang === code}
          className={cn(
            'whitespace-nowrap shrink-0 rounded-lg px-2 py-1 text-[11px] transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:px-2.5 sm:py-1.5 sm:text-xs',
            lang === code
              ? tone === 'dark'
                ? 'bg-gold-gradient text-[#13223D] shadow-sm'
                : 'bg-white text-foreground shadow-sm'
              : tone === 'dark'
                ? 'text-white/80 hover:text-white'
                : 'text-muted-foreground hover:text-foreground'
          )}
        >
          {label}
        </button>
      ))}
    </div>
  );
}

const STATUS_STYLE: Record<string, string> = {
  draft: 'bg-muted text-muted-foreground border-border',
  submitted: 'bg-amber-50 text-amber-800 border-amber-300',
  accepted: 'bg-emerald-50 text-emerald-800 border-emerald-300',
  returned: 'bg-rose-50 text-rose-800 border-rose-300',
  pending: 'bg-amber-50 text-amber-800 border-amber-300',
  approved: 'bg-emerald-50 text-emerald-800 border-emerald-300',
  left: 'bg-rose-50 text-rose-800 border-rose-300',
  cancelled: 'bg-muted text-muted-foreground border-border',
  prepared: 'bg-amber-50 text-amber-800 border-amber-300',
  rejected: 'bg-rose-50 text-rose-800 border-rose-300',
  paid: 'bg-emerald-50 text-emerald-800 border-emerald-300',
  unpaid: 'bg-muted text-muted-foreground border-border',
  active: 'bg-emerald-50 text-emerald-800 border-emerald-300',
  inactiveLabel: 'bg-muted text-muted-foreground border-border',
  case_open: 'bg-amber-50 text-amber-800 border-amber-300',
  case_in_progress: 'bg-secondary text-secondary-foreground border-primary/25',
  case_resolved: 'bg-emerald-50 text-emerald-800 border-emerald-300',
  urgent: 'bg-rose-50 text-rose-800 border-rose-300',
  high: 'bg-amber-100 text-amber-900 border-amber-300',
  medium: 'bg-secondary text-secondary-foreground border-primary/25',
  low: 'bg-muted text-muted-foreground border-border',
  passed: 'bg-emerald-50 text-emerald-800 border-emerald-300',
  failed: 'bg-rose-50 text-rose-800 border-rose-300',
  present: 'bg-emerald-50 text-emerald-800 border-emerald-300',
  late: 'bg-amber-50 text-amber-800 border-amber-300',
  remote: 'bg-secondary text-secondary-foreground border-primary/25',
  excused: 'bg-muted text-foreground border-border',
  absent: 'bg-rose-50 text-rose-800 border-rose-300',
  notCheckedIn: 'bg-muted text-muted-foreground border-border',
  attPresent: 'bg-emerald-50 text-emerald-800 border-emerald-300',
  attAbsent: 'bg-rose-50 text-rose-800 border-rose-300',
  attLate: 'bg-amber-50 text-amber-800 border-amber-300',
  attMakeup: 'bg-sky-50 text-sky-800 border-sky-300',
  attUnmarked: 'bg-muted text-muted-foreground border-border',
  makeup: 'bg-sky-50 text-sky-800 border-sky-300',
};

export function StatusTag({
  status,
  label,
}: {
  status: string;
  label?: string;
}) {
  const { t } = useI18n();
  const display = label ?? t(status);
  return (
    <span
      className={cn(
        'inline-flex items-center whitespace-nowrap rounded-md border px-2 py-0.5 text-xs font-medium',
        STATUS_STYLE[status] ?? 'border-border bg-muted text-foreground'
      )}
    >
      {display}
    </span>
  );
}

export function PageHeader({
  title,
  sub,
  actions,
}: {
  title: string;
  sub?: string;
  actions?: React.ReactNode;
}) {
  return (
    <div className="mb-5 flex flex-col gap-3 sm:mb-6 sm:flex-row sm:flex-wrap sm:items-end sm:justify-between sm:gap-4">
      <div className="min-w-0">
        <h1 className="text-xl font-semibold text-foreground sm:text-2xl md:text-3xl [text-wrap:balance]">
          {title}
        </h1>
        {sub && <p className="mt-1 max-w-2xl text-sm leading-relaxed text-muted-foreground">{sub}</p>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </div>
  );
}

export function Card({
  children,
  className,
}: {
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <div className={cn('rounded-2xl border border-border bg-card p-4 shadow-soft transition-colors sm:p-5', className)}>
      {children}
    </div>
  );
}

export function StatCard({
  label,
  value,
  icon: Icon,
  onClick,
  active,
  hint,
}: {
  label: string;
  value: string | number;
  icon?: LucideIcon;
  onClick?: () => void;
  active?: boolean;
  hint?: string;
}) {
  const baseClass = cn(
    'rounded-2xl border bg-card p-4 text-left shadow-soft transition-all',
    active ? 'border-primary ring-2 ring-primary/25' : 'border-border',
    onClick &&
      'w-full cursor-pointer hover:-translate-y-0.5 hover:border-primary/55 hover:shadow-lift focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring'
  );

  const inner = (
    <>
      <div className="flex items-center justify-between gap-2 text-xs font-medium text-muted-foreground">
        <span className="truncate">{label}</span>
        {Icon && <Icon className="size-4 shrink-0 text-primary" />}
      </div>
      <div className="mt-2 flex items-baseline justify-between gap-2">
        <span className="font-display text-2xl font-semibold tabular-nums text-foreground">
          {value}
        </span>
        {hint && <span className="text-[11px] font-medium text-primary">{hint}</span>}
      </div>
    </>
  );

  if (onClick) {
    return (
      <button type="button" onClick={onClick} className={baseClass}>
        {inner}
      </button>
    );
  }

  return <div className={baseClass}>{inner}</div>;
}

export function EmptyState({ message }: { message?: string }) {
  const { t } = useI18n();
  return <p className="py-8 text-center text-sm text-muted-foreground">{message ?? t('noData')}</p>;
}

export function Field({
  label,
  children,
  className,
}: {
  label: string;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <div className={cn('space-y-1.5', className)}>
      <label className="block text-xs font-medium text-muted-foreground">{label}</label>
      {children}
    </div>
  );
}

export function Input({
  className,
  ...props
}: React.InputHTMLAttributes<HTMLInputElement>) {
  return (
    <input
      {...props}
      className={cn(
        'flex min-h-[44px] w-full rounded-xl border border-input bg-white px-3 py-2 text-base text-foreground shadow-sm transition-colors placeholder:text-muted-foreground/70 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-50 sm:h-10 sm:py-1.5 sm:text-sm',
        className
      )}
    />
  );
}

export function Select({
  className,
  ...props
}: React.SelectHTMLAttributes<HTMLSelectElement>) {
  return (
    <select
      {...props}
      className={cn(
        'flex min-h-[44px] w-full rounded-xl border border-input bg-white px-3 py-2 text-base text-foreground shadow-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-50 sm:h-10 sm:py-1.5 sm:text-sm',
        className
      )}
    />
  );
}

export function Textarea({
  className,
  ...props
}: React.TextareaHTMLAttributes<HTMLTextAreaElement>) {
  return (
    <textarea
      {...props}
      className={cn(
        'flex w-full rounded-xl border border-input bg-white px-3 py-2 text-sm text-foreground shadow-sm placeholder:text-muted-foreground/70 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-50',
        className
      )}
    />
  );
}

export function Button({
  variant = 'primary',
  size = 'md',
  className,
  children,
  ...props
}: React.ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: 'primary' | 'secondary' | 'outline' | 'ghost' | 'danger';
  size?: 'sm' | 'md';
}) {
  const variants = {
    primary: 'bg-[#0284C7] text-white hover:bg-[#0369A1] shadow-sm',
    secondary: 'bg-secondary text-secondary-foreground hover:bg-[#E0F2FE] hover:text-[#0369A1]',
    outline: 'border border-[#0284C7]/35 bg-card text-[#0F1D36] hover:border-[#0284C7]/70 hover:bg-[#E0F2FE]/65 hover:text-[#0369A1]',
    ghost: 'text-foreground hover:bg-[#E0F2FE]/55 hover:text-[#0369A1]',
    danger: 'bg-destructive text-destructive-foreground hover:bg-destructive/90 shadow-sm',
  };
  const sizes = {
    sm: 'min-h-[44px] px-3 text-xs sm:min-h-0 sm:h-9',
    md: 'min-h-[44px] px-4 text-sm sm:min-h-0 sm:h-10',
  };
  return (
    <button
      {...props}
      className={cn(
        'inline-flex items-center justify-center gap-2 whitespace-nowrap shrink-0 rounded-lg font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:pointer-events-none disabled:opacity-50',
        variants[variant],
        sizes[size],
        className
      )}
    >
      {children}
    </button>
  );
}

export interface TableCol<T> {
  key: string;
  label: string;
  numeric?: boolean;
  value: (row: T) => string | number;
  render?: (row: T) => React.ReactNode;
}

export function DataTable<T>({
  rows,
  cols,
  total,
  searchable = true,
  mobileRender,
}: {
  rows: T[];
  cols: TableCol<T>[];
  total?: boolean;
  searchable?: boolean;
  mobileRender?: (row: T, idx: number) => React.ReactNode;
}) {
  const { t } = useI18n();
  const [sort, setSort] = useState<{ key: string; dir: 1 | -1 } | null>(null);
  const [query, setQuery] = useState('');

  const filtered = useMemo(() => {
    let list = rows;
    if (query.trim()) {
      const q = query.toLowerCase();
      list = list.filter((row) =>
        cols.some((c) => String(c.value(row)).toLowerCase().includes(q))
      );
    }
    if (sort) {
      const col = cols.find((c) => c.key === sort.key);
      if (col) {
        list = [...list].sort((a, b) => {
          const va = col.value(a);
          const vb = col.value(b);
          return (va > vb ? 1 : va < vb ? -1 : 0) * sort.dir;
        });
      }
    }
    return list;
  }, [rows, cols, query, sort]);

  return (
    <div className="space-y-3">
      {searchable && (
        <Input
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder={t('filter')}
          className="w-full sm:max-w-xs"
        />
      )}
      {filtered.length === 0 ? (
        <EmptyState />
      ) : (
        <>
          <div className="space-y-2.5 md:hidden">
            {filtered.map((row, idx) =>
              mobileRender ? (
                <React.Fragment key={idx}>{mobileRender(row, idx)}</React.Fragment>
              ) : (
                <div
                  key={idx}
                  className="rounded-xl border border-border bg-card p-3.5 shadow-soft"
                >
                  {cols[0] && (
                    <div className="flex items-start justify-between gap-2 border-b border-border/70 pb-2">
                      <div className="min-w-0 flex-1 text-sm font-semibold text-foreground">
                        {cols[0].render ? cols[0].render(row) : cols[0].value(row)}
                      </div>
                      {cols[cols.length - 1] && cols.length > 1 && cols[cols.length - 1].key === 'status' && (
                        <div className="shrink-0">
                          {cols[cols.length - 1].render
                            ? cols[cols.length - 1].render!(row)
                            : cols[cols.length - 1].value(row)}
                        </div>
                      )}
                    </div>
                  )}
                  <dl className="mt-2 space-y-1.5 text-sm">
                    {cols.slice(1).map((col) => {
                      if (cols.length > 1 && cols[cols.length - 1].key === 'status' && col.key === 'status') {
                        return null;
                      }
                      const rendered = col.render ? col.render(row) : col.value(row);
                      if (rendered === '' || rendered === null || rendered === undefined || rendered === '—') {
                        return null;
                      }
                      return (
                        <div key={col.key} className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
                          <dt className="text-xs font-medium text-muted-foreground">{col.label}</dt>
                          <dd
                            className={cn(
                              'text-right text-sm text-foreground',
                              col.numeric && 'font-mono tabular-nums font-semibold'
                            )}
                          >
                            {rendered}
                          </dd>
                        </div>
                      );
                    })}
                  </dl>
                </div>
              )
            )}
            {total && (
              <div className="rounded-xl border border-border bg-muted/40 p-3.5">
                <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                  {t('total')}
                </p>
                <div className="mt-1.5 space-y-1">
                  {cols
                    .filter((c) => c.numeric)
                    .map((col) => (
                      <div key={col.key} className="flex items-center justify-between text-sm font-semibold">
                        <span>{col.label}</span>
                        <span className="font-mono tabular-nums">
                          {filtered
                            .reduce((sum, r) => sum + Number(col.value(r) || 0), 0)
                            .toLocaleString()}
                        </span>
                      </div>
                    ))}
                </div>
              </div>
            )}
          </div>

          <div className="hidden overflow-x-auto rounded-lg border border-border bg-card md:block">
            <table className="w-full caption-bottom text-sm">
              <thead>
                <tr className="border-b border-border bg-muted/60">
                  {cols.map((col) => (
                    <th
                      key={col.key}
                      className={cn(
                        'h-10 px-3 text-left align-middle text-xs font-semibold text-muted-foreground',
                        col.numeric && 'text-right'
                      )}
                    >
                      <button
                        type="button"
                        className="inline-flex items-center gap-1 whitespace-nowrap font-semibold hover:text-foreground"
                        onClick={() =>
                          setSort((prev) => ({
                            key: col.key,
                            dir: prev?.key === col.key && prev.dir === 1 ? -1 : 1,
                          }))
                        }
                      >
                        {col.label}
                        <ArrowUpDown className="size-3 opacity-50" />
                      </button>
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="[&_tr:last-child]:border-0">
                {filtered.map((row, idx) => (
                  <tr
                    key={idx}
                    className="border-b border-border transition-colors hover:bg-muted/40"
                  >
                    {cols.map((col) => (
                      <td
                        key={col.key}
                        className={cn(
                          'px-3 py-2.5 align-middle',
                          col.numeric && 'text-right font-mono tabular-nums'
                        )}
                      >
                        {col.render ? col.render(row) : col.value(row)}
                      </td>
                    ))}
                  </tr>
                ))}
                {total && (
                  <tr className="bg-muted/40 font-semibold">
                    {cols.map((col, idx) => (
                      <td
                        key={col.key}
                        className={cn(
                          'px-3 py-2.5 align-middle',
                          col.numeric && 'text-right font-mono tabular-nums'
                        )}
                      >
                        {idx === 0
                          ? t('total')
                          : col.numeric
                          ? filtered
                              .reduce((sum, r) => sum + Number(col.value(r) || 0), 0)
                              .toLocaleString()
                          : ''}
                      </td>
                    ))}
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </>
      )}
    </div>
  );
}

export function Modal({
  open,
  onClose,
  title,
  children,
  maxWidth = 'max-w-lg',
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  children: React.ReactNode;
  maxWidth?: string;
}) {
  if (!open) return null;
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4">
      <div className="absolute inset-0 bg-[#13223D]/45 backdrop-blur-sm" onClick={onClose} />
      <div
        role="dialog"
        aria-modal="true"
        className={cn(
          'relative z-10 max-h-[90dvh] w-full overflow-y-auto rounded-2xl border border-border bg-card p-4 shadow-lift sm:p-6',
          maxWidth
        )}
      >
        <div className="mb-4 flex items-center justify-between gap-3">
          <h2 className="font-display text-lg font-semibold text-foreground sm:text-xl">{title}</h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="inline-flex min-h-[40px] min-w-[40px] items-center justify-center rounded-lg text-muted-foreground hover:bg-muted hover:text-foreground"
          >
            <X className="size-4" />
          </button>
        </div>
        {children}
      </div>
    </div>
  );
}

export function ConfirmModal({
  open,
  title,
  onCancel,
  onConfirm,
  busy,
}: {
  open: boolean;
  title: string;
  onCancel: () => void;
  onConfirm: () => void;
  busy?: boolean;
}) {
  const { t } = useI18n();
  return (
    <Modal open={open} onClose={onCancel} title={title} maxWidth="max-w-sm">
      <div className="mt-4 flex justify-end gap-2">
        <Button type="button" variant="outline" onClick={onCancel}>
          {t('cancel')}
        </Button>
        <Button type="button" onClick={onConfirm} disabled={busy}>
          {t('confirm')}
        </Button>
      </div>
    </Modal>
  );
}
