import React, { useState } from 'react';
import { ArrowLeft, ArrowRight, Check, Copy, Lock, ShieldCheck } from 'lucide-react';
import { Link, useNavigate } from 'react-router-dom';
import { LanguageSwitch, ROLE_ICONS, cn } from '../components/ui.tsx';
import { CENTER_LOGO_URL } from '../lib/centerAssets.ts';
import { useI18n } from '../lib/i18n.tsx';
import { usePageSeo } from '../lib/seo.ts';
import type { Role } from '../shared/types.ts';

interface PortalEntry {
  role: Role;
  shortPath: string;
  accentClass: string;
  descAm: string;
  descEn: string;
  featured?: boolean;
}

const PORTAL_ENTRIES: PortalEntry[] = [
  {
    role: 'admin',
    shortPath: '/admin',
    accentClass: 'border-primary/40 bg-primary/5',
    descAm: 'ሙሉ አስተዳደር፣ ተጠቃሚዎች፣ ክፍያ እና ሪፖርት',
    descEn: 'Full management, users, payments & reports',
    featured: true,
  },
  {
    role: 'owner',
    shortPath: '/owner',
    accentClass: 'border-amber-500/40 bg-amber-500/5',
    descAm: 'የማዕከሉ ዋና ባለቤት መቆጣጠሪያ እና ፋይናንስ',
    descEn: 'Executive oversight, stealth live & finance',
    featured: true,
  },
  {
    role: 'ustaz',
    shortPath: '/ustaz',
    accentClass: 'border-emerald-500/35 bg-emerald-500/5',
    descAm: 'የዛሬ ክፍሎች፣ ቀጥታ ትምህርት እና ደርስ መመዝገቢያ',
    descEn: 'Today’s classes, live teaching & dars logs',
  },
  {
    role: 'supervisor',
    shortPath: '/supervisor',
    accentClass: 'border-sky-500/35 bg-sky-500/5',
    descAm: 'የስታፍና ተማሪዎች ክትትል እና ሪፖርት',
    descEn: 'Attendance, follow-ups & class supervision',
  },
  {
    role: 'finance',
    shortPath: '/finance',
    accentClass: 'border-border bg-card',
    descAm: 'ደመወዝ፣ ክፍያ እና የፋይናንስ ሪፖርት',
    descEn: 'Salaries, tuition & payroll reports',
  },
  {
    role: 'operator',
    shortPath: '/login/operator',
    accentClass: 'border-border bg-card',
    descAm: 'የዕለት ተዕለት ስራዎችና የድረ-ገጽ አስተዳደር',
    descEn: 'Daily operations & website CMS',
  },
  {
    role: 'media_officer',
    shortPath: '/login/media_officer',
    accentClass: 'border-border bg-card',
    descAm: 'ቀጥታ ስርጭትና የሚዲያ ይዘቶች',
    descEn: 'Live stream & media content',
  },
  {
    role: 'qa',
    shortPath: '/login/qa',
    accentClass: 'border-border bg-card',
    descAm: 'የትምህርት ጥራት፣ ፈተና እና ግምገማ',
    descEn: 'Quality assurance, exams & reviews',
  },
];

export function StaffLoginHubPage() {
  const { t, lang, roleLabel } = useI18n();
  const navigate = useNavigate();
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  usePageSeo({
    title: lang === 'am' ? 'የስታፍ እና አድሚን ቀጥታ መግቢያ | አል-ፈላህ' : 'Staff & Admin Direct Login | Al-Falah',
    description:
      lang === 'am'
        ? 'ያለ ድረ-ገጽ ማዞር በቀጥታ ወደ አድሚን፣ ባለቤት፣ ኡስታዝ እና ስታፍ ፖርታል መግቢያ።'
        : 'Direct login links for Admin, Owner, Ustaz, Supervisor, and Staff portals.',
    robots: 'noindex, nofollow',
  });

  const origin = typeof window !== 'undefined' ? window.location.origin : '';

  const copyLink = async (key: string, path: string) => {
    const fullUrl = `${origin}${path}`;
    try {
      await navigator.clipboard.writeText(fullUrl);
      setCopiedKey(key);
      window.setTimeout(() => setCopiedKey((prev) => (prev === key ? null : prev)), 2000);
    } catch {
      // ignore clipboard errors inside restricted iframes
    }
  };

  return (
    <div className="min-h-screen bg-background text-foreground">
      <div className="mx-auto flex w-full max-w-4xl flex-col gap-6 px-4 py-6 sm:px-6 sm:py-10">
        <header className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 sm:gap-3">
            <button
              type="button"
              onClick={() => (window.history.length > 1 ? navigate(-1) : navigate('/'))}
              aria-label={t('back')}
              className="inline-flex size-10 shrink-0 items-center justify-center rounded-xl border border-border bg-card text-foreground shadow-xs transition-colors hover:bg-muted"
            >
              <ArrowLeft className="size-5 rtl:rotate-180" />
            </button>
            <img
              src={CENTER_LOGO_URL}
              alt="Al-Falah"
              referrerPolicy="no-referrer"
              className="size-11 rounded-xl bg-white p-0 object-cover shadow-soft ring-1 ring-[#C89B26]"
            />
            <div>
              <h1 className="font-display text-xl font-bold leading-tight sm:text-2xl">
                {lang === 'am' ? 'የስታፍ እና አድሚን ቀጥታ መግቢያ' : 'Staff & Admin Direct Login'}
              </h1>
              <p className="text-xs text-muted-foreground sm:text-sm">
                {lang === 'am'
                  ? 'ወደ ድረ-ገጹ ሳይገቡ የራስዎን መግቢያ በቀጥታ ይምረጡ ወይም ሊንኩን ይቅዱ።'
                  : 'Open your portal directly without going through the public homepage.'}
              </p>
            </div>
          </div>
          <LanguageSwitch />
        </header>

        <section className="flex flex-col gap-3 rounded-2xl border border-primary/25 bg-primary/5 p-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-start gap-3">
            <span className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-primary text-primary-foreground">
              <ShieldCheck className="size-5" />
            </span>
            <div className="min-w-0">
              <p className="text-sm font-semibold text-foreground">
                {lang === 'am' ? 'የአድሚን ቀጥታ ሊንክ (Bookmark ያድርጉ)' : 'Direct Admin Link (Bookmark this)'}
              </p>
              <p className="mt-0.5 truncate font-mono text-xs text-muted-foreground">
                {`${origin}/admin`}
              </p>
            </div>
          </div>
          <div className="flex shrink-0 gap-2">
            <button
              type="button"
              onClick={() => void copyLink('top-admin', '/admin')}
              className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl border border-border bg-card px-3.5 text-xs font-semibold text-foreground transition-colors hover:bg-muted"
            >
              {copiedKey === 'top-admin' ? <Check className="size-4 text-emerald-600" /> : <Copy className="size-4" />}
              {copiedKey === 'top-admin'
                ? lang === 'am' ? 'ተቀድቷል' : 'Copied'
                : lang === 'am' ? 'ሊንኩን ቅዳ' : 'Copy Link'}
            </button>
            <Link
              to="/login/admin"
              className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl bg-primary px-4 text-xs font-semibold text-primary-foreground transition-opacity hover:opacity-95"
            >
              <Lock className="size-4" />
              {lang === 'am' ? 'አድሚን ግባ' : 'Admin Login'}
            </Link>
          </div>
        </section>

        <section className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          {PORTAL_ENTRIES.map((entry) => {
            const Icon = ROLE_ICONS[entry.role];
            const isCopied = copiedKey === entry.role;
            return (
              <div
                key={entry.role}
                className={cn(
                  'flex flex-col justify-between gap-4 rounded-2xl border p-4 shadow-soft transition-colors',
                  entry.accentClass
                )}
              >
                <div className="flex items-start gap-3">
                  <span className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-background text-primary ring-1 ring-border">
                    <Icon className="size-5" />
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center justify-between gap-2">
                      <h2 className="font-display text-base font-semibold text-foreground">
                        {roleLabel(entry.role)}
                      </h2>
                      <code className="shrink-0 rounded bg-muted px-1.5 py-0.5 font-mono text-[11px] text-muted-foreground">
                        {entry.shortPath}
                      </code>
                    </div>
                    <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
                      {lang === 'am' ? entry.descAm : entry.descEn}
                    </p>
                  </div>
                </div>

                <div className="flex items-center gap-2">
                  <Link
                    to={`/login/${entry.role}`}
                    className={cn(
                      'inline-flex min-h-[46px] flex-1 items-center justify-center gap-2 rounded-xl px-4 text-sm font-semibold transition-colors',
                      entry.featured
                        ? 'bg-primary text-primary-foreground hover:opacity-95'
                        : 'bg-foreground text-background hover:opacity-90'
                    )}
                  >
                    {lang === 'am' ? 'ግባ' : 'Sign In'}
                    <ArrowRight className="size-4" />
                  </Link>
                  <button
                    type="button"
                    onClick={() => void copyLink(entry.role, entry.shortPath)}
                    aria-label={`Copy ${entry.role} login link`}
                    className="inline-flex min-h-[46px] shrink-0 items-center justify-center gap-1.5 rounded-xl border border-border bg-card px-3.5 text-xs font-semibold text-foreground transition-colors hover:bg-muted"
                  >
                    {isCopied ? <Check className="size-4 text-emerald-600" /> : <Copy className="size-4" />}
                    <span>{isCopied ? (lang === 'am' ? 'ተቀድቷል' : 'Copied') : (lang === 'am' ? 'ቅዳ' : 'Copy')}</span>
                  </button>
                </div>
              </div>
            );
          })}
        </section>

        <footer className="flex flex-wrap items-center justify-between gap-3 border-t border-border pt-4 text-xs text-muted-foreground">
          <div className="flex flex-wrap items-center gap-2">
            <span>{lang === 'am' ? 'የስታፍ ዋና ሊንክ፦' : 'Staff Hub URL:'}</span>
            <code className="rounded bg-muted px-2 py-0.5 font-mono text-foreground">{`${origin}/staff`}</code>
            <button
              type="button"
              onClick={() => void copyLink('hub', '/staff')}
              className="inline-flex items-center gap-1 font-semibold text-primary hover:underline"
            >
              {copiedKey === 'hub' ? <Check className="size-3.5" /> : <Copy className="size-3.5" />}
              {copiedKey === 'hub' ? (lang === 'am' ? 'ተቀድቷል' : 'Copied') : (lang === 'am' ? 'ቅዳ' : 'Copy')}
            </button>
          </div>
          <Link to="/" className="font-medium text-muted-foreground hover:text-foreground">
            {lang === 'am' ? 'ወደ ዋና ድረ-ገጽ →' : 'Go to Public Website →'}
          </Link>
        </footer>
      </div>
    </div>
  );
}
