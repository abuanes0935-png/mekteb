import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Check,
  Copy,
  Database,
  ExternalLink,
  GraduationCap,
  Link2,
  Loader2,
  LogOut,
  Plus,
  RefreshCw,
  Search,
  Settings2,
  Trash2,
  UserPlus,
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
  cn,
} from '../components/ui.tsx';
import { apiFetch, useToast } from '../lib/api.tsx';
import { sqlAuthFetch } from '../lib/firebase.ts';
import { useFirebase } from '../lib/firebaseProvider.tsx';
import { useI18n } from '../lib/i18n.tsx';
import { isValidRole } from '../shared/roles.ts';

type HubTab = 'classroom' | 'meet' | 'contacts';

interface ClassroomCourse {
  id: string;
  name: string;
  section?: string;
  room?: string;
  descriptionHeading?: string;
  enrollmentCode?: string;
  alternateLink?: string;
  courseState?: string;
}

interface ClassroomAnnouncement {
  id: string;
  text?: string;
  state?: string;
  updateTime?: string;
  alternateLink?: string;
}

interface ClassroomCourseWork {
  id: string;
  title?: string;
  description?: string;
  state?: string;
  maxPoints?: number;
  alternateLink?: string;
}

interface ClassroomTopic {
  topicId: string;
  name: string;
}

interface ClassroomRosterPerson {
  userId: string;
  profile?: {
    id?: string;
    name?: { fullName?: string };
    emailAddress?: string;
  };
}

interface MeetSpace {
  name: string;
  meetingUri?: string;
  meetingCode?: string;
  config?: {
    accessType?: 'OPEN' | 'TRUSTED' | 'RESTRICTED' | string;
  };
}

interface GoogleContactItem {
  resourceName: string;
  etag?: string;
  displayName: string;
  email: string;
  phone: string;
  organization: string;
  photoUrl?: string;
  source: 'connections' | 'other' | 'directory';
}

interface SavedSqlClassroom {
  id: number;
  courseId: string;
  name: string;
  section: string;
  room: string;
  enrollmentCode: string;
  alternateLink: string;
  courseState: string;
}

interface SavedSqlMeetSpace {
  id: number;
  spaceName: string;
  meetingCode: string;
  meetingUri: string;
  title: string;
  accessType: string;
}

interface SavedSqlContact {
  id: number;
  resourceName: string;
  displayName: string;
  email: string;
  phone: string;
  organization: string;
  notes: string;
}

interface PendingConfirmAction {
  title: string;
  message: string;
  confirmLabel: string;
  tone?: 'danger' | 'primary';
  run: () => Promise<void>;
}

function parsePerson(
  raw: Record<string, unknown>,
  source: 'connections' | 'other' | 'directory'
): GoogleContactItem {
  const names = Array.isArray(raw.names) ? (raw.names as Array<{ displayName?: string }>) : [];
  const emails = Array.isArray(raw.emailAddresses)
    ? (raw.emailAddresses as Array<{ value?: string }>)
    : [];
  const phones = Array.isArray(raw.phoneNumbers)
    ? (raw.phoneNumbers as Array<{ value?: string }>)
    : [];
  const orgs = Array.isArray(raw.organizations)
    ? (raw.organizations as Array<{ name?: string; title?: string }>)
    : [];
  const photos = Array.isArray(raw.photos) ? (raw.photos as Array<{ url?: string }>) : [];

  return {
    resourceName: String(raw.resourceName || ''),
    etag: typeof raw.etag === 'string' ? raw.etag : undefined,
    displayName: names[0]?.displayName || emails[0]?.value || phones[0]?.value || 'Unnamed Contact',
    email: emails[0]?.value || '',
    phone: phones[0]?.value || '',
    organization: [orgs[0]?.name, orgs[0]?.title].filter(Boolean).join(' · '),
    photoUrl: photos[0]?.url,
    source,
  };
}

function GoogleSignInButton({
  onClick,
  disabled,
  label,
}: {
  onClick: () => void;
  disabled?: boolean;
  label: string;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      className="gsi-material-button"
    >
      <div className="gsi-material-button-state" />
      <div className="gsi-material-button-content-wrapper">
        <div className="gsi-material-button-icon">
          <svg
            version="1.1"
            xmlns="http://www.w3.org/2000/svg"
            viewBox="0 0 48 48"
            style={{ display: 'block' }}
          >
            <path
              fill="#EA4335"
              d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z"
            />
            <path
              fill="#4285F4"
              d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z"
            />
            <path
              fill="#FBBC05"
              d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z"
            />
            <path
              fill="#34A853"
              d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z"
            />
            <path fill="none" d="M0 0h48v48H0z" />
          </svg>
        </div>
        <span className="gsi-material-button-contents">{label}</span>
      </div>
    </button>
  );
}

export function WorkspaceHubPage() {
  const { role } = useParams<{ role: string }>();
  const { lang } = useI18n();
  const toast = useToast();
  const {
    firebaseUser,
    authReady,
    workspaceAccessToken,
    connectWorkspaceGoogle,
    clearWorkspaceToken,
    disconnectGoogle,
  } = useFirebase();

  const activeRole = isValidRole(role) ? role : 'student';
  const isAm = lang === 'am';
  const canPublishAcademy =
    activeRole === 'admin' ||
    activeRole === 'owner' ||
    activeRole === 'supervisor' ||
    activeRole === 'ustaz';

  const [tab, setTab] = useState<HubTab>('classroom');
  const [signingIn, setSigningIn] = useState(false);
  const [authNotice, setAuthNotice] = useState<string | null>(null);

  // Open zero-login academy Google Classroom & Meet catalog (Cloud SQL)
  const [publicCatalogLoading, setPublicCatalogLoading] = useState(true);
  const [publicCatalog, setPublicCatalog] = useState<{
    classrooms: Array<SavedSqlClassroom & { ownerName?: string }>;
    meetSpaces: Array<SavedSqlMeetSpace & { ownerName?: string }>;
  }>({ classrooms: [], meetSpaces: [] });
  const [publishModalOpen, setPublishModalOpen] = useState(false);
  const [publishBusy, setPublishBusy] = useState(false);
  const [publishForm, setPublishForm] = useState({
    name: '',
    section: '',
    enrollmentCode: '',
    alternateLink: '',
    meetUri: '',
  });

  // Saved Cloud SQL records (PostgreSQL)
  const [sqlLoading, setSqlLoading] = useState(false);
  const [savedClassrooms, setSavedClassrooms] = useState<SavedSqlClassroom[]>([]);
  const [savedMeetSpaces, setSavedMeetSpaces] = useState<SavedSqlMeetSpace[]>([]);
  const [savedContacts, setSavedContacts] = useState<SavedSqlContact[]>([]);

  // Classroom live data
  const [courses, setCourses] = useState<ClassroomCourse[]>([]);
  const [coursesLoading, setCoursesLoading] = useState(false);
  const [selectedCourse, setSelectedCourse] = useState<ClassroomCourse | null>(null);
  const [courseDetailsLoading, setCourseDetailsLoading] = useState(false);
  const [announcements, setAnnouncements] = useState<ClassroomAnnouncement[]>([]);
  const [courseWork, setCourseWork] = useState<ClassroomCourseWork[]>([]);
  const [topics, setTopics] = useState<ClassroomTopic[]>([]);
  const [rosterStudents, setRosterStudents] = useState<ClassroomRosterPerson[]>([]);
  const [createCourseModal, setCreateCourseModal] = useState(false);
  const [courseForm, setCourseForm] = useState({ name: '', section: '', room: '', descriptionHeading: '' });
  const [announcementText, setAnnouncementText] = useState('');
  const [courseWorkForm, setCourseWorkForm] = useState({ title: '', description: '' });
  const [courseWorkModal, setCourseWorkModal] = useState(false);

  // Meet live data
  const [liveMeetSpaces, setLiveMeetSpaces] = useState<MeetSpace[]>([]);
  const [meetTitle, setMeetTitle] = useState('');
  const [meetAccessType, setMeetAccessType] = useState<'OPEN' | 'TRUSTED' | 'RESTRICTED'>('TRUSTED');
  const [meetLookupInput, setMeetLookupInput] = useState('');
  const [meetBusy, setMeetBusy] = useState(false);
  const [copiedUri, setCopiedUri] = useState<string | null>(null);

  // Contacts live data
  const [contacts, setContacts] = useState<GoogleContactItem[]>([]);
  const [contactsLoading, setContactsLoading] = useState(false);
  const [contactSearch, setContactSearch] = useState('');
  const [contactFilter, setContactFilter] = useState<'all' | 'connections' | 'other' | 'directory'>('all');
  const [meProfile, setMeProfile] = useState<{ name: string; email: string; phone: string } | null>(null);
  const [createContactModal, setCreateContactModal] = useState(false);
  const [contactForm, setContactForm] = useState({ givenName: '', familyName: '', email: '', phone: '' });

  // Global mutation confirmation dialog
  const [confirmAction, setConfirmAction] = useState<PendingConfirmAction | null>(null);
  const [confirmBusy, setConfirmBusy] = useState(false);

  const isCheckingAuth = !authReady;
  const needsAuth = !firebaseUser || !workspaceAccessToken;

  const loadPublicCatalog = useCallback(async () => {
    setPublicCatalogLoading(true);
    try {
      const res = await fetch('/api/workspace/public-classrooms', { cache: 'no-store' });
      if (!res.ok) return;
      const body = (await res.json()) as {
        classrooms?: Array<SavedSqlClassroom & { ownerName?: string }>;
        meetSpaces?: Array<SavedSqlMeetSpace & { ownerName?: string }>;
      };
      setPublicCatalog({
        classrooms: Array.isArray(body.classrooms) ? body.classrooms : [],
        meetSpaces: Array.isArray(body.meetSpaces) ? body.meetSpaces : [],
      });
    } catch {
      // ignore offline catalog failure
    } finally {
      setPublicCatalogLoading(false);
    }
  }, []);

  const googleApiFetch = useCallback(
    async <T,>(
      url: string,
      init: RequestInit & { allowPartialScope?: boolean } = {}
    ): Promise<T> => {
      if (!workspaceAccessToken) {
        throw new Error('NO_WORKSPACE_TOKEN');
      }
      const { allowPartialScope, ...fetchInit } = init;
      const headers = new Headers(fetchInit.headers);
      headers.set('Authorization', `Bearer ${workspaceAccessToken}`);
      if (typeof fetchInit.body === 'string' && !headers.has('Content-Type')) {
        headers.set('Content-Type', 'application/json');
      }
      const res = await fetch(url, { ...fetchInit, headers });
      if (res.status === 401) {
        clearWorkspaceToken();
        setAuthNotice(
          isAm
            ? 'የGoogle ክፍለ ጊዜዎ አብቅቷል። እባክዎ በድጋሚ በGoogle ይግቡ።'
            : 'Your Google session expired. Please sign in with Google again.'
        );
        throw new Error('NO_WORKSPACE_TOKEN');
      }
      if (!res.ok) {
        const errBody = await res.text();
        let errMsg = `Google API error (${res.status})`;
        let isInsufficientScope = false;
        try {
          const parsed = JSON.parse(errBody) as {
            error?: {
              message?: string;
              status?: string;
              details?: Array<{ reason?: string }>;
              errors?: Array<{ reason?: string }>;
            };
          };
          if (parsed?.error?.message) errMsg = parsed.error.message;
          const lower = errMsg.toLowerCase();
          const hasScopeDetail = parsed?.error?.details?.some(
            (d) => d.reason === 'ACCESS_TOKEN_SCOPE_INSUFFICIENT'
          );
          const hasScopeErr = parsed?.error?.errors?.some(
            (e) => e.reason === 'insufficientPermissions'
          );
          isInsufficientScope =
            res.status === 403 &&
            (lower.includes('insufficient authentication scopes') ||
              Boolean(hasScopeDetail) ||
              Boolean(hasScopeErr));
        } catch {
          if (errBody) errMsg = errBody.slice(0, 180);
          isInsufficientScope =
            res.status === 403 &&
            errMsg.toLowerCase().includes('insufficient authentication scopes');
        }
        if (isInsufficientScope && !allowPartialScope) {
          clearWorkspaceToken();
          setAuthNotice(
            isAm
              ? 'የGoogle Classroom፣ Meet ወይም Contacts ፍቃዶች ሙሉ አይደሉም። እባክዎ ከታች ያለውን «Sign in with Google» ተጭነው የሚጠየቁትን ፍቃዶች (Checkboxes) በሙሉ ይፍቀዱ።'
              : 'Google Workspace permissions were incomplete or missing. Please click "Sign in with Google" below and approve the Classroom, Meet, and Contacts permission checkboxes.'
          );
          throw new Error('NO_WORKSPACE_TOKEN');
        }
        throw new Error(errMsg);
      }
      if (res.status === 204) return {} as T;
      return (await res.json()) as T;
    },
    [workspaceAccessToken, clearWorkspaceToken, isAm]
  );

  const loadSqlSaved = useCallback(async () => {
    if (!firebaseUser) return;
    setSqlLoading(true);
    try {
      const res = await sqlAuthFetch('/api/workspace/sql/saved');
      if (!res.ok) throw new Error('Failed to load Cloud SQL workspace data');
      const data = (await res.json()) as {
        classrooms?: SavedSqlClassroom[];
        meetSpaces?: SavedSqlMeetSpace[];
        contacts?: SavedSqlContact[];
      };
      setSavedClassrooms(data.classrooms ?? []);
      setSavedMeetSpaces(data.meetSpaces ?? []);
      setSavedContacts(data.contacts ?? []);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Cloud SQL sync failed');
    } finally {
      setSqlLoading(false);
    }
  }, [firebaseUser, toast]);

  const loadCourses = useCallback(async () => {
    if (!workspaceAccessToken) return;
    setCoursesLoading(true);
    try {
      const res = await googleApiFetch<{ courses?: ClassroomCourse[] }>(
        'https://classroom.googleapis.com/v1/courses?pageSize=25'
      );
      const list = res.courses ?? [];
      setCourses(list);
      if (list.length > 0 && !selectedCourse) {
        setSelectedCourse(list[0]);
      }
    } catch (err) {
      if ((err as Error).message !== 'NO_WORKSPACE_TOKEN') {
        toast.error(err instanceof Error ? err.message : 'Failed to load Classroom courses');
      }
    } finally {
      setCoursesLoading(false);
    }
  }, [workspaceAccessToken, googleApiFetch, selectedCourse, toast]);

  const loadCourseDetails = useCallback(
    async (course: ClassroomCourse) => {
      if (!workspaceAccessToken) return;
      setCourseDetailsLoading(true);
      try {
        const [annRes, cwRes, topRes, stuRes] = await Promise.allSettled([
          googleApiFetch<{ announcements?: ClassroomAnnouncement[] }>(
            `https://classroom.googleapis.com/v1/courses/${encodeURIComponent(course.id)}/announcements?pageSize=10`
          ),
          googleApiFetch<{ courseWork?: ClassroomCourseWork[] }>(
            `https://classroom.googleapis.com/v1/courses/${encodeURIComponent(course.id)}/courseWork?pageSize=10`
          ),
          googleApiFetch<{ topic?: ClassroomTopic[] }>(
            `https://classroom.googleapis.com/v1/courses/${encodeURIComponent(course.id)}/topics?pageSize=20`
          ),
          googleApiFetch<{ students?: ClassroomRosterPerson[] }>(
            `https://classroom.googleapis.com/v1/courses/${encodeURIComponent(course.id)}/students?pageSize=30`
          ),
        ]);
        setAnnouncements(annRes.status === 'fulfilled' ? annRes.value.announcements ?? [] : []);
        setCourseWork(cwRes.status === 'fulfilled' ? cwRes.value.courseWork ?? [] : []);
        setTopics(topRes.status === 'fulfilled' ? topRes.value.topic ?? [] : []);
        setRosterStudents(stuRes.status === 'fulfilled' ? stuRes.value.students ?? [] : []);
      } finally {
        setCourseDetailsLoading(false);
      }
    },
    [workspaceAccessToken, googleApiFetch]
  );

  const loadContacts = useCallback(async () => {
    if (!workspaceAccessToken) return;
    setContactsLoading(true);
    try {
      const [meRes, connRes, otherRes, dirRes] = await Promise.allSettled([
        googleApiFetch<Record<string, unknown>>(
          'https://people.googleapis.com/v1/people/me?personFields=names,emailAddresses,phoneNumbers,organizations'
        ),
        googleApiFetch<{ connections?: Array<Record<string, unknown>> }>(
          'https://people.googleapis.com/v1/people/me/connections?personFields=names,emailAddresses,phoneNumbers,organizations,photos&pageSize=100'
        ),
        googleApiFetch<{ otherContacts?: Array<Record<string, unknown>> }>(
          'https://people.googleapis.com/v1/otherContacts?readMask=names,emailAddresses,phoneNumbers,photos&pageSize=100',
          { allowPartialScope: true }
        ),
        googleApiFetch<{ people?: Array<Record<string, unknown>> }>(
          'https://people.googleapis.com/v1/people:listDirectoryPeople?readMask=names,emailAddresses,phoneNumbers,organizations,photos&sources=DIRECTORY_SOURCE_TYPE_DOMAIN_PROFILE&pageSize=50',
          { allowPartialScope: true }
        ),
      ]);

      if (meRes.status === 'fulfilled') {
        const parsedMe = parsePerson(meRes.value, 'connections');
        setMeProfile({
          name: parsedMe.displayName,
          email: parsedMe.email,
          phone: parsedMe.phone,
        });
      }

      const merged: GoogleContactItem[] = [];
      if (connRes.status === 'fulfilled') {
        for (const item of connRes.value.connections ?? []) {
          merged.push(parsePerson(item, 'connections'));
        }
      }
      if (otherRes.status === 'fulfilled') {
        for (const item of otherRes.value.otherContacts ?? []) {
          merged.push(parsePerson(item, 'other'));
        }
      }
      if (dirRes.status === 'fulfilled') {
        for (const item of dirRes.value.people ?? []) {
          merged.push(parsePerson(item, 'directory'));
        }
      }
      setContacts(merged);
    } catch (err) {
      if ((err as Error).message !== 'NO_WORKSPACE_TOKEN') {
        toast.error(err instanceof Error ? err.message : 'Failed to load contacts');
      }
    } finally {
      setContactsLoading(false);
    }
  }, [workspaceAccessToken, googleApiFetch, toast]);

  useEffect(() => {
    void loadPublicCatalog();
  }, [loadPublicCatalog]);

  useEffect(() => {
    if (!needsAuth) {
      void loadSqlSaved();
      void loadCourses();
      void loadContacts();
    }
  }, [needsAuth, loadSqlSaved, loadCourses, loadContacts]);

  useEffect(() => {
    if (!needsAuth && selectedCourse) {
      void loadCourseDetails(selectedCourse);
    }
  }, [needsAuth, selectedCourse, loadCourseDetails]);

  async function handlePublishAcademyClassroom(e: React.FormEvent) {
    e.preventDefault();
    if (!canPublishAcademy) return;
    setPublishBusy(true);
    try {
      await apiFetch('/api/workspace/academy-classroom', {
        method: 'POST',
        role: activeRole,
        body: JSON.stringify(publishForm),
      });
      toast.success(
        isAm
          ? 'Google Classroom/Meet ሊንኩ ያለ ሎጊን ለተማሪዎችና ለኡስታዞች ክፍት ሆኗል!'
          : 'Classroom link published for direct zero-login access!'
      );
      setPublishModalOpen(false);
      setPublishForm({ name: '', section: '', enrollmentCode: '', alternateLink: '', meetUri: '' });
      await loadPublicCatalog();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to publish classroom link');
    } finally {
      setPublishBusy(false);
    }
  }

  async function handleGoogleConnect() {
    setSigningIn(true);
    setAuthNotice(null);
    try {
      await connectWorkspaceGoogle();
      toast.success(
        isAm
          ? 'Google Classroom፣ Google Meet እና Contacts በተሳካ ሁኔታ ተገናኝተዋል!'
          : 'Google Classroom, Google Meet & Contacts connected!'
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setAuthNotice(
        msg === 'INSUFFICIENT_WORKSPACE_SCOPES'
          ? isAm
            ? 'የGoogle Classroom፣ Meet እና Contacts ፍቃዶች አልተመረጡም። እባክዎ በድጋሚ ይግቡና በGoogle መስኮቱ ላይ የሚታዩትን ፍቃዶች በሙሉ ይፍቀዱ።'
            : 'Classroom, Meet, and Contacts permissions were not granted. Please sign in again and check all permission boxes on the Google prompt.'
          : msg.includes('popup-closed')
            ? isAm
              ? 'የGoogle መግቢያው ተቋርጧል። እባክዎ በድጋሚ ይሞክሩ።'
              : 'Google sign-in was cancelled. Please try again.'
            : msg
      );
    } finally {
      setSigningIn(false);
    }
  }

  async function runConfirmedAction() {
    if (!confirmAction) return;
    setConfirmBusy(true);
    try {
      await confirmAction.run();
      setConfirmAction(null);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Action failed';
      if (msg !== 'NO_WORKSPACE_TOKEN') {
        toast.error(msg);
      }
    } finally {
      setConfirmBusy(false);
    }
  }

  function handleRequestCreateCourse(e: React.FormEvent) {
    e.preventDefault();
    const cleanName = courseForm.name.trim();
    if (!cleanName) return;
    setConfirmAction({
      title: isAm ? 'አዲስ Google Classroom ይፈጠር?' : 'Create Google Classroom Course?',
      message: isAm
        ? `በGoogle Classroom ላይ «${cleanName}» የሚባል አዲስ ክፍል ይፈጠራል። መቀጠል ይፈልጋሉ?`
        : `This will create a new course "${cleanName}" in your Google Classroom account.`,
      confirmLabel: isAm ? 'አዎ፣ ክፍል ፍጠር' : 'Create Course',
      tone: 'primary',
      run: async () => {
        const created = await googleApiFetch<ClassroomCourse>(
          'https://classroom.googleapis.com/v1/courses',
          {
            method: 'POST',
            body: JSON.stringify({
              name: cleanName,
              section: courseForm.section.trim() || undefined,
              room: courseForm.room.trim() || undefined,
              descriptionHeading: courseForm.descriptionHeading.trim() || undefined,
              ownerId: 'me',
              courseState: 'PROVISIONED',
            }),
          }
        );
        setCourseForm({ name: '', section: '', room: '', descriptionHeading: '' });
        setCreateCourseModal(false);
        setCourses((prev) => [created, ...prev]);
        setSelectedCourse(created);
        toast.success(isAm ? 'Google Classroom ተፈጥሯል!' : 'Google Classroom course created!');
      },
    });
  }

  function handleRequestDeleteCourse(course: ClassroomCourse) {
    setConfirmAction({
      title: isAm ? 'Google Classroom ይጥፋ?' : 'Delete Google Classroom Course?',
      message: isAm
        ? `«${course.name}» ከGoogle Classroom ላይ እስከመጨረሻው ይጠፋል። ይህን እርምጃ መመለስ አይቻልም።`
        : `Are you sure you want to permanently delete "${course.name}" from Google Classroom? This cannot be undone.`,
      confirmLabel: isAm ? 'አዎ፣ አጥፋ' : 'Delete Course',
      tone: 'danger',
      run: async () => {
        await googleApiFetch(`https://classroom.googleapis.com/v1/courses/${encodeURIComponent(course.id)}`, {
          method: 'DELETE',
        });
        setCourses((prev) => prev.filter((c) => c.id !== course.id));
        if (selectedCourse?.id === course.id) {
          setSelectedCourse(null);
        }
        toast.success(isAm ? 'ክፍሉ ጠፍቷል።' : 'Course deleted.');
      },
    });
  }

  function handleRequestPostAnnouncement(e: React.FormEvent) {
    e.preventDefault();
    if (!selectedCourse || !announcementText.trim()) return;
    const text = announcementText.trim();
    const targetCourse = selectedCourse;
    setConfirmAction({
      title: isAm ? 'ማስታወቂያ ይለጠፍ?' : 'Post Classroom Announcement?',
      message: isAm
        ? `በ«${targetCourse.name}» ክፍል ላይ የሚከተለው ማስታወቂያ ይለጠፋል:\n"${text}"`
        : `Post announcement to "${targetCourse.name}":\n"${text}"`,
      confirmLabel: isAm ? 'አዎ፣ ለጥፍ' : 'Post Announcement',
      tone: 'primary',
      run: async () => {
        const created = await googleApiFetch<ClassroomAnnouncement>(
          `https://classroom.googleapis.com/v1/courses/${encodeURIComponent(targetCourse.id)}/announcements`,
          {
            method: 'POST',
            body: JSON.stringify({ text, state: 'PUBLISHED' }),
          }
        );
        setAnnouncementText('');
        setAnnouncements((prev) => [created, ...prev]);
        toast.success(isAm ? 'ማስታወቂያው ተለጥፏል።' : 'Announcement posted.');
      },
    });
  }

  function handleRequestCreateCourseWork(e: React.FormEvent) {
    e.preventDefault();
    if (!selectedCourse || !courseWorkForm.title.trim()) return;
    const title = courseWorkForm.title.trim();
    const description = courseWorkForm.description.trim();
    const targetCourse = selectedCourse;
    setConfirmAction({
      title: isAm ? 'የትምህርት ስራ (Assignment) ይፈጠር?' : 'Create Classroom Assignment?',
      message: isAm
        ? `በ«${targetCourse.name}» ውስጥ «${title}» የሚባል የቤት ስራ ይፈጠራል።`
        : `Create assignment "${title}" inside "${targetCourse.name}".`,
      confirmLabel: isAm ? 'አዎ፣ ፍጠር' : 'Create Assignment',
      tone: 'primary',
      run: async () => {
        const created = await googleApiFetch<ClassroomCourseWork>(
          `https://classroom.googleapis.com/v1/courses/${encodeURIComponent(targetCourse.id)}/courseWork`,
          {
            method: 'POST',
            body: JSON.stringify({
              title,
              description: description || undefined,
              workType: 'ASSIGNMENT',
              state: 'PUBLISHED',
            }),
          }
        );
        setCourseWorkForm({ title: '', description: '' });
        setCourseWorkModal(false);
        setCourseWork((prev) => [created, ...prev]);
        toast.success(isAm ? 'የትምህርት ስራው ተፈጥሯል።' : 'Assignment created.');
      },
    });
  }

  async function handleSaveCourseToSql(course: ClassroomCourse) {
    try {
      const res = await sqlAuthFetch('/api/workspace/sql/classrooms', {
        method: 'POST',
        body: JSON.stringify({
          courseId: course.id,
          name: course.name,
          section: course.section ?? '',
          room: course.room ?? '',
          enrollmentCode: course.enrollmentCode ?? '',
          alternateLink: course.alternateLink ?? '',
          courseState: course.courseState ?? 'ACTIVE',
        }),
      });
      if (!res.ok) throw new Error('Failed to save to Cloud SQL');
      await loadSqlSaved();
      toast.success(isAm ? 'በCloud SQL ውስጥ ተቀምጧል!' : 'Saved to Cloud SQL!');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Save failed');
    }
  }

  async function handleDeleteSqlClassroom(id: number) {
    try {
      const res = await sqlAuthFetch(`/api/workspace/sql/classrooms/${id}`, { method: 'DELETE' });
      if (!res.ok) throw new Error('Failed to delete saved course');
      setSavedClassrooms((prev) => prev.filter((r) => r.id !== id));
      toast.success(isAm ? 'ከመዝገብ ተነስቷል።' : 'Removed from saved list.');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Delete failed');
    }
  }

  async function handleCreateMeetSpace(e: React.FormEvent) {
    e.preventDefault();
    setMeetBusy(true);
    try {
      const space = await googleApiFetch<MeetSpace>('https://meet.googleapis.com/v2/spaces', {
        method: 'POST',
        body: JSON.stringify({
          config: { accessType: meetAccessType },
        }),
      });
      setLiveMeetSpaces((prev) => [space, ...prev]);
      const titleToSave =
        meetTitle.trim() ||
        (isAm ? `አል-ፈላህ Google Meet (${space.meetingCode || 'Live'})` : `Al-Falah Meet (${space.meetingCode || 'Live'})`);

      if (space.meetingUri) {
        await sqlAuthFetch('/api/workspace/sql/meet-spaces', {
          method: 'POST',
          body: JSON.stringify({
            spaceName: space.name,
            meetingCode: space.meetingCode ?? '',
            meetingUri: space.meetingUri,
            title: titleToSave,
            accessType: space.config?.accessType || meetAccessType,
          }),
        });
        await loadSqlSaved();
      }
      setMeetTitle('');
      toast.success(isAm ? 'አዲስ Google Meet ክፍል ተፈጥሮ ተቀምጧል!' : 'Google Meet room created & saved!');
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to create Google Meet space';
      if (msg !== 'NO_WORKSPACE_TOKEN') {
        toast.error(msg);
      }
    } finally {
      setMeetBusy(false);
    }
  }

  async function handleLookupMeetSpace(e: React.FormEvent) {
    e.preventDefault();
    const raw = meetLookupInput.trim();
    if (!raw) return;
    const normalized = raw.startsWith('spaces/') ? raw : `spaces/${raw.replace(/^https?:\/\/meet\.google\.com\//i, '')}`;
    setMeetBusy(true);
    try {
      const space = await googleApiFetch<MeetSpace>(`https://meet.googleapis.com/v2/${normalized}`);
      setLiveMeetSpaces((prev) => [space, ...prev.filter((s) => s.name !== space.name)]);
      setMeetLookupInput('');
      toast.success(isAm ? 'የGoogle Meet መረጃ ተገኝቷል።' : 'Meet space loaded.');
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Could not load Meet space';
      if (msg !== 'NO_WORKSPACE_TOKEN') {
        toast.error(msg);
      }
    } finally {
      setMeetBusy(false);
    }
  }

  function handleRequestUpdateMeetAccess(space: MeetSpace, nextAccess: 'OPEN' | 'TRUSTED' | 'RESTRICTED') {
    setConfirmAction({
      title: isAm ? 'የGoogle Meet ፍቃድ ይቀየር?' : 'Update Google Meet Access Settings?',
      message: isAm
        ? `የ${space.meetingCode || space.name} የመግቢያ ፍቃድ ወደ ${nextAccess} ይቀየራል።`
        : `Change access setting for ${space.meetingCode || space.name} to ${nextAccess}?`,
      confirmLabel: isAm ? 'አዎ፣ ቀይር' : 'Update Setting',
      tone: 'primary',
      run: async () => {
        const updated = await googleApiFetch<MeetSpace>(
          `https://meet.googleapis.com/v2/${space.name}?updateMask=config.accessType`,
          {
            method: 'PATCH',
            body: JSON.stringify({ config: { accessType: nextAccess } }),
          }
        );
        setLiveMeetSpaces((prev) => prev.map((s) => (s.name === space.name ? updated : s)));
        toast.success(isAm ? 'የMeet ፍቃድ ተቀይሯል።' : 'Meet space settings updated.');
      },
    });
  }

  async function handleDeleteSqlMeetSpace(id: number) {
    try {
      const res = await sqlAuthFetch(`/api/workspace/sql/meet-spaces/${id}`, { method: 'DELETE' });
      if (!res.ok) throw new Error('Failed to remove saved Meet space');
      setSavedMeetSpaces((prev) => prev.filter((r) => r.id !== id));
      toast.success(isAm ? 'ተነስቷል።' : 'Removed.');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Delete failed');
    }
  }

  function handleRequestCreateContact(e: React.FormEvent) {
    e.preventDefault();
    const givenName = contactForm.givenName.trim();
    if (!givenName) return;
    setConfirmAction({
      title: isAm ? 'አዲስ Contact ወደ Google ይጨመር?' : 'Add Contact to Google Contacts?',
      message: isAm
        ? `«${givenName} ${contactForm.familyName.trim()}» ወደ Google Contacts ይመዘገባል።`
        : `Create contact "${givenName} ${contactForm.familyName.trim()}" in your Google Contacts?`,
      confirmLabel: isAm ? 'አዎ፣ መዝግብ' : 'Create Contact',
      tone: 'primary',
      run: async () => {
        const created = await googleApiFetch<Record<string, unknown>>(
          'https://people.googleapis.com/v1/people:createContact',
          {
            method: 'POST',
            body: JSON.stringify({
              names: [{ givenName, familyName: contactForm.familyName.trim() || undefined }],
              emailAddresses: contactForm.email.trim() ? [{ value: contactForm.email.trim() }] : undefined,
              phoneNumbers: contactForm.phone.trim() ? [{ value: contactForm.phone.trim() }] : undefined,
            }),
          }
        );
        const parsed = parsePerson(created, 'connections');
        setContacts((prev) => [parsed, ...prev]);
        setContactForm({ givenName: '', familyName: '', email: '', phone: '' });
        setCreateContactModal(false);
        toast.success(isAm ? 'Contact ወደ Google ተጨምሯል።' : 'Contact created in Google Contacts.');
      },
    });
  }

  function handleRequestDeleteGoogleContact(c: GoogleContactItem) {
    setConfirmAction({
      title: isAm ? 'Contact ከGoogle ይጥፋ?' : 'Delete Google Contact?',
      message: isAm
        ? `«${c.displayName}» ከGoogle Contacts እስከመጨረሻው ይጠፋል። ይህን እርምጃ መመለስ አይቻልም።`
        : `Are you sure you want to permanently delete "${c.displayName}" from your Google Contacts?`,
      confirmLabel: isAm ? 'አዎ፣ አጥፋ' : 'Delete Contact',
      tone: 'danger',
      run: async () => {
        await googleApiFetch(
          `https://people.googleapis.com/v1/${c.resourceName}:deleteContact`,
          { method: 'DELETE' }
        );
        setContacts((prev) => prev.filter((item) => item.resourceName !== c.resourceName));
        toast.success(isAm ? 'Contact ጠፍቷል።' : 'Contact deleted.');
      },
    });
  }

  async function handleSaveContactToSql(c: GoogleContactItem) {
    try {
      const res = await sqlAuthFetch('/api/workspace/sql/contacts', {
        method: 'POST',
        body: JSON.stringify({
          resourceName: c.resourceName,
          displayName: c.displayName,
          email: c.email,
          phone: c.phone,
          organization: c.organization,
          notes: c.source,
        }),
      });
      if (!res.ok) throw new Error('Failed to save contact to Cloud SQL');
      await loadSqlSaved();
      toast.success(isAm ? 'Contact በCloud SQL ተቀምጧል!' : 'Contact saved to Cloud SQL!');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Save failed');
    }
  }

  async function handleDeleteSqlContact(id: number) {
    try {
      const res = await sqlAuthFetch(`/api/workspace/sql/contacts/${id}`, { method: 'DELETE' });
      if (!res.ok) throw new Error('Failed to remove saved contact');
      setSavedContacts((prev) => prev.filter((r) => r.id !== id));
      toast.success(isAm ? 'ተነስቷል።' : 'Removed.');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Delete failed');
    }
  }

  function handleCopy(text: string) {
    navigator.clipboard.writeText(text).then(() => {
      setCopiedUri(text);
      window.setTimeout(() => setCopiedUri(null), 1800);
      toast.success(isAm ? 'ተቀድቷል!' : 'Copied!');
    }).catch(() => {});
  }

  const filteredContacts = useMemo(() => {
    const q = contactSearch.trim().toLowerCase();
    return contacts.filter((c) => {
      if (contactFilter !== 'all' && c.source !== contactFilter) return false;
      if (!q) return true;
      return (
        c.displayName.toLowerCase().includes(q) ||
        c.email.toLowerCase().includes(q) ||
        c.phone.toLowerCase().includes(q) ||
        c.organization.toLowerCase().includes(q)
      );
    });
  }, [contacts, contactSearch, contactFilter]);

  const directPortalUrl =
    typeof window !== 'undefined' ? `${window.location.origin}/classroom` : '/classroom';

  return (
    <div className="space-y-6 pb-8">
      <PageHeader
        title={isAm ? 'Google Classroom፣ Meet እና Contacts' : 'Google Classroom, Meet & Contacts'}
        sub={
          meProfile?.email
            ? `${meProfile.name} (${meProfile.email})`
            : isAm
              ? 'Google Classroom እና የቀጥታ ክፍል ሊንኮች ለተማሪዎችና ለኡስታዞች ያለ ሎጊን ክፍት ናቸው።'
              : 'Google Classrooms & live rooms are open directly without login for students and Ustaz.'
        }
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <Button
              variant="outline"
              size="sm"
              onClick={() => handleCopy(directPortalUrl)}
            >
              <Link2 className="size-4" />
              <span>{isAm ? 'ያለ ሎጊን ሊንክ ቅዳ (/classroom)' : 'Copy Open Link'}</span>
            </Button>
            {canPublishAcademy && (
              <Button size="sm" onClick={() => setPublishModalOpen(true)}>
                <Plus className="size-4" />
                <span>{isAm ? 'ክፍት Classroom/Meet ጨምር' : 'Publish Classroom Link'}</span>
              </Button>
            )}
            <Button
              variant="outline"
              size="sm"
              onClick={() => {
                void loadPublicCatalog();
                if (!needsAuth) {
                  void loadCourses();
                  void loadContacts();
                  void loadSqlSaved();
                }
              }}
            >
              <RefreshCw className="size-4" />
              <span>{isAm ? 'አድስ' : 'Refresh'}</span>
            </Button>
            {!needsAuth && (
              <Button
                variant="ghost"
                size="sm"
                onClick={() => void disconnectGoogle()}
              >
                <LogOut className="size-4" />
                <span>{isAm ? 'Google ውጣ' : 'Disconnect Google'}</span>
              </Button>
            )}
          </div>
        }
      />

      {/* Open Zero-Login Google Classrooms & Direct Student/Ustaz Access (Always Visible Without Google Login) */}
      <Card className="space-y-4 border-primary/20 p-4 sm:p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="space-y-0.5">
            <h2 className="flex items-center gap-2 font-display text-lg font-bold text-foreground">
              <GraduationCap className="size-5 text-primary" />
              <span>
                {isAm
                  ? 'ክፍት Google Classrooms (ለተማሪዎች እና ለኡስታዞች ያለ ሎጊን)'
                  : 'Open Google Classrooms (Direct Access Without Login)'}
              </span>
            </h2>
            <p className="text-xs text-muted-foreground">
              {isAm
                ? 'ይህን ሊንክ ለተማሪዎችና ለኡስታዞች ሲልኩላቸው ምንም ሎጊን ሳይጠይቃቸው (ስም ብቻ በመጻፍ) በቀጥታ ይከፍትላቸዋል።'
                : 'Send the open portal link to students or Ustaz so they open Google Classroom & live classes by writing only their name.'}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Link
              to="/classroom"
              className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl bg-primary px-4 text-xs font-semibold text-primary-foreground shadow-soft hover:bg-primary/90"
            >
              <ExternalLink className="size-3.5" />
              <span>{isAm ? 'ክፍት መግቢያ ክፈት (/classroom)' : 'Open Direct Portal'}</span>
            </Link>
            <a
              href="https://classroom.google.com"
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-border bg-card px-4 text-xs font-semibold text-foreground hover:bg-secondary"
            >
              <GraduationCap className="size-4 text-primary" />
              <span>Google Classroom</span>
              <ExternalLink className="size-3.5" />
            </a>
          </div>
        </div>

        {publicCatalogLoading ? (
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {[1, 2, 3].map((i) => (
              <div key={i} className="h-24 animate-pulse rounded-xl bg-secondary/70" />
            ))}
          </div>
        ) : publicCatalog.classrooms.length === 0 && publicCatalog.meetSpaces.length === 0 ? (
          <EmptyState
            message={
              isAm
                ? 'እስካሁን የተለጠፈ Google Classroom ሊንክ የለም። «ክፍት Classroom/Meet ጨምር» በመጫን በቀጥታ ማስገባት ይችላሉ።'
                : 'No open Google Classroom links published yet. Click "Publish Classroom Link" to share directly.'
            }
          />
        ) : (
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {publicCatalog.classrooms.map((c) => (
              <div
                key={`pub-cls-${c.id}`}
                className="flex flex-col justify-between gap-2.5 rounded-xl border border-border bg-secondary/25 p-3.5"
              >
                <div>
                  <p className="font-semibold text-foreground">{c.name}</p>
                  <p className="text-xs text-muted-foreground">
                    {[c.section, c.room, c.ownerName].filter(Boolean).join(' · ') || 'Google Classroom'}
                  </p>
                  {c.enrollmentCode && (
                    <div className="mt-2 flex items-center justify-between gap-2 rounded-lg border border-border bg-card px-2.5 py-1.5 text-xs">
                      <span>
                        {isAm ? 'ኮድ:' : 'Code:'}{' '}
                        <strong className="font-mono text-primary">{c.enrollmentCode}</strong>
                      </span>
                      <button
                        type="button"
                        onClick={() => handleCopy(c.enrollmentCode)}
                        className="font-semibold text-primary hover:underline"
                      >
                        {isAm ? 'ቅዳ' : 'Copy'}
                      </button>
                    </div>
                  )}
                </div>
                {c.alternateLink && (
                  <a
                    href={c.alternateLink}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl bg-primary/10 px-3 text-xs font-semibold text-primary hover:bg-primary/20"
                  >
                    <span>{isAm ? 'Classroom ክፈት' : 'Open Classroom'}</span>
                    <ExternalLink className="size-3.5" />
                  </a>
                )}
              </div>
            ))}
            {publicCatalog.meetSpaces.map((sp) => (
              <div
                key={`pub-meet-${sp.id}`}
                className="flex flex-col justify-between gap-2.5 rounded-xl border border-border bg-emerald-50/40 p-3.5"
              >
                <div>
                  <p className="font-semibold text-foreground">{sp.title || sp.meetingCode || 'Google Meet'}</p>
                  <p className="truncate font-mono text-xs text-muted-foreground">{sp.meetingUri}</p>
                </div>
                {sp.meetingUri && (
                  <a
                    href={sp.meetingUri}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl bg-emerald-600 px-3 text-xs font-semibold text-white hover:bg-emerald-700"
                  >
                    <Video className="size-3.5" />
                    <span>{isAm ? 'Meet ክፈት' : 'Open Meet'}</span>
                    <ExternalLink className="size-3.5" />
                  </a>
                )}
              </div>
            ))}
          </div>
        )}
      </Card>

      {isCheckingAuth ? (
        <div className="flex items-center gap-3 rounded-xl border border-border bg-card p-5">
          <Loader2 className="size-5 animate-spin text-primary" />
          <p className="text-sm text-muted-foreground">
            {isAm ? 'የGoogle መለያ ሁኔታ በመረጋገጥ ላይ…' : 'Checking Google Workspace session…'}
          </p>
        </div>
      ) : needsAuth ? (
        <Card className="overflow-hidden border border-primary/15 p-6 sm:p-7">
          <div className="grid gap-6 md:grid-cols-[1.2fr_1fr] md:items-center">
            <div className="space-y-3">
              <div className="inline-flex items-center gap-2 rounded-lg bg-accent px-3 py-1.5 text-xs font-semibold text-accent-foreground">
                <Database className="size-3.5 text-gold" />
                <span>{isAm ? 'አማራጭ የGoogle መምህር/አድሚን ማመሳሰል' : 'Optional Teacher/Admin Google Sync'}</span>
              </div>
              <h2 className="font-display text-xl font-bold text-foreground">
                {isAm
                  ? 'አዳዲስ Google Classroom እና Meet ለመፍጠር Google ያገናኙ'
                  : 'Connect Google to Create Courses & Manage Contacts'}
              </h2>
              <p className="text-sm leading-relaxed text-muted-foreground">
                {isAm
                  ? 'ከላይ ያሉት የክፍል ሊንኮች ያለ ምንም ሎጊን ይሰራሉ። የራስዎን የGoogle Classroom ክፍሎች በቀጥታ ከGoogle Accountዎ ለመፍጠር ወይም Contacts ለማየት ከፈለጉ ብቻ ከታች ይግቡ።'
                  : 'Students and Ustaz can open the directory above without login. Connect Google below only if you want to create new Google Classroom courses or browse your personal Contacts.'}
              </p>

              {authNotice && (
                <div className="rounded-lg border border-destructive/30 bg-destructive/10 px-3.5 py-2.5 text-xs text-destructive">
                  {authNotice}
                </div>
              )}

              <div className="pt-1">
                <GoogleSignInButton
                  onClick={handleGoogleConnect}
                  disabled={signingIn}
                  label={
                    signingIn
                      ? isAm
                        ? 'በመገናኘት ላይ…'
                        : 'Connecting…'
                      : 'Sign in with Google'
                  }
                />
              </div>
            </div>

            <div className="rounded-2xl border border-border bg-secondary/45 p-5 space-y-3">
              <p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                {isAm ? 'ፈጣን አማራጮች' : 'Quick Links'}
              </p>
              <Link
                to={`/app/${activeRole}/live`}
                className="flex min-h-[44px] items-center justify-between rounded-xl border border-border bg-card px-3.5 text-xs font-semibold text-foreground hover:bg-secondary"
              >
                <span>{isAm ? 'የአፕ ውስጥ ቀጥታ ስክሪን ሸር + እስክሪብቶ ክፍል' : 'In-App Screen Share + Pen Studio'}</span>
                <ExternalLink className="size-3.5" />
              </Link>
              <Link
                to={`/app/${activeRole}/meetings`}
                className="flex min-h-[44px] items-center justify-between rounded-xl border border-border bg-card px-3.5 text-xs font-semibold text-foreground hover:bg-secondary"
              >
                <span>{isAm ? 'የኡስታዝ ሰዓት እና Meeting መርሃ-ግብር' : 'Ustaz & Meeting Schedule'}</span>
                <ExternalLink className="size-3.5" />
              </Link>
            </div>
          </div>
        </Card>
      ) : (
        <>
          {/* Top Hub Tabs (min-h-[44px] touch friendly) */}
      <div className="flex items-center gap-2 overflow-x-auto no-scrollbar pb-1">
        {(
          [
            { id: 'classroom', icon: GraduationCap, label: 'Google Classroom', count: courses.length },
            { id: 'meet', icon: Video, label: 'Google Meet', count: liveMeetSpaces.length + savedMeetSpaces.length },
            { id: 'contacts', icon: Users, label: 'Google Contacts', count: contacts.length },
          ] as const
        ).map((item) => {
          const Icon = item.icon;
          const active = tab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => setTab(item.id)}
              className={cn(
                'inline-flex min-h-[44px] shrink-0 items-center gap-2 rounded-xl border px-4 py-2 text-sm font-semibold transition-colors',
                active
                  ? 'border-primary bg-primary text-primary-foreground shadow-soft'
                  : 'border-border bg-card text-foreground hover:bg-secondary'
              )}
            >
              <Icon className="size-4 shrink-0" />
              <span>{item.label}</span>
              <span
                className={cn(
                  'rounded px-1.5 py-0.5 font-mono text-[11px] tabular-nums',
                  active ? 'bg-white/20 text-white' : 'bg-secondary text-muted-foreground'
                )}
              >
                {item.count}
              </span>
            </button>
          );
        })}
      </div>

      {/* TAB 1: GOOGLE CLASSROOM */}
      {tab === 'classroom' && (
        <div className="grid gap-6 lg:grid-cols-[1.1fr_1.4fr]">
          <div className="space-y-4">
            <Card className="p-4 sm:p-5 space-y-4">
              <div className="flex items-center justify-between gap-2">
                <h2 className="font-display text-lg font-bold text-foreground">
                  {isAm ? 'የGoogle Classroom ክፍሎች' : 'Your Classroom Courses'}
                </h2>
                <Button size="sm" onClick={() => setCreateCourseModal(true)}>
                  <Plus className="size-4" />
                  <span>{isAm ? 'አዲስ ክፍል' : 'New Course'}</span>
                </Button>
              </div>

              {coursesLoading ? (
                <div className="space-y-2.5">
                  {[1, 2, 3].map((n) => (
                    <div key={n} className="h-16 animate-pulse rounded-xl bg-secondary/70" />
                  ))}
                </div>
              ) : courses.length === 0 ? (
                <EmptyState
                  message={
                    isAm
                      ? 'በዚህ Google መለያ የተመዘገበ Google Classroom የለም። አዲስ መፍጠር ይችላሉ።'
                      : 'No Google Classroom courses found on this account yet.'
                  }
                />
              ) : (
                <div className="space-y-2.5">
                  {courses.map((course) => {
                    const isSelected = selectedCourse?.id === course.id;
                    return (
                      <div
                        key={course.id}
                        className={cn(
                          'rounded-xl border p-3.5 transition-colors',
                          isSelected
                            ? 'border-primary bg-primary/5'
                            : 'border-border bg-card hover:bg-secondary/40'
                        )}
                      >
                        <div className="flex items-start justify-between gap-2">
                          <button
                            type="button"
                            onClick={() => setSelectedCourse(course)}
                            className="min-w-0 flex-1 text-left"
                          >
                            <p className="truncate font-semibold text-foreground">{course.name}</p>
                            <p className="truncate text-xs text-muted-foreground">
                              {[course.section, course.room, course.enrollmentCode ? `Code: ${course.enrollmentCode}` : '']
                                .filter(Boolean)
                                .join(' · ') || course.id}
                            </p>
                          </button>
                          <StatusTag
                            status={course.courseState === 'ACTIVE' ? 'active' : 'inactiveLabel'}
                            label={course.courseState || 'ACTIVE'}
                          />
                        </div>
                        <div className="mt-3 flex flex-wrap items-center gap-2">
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={() => void handleSaveCourseToSql(course)}
                          >
                            <Database className="size-3.5" />
                            <span>{isAm ? 'Cloud SQL አስቀምጥ' : 'Save to SQL'}</span>
                          </Button>
                          {course.alternateLink && (
                            <a
                              href={course.alternateLink}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="inline-flex min-h-[34px] items-center gap-1 rounded-lg border border-border px-2.5 text-xs font-medium text-primary hover:bg-secondary"
                            >
                              <span>{isAm ? 'ክፈት' : 'Open'}</span>
                              <ExternalLink className="size-3" />
                            </a>
                          )}
                          <Button
                            size="sm"
                            variant="ghost"
                            onClick={() => handleRequestDeleteCourse(course)}
                          >
                            <Trash2 className="size-3.5 text-destructive" />
                          </Button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </Card>

            {/* Cloud SQL Saved Classrooms */}
            <Card className="p-4 sm:p-5 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <h3 className="flex items-center gap-2 font-semibold text-foreground">
                  <Database className="size-4 text-gold" />
                  <span>{isAm ? 'በCloud SQL የተቀመጡ ክፍሎች' : 'Saved in Cloud SQL'}</span>
                </h3>
                {sqlLoading && <Loader2 className="size-4 animate-spin text-muted-foreground" />}
              </div>
              {savedClassrooms.length === 0 ? (
                <p className="text-xs text-muted-foreground">
                  {isAm
                    ? 'የመረጡትን ክፍል «Cloud SQL አስቀምጥ» በመጫን እዚህ ማስቀመጥ ይችላሉ።'
                    : 'Pin any Google Classroom course above to store it in Cloud SQL.'}
                </p>
              ) : (
                <div className="space-y-2">
                  {savedClassrooms.map((row) => (
                    <div
                      key={row.id}
                      className="flex items-center justify-between gap-2 rounded-lg border border-border bg-secondary/35 px-3 py-2 text-xs"
                    >
                      <div className="min-w-0">
                        <p className="truncate font-semibold text-foreground">{row.name}</p>
                        <p className="truncate text-muted-foreground">
                          {[row.section, row.enrollmentCode ? `Code: ${row.enrollmentCode}` : ''].filter(Boolean).join(' · ') || row.courseId}
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => void handleDeleteSqlClassroom(row.id)}
                        className="rounded p-1.5 text-destructive hover:bg-destructive/10"
                        title="Remove"
                      >
                        <Trash2 className="size-3.5" />
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </Card>
          </div>

          {/* Selected Course Stream, Coursework, Topics & Roster */}
          <Card className="p-4 sm:p-6 space-y-5">
            {!selectedCourse ? (
              <EmptyState
                message={
                  isAm
                    ? 'ዝርዝሩን ለማየት ከግራ በኩል ክፍል ይምረጡ።'
                    : 'Select a course on the left to view announcements, assignments, and students.'
                }
              />
            ) : (
              <>
                <div className="flex flex-wrap items-start justify-between gap-3 border-b border-border pb-4">
                  <div>
                    <h3 className="font-display text-xl font-bold text-foreground">
                      {selectedCourse.name}
                    </h3>
                    <p className="text-xs text-muted-foreground">
                      {[selectedCourse.section, selectedCourse.room, selectedCourse.descriptionHeading]
                        .filter(Boolean)
                        .join(' · ') || `ID: ${selectedCourse.id}`}
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    <Button size="sm" variant="outline" onClick={() => setCourseWorkModal(true)}>
                      <Plus className="size-4" />
                      <span>{isAm ? 'የቤት ስራ ስጥ' : 'Add Assignment'}</span>
                    </Button>
                  </div>
                </div>

                {/* Post Announcement Form (confirmed via ConfirmModal) */}
                <form onSubmit={handleRequestPostAnnouncement} className="space-y-2.5">
                  <Field label={isAm ? 'ለክፍሉ ማስታወቂያ ይጻፉ' : 'Post Announcement to Class'}>
                    <Textarea
                      rows={2}
                      value={announcementText}
                      onChange={(e) => setAnnouncementText(e.target.value)}
                      placeholder={
                        isAm
                          ? 'ለተማሪዎች አዲስ መልዕክት ይጻፉ…'
                          : 'Share a lesson update with your students…'
                      }
                    />
                  </Field>
                  <Button type="submit" size="sm" disabled={!announcementText.trim()}>
                    {isAm ? 'ማስታወቂያ ለጥፍ' : 'Post Announcement'}
                  </Button>
                </form>

                {courseDetailsLoading ? (
                  <div className="flex items-center gap-2 py-6 text-sm text-muted-foreground">
                    <Loader2 className="size-4 animate-spin" />
                    <span>{isAm ? 'የክፍሉ መረጃ እየተጫነ ነው…' : 'Loading course content…'}</span>
                  </div>
                ) : (
                  <div className="space-y-5">
                    {/* Topics */}
                    {topics.length > 0 && (
                      <div className="space-y-2">
                        <p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                          {isAm ? 'ርዕሶች (Topics)' : 'Topics'}
                        </p>
                        <div className="flex flex-wrap gap-2">
                          {topics.map((tp) => (
                            <span
                              key={tp.topicId}
                              className="rounded-lg border border-border bg-secondary px-2.5 py-1 text-xs font-medium text-foreground"
                            >
                              {tp.name}
                            </span>
                          ))}
                        </div>
                      </div>
                    )}

                    {/* Announcements */}
                    <div className="space-y-2">
                      <p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                        {isAm ? `ማስታወቂያዎች (${announcements.length})` : `Announcements (${announcements.length})`}
                      </p>
                      {announcements.length === 0 ? (
                        <p className="text-xs text-muted-foreground">
                          {isAm ? 'ምንም ማስታወቂያ የለም።' : 'No announcements yet.'}
                        </p>
                      ) : (
                        <div className="space-y-2">
                          {announcements.map((a) => (
                            <div
                              key={a.id}
                              className="rounded-lg border border-border bg-background/70 p-3 text-xs leading-relaxed text-foreground"
                            >
                              {a.text || '—'}
                            </div>
                          ))}
                        </div>
                      )}
                    </div>

                    {/* Coursework */}
                    <div className="space-y-2">
                      <p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                        {isAm ? `የቤት ስራዎች (${courseWork.length})` : `Coursework (${courseWork.length})`}
                      </p>
                      {courseWork.length === 0 ? (
                        <p className="text-xs text-muted-foreground">
                          {isAm ? 'ምንም የቤት ስራ የለም።' : 'No assignments posted yet.'}
                        </p>
                      ) : (
                        <div className="space-y-2">
                          {courseWork.map((cw) => (
                            <div
                              key={cw.id}
                              className="flex items-start justify-between gap-2 rounded-lg border border-border bg-background/70 p-3 text-xs"
                            >
                              <div>
                                <p className="font-semibold text-foreground">{cw.title}</p>
                                {cw.description && (
                                  <p className="mt-1 text-muted-foreground">{cw.description}</p>
                                )}
                              </div>
                              {cw.alternateLink && (
                                <a
                                  href={cw.alternateLink}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="shrink-0 text-primary hover:underline"
                                >
                                  <ExternalLink className="size-3.5" />
                                </a>
                              )}
                            </div>
                          ))}
                        </div>
                      )}
                    </div>

                    {/* Enrolled Students Roster */}
                    <div className="space-y-2">
                      <p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                        {isAm ? `የተመዘገቡ ተማሪዎች (${rosterStudents.length})` : `Students (${rosterStudents.length})`}
                      </p>
                      {rosterStudents.length === 0 ? (
                        <p className="text-xs text-muted-foreground">
                          {isAm ? 'ተማሪዎች አልተገኙም።' : 'No students listed or permission restricted.'}
                        </p>
                      ) : (
                        <div className="grid gap-2 sm:grid-cols-2">
                          {rosterStudents.map((st) => (
                            <div
                              key={st.userId}
                              className="rounded-lg border border-border bg-secondary/35 px-3 py-2 text-xs"
                            >
                              <p className="font-semibold text-foreground">
                                {st.profile?.name?.fullName || st.userId}
                              </p>
                              {st.profile?.emailAddress && (
                                <p className="truncate text-muted-foreground">{st.profile.emailAddress}</p>
                              )}
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  </div>
                )}
              </>
            )}
          </Card>
        </div>
      )}

      {/* TAB 2: GOOGLE MEET */}
      {tab === 'meet' && (
        <div className="grid gap-6 lg:grid-cols-[1fr_1.2fr]">
          <Card className="p-4 sm:p-6 space-y-5">
            <div>
              <h2 className="font-display text-lg font-bold text-foreground">
                {isAm ? 'አዲስ Google Meet ክፍል ይፍጠሩ' : 'Create Google Meet Space'}
              </h2>
              <p className="mt-1 text-xs text-muted-foreground">
                {isAm
                  ? 'አዲስ የMeet ሊንክ ይፈጥርና በCloud SQL መዝገብዎ ውስጥ በቀጥታ ያስቀምጣል።'
                  : 'Creates a real Google Meet room via Meet v2 API and persists it to Cloud SQL.'}
              </p>
            </div>

            <form onSubmit={handleCreateMeetSpace} className="space-y-3">
              <Field label={isAm ? 'የክፍሉ ስም / መግለጫ' : 'Room Title / Class Label'}>
                <Input
                  value={meetTitle}
                  onChange={(e) => setMeetTitle(e.target.value)}
                  placeholder={isAm ? 'ምሳሌ፦ የጠዋት ተጅዊድ ክፍል' : 'e.g., Morning Tajwid Halaqah'}
                />
              </Field>
              <Field label={isAm ? 'የመግቢያ ፍቃድ (Access Type)' : 'Meeting Access Setting'}>
                <Select
                  value={meetAccessType}
                  onChange={(e) => setMeetAccessType(e.target.value as 'OPEN' | 'TRUSTED' | 'RESTRICTED')}
                >
                  <option value="OPEN">{isAm ? 'OPEN (ሊንኩ ያለው ሁሉ ይገባል)' : 'OPEN (Anyone with link)'}</option>
                  <option value="TRUSTED">{isAm ? 'TRUSTED (የታመኑ ተጋባዦች)' : 'TRUSTED (Organization / Invited)'}</option>
                  <option value="RESTRICTED">{isAm ? 'RESTRICTED (የተጋበዙ ብቻ)' : 'RESTRICTED (Invited guests only)'}</option>
                </Select>
              </Field>
              <Button type="submit" disabled={meetBusy} className="w-full sm:w-auto">
                {meetBusy ? <Loader2 className="size-4 animate-spin" /> : <Video className="size-4" />}
                <span>{isAm ? 'አዲስ Google Meet ፍጠር' : 'Create Meet Room'}</span>
              </Button>
            </form>

            <div className="border-t border-border pt-4">
              <form onSubmit={handleLookupMeetSpace} className="space-y-2.5">
                <Field label={isAm ? 'ያለን Meet ኮድ ወይም Space ይፈልጉ' : 'Inspect Existing Meet Code or Space'}>
                  <div className="flex gap-2">
                    <Input
                      value={meetLookupInput}
                      onChange={(e) => setMeetLookupInput(e.target.value)}
                      placeholder="abc-defg-hij or spaces/..."
                    />
                    <Button type="submit" variant="outline" disabled={meetBusy || !meetLookupInput.trim()}>
                      <Search className="size-4" />
                    </Button>
                  </div>
                </Field>
              </form>
            </div>
          </Card>

          <div className="space-y-4">
            {liveMeetSpaces.length > 0 && (
              <Card className="p-4 sm:p-5 space-y-3">
                <h3 className="font-semibold text-foreground">
                  {isAm ? 'አሁን የተፈጠሩ የMeet ክፍሎች' : 'Active Session Meet Spaces'}
                </h3>
                <div className="space-y-3">
                  {liveMeetSpaces.map((sp) => (
                    <div
                      key={sp.name}
                      className="rounded-xl border border-border bg-secondary/35 p-3.5 space-y-2.5"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div>
                          <p className="font-mono text-sm font-semibold text-foreground">
                            {sp.meetingCode || sp.name}
                          </p>
                          <p className="truncate text-xs text-muted-foreground">{sp.meetingUri}</p>
                        </div>
                        <StatusTag
                          status="case_in_progress"
                          label={sp.config?.accessType || 'TRUSTED'}
                        />
                      </div>
                      <div className="flex flex-wrap items-center gap-2">
                        {sp.meetingUri && (
                          <a
                            href={sp.meetingUri}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg bg-primary px-3 text-xs font-semibold text-primary-foreground hover:bg-primary/90"
                          >
                            <Video className="size-3.5" />
                            <span>{isAm ? 'Meet ግባ' : 'Join Meet'}</span>
                            <ExternalLink className="size-3" />
                          </a>
                        )}
                        {sp.meetingUri && (
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={() => handleCopy(sp.meetingUri!)}
                          >
                            {copiedUri === sp.meetingUri ? <Check className="size-3.5" /> : <Copy className="size-3.5" />}
                            <span>{isAm ? 'ሊንክ ቅዳ' : 'Copy Link'}</span>
                          </Button>
                        )}
                        <Button
                          size="sm"
                          variant="ghost"
                          onClick={() =>
                            handleRequestUpdateMeetAccess(
                              sp,
                              sp.config?.accessType === 'OPEN' ? 'TRUSTED' : 'OPEN'
                            )
                          }
                        >
                          <Settings2 className="size-3.5" />
                          <span>
                            {sp.config?.accessType === 'OPEN' ? 'Set TRUSTED' : 'Set OPEN'}
                          </span>
                        </Button>
                      </div>
                    </div>
                  ))}
                </div>
              </Card>
            )}

            <Card className="p-4 sm:p-5 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <h3 className="flex items-center gap-2 font-semibold text-foreground">
                  <Database className="size-4 text-gold" />
                  <span>{isAm ? 'በCloud SQL የተቀመጡ Google Meet ሊንኮች' : 'Saved Meet Spaces (Cloud SQL)'}</span>
                </h3>
                <Link
                  to={`/app/${activeRole}/meetings`}
                  className="text-xs font-semibold text-primary hover:underline"
                >
                  {isAm ? 'የኡስታዝ ሰዓት ክፍል →' : 'Ustaz Schedule →'}
                </Link>
              </div>
              {savedMeetSpaces.length === 0 ? (
                <EmptyState
                  message={
                    isAm
                      ? 'እስካሁን የተፈጠረ Meet ክፍል የለም። በግራ በኩል «አዲስ Google Meet ፍጠር» ይጫኑ።'
                      : 'No saved Google Meet spaces yet. Create one on the left.'
                  }
                />
              ) : (
                <div className="space-y-2.5">
                  {savedMeetSpaces.map((sp) => (
                    <div
                      key={sp.id}
                      className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border bg-card p-3 text-xs"
                    >
                      <div className="min-w-0 flex-1">
                        <p className="truncate font-semibold text-foreground">{sp.title}</p>
                        <p className="truncate font-mono text-muted-foreground">{sp.meetingUri}</p>
                      </div>
                      <div className="flex items-center gap-1.5">
                        <a
                          href={sp.meetingUri}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex min-h-[34px] items-center gap-1 rounded-lg bg-primary/10 px-2.5 font-semibold text-primary hover:bg-primary/20"
                        >
                          <span>{isAm ? 'ክፈት' : 'Open'}</span>
                          <ExternalLink className="size-3" />
                        </a>
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() => handleCopy(sp.meetingUri)}
                        >
                          <Copy className="size-3.5" />
                        </Button>
                        <Button
                          size="sm"
                          variant="ghost"
                          onClick={() => void handleDeleteSqlMeetSpace(sp.id)}
                        >
                          <Trash2 className="size-3.5 text-destructive" />
                        </Button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </Card>
          </div>
        </div>
      )}

      {/* TAB 3: GOOGLE CONTACTS & DIRECTORY */}
      {tab === 'contacts' && (
        <div className="grid gap-6 lg:grid-cols-[1.4fr_1fr]">
          <Card className="p-4 sm:p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="font-display text-lg font-bold text-foreground">
                {isAm ? 'Google Contacts እና Directory' : 'Google Contacts & Directory'}
              </h2>
              <Button size="sm" onClick={() => setCreateContactModal(true)}>
                <UserPlus className="size-4" />
                <span>{isAm ? 'አዲስ Contact' : 'Add Contact'}</span>
              </Button>
            </div>

            <div className="flex flex-col gap-2 sm:flex-row">
              <div className="relative flex-1">
                <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
                <Input
                  value={contactSearch}
                  onChange={(e) => setContactSearch(e.target.value)}
                  className="pl-9"
                  placeholder={isAm ? 'በስም፣ ስልክ ወይም ኢሜይል ይፈልጉ…' : 'Search name, phone, or email…'}
                />
              </div>
              <Select
                value={contactFilter}
                onChange={(e) =>
                  setContactFilter(e.target.value as 'all' | 'connections' | 'other' | 'directory')
                }
                className="sm:w-44"
              >
                <option value="all">{isAm ? 'ሁሉም' : 'All Sources'}</option>
                <option value="connections">{isAm ? 'ዋና Contacts' : 'My Contacts'}</option>
                <option value="other">{isAm ? 'Other Contacts' : 'Other Contacts'}</option>
                <option value="directory">{isAm ? 'Directory' : 'Org Directory'}</option>
              </Select>
            </div>

            {contactsLoading ? (
              <div className="space-y-2.5">
                {[1, 2, 3, 4].map((n) => (
                  <div key={n} className="h-14 animate-pulse rounded-xl bg-secondary/70" />
                ))}
              </div>
            ) : filteredContacts.length === 0 ? (
              <EmptyState
                message={
                  isAm
                    ? 'ምንም Contact አልተገኘም።'
                    : 'No matching Google Contacts found.'
                }
              />
            ) : (
              <div className="max-h-[520px] space-y-2.5 overflow-y-auto pr-1">
                {filteredContacts.map((c) => (
                  <div
                    key={`${c.source}:${c.resourceName}`}
                    className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border bg-card p-3"
                  >
                    <div className="flex min-w-0 flex-1 items-center gap-3">
                      {c.photoUrl ? (
                        <img
                          src={c.photoUrl}
                          alt={c.displayName}
                          referrerPolicy="no-referrer"
                          className="size-10 shrink-0 rounded-full object-cover"
                        />
                      ) : (
                        <div className="flex size-10 shrink-0 items-center justify-center rounded-full bg-primary/10 font-semibold text-primary">
                          {c.displayName.slice(0, 1).toUpperCase()}
                        </div>
                      )}
                      <div className="min-w-0">
                        <p className="truncate font-semibold text-foreground">{c.displayName}</p>
                        <p className="truncate text-xs text-muted-foreground">
                          {[c.phone, c.email, c.organization].filter(Boolean).join(' · ') || c.resourceName}
                        </p>
                      </div>
                    </div>
                    <div className="flex items-center gap-1.5">
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => void handleSaveContactToSql(c)}
                      >
                        <Database className="size-3.5" />
                        <span>{isAm ? 'አስቀምጥ' : 'Save'}</span>
                      </Button>
                      {c.source === 'connections' && (
                        <Button
                          size="sm"
                          variant="ghost"
                          onClick={() => handleRequestDeleteGoogleContact(c)}
                        >
                          <Trash2 className="size-3.5 text-destructive" />
                        </Button>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </Card>

          <Card className="p-4 sm:p-5 space-y-3">
            <h3 className="flex items-center gap-2 font-semibold text-foreground">
              <Database className="size-4 text-gold" />
              <span>{isAm ? 'በCloud SQL የተቀመጡ Contacts' : 'Saved Contacts (Cloud SQL)'}</span>
            </h3>
            {savedContacts.length === 0 ? (
              <EmptyState
                message={
                  isAm
                    ? 'አስፈላጊ ተማሪዎችንና ኡስታዞችን «አስቀምጥ» በመጫን እዚህ ማስቀመጥ ይችላሉ።'
                    : 'Save important contacts from the left to keep them in Cloud SQL.'
                }
              />
            ) : (
              <div className="space-y-2.5">
                {savedContacts.map((sc) => (
                  <div
                    key={sc.id}
                    className="flex items-center justify-between gap-2 rounded-xl border border-border bg-secondary/35 p-3 text-xs"
                  >
                    <div className="min-w-0">
                      <p className="truncate font-semibold text-foreground">{sc.displayName}</p>
                      <p className="truncate text-muted-foreground">
                        {[sc.phone, sc.email].filter(Boolean).join(' · ') || sc.resourceName}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => void handleDeleteSqlContact(sc.id)}
                      className="rounded p-1.5 text-destructive hover:bg-destructive/10"
                      title="Remove"
                    >
                      <Trash2 className="size-3.5" />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </Card>
        </div>
      )}
        </>
      )}

      {/* Modal: Publish Open Academy Google Classroom / Meet Link (No Google Login Required) */}
      <Modal
        open={publishModalOpen}
        onClose={() => setPublishModalOpen(false)}
        title={isAm ? 'ክፍት Google Classroom / Meet ሊንክ ጨምር' : 'Publish Open Classroom / Meet Link'}
      >
        <form onSubmit={handlePublishAcademyClassroom} className="space-y-3">
          <Field label={isAm ? 'የክፍሉ ስም' : 'Class Name'}>
            <Input
              required
              value={publishForm.name}
              onChange={(e) => setPublishForm((f) => ({ ...f, name: e.target.value }))}
              placeholder={isAm ? 'ምሳሌ፦ ሂፍዝ እና ተጅዊድ ደረጃ 1' : 'e.g., Hifz & Tajwid Level 1'}
            />
          </Field>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label={isAm ? 'ክፍል / ኡስታዝ (አማራጭ)' : 'Section / Ustaz (optional)'}>
              <Input
                value={publishForm.section}
                onChange={(e) => setPublishForm((f) => ({ ...f, section: e.target.value }))}
                placeholder={isAm ? 'ምሳሌ፦ ኡስታዝ ሙሐመድ' : 'e.g., Ustaz Mohammed'}
              />
            </Field>
            <Field label={isAm ? 'የመቀላቀያ ኮድ (አማራጭ)' : 'Class Code (optional)'}>
              <Input
                value={publishForm.enrollmentCode}
                onChange={(e) => setPublishForm((f) => ({ ...f, enrollmentCode: e.target.value }))}
                placeholder="abc123d"
              />
            </Field>
          </div>
          <Field label={isAm ? 'Google Classroom ሊንክ (https://classroom.google.com/...)' : 'Google Classroom URL'}>
            <Input
              type="url"
              value={publishForm.alternateLink}
              onChange={(e) => setPublishForm((f) => ({ ...f, alternateLink: e.target.value }))}
              placeholder="https://classroom.google.com/c/..."
            />
          </Field>
          <Field label={isAm ? 'Google Meet ሊንክ (አማራጭ)' : 'Google Meet URL (optional)'}>
            <Input
              type="url"
              value={publishForm.meetUri}
              onChange={(e) => setPublishForm((f) => ({ ...f, meetUri: e.target.value }))}
              placeholder="https://meet.google.com/..."
            />
          </Field>
          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="outline" onClick={() => setPublishModalOpen(false)}>
              {isAm ? 'ሰርዝ' : 'Cancel'}
            </Button>
            <Button type="submit" disabled={publishBusy}>
              {publishBusy ? <Loader2 className="size-4 animate-spin" /> : null}
              <span>{isAm ? 'ለሁሉም ክፍት አድርግ' : 'Publish Open Link'}</span>
            </Button>
          </div>
        </form>
      </Modal>

      {/* Modal: Create Classroom Course */}
      <Modal
        open={createCourseModal}
        onClose={() => setCreateCourseModal(false)}
        title={isAm ? 'አዲስ Google Classroom ፍጠር' : 'Create Google Classroom Course'}
      >
        <form onSubmit={handleRequestCreateCourse} className="space-y-3">
          <Field label={isAm ? 'የክፍሉ ስም' : 'Course Name'}>
            <Input
              required
              value={courseForm.name}
              onChange={(e) => setCourseForm((f) => ({ ...f, name: e.target.value }))}
              placeholder={isAm ? 'ምሳሌ፦ የቁርዓን ተጅዊድ ደረጃ 1' : 'e.g., Tajwid Level 1'}
            />
          </Field>
          <Field label={isAm ? 'ክፍል / Section (አማራጭ)' : 'Section (optional)'}>
            <Input
              value={courseForm.section}
              onChange={(e) => setCourseForm((f) => ({ ...f, section: e.target.value }))}
            />
          </Field>
          <Field label={isAm ? 'ክፍል ቁጥር / Room (አማራጭ)' : 'Room (optional)'}>
            <Input
              value={courseForm.room}
              onChange={(e) => setCourseForm((f) => ({ ...f, room: e.target.value }))}
            />
          </Field>
          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="outline" onClick={() => setCreateCourseModal(false)}>
              {isAm ? 'ሰርዝ' : 'Cancel'}
            </Button>
            <Button type="submit">{isAm ? 'ቀጥል' : 'Continue'}</Button>
          </div>
        </form>
      </Modal>

      {/* Modal: Create Assignment */}
      <Modal
        open={courseWorkModal}
        onClose={() => setCourseWorkModal(false)}
        title={isAm ? 'አዲስ የቤት ስራ (Assignment)' : 'Create Assignment'}
      >
        <form onSubmit={handleRequestCreateCourseWork} className="space-y-3">
          <Field label={isAm ? 'ርዕስ' : 'Title'}>
            <Input
              required
              value={courseWorkForm.title}
              onChange={(e) => setCourseWorkForm((f) => ({ ...f, title: e.target.value }))}
              placeholder={isAm ? 'ምሳሌ፦ ሱረቱል ሙልክ ንባብ ልምምድ' : 'e.g., Surah Al-Mulk Recitation'}
            />
          </Field>
          <Field label={isAm ? 'መግለጫ' : 'Description'}>
            <Textarea
              rows={3}
              value={courseWorkForm.description}
              onChange={(e) => setCourseWorkForm((f) => ({ ...f, description: e.target.value }))}
            />
          </Field>
          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="outline" onClick={() => setCourseWorkModal(false)}>
              {isAm ? 'ሰርዝ' : 'Cancel'}
            </Button>
            <Button type="submit">{isAm ? 'ቀጥል' : 'Continue'}</Button>
          </div>
        </form>
      </Modal>

      {/* Modal: Create Google Contact */}
      <Modal
        open={createContactModal}
        onClose={() => setCreateContactModal(false)}
        title={isAm ? 'አዲስ Google Contact መዝግብ' : 'Add New Google Contact'}
      >
        <form onSubmit={handleRequestCreateContact} className="space-y-3">
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label={isAm ? 'የመጀመሪያ ስም' : 'First Name'}>
              <Input
                required
                value={contactForm.givenName}
                onChange={(e) => setContactForm((f) => ({ ...f, givenName: e.target.value }))}
              />
            </Field>
            <Field label={isAm ? 'የአባት ስም' : 'Last Name'}>
              <Input
                value={contactForm.familyName}
                onChange={(e) => setContactForm((f) => ({ ...f, familyName: e.target.value }))}
              />
            </Field>
          </div>
          <Field label={isAm ? 'ስልክ ቁጥር' : 'Phone Number'}>
            <Input
              value={contactForm.phone}
              onChange={(e) => setContactForm((f) => ({ ...f, phone: e.target.value }))}
              placeholder="+251..."
            />
          </Field>
          <Field label={isAm ? 'ኢሜይል' : 'Email'}>
            <Input
              type="email"
              value={contactForm.email}
              onChange={(e) => setContactForm((f) => ({ ...f, email: e.target.value }))}
            />
          </Field>
          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="outline" onClick={() => setCreateContactModal(false)}>
              {isAm ? 'ሰርዝ' : 'Cancel'}
            </Button>
            <Button type="submit">{isAm ? 'ቀጥል' : 'Continue'}</Button>
          </div>
        </form>
      </Modal>

      {/* Explicit Confirmation Dialog for EVERY Workspace API Mutation/Deletion */}
      <Modal
        open={Boolean(confirmAction)}
        onClose={() => {
          if (!confirmBusy) setConfirmAction(null);
        }}
        title={confirmAction?.title || ''}
        maxWidth="max-w-md"
      >
        <div className="space-y-4">
          <p className="whitespace-pre-line text-sm leading-relaxed text-muted-foreground">
            {confirmAction?.message}
          </p>
          <div className="flex justify-end gap-2 pt-1">
            <Button
              type="button"
              variant="outline"
              disabled={confirmBusy}
              onClick={() => setConfirmAction(null)}
            >
              {isAm ? 'ሰርዝ' : 'Cancel'}
            </Button>
            <Button
              type="button"
              variant={confirmAction?.tone === 'danger' ? 'danger' : 'primary'}
              disabled={confirmBusy}
              onClick={() => void runConfirmedAction()}
            >
              {confirmBusy ? <Loader2 className="size-4 animate-spin" /> : null}
              <span>{confirmAction?.confirmLabel || (isAm ? 'አረጋግጥ' : 'Confirm')}</span>
            </Button>
          </div>
        </div>
      </Modal>
    </div>
  );
}
