import { useEffect, useState } from 'react';
import { Calendar, MessageSquare, Play, Star } from 'lucide-react';
import { PublicLivePlayer } from '../components/PublicLivePlayer.tsx';
import { PublicRegisterForm } from '../components/PublicRegisterForm.tsx';
import { PublicRegistrationLookup } from '../components/PublicRegistrationLookup.tsx';
import { apiFetch } from '../lib/api.tsx';
import { extractVideoEmbedInfo, resolveCenterImage } from '../lib/centerAssets.ts';
import { useI18n } from '../lib/i18n.tsx';
import type { PublicSiteBundle } from '../shared/types.ts';

function usePublicSiteBundle() {
  const [bundle, setBundle] = useState<PublicSiteBundle | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let active = true;
    apiFetch<PublicSiteBundle>('/api/public/site-bundle')
      .then((d) => {
        if (active && d && Array.isArray(d.blogPosts)) setBundle(d);
      })
      .catch(() => {})
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  return { bundle, loading };
}

export function EmbedLivePage() {
  return (
    <div className="min-h-screen bg-background p-3 sm:p-4">
      <PublicLivePlayer />
    </div>
  );
}

export function EmbedRegisterPage() {
  const { t } = useI18n();
  const { bundle, loading } = usePublicSiteBundle();
  const [tab, setTab] = useState<'register' | 'status'>('register');
  const [lookupSeed, setLookupSeed] = useState<{ code: string; phone: string }>({
    code: '',
    phone: '',
  });

  return (
    <div className="min-h-screen bg-background p-4 sm:p-6">
      <div className="mx-auto max-w-xl rounded-2xl border border-border bg-card p-5 shadow-soft sm:p-6">
        <h1 className="font-display text-2xl font-semibold text-foreground">{t('publicRegTitle')}</h1>
        <p className="mt-1 text-xs text-muted-foreground">{t('publicRegSub')}</p>
        <div className="mt-4 flex gap-1.5 rounded-xl border border-border bg-muted/40 p-1">
          <button
            type="button"
            onClick={() => setTab('register')}
            className={`flex-1 rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors ${
              tab === 'register'
                ? 'bg-primary text-primary-foreground'
                : 'text-muted-foreground hover:text-foreground'
            }`}
          >
            {t('newRegTab')}
          </button>
          <button
            type="button"
            onClick={() => setTab('status')}
            className={`flex-1 rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors ${
              tab === 'status'
                ? 'bg-primary text-primary-foreground'
                : 'text-muted-foreground hover:text-foreground'
            }`}
          >
            {t('checkRegStatusTab')}
          </button>
        </div>
        <div className="mt-5">
          {loading ? (
            <p className="text-sm text-muted-foreground">{t('loading')}</p>
          ) : tab === 'register' ? (
            <PublicRegisterForm
              courses={bundle?.courses ?? []}
              compact
              onSwitchToCheckStatus={(code, phone) => {
                setLookupSeed({ code, phone });
                setTab('status');
              }}
            />
          ) : (
            <PublicRegistrationLookup
              initialCode={lookupSeed.code}
              initialPhone={lookupSeed.phone}
            />
          )}
        </div>
      </div>
    </div>
  );
}

export function EmbedFeedPage() {
  const { t, lang } = useI18n();
  const { bundle, loading } = usePublicSiteBundle();
  const [playingVideoId, setPlayingVideoId] = useState<string | null>(null);

  if (loading) {
    return <div className="p-6 text-sm text-muted-foreground">{t('loading')}</div>;
  }
  if (!bundle) {
    return null;
  }

  return (
    <div className="min-h-screen space-y-8 bg-background p-4 sm:p-6">
      <section className="mx-auto max-w-5xl space-y-4">
        <h2 className="font-display text-2xl font-semibold text-foreground">{t('blogSectionTitle')}</h2>
        <div className="grid gap-4 md:grid-cols-3">
          {bundle.blogPosts.slice(0, 6).map((post) => (
            <article
              key={post.id}
              className="overflow-hidden rounded-xl border border-border bg-card shadow-soft"
            >
              <img
                src={resolveCenterImage(post.cover_image_url, post.preset_image)}
                alt={lang === 'am' ? post.title_am : post.title_en}
                className="aspect-[16/10] w-full object-cover"
              />
              <div className="p-4">
                <p className="text-[11px] font-medium text-muted-foreground">
                  {post.category} · {post.published_at.slice(0, 10)}
                </p>
                <h3 className="mt-1.5 font-display text-base font-semibold leading-snug text-foreground">
                  {lang === 'am' ? post.title_am : post.title_en}
                </h3>
                <p className="mt-1.5 line-clamp-3 text-xs text-muted-foreground">
                  {lang === 'am' ? post.excerpt_am || post.body_am : post.excerpt_en || post.body_en}
                </p>
              </div>
            </article>
          ))}
        </div>
      </section>

      <section className="mx-auto max-w-5xl space-y-4">
        <h2 className="font-display text-2xl font-semibold text-foreground">{t('mediaSectionTitle')}</h2>
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {bundle.mediaItems.slice(0, 6).map((item) => {
            const vid = item.type === 'video' ? extractVideoEmbedInfo(item.video_url) : null;
            const isPlaying = playingVideoId === item.id;
            return (
              <div key={item.id} className="overflow-hidden rounded-xl border border-border bg-card shadow-soft">
                {item.type === 'video' && isPlaying && vid && vid.kind !== 'none' ? (
                  vid.kind === 'direct' ? (
                    <video src={vid.src} controls autoPlay className="aspect-[16/10] w-full bg-black object-cover" />
                  ) : (
                    <iframe
                      src={vid.src}
                      title={lang === 'am' ? item.title_am : item.title_en}
                      className="aspect-[16/10] w-full border-0"
                      allow="autoplay; fullscreen; picture-in-picture"
                      allowFullScreen
                    />
                  )
                ) : (
                  <div className="relative">
                    <img
                      src={resolveCenterImage(item.url, item.preset_image)}
                      alt={lang === 'am' ? item.title_am : item.title_en}
                      className="aspect-[16/10] w-full object-cover"
                    />
                    {item.type === 'video' && (
                      <button
                        type="button"
                        onClick={() => setPlayingVideoId(item.id)}
                        className="absolute inset-0 flex items-center justify-center bg-black/35 text-white transition-colors hover:bg-black/45"
                        aria-label="Play video"
                      >
                        <span className="flex size-12 items-center justify-center rounded-full bg-primary text-primary-foreground shadow-lift">
                          <Play className="size-5 fill-current" />
                        </span>
                      </button>
                    )}
                  </div>
                )}
                <div className="p-3.5">
                  <p className="text-[11px] font-medium text-muted-foreground">
                    {item.type === 'video' ? t('allVideos') : t('allPhotos')} ·{' '}
                    <span className="inline-flex items-center gap-1">
                      <Calendar className="size-3" />
                      {item.created_at.slice(0, 10)}
                    </span>
                  </p>
                  <p className="mt-1 font-display text-sm font-semibold text-foreground">
                    {lang === 'am' ? item.title_am : item.title_en}
                  </p>
                </div>
              </div>
            );
          })}
        </div>
      </section>

      <section className="mx-auto max-w-5xl space-y-4">
        <h2 className="flex items-center gap-2 font-display text-2xl font-semibold text-foreground">
          <MessageSquare className="size-5 text-primary" />
          {t('commentsSectionTitle')}
        </h2>
        <div className="grid gap-4 md:grid-cols-3">
          {bundle.comments.slice(0, 6).map((c) => (
            <div key={c.id} className="rounded-xl border border-border bg-card p-4 shadow-soft">
              <div className="flex items-center gap-1 text-gold">
                {Array.from({ length: c.rating }).map((_, idx) => (
                  <Star key={idx} className="size-3.5 fill-current" />
                ))}
              </div>
              <p className="mt-2.5 text-sm leading-relaxed text-foreground">“{c.message}”</p>
              <p className="mt-3 text-xs font-semibold text-foreground">
                {c.author_name} <span className="font-normal text-muted-foreground">· {c.author_role_label}</span>
              </p>
            </div>
          ))}
        </div>
      </section>
    </div>
  );
}
