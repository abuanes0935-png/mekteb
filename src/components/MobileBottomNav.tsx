import { BookOpen, Headphones, Home, Sparkles, Sun } from 'lucide-react';
import { Link, useLocation } from 'react-router-dom';
import { cn } from './ui.tsx';
import { useI18n } from '../lib/i18n.tsx';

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
              <span className="truncate max-w-full tracking-tight">{item.label}</span>
            </Link>
          );
        })}
      </div>
    </nav>
  );
}
