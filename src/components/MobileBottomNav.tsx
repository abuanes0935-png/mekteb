import {
  BookOpen,
  CalendarDays,
  ChartPie,
  Headphones,
  Home,
  LayoutDashboard,
  ListChecks,
  Radio,
  Sparkles,
  Sun,
  UserCheck,
  UserCircle2,
  Users,
  Video,
  Wallet,
} from 'lucide-react';
import { Link, useLocation } from 'react-router-dom';
import { cn } from './ui.tsx';
import { useI18n } from '../lib/i18n.tsx';
import type { Role } from '../shared/types.ts';

export function MobileBottomNav() {
  const { lang } = useI18n();
  const { pathname } = useLocation();

  const shouldShow =
    pathname === '/' ||
    pathname === '/quran' ||
    pathname === '/nooraniya' ||
    pathname === '/kitab' ||
    pathname === '/adhkar' ||
    pathname === '/live';

  if (!shouldShow) return null;

  const items = [
    {
      to: '/',
      icon: Home,
      label: lang === 'ar' ? 'الرئيسية' : lang === 'en' ? 'Home' : 'ዋና',
      active: pathname === '/',
    },
    {
      to: '/quran',
      icon: Headphones,
      label: lang === 'ar' ? 'القرآن' : lang === 'en' ? 'Quran' : 'ቁርዓን',
      active: pathname === '/quran',
    },
    {
      to: '/nooraniya',
      icon: Sparkles,
      label: lang === 'ar' ? 'النورانية' : lang === 'en' ? 'Nooraniya' : 'ኑራንያ',
      active: pathname === '/nooraniya',
    },
    {
      to: '/kitab',
      icon: BookOpen,
      label: lang === 'ar' ? 'الكتاب' : lang === 'en' ? 'Kitab' : 'ኪታብ',
      active: pathname === '/kitab',
    },
    {
      to: '/adhkar',
      icon: Sun,
      label: lang === 'ar' ? 'الأذكار' : lang === 'en' ? 'Adhkar' : 'አዝካር',
      active: pathname === '/adhkar',
    },
  ];

  return (
    <nav
      aria-label="Mobile quick navigation"
      className="fixed inset-x-0 bottom-0 z-40 border-t border-slate-200 bg-white/95 pb-[env(safe-area-inset-bottom)] backdrop-blur-md md:hidden"
    >
      <div className="mx-auto grid h-[58px] max-w-md grid-cols-5 items-center">
        {items.map((item) => {
          const Icon = item.icon;
          return (
            <Link
              key={item.to}
              to={item.to}
              className={cn(
                'flex min-h-[44px] flex-col items-center justify-center gap-0.5 px-1 text-[11px] font-medium transition-colors',
                item.active
                  ? 'font-bold text-[#0284C7]'
                  : 'text-slate-600 hover:text-slate-900'
              )}
            >
              <Icon className={cn('size-5', item.active ? 'text-[#0284C7]' : 'text-slate-500')} />
              <span className="max-w-full truncate tracking-tight">{item.label}</span>
            </Link>
          );
        })}
      </div>
    </nav>
  );
}

export function StaffMobileBottomNav({
  role,
  onOpenProfile,
  alertCount = 0,
}: {
  role: Role;
  onOpenProfile: () => void;
  alertCount?: number;
}) {
  const { lang } = useI18n();
  const { pathname } = useLocation();
  const base = `/app/${role}`;
  const isHome = pathname === base || pathname === `${base}/`;

  const lbl = (am: string, en: string, ar: string) =>
    lang === 'ar' ? ar : lang === 'en' ? en : am;

  type NavDef = {
    key: string;
    to?: string;
    icon: typeof Home;
    label: string;
    active: boolean;
    onClick?: () => void;
    badge?: number;
  };

  let items: NavDef[] = [];

  if (role === 'ustaz') {
    items = [
      {
        key: 'today',
        to: base,
        icon: CalendarDays,
        label: lbl('ዛሬ', 'Today', 'اليوم'),
        active: isHome,
      },
      {
        key: 'students',
        to: `${base}/students`,
        icon: Users,
        label: lbl('ተማሪዎች', 'Students', 'الطلاب'),
        active: pathname.startsWith(`${base}/students`),
      },
      {
        key: 'meetings',
        to: `${base}/meetings`,
        icon: Video,
        label: lbl('ክፍሎች', 'Classes', 'الحلقات'),
        active: pathname.startsWith(`${base}/meetings`),
      },
      {
        key: 'attendance',
        to: `${base}/attendance`,
        icon: UserCheck,
        label: lbl('አተንደንስ', 'Attendance', 'الحضور'),
        active: pathname.startsWith(`${base}/attendance`),
      },
      {
        key: 'profile',
        icon: UserCircle2,
        label: lbl('ፕሮፋይል', 'Profile', 'حسابي'),
        active: false,
        onClick: onOpenProfile,
        badge: alertCount,
      },
    ];
  } else if (role === 'supervisor' || role === 'admin' || role === 'owner') {
    items = [
      {
        key: 'today',
        to: base,
        icon: LayoutDashboard,
        label: lbl('ዛሬ', 'Today', 'اليوم'),
        active: isHome,
      },
      {
        key: 'students',
        to: `${base}/students`,
        icon: Users,
        label: lbl('ተማሪዎች', 'Students', 'الطلاب'),
        active: pathname.startsWith(`${base}/students`),
      },
      {
        key: 'attendance',
        to: `${base}/attendance`,
        icon: UserCheck,
        label: lbl('መገኘት', 'Attendance', 'الحضور'),
        active: pathname.startsWith(`${base}/attendance`),
      },
      {
        key: 'reports',
        to: `${base}/reports`,
        icon: ChartPie,
        label: lbl('ሪፖርት', 'Reports', 'التقارير'),
        active: pathname.startsWith(`${base}/reports`),
      },
      {
        key: 'profile',
        icon: UserCircle2,
        label: lbl('ፕሮፋይል', 'Profile', 'حسابي'),
        active: false,
        onClick: onOpenProfile,
        badge: alertCount,
      },
    ];
  } else if (role === 'finance') {
    items = [
      {
        key: 'today',
        to: base,
        icon: LayoutDashboard,
        label: lbl('ዛሬ', 'Today', 'اليوم'),
        active: isHome,
      },
      {
        key: 'payroll',
        to: `${base}/payroll`,
        icon: Wallet,
        label: lbl('ፋይናንስ', 'Finance', 'المالية'),
        active: pathname.startsWith(`${base}/payroll`),
      },
      {
        key: 'students',
        to: `${base}/students`,
        icon: Users,
        label: lbl('ተማሪዎች', 'Students', 'الطلاب'),
        active: pathname.startsWith(`${base}/students`),
      },
      {
        key: 'reports',
        to: `${base}/reports`,
        icon: ChartPie,
        label: lbl('ሪፖርት', 'Reports', 'التقارير'),
        active: pathname.startsWith(`${base}/reports`),
      },
      {
        key: 'profile',
        icon: UserCircle2,
        label: lbl('ፕሮፋይል', 'Profile', 'حسابي'),
        active: false,
        onClick: onOpenProfile,
        badge: alertCount,
      },
    ];
  } else if (role === 'student') {
    items = [
      {
        key: 'today',
        to: base,
        icon: Home,
        label: lbl('ዛሬ', 'Today', 'اليوم'),
        active: isHome,
      },
      {
        key: 'quran',
        to: `${base}/quran`,
        icon: BookOpen,
        label: lbl('ቁርዓን', 'Quran', 'القرآن'),
        active: pathname.startsWith(`${base}/quran`),
      },
      {
        key: 'meetings',
        to: `${base}/meetings`,
        icon: Video,
        label: lbl('ክፍሎች', 'Classes', 'الحلقات'),
        active: pathname.startsWith(`${base}/meetings`),
      },
      {
        key: 'live',
        to: `${base}/live`,
        icon: Radio,
        label: lbl('ቀጥታ', 'Live', 'مباشر'),
        active: pathname.startsWith(`${base}/live`),
      },
      {
        key: 'profile',
        icon: UserCircle2,
        label: lbl('ፕሮፋይል', 'Profile', 'حسابي'),
        active: false,
        onClick: onOpenProfile,
        badge: alertCount,
      },
    ];
  } else {
    items = [
      {
        key: 'today',
        to: base,
        icon: LayoutDashboard,
        label: lbl('ዛሬ', 'Today', 'اليوم'),
        active: isHome,
      },
      {
        key: 'students',
        to: `${base}/students`,
        icon: Users,
        label: lbl('ተማሪዎች', 'Students', 'الطلاب'),
        active: pathname.startsWith(`${base}/students`),
      },
      {
        key: 'attendance',
        to: `${base}/attendance`,
        icon: UserCheck,
        label: lbl('አተንደንስ', 'Attendance', 'الحضور'),
        active: pathname.startsWith(`${base}/attendance`),
      },
      {
        key: 'fourth',
        to: role === 'qa' ? `${base}/exams` : `${base}/live`,
        icon: role === 'qa' ? ListChecks : Radio,
        label:
          role === 'qa'
            ? lbl('ፈተናዎች', 'Exams', 'الاختبارات')
            : lbl('ቀጥታ', 'Live', 'مباشر'),
        active:
          role === 'qa'
            ? pathname.startsWith(`${base}/exams`)
            : pathname.startsWith(`${base}/live`),
      },
      {
        key: 'profile',
        icon: UserCircle2,
        label: lbl('ፕሮፋይል', 'Profile', 'حسابي'),
        active: false,
        onClick: onOpenProfile,
        badge: alertCount,
      },
    ];
  }

  return (
    <nav
      aria-label="Staff mobile bottom navigation"
      className="fixed inset-x-0 bottom-0 z-40 border-t border-slate-200 bg-white/95 pb-[env(safe-area-inset-bottom)] shadow-[0_-4px_16px_rgba(15,23,42,0.06)] backdrop-blur-md md:hidden"
    >
      <div className="mx-auto grid h-[62px] max-w-lg grid-cols-5 items-center">
        {items.map((item) => {
          const Icon = item.icon;
          const classes = cn(
            'relative flex min-h-[48px] flex-col items-center justify-center gap-0.5 px-1 text-[11px] font-medium transition-colors',
            item.active
              ? 'font-bold text-[#0284C7]'
              : 'text-slate-600 hover:text-slate-900'
          );
          if (item.onClick) {
            return (
              <button
                key={item.key}
                type="button"
                onClick={item.onClick}
                className={classes}
              >
                <Icon className="size-5 text-slate-600" />
                <span className="max-w-full truncate tracking-tight">{item.label}</span>
                {typeof item.badge === 'number' && item.badge > 0 && (
                  <span className="absolute right-3 top-1.5 inline-flex min-w-[16px] items-center justify-center rounded-full bg-rose-600 px-1 text-[10px] font-bold leading-4 text-white">
                    {item.badge > 9 ? '9+' : item.badge}
                  </span>
                )}
              </button>
            );
          }
          return (
            <Link key={item.key} to={item.to ?? base} className={classes}>
              <Icon className={cn('size-5', item.active ? 'text-[#0284C7]' : 'text-slate-500')} />
              <span className="max-w-full truncate tracking-tight">{item.label}</span>
            </Link>
          );
        })}
      </div>
    </nav>
  );
}
