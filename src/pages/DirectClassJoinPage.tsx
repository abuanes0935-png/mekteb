import React, { useCallback, useEffect, useState } from 'react';
import {
  ArrowLeft,
  CalendarClock,
  Check,
  Copy,
  ExternalLink,
  GraduationCap,
  Radio,
  RefreshCw,
  UserCheck,
  Users,
  Video,
} from 'lucide-react';
import { Link, useParams, useSearchParams } from 'react-router-dom';
import { PublicLivePlayer } from '../components/PublicLivePlayer.tsx';
import { Button, Card, EmptyState, Input, LanguageSwitch } from '../components/ui.tsx';
import { useToast } from '../lib/api.tsx';
import { CENTER_LOGO_URL } from '../lib/centerAssets.ts';
import { useI18n } from '../lib/i18n.tsx';
import { LiveStreamPage } from './LiveStreamPage.tsx';

const GUEST_NAME_KEY = 'alfalah_guest_class_name_v1';

interface PublicClassroomEntry {
  id: number;
  courseId: string;
  name: string;
  section: string;
  room: string;
  enrollmentCode: string;
  alternateLink: string;
  courseState: string;
  ownerName?: string;
}

interface PublicMeetEntry {
  id: number;
  spaceName: string;
  meetingCode: string;
  meetingUri: string;
  title: string;
  accessType: string;
  ownerName?: string;
}

interface PublicUstazSlot {
  id: string;
  label: string;
  ustaz_name: string;
  start_time: string;
  end_time: string;
  meeting_link: string;
}

interface PublicActiveLiveRoom {
  roomId: string;
  title: string;
  hostName: string;
  mode: string;
  startedAt?: string;
  viewerCount: number;
  joinPath: string;
  joinUrl: string;
}

interface PublicClassroomsCatalog {
  classrooms: PublicClassroomEntry[];
  meetSpaces: PublicMeetEntry[];
  ustazSlots: PublicUstazSlot[];
  activeLiveRooms: PublicActiveLiveRoom[];
}

export function DirectClassJoinPage() {
  const { roomId: paramRoomId } = useParams<{ roomId?: string }>();
  const [searchParams] = useSearchParams();
  const { lang, t } = useI18n();
  const toast = useToast();
  const isAm = lang === 'am';

  const hostKey = (searchParams.get('k') || '').trim();
  const isTeachMode = searchParams.get('teach') === '1' && Boolean(hostKey);
  const initialRoomId = (paramRoomId || searchParams.get('roomId') || 'main').trim() || 'main';

  const [savedName, setSavedName] = useState<string>(() => {
    if (typeof window === 'undefined') return '';
    return window.localStorage.getItem(GUEST_NAME_KEY) || '';
  });
  const [draftName, setDraftName] = useState<string>(() => {
    if (typeof window === 'undefined') return '';
    return window.localStorage.getItem(GUEST_NAME_KEY) || '';
  });
  const [editingName, setEditingName] = useState<boolean>(() => {
    if (typeof window === 'undefined') return false;
    return isTeachMode && !(window.localStorage.getItem(GUEST_NAME_KEY) || '').trim();
  });

  const [selectedRoomId, setSelectedRoomId] = useState<string>(initialRoomId);
  const [catalog, setCatalog] = useState<PublicClassroomsCatalog>({
    classrooms: [],
    meetSpaces: [],
    ustazSlots: [],
    activeLiveRooms: [],
  });
  const [loading, setLoading] = useState(true);
  const [copiedText, setCopiedText] = useState<string | null>(null);

  useEffect(() => {
    if (paramRoomId && paramRoomId.trim()) {
      setSelectedRoomId(paramRoomId.trim());
    }
  }, [paramRoomId]);

  const loadCatalog = useCallback(async () => {
    try {
      const res = await fetch('/api/workspace/public-classrooms', { cache: 'no-store' });
      if (!res.ok) return;
      const data = (await res.json()) as Partial<PublicClassroomsCatalog>;
      setCatalog({
        classrooms: Array.isArray(data.classrooms) ? data.classrooms : [],
        meetSpaces: Array.isArray(data.meetSpaces) ? data.meetSpaces : [],
        ustazSlots: Array.isArray(data.ustazSlots) ? data.ustazSlots : [],
        activeLiveRooms: Array.isArray(data.activeLiveRooms) ? data.activeLiveRooms : [],
      });
    } catch {
      // ignore transient network failures
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadCatalog();
    const timer = window.setInterval(() => {
      void loadCatalog();
    }, 12000);
    return () => window.clearInterval(timer);
  }, [loadCatalog]);

  function handleSaveName(e: React.FormEvent) {
    e.preventDefault();
    const cleaned = draftName.trim();
    if (!cleaned) {
      toast.error(isAm ? 'እባክዎ መጀመሪያ ስምዎን ይጻፉ።' : 'Please write your name first.');
      return;
    }
    setSavedName(cleaned);
    setEditingName(false);
    try {
      window.localStorage.setItem(GUEST_NAME_KEY, cleaned);
    } catch {
      // ignore storage failure
    }
  }

  function handleCopy(text: string, label?: string) {
    navigator.clipboard
      .writeText(text)
      .then(() => {
        setCopiedText(text);
        window.setTimeout(() => setCopiedText(null), 1800);
        toast.success(label || (isAm ? 'ተቀድቷል!' : 'Copied!'));
      })
      .catch(() => {});
  }

  const activeRoomInfo = catalog.activeLiveRooms.find((r) => r.roomId === selectedRoomId);
  const displayName = savedName.trim();
  const effectiveStudentName = displayName || (isAm ? 'ተማሪ' : 'Student');

  return (
    <div className="min-h-screen bg-background pb-24 text-foreground md:pb-10">
      <header className="sticky top-0 z-40 border-b border-border bg-white/95 backdrop-blur-md shadow-xs">
        <div className="mx-auto flex max-w-6xl items-center justify-between gap-3 px-4 py-2.5 sm:px-6">
          <div className="flex min-w-0 items-center gap-2.5">
            <Link
              to="/"
              className="inline-flex min-h-[44px] items-center gap-2 rounded-xl px-2 text-sm font-semibold text-foreground hover:bg-secondary"
            >
              <ArrowLeft className="size-4 shrink-0" />
              <img
                src={CENTER_LOGO_URL}
                alt={t('appName')}
                referrerPolicy="no-referrer"
                className="size-9 rounded-xl bg-white p-0.5 object-contain ring-1 ring-gold/60"
              />
              <span className="truncate font-display text-sm sm:text-base font-bold text-[#13223D]">
                {t('appName')}
              </span>
            </Link>
          </div>

          <div className="flex shrink-0 items-center gap-2">
            {!editingName && (
              <button
                type="button"
                onClick={() => {
                  setDraftName(displayName);
                  setEditingName(true);
                }}
                className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-border bg-secondary/70 px-3 text-xs font-semibold text-foreground hover:bg-secondary"
              >
                <UserCheck className="size-3.5 text-primary" />
                <span className="max-w-[120px] truncate">
                  {displayName || (isAm ? 'ስም ጻፍ (አማራጭ)' : 'Name (Optional)')}
                </span>
              </button>
            )}
            <LanguageSwitch tone="light" />
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-6xl space-y-6 px-4 py-6 sm:px-6">
        {/* Name prompt only when Ustaz needs a host name or someone tapped optional Edit Name */}
        {(editingName || (isTeachMode && !displayName)) && (
          <Card className="border-2 border-primary/25 bg-card p-5 sm:p-6">
            <form onSubmit={handleSaveName} className="space-y-4">
              <div className="space-y-1">
                <p className="text-xs font-bold uppercase tracking-wider text-primary">
                  {isTeachMode
                    ? isAm
                      ? 'የኡስታዝ ቀጥታ ማስተማሪያ ክፍል (ያለ ሎጊን)'
                      : 'Ustaz Live Teaching Studio (No Login)'
                    : isAm
                      ? 'ስምዎን ይጻፉ (አማራጭ)'
                      : 'Write Your Name (Optional)'}
                </p>
                <h1 className="font-display text-xl sm:text-2xl font-bold text-foreground">
                  {isAm ? 'ስምዎን ይጻፉና ይቀጥሉ' : 'Write your name and continue'}
                </h1>
              </div>

              <div className="flex flex-col gap-3 sm:flex-row">
                <Input
                  required={isTeachMode}
                  value={draftName}
                  onChange={(e) => setDraftName(e.target.value)}
                  placeholder={
                    isTeachMode
                      ? isAm
                        ? 'ስምዎን ይጻፉ (ምሳሌ፦ ኡስታዝ አህመድ)'
                        : 'Write your name (e.g., Ustaz Ahmed)'
                      : isAm
                        ? 'ስምዎን ይጻፉ (ምሳሌ፦ ዓኢሻ / አብዱላህ)'
                        : 'Write your name (e.g., Aisha / Abdullah)'
                  }
                  className="min-h-[48px] flex-1 text-base"
                />
                <div className="flex items-center gap-2">
                  <Button type="submit" className="min-h-[48px] px-6 text-sm font-semibold">
                    <UserCheck className="size-4" />
                    <span>{isAm ? 'አስቀምጥ' : 'Save'}</span>
                  </Button>
                  {!isTeachMode && (
                    <Button
                      type="button"
                      variant="outline"
                      onClick={() => setEditingName(false)}
                      className="min-h-[48px] px-4 text-sm"
                    >
                      {isAm ? 'ዝጋ' : 'Close'}
                    </Button>
                  )}
                </div>
              </div>
            </form>
          </Card>
        )}

        {/* Mode 1: Direct Zero-Login Ustaz Teaching Room (?teach=1&k=...) */}
        {isTeachMode && displayName && (
          <LiveStreamPage
            roomIdOverride={selectedRoomId}
            hostKeyOverride={hostKey}
            guestHostName={displayName}
            embeddedJoin
          />
        )}

        {/* Mode 2: Student / Open Direct Classroom Portal */}
        {!isTeachMode && (
          <>
            {/* Live Class Player & Active Ustaz Rooms Switcher */}
            {(paramRoomId || catalog.activeLiveRooms.length > 0) && (
              <section className="space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <Radio className="size-4 text-rose-600 animate-pulse" />
                    <h2 className="font-display text-lg sm:text-xl font-bold text-foreground">
                      {isAm ? 'ቀጥታ የሚተላለፉ የትምህርት ክፍሎች' : 'Live Teaching Classrooms'}
                    </h2>
                  </div>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={() => void loadCatalog()}
                    className="min-h-[44px]"
                  >
                    <RefreshCw className="size-3.5" />
                    <span>{isAm ? 'አድስ' : 'Refresh'}</span>
                  </Button>
                </div>

                {catalog.activeLiveRooms.length > 0 && (
                  <div className="flex flex-wrap items-center gap-2">
                    {catalog.activeLiveRooms.map((rm) => {
                      const active = selectedRoomId === rm.roomId;
                      return (
                        <button
                          key={rm.roomId}
                          type="button"
                          onClick={() => setSelectedRoomId(rm.roomId)}
                          className={`inline-flex min-h-[44px] items-center gap-2 rounded-xl border px-3.5 py-2 text-xs font-semibold transition-colors ${
                            active
                              ? 'border-primary bg-primary text-primary-foreground shadow-soft'
                              : 'border-border bg-card text-foreground hover:bg-secondary'
                          }`}
                        >
                          <span className="size-2 rounded-full bg-rose-500 animate-pulse" />
                          <span>{rm.hostName ? `${rm.hostName} — ${rm.title}` : rm.title}</span>
                          <span className="rounded bg-black/15 px-1.5 py-0.5 text-[10px]">
                            {rm.viewerCount}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                )}

                <PublicLivePlayer
                  roomId={selectedRoomId}
                  guestName={effectiveStudentName}
                  titleOverride={
                    activeRoomInfo
                      ? `${activeRoomInfo.title}${activeRoomInfo.hostName ? ` · ${activeRoomInfo.hostName}` : ''}`
                      : undefined
                  }
                  fullViewTo={`/class/${encodeURIComponent(selectedRoomId)}`}
                />
              </section>
            )}

            {/* Open Google Classroom Courses (Tap One Button Only) */}
            <section className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="space-y-0.5">
                  <h2 className="flex items-center gap-2 font-display text-lg sm:text-xl font-bold text-foreground">
                    <GraduationCap className="size-5 text-primary" />
                    <span>
                      {isAm
                        ? 'Google Classroom (ቁልፍ ብቻ በመንካት ይግቡ)'
                        : 'Google Classroom (One-Tap Entry)'}
                    </span>
                  </h2>
                  <p className="text-xs text-muted-foreground">
                    {isAm
                      ? 'ምንም መሙላት አያስፈልግም — ከታች ያለውን ቁልፍ ብቻ በመንካት በቀጥታ ይግቡ።'
                      : 'Nothing to type — just tap a button below to open your class directly.'}
                  </p>
                </div>
                <a
                  href="https://classroom.google.com"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex min-h-[50px] items-center gap-2 rounded-xl bg-primary px-5 text-sm font-semibold text-primary-foreground shadow-soft hover:bg-primary/90"
                >
                  <GraduationCap className="size-5" />
                  <span>{isAm ? 'Google Classroom ክፈት' : 'Open Google Classroom'}</span>
                  <ExternalLink className="size-4" />
                </a>
              </div>

              {loading ? (
                <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
                  {[1, 2, 3].map((i) => (
                    <div key={i} className="h-36 animate-pulse rounded-2xl bg-secondary/70" />
                  ))}
                </div>
              ) : catalog.classrooms.length === 0 ? (
                <Card className="p-5 text-center space-y-4">
                  <EmptyState
                    message={
                      isAm
                        ? 'ከላይ ያለውን «Google Classroom ክፈት» ቁልፍ ብቻ በመንካት በቀጥታ መግባት ይችላሉ።'
                        : 'Tap "Open Google Classroom" above to enter directly.'
                    }
                  />
                </Card>
              ) : (
                <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
                  {catalog.classrooms.map((c) => (
                    <Card key={c.id} className="flex flex-col justify-between gap-3 p-4 sm:p-5">
                      <div className="space-y-1.5">
                        <h3 className="font-display text-base font-bold text-foreground">{c.name}</h3>
                        <p className="text-xs text-muted-foreground">
                          {[c.section, c.room, c.ownerName].filter(Boolean).join(' · ') || 'Google Classroom'}
                        </p>
                        {c.enrollmentCode && (
                          <div className="flex items-center justify-between gap-2 rounded-xl border border-border bg-secondary/50 px-3 py-2 text-xs">
                            <span>
                              {isAm ? 'የክፍል ኮድ:' : 'Class Code:'}{' '}
                              <strong className="font-mono text-primary">{c.enrollmentCode}</strong>
                            </span>
                            <button
                              type="button"
                              onClick={() =>
                                handleCopy(
                                  c.enrollmentCode,
                                  isAm ? 'የክፍል ኮድ ተቀድቷል!' : 'Class code copied!'
                                )
                              }
                              className="inline-flex min-h-[40px] items-center gap-1 rounded-lg px-2.5 font-semibold text-primary hover:bg-primary/10"
                            >
                              {copiedText === c.enrollmentCode ? (
                                <Check className="size-3.5" />
                              ) : (
                                <Copy className="size-3.5" />
                              )}
                              <span>{isAm ? 'ቅዳ' : 'Copy'}</span>
                            </button>
                          </div>
                        )}
                      </div>

                      {c.alternateLink && (
                        <a
                          href={c.alternateLink}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex min-h-[52px] w-full items-center justify-center gap-2 rounded-xl bg-primary px-4 text-sm font-semibold text-primary-foreground shadow-soft hover:bg-primary/90"
                        >
                          <GraduationCap className="size-5" />
                          <span>{isAm ? 'ክፍሉን በቀጥታ ክፈት' : 'Open Classroom Directly'}</span>
                          <ExternalLink className="size-4" />
                        </a>
                      )}
                    </Card>
                  ))}
                </div>
              )}
            </section>

            {/* Open Google Meet Rooms & Ustaz Schedule Slots */}
            <section className="grid gap-6 lg:grid-cols-2">
              <Card className="space-y-4 p-5">
                <div className="flex items-center gap-2">
                  <Video className="size-5 text-emerald-600" />
                  <h2 className="font-display text-lg font-bold text-foreground">
                    {isAm ? 'ቀጥታ Google Meet ክፍሎች' : 'Direct Google Meet Rooms'}
                  </h2>
                </div>
                {catalog.meetSpaces.length === 0 ? (
                  <EmptyState
                    message={
                      isAm ? 'እስካሁን የMeet ክፍሎች አልተጨመሩም።' : 'No Google Meet links added yet.'
                    }
                  />
                ) : (
                  <div className="space-y-3">
                    {catalog.meetSpaces.map((sp) => (
                      <div
                        key={sp.id}
                        className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border bg-secondary/35 p-3.5"
                      >
                        <div className="min-w-0 flex-1">
                          <p className="truncate font-semibold text-foreground">
                            {sp.title || sp.meetingCode || 'Google Meet'}
                          </p>
                          <p className="truncate font-mono text-xs text-muted-foreground">
                            {sp.meetingUri}
                          </p>
                        </div>
                        <div className="flex items-center gap-2">
                          {sp.meetingUri && (
                            <a
                              href={sp.meetingUri}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="inline-flex min-h-[48px] items-center gap-1.5 rounded-xl bg-emerald-600 px-5 text-sm font-semibold text-white hover:bg-emerald-700"
                            >
                              <Video className="size-4" />
                              <span>{isAm ? 'ግባ' : 'Join'}</span>
                              <ExternalLink className="size-3.5" />
                            </a>
                          )}
                          {sp.meetingUri && (
                            <Button
                              type="button"
                              variant="outline"
                              onClick={() => handleCopy(sp.meetingUri)}
                              className="min-h-[48px]"
                            >
                              <Copy className="size-4" />
                            </Button>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </Card>

              <Card className="space-y-4 p-5">
                <div className="flex items-center gap-2">
                  <CalendarClock className="size-5 text-gold" />
                  <h2 className="font-display text-lg font-bold text-foreground">
                    {isAm ? 'የኡስታዞች የክፍል ሰዓታት' : 'Ustaz Active Class Links'}
                  </h2>
                </div>
                {catalog.ustazSlots.length === 0 ? (
                  <EmptyState
                    message={
                      isAm ? 'ክፍት የኡስታዝ ሰዓታት አልተመዘገቡም።' : 'No active Ustaz schedule links yet.'
                    }
                  />
                ) : (
                  <div className="space-y-3">
                    {catalog.ustazSlots.map((slot) => {
                      const isInternal = slot.meeting_link.startsWith('/');
                      return (
                        <div
                          key={slot.id}
                          className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border bg-secondary/35 p-3.5"
                        >
                          <div className="min-w-0 flex-1">
                            <p className="truncate font-semibold text-foreground">
                              {slot.ustaz_name} · {slot.label}
                            </p>
                            <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
                              <Users className="size-3" />
                              <span>
                                {slot.start_time} – {slot.end_time}
                              </span>
                            </p>
                          </div>
                          {slot.meeting_link &&
                            (isInternal ? (
                              <Link
                                to={slot.meeting_link}
                                className="inline-flex min-h-[48px] items-center gap-1.5 rounded-xl bg-primary px-5 text-sm font-semibold text-primary-foreground hover:bg-primary/90"
                              >
                                <Radio className="size-4" />
                                <span>{isAm ? 'ክፍል ግባ' : 'Enter Class'}</span>
                              </Link>
                            ) : (
                              <a
                                href={slot.meeting_link}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="inline-flex min-h-[48px] items-center gap-1.5 rounded-xl bg-primary px-5 text-sm font-semibold text-primary-foreground hover:bg-primary/90"
                              >
                                <Video className="size-4" />
                                <span>{isAm ? 'ክፍል ግባ' : 'Join Class'}</span>
                                <ExternalLink className="size-3.5" />
                              </a>
                            ))}
                        </div>
                      );
                    })}
                  </div>
                )}
              </Card>
            </section>
          </>
        )}
      </main>
    </div>
  );
}
