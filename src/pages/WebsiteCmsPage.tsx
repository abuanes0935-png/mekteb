import React, { useCallback, useEffect, useState } from 'react';
import {
  Check,
  Code2,
  Copy,
  ExternalLink,
  FileText,
  Globe,
  Image as ImageIcon,
  MessageSquare,
  Plus,
  Save,
  Trash2,
  Users,
  Video,
} from 'lucide-react';
import { Link, useParams } from 'react-router-dom';
import {
  Button,
  Card,
  EmptyState,
  Field,
  Input,
  Modal,
  PageHeader,
  Select,
  StatusTag,
  Textarea,
} from '../components/ui.tsx';
import { apiFetch, formatDate, useToast } from '../lib/api.tsx';
import { resolveCenterImage } from '../lib/centerAssets.ts';
import { useI18n } from '../lib/i18n.tsx';
import { resolvePublicPortalOrigin } from '../shared/publicUrl.ts';
import { isValidRole, perms } from '../shared/roles.ts';
import type {
  BlogPost,
  CenterComment,
  CenterMediaItem,
  CenterPresetImageKey,
  CenterProfile,
  StudentStatus,
} from '../shared/types.ts';

interface WebsiteStudentRow {
  id: string;
  full_name: string;
  phone: string;
  course_id: string | null;
  course_title: string | null;
  status: StudentStatus;
  enrollment_type: 'trial' | 'regular';
  fee_amount_etb: number | null;
  paid_months: number | null;
  remaining_lessons: string | null;
  preferred_start_time: string | null;
  preferred_end_time: string | null;
  preferred_time_note: string | null;
  website_reply: string | null;
  website_replied_at: string | null;
  website_trial_link: string | null;
  created_at: string;
}

type CmsTab = 'connect' | 'blog' | 'media' | 'comments' | 'students' | 'profile';

const PRESET_OPTIONS: Array<{ value: CenterPresetImageKey; label: string }> = [
  { value: 'hero_classroom', label: 'Center Classroom' },
  { value: 'live_studio', label: 'Live Teaching Studio' },
  { value: 'library_kitab', label: 'Classical Kitab Library' },
  { value: 'hifz_circle', label: 'Hifz Study Desk' },
  { value: 'logo', label: 'Academy Emblem' },
];

export function WebsiteCmsPage() {
  const { role } = useParams<{ role: string }>();
  const { t, lang } = useI18n();
  const toast = useToast();
  const activeRole = isValidRole(role) ? role : 'admin';

  const [tab, setTab] = useState<CmsTab>('connect');
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [copiedKey, setCopiedKey] = useState('');

  const [profile, setProfile] = useState<CenterProfile | null>(null);
  const [serverPublicUrl, setServerPublicUrl] = useState('');
  const [blogPosts, setBlogPosts] = useState<BlogPost[]>([]);
  const [mediaItems, setMediaItems] = useState<CenterMediaItem[]>([]);
  const [comments, setComments] = useState<CenterComment[]>([]);
  const [websiteStudents, setWebsiteStudents] = useState<WebsiteStudentRow[]>([]);

  const [newPost, setNewPost] = useState({
    title_en: '',
    title_am: '',
    excerpt_en: '',
    excerpt_am: '',
    body_en: '',
    body_am: '',
    category: 'Academics',
    cover_image_url: '',
    preset_image: 'hero_classroom' as CenterPresetImageKey,
    status: 'published' as 'published' | 'draft',
  });

  const [newMedia, setNewMedia] = useState({
    type: 'photo' as 'photo' | 'video',
    title_en: '',
    title_am: '',
    description_en: '',
    description_am: '',
    url: '',
    video_url: '',
    preset_image: 'hero_classroom' as CenterPresetImageKey,
  });

  const [replyDrafts, setReplyDrafts] = useState<Record<string, string>>({});
  const [replyTarget, setReplyTarget] = useState<WebsiteStudentRow | null>(null);
  const [studentReplyForm, setStudentReplyForm] = useState({
    enrollment_type: 'trial' as 'trial' | 'regular',
    fee_amount_etb: '0',
    website_reply: '',
    website_trial_link: '',
    issue_portal_link: false,
  });

  const canIssuePortalLink = perms.issueStudentLoginLink(activeRole);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await apiFetch<{
        centerProfile: CenterProfile;
        publicAppUrl?: string;
        blogPosts: BlogPost[];
        mediaItems: CenterMediaItem[];
        comments: CenterComment[];
        websiteStudents: WebsiteStudentRow[];
      }>('/api/website/manage', { role: activeRole });
      setProfile(res.centerProfile);
      setServerPublicUrl(res.publicAppUrl || '');
      setBlogPosts(res.blogPosts);
      setMediaItems(res.mediaItems);
      setComments(res.comments);
      setWebsiteStudents(res.websiteStudents);
      const drafts: Record<string, string> = {};
      for (const c of res.comments) {
        drafts[c.id] = c.reply_text ?? '';
      }
      setReplyDrafts(drafts);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }, [activeRole, toast]);

  useEffect(() => {
    load();
  }, [load]);

  if (!perms.manageWebsiteContent(activeRole)) {
    return (
      <Card>
        <EmptyState message={t('noAccess')} />
      </Card>
    );
  }

  const origin = resolvePublicPortalOrigin({
    configuredPortalUrl: profile?.portal_base_url,
    serverPublicUrl,
    currentOrigin: typeof window !== 'undefined' ? window.location.origin : '',
  });

  async function copySnippet(key: string, text: string) {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
      toast.success(t('copied'));
      window.setTimeout(() => setCopiedKey(''), 2000);
    } catch {
      toast.error('Clipboard copy blocked');
    }
  }

  async function handleSaveProfile(e: React.FormEvent) {
    e.preventDefault();
    if (!profile) return;
    setBusy(true);
    try {
      const res = await apiFetch<{ centerProfile: CenterProfile; publicAppUrl?: string }>(
        '/api/website/profile',
        {
          method: 'PUT',
          role: activeRole,
          body: JSON.stringify(profile),
        }
      );
      if (res.publicAppUrl) setServerPublicUrl(res.publicAppUrl);
      toast.success(t('saved'));
      await load();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  async function handleCreatePost(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    try {
      await apiFetch('/api/website/blog', {
        method: 'POST',
        role: activeRole,
        body: JSON.stringify(newPost),
      });
      toast.success(t('saved'));
      setNewPost({
        title_en: '',
        title_am: '',
        excerpt_en: '',
        excerpt_am: '',
        body_en: '',
        body_am: '',
        category: 'Academics',
        cover_image_url: '',
        preset_image: 'hero_classroom',
        status: 'published',
      });
      await load();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  async function handleTogglePostStatus(post: BlogPost) {
    setBusy(true);
    try {
      await apiFetch(`/api/website/blog/${post.id}`, {
        method: 'PATCH',
        role: activeRole,
        body: JSON.stringify({
          status: post.status === 'published' ? 'draft' : 'published',
        }),
      });
      await load();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  async function handleDeletePost(id: string) {
    setBusy(true);
    try {
      await apiFetch(`/api/website/blog/${id}`, {
        method: 'DELETE',
        role: activeRole,
      });
      await load();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  function openStudentReply(s: WebsiteStudentRow) {
    setReplyTarget(s);
    setStudentReplyForm({
      enrollment_type: s.enrollment_type ?? 'regular',
      fee_amount_etb: s.fee_amount_etb !== null && s.fee_amount_etb !== undefined ? String(s.fee_amount_etb) : '0',
      website_reply: s.website_reply ?? '',
      website_trial_link: s.website_trial_link ?? '',
      issue_portal_link: false,
    });
  }

  async function handleSaveStudentReply(e: React.FormEvent) {
    e.preventDefault();
    if (!replyTarget) return;
    setBusy(true);
    try {
      await apiFetch(`/api/website/students/${replyTarget.id}/reply`, {
        method: 'POST',
        role: activeRole,
        body: JSON.stringify({
          enrollment_type: studentReplyForm.enrollment_type,
          fee_amount_etb:
            studentReplyForm.fee_amount_etb.trim() === ''
              ? null
              : Math.max(0, Math.round(Number(studentReplyForm.fee_amount_etb) || 0)),
          website_reply: studentReplyForm.website_reply,
          website_trial_link: studentReplyForm.website_trial_link,
          issue_portal_link: canIssuePortalLink ? studentReplyForm.issue_portal_link : false,
        }),
      });
      toast.success(t('replySavedNotice'));
      setReplyTarget(null);
      await load();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  async function handleCreateMedia(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    try {
      await apiFetch('/api/website/media', {
        method: 'POST',
        role: activeRole,
        body: JSON.stringify(newMedia),
      });
      toast.success(t('saved'));
      setNewMedia({
        type: 'photo',
        title_en: '',
        title_am: '',
        description_en: '',
        description_am: '',
        url: '',
        video_url: '',
        preset_image: 'hero_classroom',
      });
      await load();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  async function handleDeleteMedia(id: string) {
    setBusy(true);
    try {
      await apiFetch(`/api/website/media/${id}`, {
        method: 'DELETE',
        role: activeRole,
      });
      await load();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  async function handleUpdateComment(id: string, status: 'approved' | 'rejected') {
    setBusy(true);
    try {
      await apiFetch(`/api/website/comments/${id}`, {
        method: 'PATCH',
        role: activeRole,
        body: JSON.stringify({
          status,
          reply_text: replyDrafts[id] ?? '',
        }),
      });
      toast.success(t('saved'));
      await load();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  async function handleDeleteComment(id: string) {
    setBusy(true);
    try {
      await apiFetch(`/api/website/comments/${id}`, {
        method: 'DELETE',
        role: activeRole,
      });
      await load();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  const liveEmbedSnippet = `<iframe
  src="${origin}/embed/live"
  title="Al-Falah Live Broadcast"
  style="width:100%;min-height:540px;border:0;border-radius:16px;"
  allow="camera; microphone; autoplay; fullscreen; picture-in-picture"
  allowfullscreen
></iframe>`;

  const registerEmbedSnippet = `<iframe
  src="${origin}/embed/register"
  title="Al-Falah Student Registration"
  style="width:100%;min-height:680px;border:0;border-radius:16px;"
></iframe>`;

  const feedEmbedSnippet = `<iframe
  src="${origin}/embed/feed"
  title="Al-Falah Blog, Photos & Comments"
  style="width:100%;min-height:920px;border:0;border-radius:16px;"
></iframe>`;

  const jsonEndpoints = `GET  ${origin}/api/public/site-bundle
GET  ${origin}/api/public/blog
GET  ${origin}/api/public/media
GET  ${origin}/api/public/comments
GET  ${origin}/api/live/public/poll
POST ${origin}/api/public/students/register
POST ${origin}/api/public/comments`;

  const TABS: Array<{ id: CmsTab; label: string; icon: React.ComponentType<{ className?: string }> }> = [
    { id: 'connect', label: t('cmsTabConnect'), icon: Code2 },
    { id: 'blog', label: t('cmsTabBlog'), icon: FileText },
    { id: 'media', label: t('cmsTabMedia'), icon: ImageIcon },
    { id: 'comments', label: t('cmsTabComments'), icon: MessageSquare },
    { id: 'students', label: t('cmsTabStudents'), icon: Users },
    { id: 'profile', label: t('cmsTabProfile'), icon: Globe },
  ];

  return (
    <div className="space-y-6">
      <PageHeader
        title={t('websiteCmsTitle')}
        sub={t('websiteCmsSub')}
        actions={
          <Link
            to="/"
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex h-10 items-center gap-2 rounded-xl border border-border bg-card px-4 text-xs font-semibold text-foreground hover:bg-muted"
          >
            <ExternalLink className="size-4 text-primary" />
            {t('home')}
          </Link>
        }
      />

      <div className="flex flex-wrap gap-2">
        {TABS.map((tb) => {
          const Icon = tb.icon;
          return (
            <button
              key={tb.id}
              type="button"
              onClick={() => setTab(tb.id)}
              className={`inline-flex items-center gap-2 rounded-xl border px-3.5 py-2 text-xs font-semibold transition-colors ${
                tab === tb.id
                  ? 'border-primary bg-primary text-primary-foreground'
                  : 'border-border bg-card text-foreground hover:bg-muted'
              }`}
            >
              <Icon className="size-3.5" />
              {tb.label}
            </button>
          );
        })}
      </div>

      {loading ? (
        <Card>
          <p className="text-sm text-muted-foreground">{t('loading')}</p>
        </Card>
      ) : (
        <>
          {tab === 'connect' && (
            <div className="space-y-5">
              <Card>
                <h2 className="font-display text-xl font-semibold text-foreground">
                  {t('connectKitTitle')}
                </h2>
                <p className="mt-1 text-sm text-muted-foreground">{t('connectKitDesc')}</p>

                <div className="mt-6 space-y-5">
                  {[
                    { key: 'live', heading: t('embedLiveHeading'), code: liveEmbedSnippet, preview: '/embed/live' },
                    { key: 'reg', heading: t('embedRegisterHeading'), code: registerEmbedSnippet, preview: '/embed/register' },
                    { key: 'feed', heading: t('embedFeedHeading'), code: feedEmbedSnippet, preview: '/embed/feed' },
                    { key: 'api', heading: t('publicApiHeading'), code: jsonEndpoints, preview: '/api/public/site-bundle' },
                  ].map((block) => (
                    <div key={block.key} className="rounded-xl border border-border bg-muted/25 p-4">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <p className="text-sm font-semibold text-foreground">{block.heading}</p>
                        <div className="flex items-center gap-2">
                          <a
                            href={block.preview}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1 rounded-lg border border-border bg-card px-2.5 py-1 text-xs font-medium text-foreground hover:bg-muted"
                          >
                            <ExternalLink className="size-3" />
                            Preview
                          </a>
                          <Button
                            type="button"
                            size="sm"
                            onClick={() => copySnippet(block.key, block.code)}
                          >
                            {copiedKey === block.key ? (
                              <>
                                <Check className="size-3.5" />
                                {t('copied')}
                              </>
                            ) : (
                              <>
                                <Copy className="size-3.5" />
                                {t('copy')}
                              </>
                            )}
                          </Button>
                        </div>
                      </div>
                      <pre className="mt-3 overflow-x-auto rounded-lg border border-border bg-card p-3 font-mono text-xs text-foreground">
                        {block.code}
                      </pre>
                    </div>
                  ))}
                </div>
              </Card>
            </div>
          )}

          {tab === 'blog' && (
            <div className="grid gap-6 lg:grid-cols-[0.95fr_1.05fr]">
              <Card>
                <h2 className="font-display text-lg font-semibold text-foreground">
                  {t('newBlogPost')}
                </h2>
                <form onSubmit={handleCreatePost} className="mt-4 space-y-3.5">
                  <Field label="Title (English)">
                    <Input
                      required
                      value={newPost.title_en}
                      onChange={(e) => setNewPost({ ...newPost, title_en: e.target.value })}
                    />
                  </Field>
                  <Field label="Title (Amharic)">
                    <Input
                      value={newPost.title_am}
                      onChange={(e) => setNewPost({ ...newPost, title_am: e.target.value })}
                    />
                  </Field>
                  <div className="grid gap-3 sm:grid-cols-2">
                    <Field label="Category">
                      <Input
                        value={newPost.category}
                        onChange={(e) => setNewPost({ ...newPost, category: e.target.value })}
                      />
                    </Field>
                    <Field label={t('status')}>
                      <Select
                        value={newPost.status}
                        onChange={(e) =>
                          setNewPost({
                            ...newPost,
                            status: e.target.value === 'draft' ? 'draft' : 'published',
                          })
                        }
                      >
                        <option value="published">Published</option>
                        <option value="draft">Draft</option>
                      </Select>
                    </Field>
                  </div>
                  <div className="grid gap-3 sm:grid-cols-2">
                    <Field label={t('presetVisualLabel')}>
                      <Select
                        value={newPost.preset_image}
                        onChange={(e) =>
                          setNewPost({
                            ...newPost,
                            preset_image: e.target.value as CenterPresetImageKey,
                          })
                        }
                      >
                        {PRESET_OPTIONS.map((p) => (
                          <option key={p.value} value={p.value}>
                            {p.label}
                          </option>
                        ))}
                      </Select>
                    </Field>
                    <Field label={t('customImageUrlOptional')}>
                      <Input
                        type="url"
                        value={newPost.cover_image_url}
                        onChange={(e) =>
                          setNewPost({ ...newPost, cover_image_url: e.target.value })
                        }
                        placeholder="https://..."
                      />
                    </Field>
                  </div>
                  <Field label="Excerpt (English)">
                    <Input
                      value={newPost.excerpt_en}
                      onChange={(e) => setNewPost({ ...newPost, excerpt_en: e.target.value })}
                    />
                  </Field>
                  <Field label="Body (English)">
                    <Textarea
                      rows={4}
                      value={newPost.body_en}
                      onChange={(e) => setNewPost({ ...newPost, body_en: e.target.value })}
                    />
                  </Field>
                  <Field label="Body (Amharic)">
                    <Textarea
                      rows={4}
                      value={newPost.body_am}
                      onChange={(e) => setNewPost({ ...newPost, body_am: e.target.value })}
                    />
                  </Field>
                  <Button type="submit" disabled={busy}>
                    <Plus className="size-4" />
                    {t('newBlogPost')}
                  </Button>
                </form>
              </Card>

              <div className="space-y-3">
                {blogPosts.map((post) => (
                  <Card key={post.id}>
                    <div className="flex items-start gap-4">
                      <img
                        src={resolveCenterImage(post.cover_image_url, post.preset_image)}
                        alt={post.title_en}
                        className="size-20 shrink-0 rounded-xl object-cover"
                      />
                      <div className="min-w-0 flex-1">
                        <p className="text-xs text-muted-foreground">
                          {post.category} · {post.status.toUpperCase()} · {post.published_at.slice(0, 10)}
                        </p>
                        <h3 className="mt-1 font-display text-base font-semibold text-foreground">
                          {lang === 'am' ? post.title_am : post.title_en}
                        </h3>
                        <p className="mt-1 line-clamp-2 text-xs text-muted-foreground">
                          {lang === 'am' ? post.excerpt_am || post.body_am : post.excerpt_en || post.body_en}
                        </p>
                        <div className="mt-3 flex flex-wrap gap-2">
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            disabled={busy}
                            onClick={() => handleTogglePostStatus(post)}
                          >
                            {post.status === 'published' ? 'Move to Draft' : 'Publish'}
                          </Button>
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            disabled={busy}
                            onClick={() => handleDeletePost(post.id)}
                          >
                            <Trash2 className="size-3.5 text-destructive" />
                            {t('delete')}
                          </Button>
                        </div>
                      </div>
                    </div>
                  </Card>
                ))}
              </div>
            </div>
          )}

          {tab === 'media' && (
            <div className="grid gap-6 lg:grid-cols-[0.9fr_1.1fr]">
              <Card>
                <h2 className="font-display text-lg font-semibold text-foreground">
                  {t('addMediaItem')}
                </h2>
                <form onSubmit={handleCreateMedia} className="mt-4 space-y-3.5">
                  <Field label="Type">
                    <Select
                      value={newMedia.type}
                      onChange={(e) =>
                        setNewMedia({
                          ...newMedia,
                          type: e.target.value === 'video' ? 'video' : 'photo',
                        })
                      }
                    >
                      <option value="photo">{t('mediaTypePhoto')}</option>
                      <option value="video">{t('mediaTypeVideo')}</option>
                    </Select>
                  </Field>
                  <Field label="Title (English)">
                    <Input
                      required
                      value={newMedia.title_en}
                      onChange={(e) => setNewMedia({ ...newMedia, title_en: e.target.value })}
                    />
                  </Field>
                  <Field label="Title (Amharic)">
                    <Input
                      value={newMedia.title_am}
                      onChange={(e) => setNewMedia({ ...newMedia, title_am: e.target.value })}
                    />
                  </Field>
                  {newMedia.type === 'video' && (
                    <Field label={t('videoUrlLabel')}>
                      <Input
                        type="url"
                        required
                        value={newMedia.video_url}
                        onChange={(e) => setNewMedia({ ...newMedia, video_url: e.target.value })}
                        placeholder="https://www.youtube.com/watch?v=... or https://.../video.mp4"
                      />
                    </Field>
                  )}
                  <div className="grid gap-3 sm:grid-cols-2">
                    <Field label={t('presetVisualLabel')}>
                      <Select
                        value={newMedia.preset_image}
                        onChange={(e) =>
                          setNewMedia({
                            ...newMedia,
                            preset_image: e.target.value as CenterPresetImageKey,
                          })
                        }
                      >
                        {PRESET_OPTIONS.map((p) => (
                          <option key={p.value} value={p.value}>
                            {p.label}
                          </option>
                        ))}
                      </Select>
                    </Field>
                    <Field label={t('customImageUrlOptional')}>
                      <Input
                        type="url"
                        value={newMedia.url}
                        onChange={(e) => setNewMedia({ ...newMedia, url: e.target.value })}
                        placeholder="https://..."
                      />
                    </Field>
                  </div>
                  <Field label="Caption (English)">
                    <Input
                      value={newMedia.description_en}
                      onChange={(e) =>
                        setNewMedia({ ...newMedia, description_en: e.target.value })
                      }
                    />
                  </Field>
                  <Field label="Caption (Amharic)">
                    <Input
                      value={newMedia.description_am}
                      onChange={(e) =>
                        setNewMedia({ ...newMedia, description_am: e.target.value })
                      }
                    />
                  </Field>
                  <Button type="submit" disabled={busy}>
                    <Plus className="size-4" />
                    {t('addMediaItem')}
                  </Button>
                </form>
              </Card>

              <div className="grid gap-4 sm:grid-cols-2">
                {mediaItems.map((m) => (
                  <Card key={m.id}>
                    <img
                      src={resolveCenterImage(m.url, m.preset_image)}
                      alt={m.title_en}
                      className="aspect-[16/10] w-full rounded-xl object-cover"
                    />
                    <div className="mt-3 flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <p className="flex items-center gap-1.5 text-[11px] font-medium text-muted-foreground">
                          {m.type === 'video' ? <Video className="size-3" /> : <ImageIcon className="size-3" />}
                          {m.type === 'video' ? t('allVideos') : t('allPhotos')}
                        </p>
                        <p className="mt-0.5 font-display text-sm font-semibold text-foreground">
                          {lang === 'am' ? m.title_am : m.title_en}
                        </p>
                      </div>
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        disabled={busy}
                        onClick={() => handleDeleteMedia(m.id)}
                      >
                        <Trash2 className="size-3.5 text-destructive" />
                      </Button>
                    </div>
                  </Card>
                ))}
              </div>
            </div>
          )}

          {tab === 'comments' && (
            <div className="space-y-4">
              {comments.length === 0 ? (
                <Card>
                  <EmptyState message={t('noData')} />
                </Card>
              ) : (
                comments.map((c) => (
                  <Card key={c.id}>
                    <div className="flex flex-wrap items-start justify-between gap-4">
                      <div className="min-w-0 flex-1 space-y-2">
                        <p className="text-xs font-medium text-muted-foreground">
                          {c.author_name} · {c.author_role_label} · {c.rating}/5 ·{' '}
                          <span className="font-semibold text-foreground">{c.status.toUpperCase()}</span> ·{' '}
                          {formatDate(c.created_at)}
                        </p>
                        <p className="text-sm text-foreground">{c.message}</p>
                        <Input
                          value={replyDrafts[c.id] ?? ''}
                          onChange={(e) =>
                            setReplyDrafts({ ...replyDrafts, [c.id]: e.target.value })
                          }
                          placeholder={t('replyLabel')}
                        />
                      </div>
                      <div className="flex flex-wrap gap-2">
                        <Button
                          type="button"
                          size="sm"
                          disabled={busy}
                          onClick={() => handleUpdateComment(c.id, 'approved')}
                        >
                          {t('approveComment')}
                        </Button>
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          disabled={busy}
                          onClick={() => handleUpdateComment(c.id, 'rejected')}
                        >
                          {t('rejectComment')}
                        </Button>
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          disabled={busy}
                          onClick={() => handleDeleteComment(c.id)}
                        >
                          <Trash2 className="size-3.5 text-destructive" />
                        </Button>
                      </div>
                    </div>
                  </Card>
                ))
              )}
            </div>
          )}

          {tab === 'students' && (
            <Card>
              <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h2 className="font-display text-lg font-semibold text-foreground">
                    {t('cmsTabStudents')}
                  </h2>
                  <p className="text-xs text-muted-foreground">{t('publicRegSub')}</p>
                </div>
                <Link
                  to={`/app/${activeRole}/students?status=pending`}
                  className="rounded-lg border border-border bg-card px-3 py-1.5 text-xs font-semibold text-primary hover:bg-muted"
                >
                  {t('viewAllStudents')}
                </Link>
              </div>
              {websiteStudents.length === 0 ? (
                <EmptyState message={t('noData')} />
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-sm">
                    <thead>
                      <tr className="border-b border-border text-xs text-muted-foreground">
                        <th className="py-2 pr-3 font-medium">{t('student')}</th>
                        <th className="py-2 pr-3 font-medium">{t('phone')}</th>
                        <th className="py-2 pr-3 font-medium">{t('enrollmentTypeLabel')} / {t('etbCurrency')}</th>
                        <th className="py-2 pr-3 font-medium">{t('preferredTimeLabel')}</th>
                        <th className="py-2 pr-3 font-medium">{t('status')}</th>
                        <th className="py-2 font-medium">{t('actions')}</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-border/70">
                      {websiteStudents.map((s) => (
                        <tr key={s.id}>
                          <td className="py-2.5 pr-3">
                            <p className="font-medium text-foreground">{s.full_name}</p>
                            <p className="font-mono text-[11px] text-muted-foreground">
                              {s.id.toUpperCase()}
                              {s.course_title ? ` · ${s.course_title}` : ''}
                            </p>
                          </td>
                          <td className="py-2.5 pr-3 font-mono text-xs">{s.phone}</td>
                          <td className="py-2.5 pr-3 text-xs">
                            <p className="font-semibold text-foreground">
                              {s.enrollment_type === 'trial' ? t('trialClassShort') : t('regularClassShort')}
                            </p>
                            <p className="font-mono text-primary">
                              {(s.fee_amount_etb ?? 0).toLocaleString()} {t('etbCurrency')}
                            </p>
                          </td>
                          <td className="py-2.5 pr-3 font-mono text-xs text-muted-foreground">
                            {s.preferred_start_time
                              ? `${s.preferred_start_time}${s.preferred_end_time ? `–${s.preferred_end_time}` : ''}`
                              : '—'}
                          </td>
                          <td className="py-2.5 pr-3 space-y-1">
                            <StatusTag status={s.status} />
                            <div>
                              <span
                                className={`inline-block rounded px-1.5 py-0.5 text-[10px] font-semibold ${
                                  s.website_reply || s.website_trial_link
                                    ? 'bg-primary/10 text-primary'
                                    : 'bg-amber-500/10 text-amber-700 dark:text-amber-300'
                                }`}
                              >
                                {s.website_reply || s.website_trial_link
                                  ? t('repliedBadge')
                                  : t('awaitingReplyBadge')}
                              </span>
                            </div>
                          </td>
                          <td className="py-2.5">
                            <Button
                              type="button"
                              size="sm"
                              variant="outline"
                              onClick={() => openStudentReply(s)}
                            >
                              <MessageSquare className="size-3.5" />
                              {t('replyToStudentBtn')}
                            </Button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </Card>
          )}

          {tab === 'profile' && profile && (
            <Card>
              <form onSubmit={handleSaveProfile} className="space-y-4">
                <div className="grid gap-4 sm:grid-cols-2">
                  <Field label="Center Name (English)">
                    <Input
                      required
                      value={profile.name_en}
                      onChange={(e) => setProfile({ ...profile, name_en: e.target.value })}
                    />
                  </Field>
                  <Field label="Center Name (Amharic)">
                    <Input
                      required
                      value={profile.name_am}
                      onChange={(e) => setProfile({ ...profile, name_am: e.target.value })}
                    />
                  </Field>
                </div>
                <div className="grid gap-4 sm:grid-cols-2">
                  <Field label="Tagline (English)">
                    <Input
                      value={profile.tagline_en}
                      onChange={(e) => setProfile({ ...profile, tagline_en: e.target.value })}
                    />
                  </Field>
                  <Field label="Tagline (Amharic)">
                    <Input
                      value={profile.tagline_am}
                      onChange={(e) => setProfile({ ...profile, tagline_am: e.target.value })}
                    />
                  </Field>
                </div>
                <div className="grid gap-4 sm:grid-cols-2">
                  <Field label="About Center (English)">
                    <Textarea
                      rows={4}
                      value={profile.about_en}
                      onChange={(e) => setProfile({ ...profile, about_en: e.target.value })}
                    />
                  </Field>
                  <Field label="About Center (Amharic)">
                    <Textarea
                      rows={4}
                      value={profile.about_am}
                      onChange={(e) => setProfile({ ...profile, about_am: e.target.value })}
                    />
                  </Field>
                </div>
                <div className="grid gap-4 sm:grid-cols-3">
                  <Field label={t('phone')}>
                    <Input
                      value={profile.phone}
                      onChange={(e) => setProfile({ ...profile, phone: e.target.value })}
                      placeholder="0971307180"
                    />
                  </Field>
                  <Field label={t('contactWhatsappLabel')}>
                    <Input
                      value={profile.whatsapp ?? ''}
                      onChange={(e) => setProfile({ ...profile, whatsapp: e.target.value })}
                      placeholder="0971307180"
                    />
                  </Field>
                  <Field label={t('contactImoLabel')}>
                    <Input
                      value={profile.imo ?? ''}
                      onChange={(e) => setProfile({ ...profile, imo: e.target.value })}
                      placeholder="0971307180"
                    />
                  </Field>
                </div>
                <div className="grid gap-4 sm:grid-cols-3">
                  <Field label={t('email')}>
                    <Input
                      type="email"
                      value={profile.email}
                      onChange={(e) => setProfile({ ...profile, email: e.target.value })}
                    />
                  </Field>
                  <Field label="Telegram URL">
                    <Input
                      type="url"
                      value={profile.telegram_url}
                      onChange={(e) => setProfile({ ...profile, telegram_url: e.target.value })}
                      placeholder="https://t.me/..."
                    />
                  </Field>
                  <Field label={t('tiktokUrlLabel')}>
                    <Input
                      type="url"
                      value={profile.tiktok_url ?? ''}
                      onChange={(e) => setProfile({ ...profile, tiktok_url: e.target.value })}
                      placeholder="https://www.tiktok.com/@..."
                    />
                  </Field>
                </div>
                <div className="grid gap-4 sm:grid-cols-2">
                  <Field label="Address (English)">
                    <Input
                      value={profile.address_en}
                      onChange={(e) => setProfile({ ...profile, address_en: e.target.value })}
                    />
                  </Field>
                  <Field label="Address (Amharic)">
                    <Input
                      value={profile.address_am}
                      onChange={(e) => setProfile({ ...profile, address_am: e.target.value })}
                    />
                  </Field>
                </div>
                <Field label={t('portalBaseUrlLabel')}>
                  <Input
                    type="url"
                    value={profile.portal_base_url ?? ''}
                    onChange={(e) => setProfile({ ...profile, portal_base_url: e.target.value })}
                    placeholder="https://..."
                    className="font-mono text-xs"
                  />
                  <p className="mt-1 text-xs text-muted-foreground">{t('portalBaseUrlHint')}</p>
                </Field>
                <Button type="submit" disabled={busy}>
                  <Save className="size-4" />
                  {t('saveCenterProfile')}
                </Button>
              </form>
            </Card>
          )}
        </>
      )}

      <Modal
        open={Boolean(replyTarget)}
        onClose={() => setReplyTarget(null)}
        title={t('replyStudentModalTitle')}
        maxWidth="max-w-xl"
      >
        {replyTarget && (
          <form onSubmit={handleSaveStudentReply} className="space-y-4">
            <div className="rounded-xl border border-border bg-muted/40 p-3 text-xs space-y-1">
              <div className="flex items-center justify-between gap-2">
                <span className="font-semibold text-foreground">{replyTarget.full_name}</span>
                <span className="font-mono text-primary">{replyTarget.id.toUpperCase()}</span>
              </div>
              <p className="text-muted-foreground">
                {replyTarget.phone}
                {replyTarget.course_title ? ` · ${replyTarget.course_title}` : ''}
                {replyTarget.preferred_start_time
                  ? ` · ${replyTarget.preferred_start_time}${replyTarget.preferred_end_time ? `–${replyTarget.preferred_end_time}` : ''}`
                  : ''}
              </p>
              {replyTarget.remaining_lessons && (
                <p className="text-muted-foreground">{replyTarget.remaining_lessons}</p>
              )}
            </div>

            <div className="grid gap-3 sm:grid-cols-2">
              <Field label={t('enrollmentTypeLabel')}>
                <Select
                  value={studentReplyForm.enrollment_type}
                  onChange={(e) => {
                    const nextType = e.target.value === 'trial' ? 'trial' : 'regular';
                    setStudentReplyForm({
                      ...studentReplyForm,
                      enrollment_type: nextType,
                      fee_amount_etb: nextType === 'trial' ? '0' : studentReplyForm.fee_amount_etb,
                    });
                  }}
                >
                  <option value="trial">{t('trialClassShort')}</option>
                  <option value="regular">{t('regularClassShort')}</option>
                </Select>
              </Field>
              <Field label={t('feeAmountEtbLabel')}>
                <Input
                  type="number"
                  min={0}
                  max={1000000}
                  value={studentReplyForm.fee_amount_etb}
                  onChange={(e) =>
                    setStudentReplyForm({ ...studentReplyForm, fee_amount_etb: e.target.value })
                  }
                />
              </Field>
            </div>

            <Field label={t('websiteReplyMessageLabel')}>
              <Textarea
                rows={4}
                value={studentReplyForm.website_reply}
                onChange={(e) =>
                  setStudentReplyForm({ ...studentReplyForm, website_reply: e.target.value })
                }
                placeholder={t('websiteReplyPlaceholder')}
              />
            </Field>

            <Field label={t('websiteTrialLinkLabel')}>
              <Input
                value={studentReplyForm.website_trial_link}
                onChange={(e) =>
                  setStudentReplyForm({ ...studentReplyForm, website_trial_link: e.target.value })
                }
                placeholder={t('websiteTrialLinkPlaceholder')}
                className="font-mono text-xs"
              />
            </Field>

            {canIssuePortalLink &&
              replyTarget.status !== 'left' &&
              replyTarget.status !== 'cancelled' && (
                <label className="flex items-start gap-2 rounded-xl border border-primary/25 bg-primary/5 p-3 text-xs font-medium text-foreground cursor-pointer">
                  <input
                    type="checkbox"
                    checked={studentReplyForm.issue_portal_link}
                    onChange={(e) =>
                      setStudentReplyForm({
                        ...studentReplyForm,
                        issue_portal_link: e.target.checked,
                      })
                    }
                    className="mt-0.5 size-4 rounded border-border accent-primary"
                  />
                  <span>{t('issueAndAttachPortalLink')}</span>
                </label>
              )}

            <div className="flex justify-end gap-2 pt-2">
              <Button type="button" variant="outline" onClick={() => setReplyTarget(null)}>
                {t('cancel')}
              </Button>
              <Button type="submit" disabled={busy}>
                <Save className="size-4" />
                {t('save')}
              </Button>
            </div>
          </form>
        )}
      </Modal>
    </div>
  );
}
