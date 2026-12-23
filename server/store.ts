import fs from 'node:fs';
import { randomUUID } from 'node:crypto';
import os from 'node:os';
import path from 'node:path';
import { EXCLUSIVE_ADMIN_EMAIL, isExclusiveAdminEmail } from './adminConfig.ts';
import { isAdminOrOwnerRole } from '../src/shared/roles.ts';
import type { QuizQuestion } from '../src/data/safinatQuestions.ts';
import type {
  AccountRecord,
  ActivityLog,
  AdhkarReminderConfig,
  AiFollowupReview,
  AiStudentCheck,
  BlogPost,
  CaseNote,
  CenterComment,
  CenterMediaItem,
  CenterProfile,
  Course,
  DarsLog,
  E2eeEncryptedBackup,
  E2eePublicKeyRecord,
  Exam,
  ExamResult,
  FinanceTransaction,
  LearnerStudyEvent,
  LeaveReason,
  LeaveRequest,
  LiveStreamConfig,
  NotificationItem,
  PayrollAdjustment,
  PayrollRun,
  PayrollSettings,
  PublicUser,
  QuranBookmark,
  QuranStudentSchedule,
  Role,
  SalaryRecord,
  StaffAttendanceRecord,
  StaffMessage,
  Student,
  StudentTuitionPayment,
  StudentTuitionProof,
  StudentCase,
  StudentGroup,
  StudentLoginLinkRecord,
  StudentMeetingAssignment,
  StudentSrsProgress,
  StudyContentReviewItem,
  StudyExamAttempt,
  StudyExamPayment,
  StudyExamSettings,
  StudyReviewNoteItem,
  Submission,
  SupportCallRecord,
  UstazSlot,
} from '../src/shared/types.ts';

export interface DatabaseState {
  accounts: AccountRecord[];
  sessions: Record<string, { userId: string; role?: Role; createdAt: string }>;
  courses: Course[];
  groups: StudentGroup[];
  leaveReasons: LeaveReason[];
  students: Student[];
  leaveRequests: LeaveRequest[];
  studentCases: StudentCase[];
  caseNotes: CaseNote[];
  submissions: Submission[];
  activityLogs: ActivityLog[];
  salaries: SalaryRecord[];
  financeTransactions: FinanceTransaction[];
  studentTuitionPayments: StudentTuitionPayment[];
  studentTuitionProofs: StudentTuitionProof[];
  payrollAdjustments: PayrollAdjustment[];
  payrollSettings: PayrollSettings;
  payrollRuns: PayrollRun[];
  exams: Exam[];
  examResults: ExamResult[];
  notifications: NotificationItem[];
  aiStudentChecks: AiStudentCheck[];
  aiFollowupReviews: AiFollowupReview[];
  studyProgressByUser: Record<string, StudentSrsProgress>;
  studyQuestions: QuizQuestion[];
  studyContentReviews: Record<string, StudyContentReviewItem>;
  studyReviewNotes: StudyReviewNoteItem[];
  studyExamSettings: StudyExamSettings;
  studyExamPayments: StudyExamPayment[];
  studyExamAttempts: StudyExamAttempt[];
  studyEvents: LearnerStudyEvent[];
  ustazSlots: UstazSlot[];
  studentMeetingAssignments: StudentMeetingAssignment[];
  staffAttendance: StaffAttendanceRecord[];
  staffMessages: StaffMessage[];
  darsLogs: DarsLog[];
  liveStream: LiveStreamConfig;
  e2eeKeys: Record<string, E2eePublicKeyRecord>;
  e2eeBackups: Record<string, E2eeEncryptedBackup>;
  studentLoginLinks: StudentLoginLinkRecord[];
  centerProfile: CenterProfile;
  blogPosts: BlogPost[];
  centerMedia: CenterMediaItem[];
  centerComments: CenterComment[];
  adminFooterLocked?: boolean;
  adminSecurity?: {
    recoveryKeyHash?: string | null;
    updatedAt?: string | null;
    transferCodeHash?: string | null;
    transferCodeExpiresAt?: string | null;
    transferCodeRole?: Role | null;
    transferCodeAttempts?: number;
  };
  quranBookmarks: Record<string, QuranBookmark>;
  quranStudySchedules: QuranStudentSchedule[];
  adhkarReminders: AdhkarReminderConfig[];
  pushConfig?: {
    vapidPublicKey: string;
    vapidPrivateKey: string;
    subject: string;
  } | null;
  pushSubscriptions?: PushSubscriptionRecord[];
  supportCalls?: SupportCallRecord[];
}

export interface PushSubscriptionRecord {
  id: string;
  endpoint: string;
  keys: {
    p256dh: string;
    auth: string;
  };
  user_id?: string | null;
  role?: Role | null;
  lang?: 'am' | 'ar' | 'en';
  created_at: string;
  updated_at: string;
  last_sent_at?: string | null;
}

// Set DATA_DIR to a persistent mounted directory on hosts that support durable volumes.
// Without it, the app keeps the existing project-local data directory behavior.
const RAW_CONFIGURED_DATA_DIR = (process.env.DATA_DIR ?? '').trim();
const DEFAULT_LOCAL_DATA_DIR = fs.existsSync(path.resolve(process.cwd(), 'data'))
  ? path.resolve(process.cwd(), 'data')
  : path.resolve(import.meta.dirname, '..', 'data');

function isUsableConfiguredDataDir(raw: string): boolean {
  if (!raw) return false;
  try {
    return fs.statSync(path.resolve(raw)).isDirectory();
  } catch {
    return false;
  }
}

function isMalformedDataDirValue(raw: string): boolean {
  return /[*?%#^@!()[\]{}<>|"`]/.test(raw);
}

const USE_CONFIGURED_DATA_DIR = Boolean(
  RAW_CONFIGURED_DATA_DIR &&
    (isUsableConfiguredDataDir(RAW_CONFIGURED_DATA_DIR) ||
      (process.env.NODE_ENV === 'production' &&
        !isMalformedDataDirValue(RAW_CONFIGURED_DATA_DIR) &&
        path.isAbsolute(RAW_CONFIGURED_DATA_DIR)))
);

if (RAW_CONFIGURED_DATA_DIR && !USE_CONFIGURED_DATA_DIR) {
  console.warn(
    `[store] Ignoring invalid or unavailable DATA_DIR setting; using local data directory at ${DEFAULT_LOCAL_DATA_DIR}. Please remove or fix DATA_DIR in your environment settings.`
  );
}

const CONFIGURED_DATA_DIR = USE_CONFIGURED_DATA_DIR ? RAW_CONFIGURED_DATA_DIR : '';
const ROOT_DATA_DIR = CONFIGURED_DATA_DIR ? path.resolve(CONFIGURED_DATA_DIR) : DEFAULT_LOCAL_DATA_DIR;
const DATA_DIR = ROOT_DATA_DIR;
const DB_FILE = path.join(DATA_DIR, 'db.json');
const FALLBACK_DATA_DIR = path.join(os.tmpdir(), 'alfewz-data');
const FALLBACK_DB_FILE = path.join(FALLBACK_DATA_DIR, 'db.json');
let activeDbFile = DB_FILE;

function currentMonth(): string {
  return new Date().toISOString().slice(0, 7);
}

function prevMonth(): string {
  const d = new Date();
  d.setUTCMonth(d.getUTCMonth() - 1);
  return d.toISOString().slice(0, 7);
}

function daysAgo(n: number): string {
  const d = new Date(Date.now() - n * 86400000);
  return d.toISOString();
}

function createSeedState(): DatabaseState {
  const thisMo = currentMonth();
  const lastMo = prevMonth();

  const accounts: AccountRecord[] = process.env.NODE_ENV === 'production' ? [] : [
    {
      id: 'u-admin',
      email: EXCLUSIVE_ADMIN_EMAIL,
      password: 'Demo1234!',
      full_name: 'Al-Falah Admin',
      phone: '+251 911 200 101',
      is_active: true,
      roles: ['owner', 'admin'],
      created_at: daysAgo(90),
    },
    {
      id: 'u-finance',
      email: 'finance@alhudagateway.et',
      password: 'Demo1234!',
      full_name: 'Dawit Bekele',
      phone: '+251 911 200 103',
      is_active: true,
      roles: ['finance'],
      created_at: daysAgo(85),
    },
    {
      id: 'u-sup-1',
      email: 'supervisor@alhudagateway.et',
      password: 'Demo1234!',
      full_name: 'Yusuf Ibrahim',
      phone: '+251 911 200 104',
      is_active: true,
      roles: ['supervisor'],
      created_at: daysAgo(80),
    },
    {
      id: 'u-sup-2',
      email: 'supervisor2@alhudagateway.et',
      password: 'Demo1234!',
      full_name: 'Meriem Kedir',
      phone: '+251 911 200 105',
      is_active: true,
      roles: ['supervisor'],
      created_at: daysAgo(78),
    },
    {
      id: 'u-operator',
      email: 'operator@alhudagateway.et',
      password: 'Demo1234!',
      full_name: 'Bilal Ahmed',
      phone: '+251 911 200 106',
      is_active: true,
      roles: ['operator'],
      created_at: daysAgo(75),
    },
    {
      id: 'u-media',
      email: 'media@alhudagateway.et',
      password: 'Demo1234!',
      full_name: 'Selamawit Girma',
      phone: '+251 911 200 107',
      is_active: true,
      roles: ['media_officer'],
      created_at: daysAgo(72),
    },
    {
      id: 'u-qa',
      email: 'qa@alhudagateway.et',
      password: 'Demo1234!',
      full_name: 'Fetiya Hassan',
      phone: '+251 911 200 108',
      is_active: true,
      roles: ['qa'],
      created_at: daysAgo(70),
    },
    {
      id: 'u-ustaz-1',
      email: 'ustaz@alhudagateway.et',
      password: 'Demo1234!',
      full_name: 'Ustaz Fuad Seid',
      phone: '+251 911 200 109',
      is_active: true,
      roles: ['ustaz'],
      created_at: daysAgo(68),
    },
    {
      id: 'u-ustaz-2',
      email: 'ustaz2@alhudagateway.et',
      password: 'Demo1234!',
      full_name: 'Ustaza Sumeya Nasir',
      phone: '+251 911 200 110',
      is_active: true,
      roles: ['ustaz'],
      created_at: daysAgo(65),
    },
    {
      id: 'u-student-1',
      email: 'student@alhudagateway.et',
      password: 'Demo1234!',
      full_name: 'Abdurahman Jemal',
      phone: '+251 912 340 001',
      is_active: true,
      roles: ['student'],
      student_id: 'st-1',
      created_at: daysAgo(45),
    },
  ];

  const courses: Course[] = [
    {
      id: 'c-1',
      title: 'Tajwid Foundations',
      level: 'Beginner',
      description: 'Makharij, Sifat, and practical recitation fluency.',
      monthly_fee_etb: 1200,
      is_active: true,
      created_at: daysAgo(80),
    },
    {
      id: 'c-2',
      title: 'Arabic Grammar (Nahw & Sarf)',
      level: 'Intermediate',
      description: 'Core sentence structure, verb conjugation, and reading.',
      monthly_fee_etb: 1500,
      is_active: true,
      created_at: daysAgo(75),
    },
    {
      id: 'c-3',
      title: 'Juz Amma Memorization',
      level: 'Track A',
      description: 'Daily guided Hifz and revision checkpoints.',
      monthly_fee_etb: 1500,
      is_active: true,
      created_at: daysAgo(60),
    },
    {
      id: 'c-4',
      title: 'Fiqh & Akhlaq Essentials',
      level: 'Foundation',
      description: 'Everyday worship rulings and character ethics.',
      monthly_fee_etb: 1000,
      is_active: false,
      created_at: daysAgo(50),
    },
  ];

  const groups: StudentGroup[] = [
    {
      id: 'g-1',
      name: 'Group A — Morning Fajr',
      supervisor_id: 'u-sup-1',
      ustaz_id: 'u-ustaz-1',
      created_at: daysAgo(70),
    },
    {
      id: 'g-2',
      name: 'Group B — Evening Track',
      supervisor_id: 'u-sup-1',
      ustaz_id: 'u-ustaz-2',
      created_at: daysAgo(65),
    },
    {
      id: 'g-3',
      name: 'Group C — Weekend Intensive',
      supervisor_id: 'u-sup-2',
      ustaz_id: 'u-ustaz-1',
      created_at: daysAgo(55),
    },
  ];

  const leaveReasons: LeaveReason[] = [
    { id: 'lr-1', name_en: 'Schedule conflict', name_am: 'የጊዜ አለመመቻቸት', counts_penalty: false },
    { id: 'lr-2', name_en: 'Weak follow-up', name_am: 'ደካማ ክትትል', counts_penalty: true },
    { id: 'lr-3', name_en: 'Financial difficulty', name_am: 'የፋይናንስ ችግር', counts_penalty: false },
    { id: 'lr-4', name_en: 'Unresponsive after warning', name_am: 'ከማስጠንቀቂያ በኋላ ምላሽ አለመስጠት', counts_penalty: true },
  ];

  const students: Student[] = [
    {
      id: 'st-1',
      full_name: 'Abdurahman Jemal',
      phone: '+251 912 340 001',
      group_id: 'g-1',
      ustaz_id: 'u-ustaz-1',
      course_id: 'c-1',
      status: 'approved',
      referrer_id: 'u-operator',
      registered_by: 'u-admin',
      source: 'Telegram',
      start_date: daysAgo(44).slice(0, 10),
      paid_months: 3,
      remaining_lessons: 'Juz 28–30, Tajwid Mad Rules',
      preferred_start_time: '06:00',
      preferred_end_time: '07:00',
      preferred_time_note: 'Daily after Fajr',
      approved_at: daysAgo(44),
      user_id: 'u-student-1',
      created_at: daysAgo(45),
    },
    {
      id: 'st-2',
      full_name: 'Amina Siraj',
      phone: '+251 912 340 002',
      group_id: 'g-1',
      ustaz_id: 'u-ustaz-1',
      course_id: 'c-1',
      status: 'approved',
      referrer_id: 'u-media',
      registered_by: 'u-admin',
      source: 'TikTok',
      start_date: daysAgo(20).slice(0, 10),
      paid_months: 2,
      remaining_lessons: 'Safinat Chapter 3–10',
      preferred_start_time: '08:00',
      preferred_end_time: '09:00',
      preferred_time_note: 'Mon–Fri morning',
      approved_at: daysAgo(20),
      created_at: daysAgo(22),
    },
    {
      id: 'st-3',
      full_name: 'Kamil Tadesse',
      phone: '+251 912 340 003',
      group_id: 'g-2',
      ustaz_id: 'u-ustaz-2',
      course_id: 'c-2',
      status: 'approved',
      referrer_id: 'u-operator',
      registered_by: 'u-finance',
      source: 'Referral',
      start_date: daysAgo(12).slice(0, 10),
      paid_months: 6,
      remaining_lessons: 'Qaida Nooraniya Lesson 9–17',
      preferred_start_time: '19:00',
      preferred_end_time: '20:00',
      preferred_time_note: 'Evening after Maghrib',
      approved_at: daysAgo(12),
      created_at: daysAgo(14),
    },
    {
      id: 'st-4',
      full_name: 'Hayat Usman',
      phone: '+251 912 340 004',
      group_id: 'g-2',
      ustaz_id: null,
      course_id: 'c-3',
      status: 'pending',
      referrer_id: 'u-operator',
      registered_by: 'u-operator',
      source: 'Phone inquiry',
      start_date: daysAgo(2).slice(0, 10),
      paid_months: 1,
      remaining_lessons: 'Beginner Juz Amma + Wudu',
      preferred_start_time: '16:00',
      preferred_end_time: '17:00',
      preferred_time_note: 'Afternoon Tue/Thu/Sat',
      created_at: daysAgo(2),
    },
    {
      id: 'st-5',
      full_name: 'Redwan Negash',
      phone: '+251 912 340 005',
      group_id: 'g-1',
      ustaz_id: null,
      course_id: 'c-1',
      status: 'left',
      referrer_id: 'u-operator',
      registered_by: 'u-admin',
      source: 'Telegram',
      start_date: daysAgo(35).slice(0, 10),
      paid_months: 1,
      remaining_lessons: 'Juz 30',
      leave_reason_id: 'lr-2',
      leave_note: 'Missed 4 consecutive check-ins without call back.',
      left_at: daysAgo(6),
      approved_at: daysAgo(35),
      created_at: daysAgo(37),
    },
    {
      id: 'st-6',
      full_name: 'Nadia Yasin',
      phone: '+251 912 340 006',
      group_id: 'g-3',
      ustaz_id: 'u-ustaz-1',
      course_id: 'c-2',
      status: 'approved',
      referrer_id: 'u-media',
      registered_by: 'u-admin',
      source: 'Facebook',
      start_date: daysAgo(8).slice(0, 10),
      paid_months: 4,
      remaining_lessons: 'Hifz Surah Al-Mulk to An-Nas',
      preferred_start_time: '10:00',
      preferred_end_time: '11:00',
      preferred_time_note: 'Weekend intensive',
      approved_at: daysAgo(8),
      created_at: daysAgo(9),
    },
  ];

  const leaveRequests: LeaveRequest[] = [
    {
      id: 'lreq-1',
      student_id: 'st-2',
      requested_by: 'u-sup-1',
      from_date: daysAgo(-1).slice(0, 10),
      to_date: daysAgo(-5).slice(0, 10),
      reason: 'Family travel to Hawassa for 4 days; will resume Monday.',
      status: 'pending',
      created_at: daysAgo(1),
    },
    {
      id: 'lreq-2',
      student_id: 'st-1',
      requested_by: 'u-sup-1',
      from_date: daysAgo(14).slice(0, 10),
      to_date: daysAgo(12).slice(0, 10),
      reason: 'University midterm exams.',
      status: 'approved',
      decided_by: 'u-admin',
      decided_at: daysAgo(13),
      created_at: daysAgo(15),
    },
  ];

  const studentCases: StudentCase[] = [
    {
      id: 'case-1',
      student_id: 'st-5',
      student_name: 'Redwan Negash',
      group_id: 'g-1',
      category: 'dropout',
      details: 'Stopped joining morning recitation sessions last week after evening shift change.',
      outcome: 'case_open',
      priority: 'urgent',
      next_action: 'Call student between 4-6 PM to offer transfer to Group B evening track.',
      created_by: 'u-sup-1',
      created_at: daysAgo(5),
      updated_at: daysAgo(2),
    },
    {
      id: 'case-2',
      student_id: 'st-3',
      student_name: 'Kamil Tadesse',
      group_id: 'g-2',
      category: 'needs_help',
      details: 'Struggling with Arabic verb conjugation homework; requested extra practice sheets.',
      outcome: 'case_in_progress',
      priority: 'medium',
      next_action: 'Coordinate 15-min review with Ustaza Sumeya before next session.',
      created_by: 'u-sup-1',
      created_at: daysAgo(4),
      updated_at: daysAgo(1),
    },
  ];

  const caseNotes: CaseNote[] = [
    {
      id: 'cn-1',
      case_id: 'case-1',
      author_id: 'u-sup-1',
      contact_method: 'call',
      note: 'Called twice; phone rang without answer. Sent follow-up SMS.',
      created_at: daysAgo(3),
    },
    {
      id: 'cn-2',
      case_id: 'case-2',
      author_id: 'u-sup-1',
      contact_method: 'message',
      note: 'Shared Tajwid & Sarf audio drills via Telegram.',
      created_at: daysAgo(1),
    },
  ];

  const activityLogs: ActivityLog[] = [
    {
      id: 'act-1',
      user_id: 'u-operator',
      date: daysAgo(1).slice(0, 10),
      activity_name: 'Outbound follow-up calls',
      quantity: 28,
      description: 'Called pending leads from Telegram campaign and confirmed 4 registrations.',
      created_at: daysAgo(1),
    },
    {
      id: 'act-2',
      user_id: 'u-operator',
      date: daysAgo(0).slice(0, 10),
      activity_name: 'Onboarding orientation messages',
      quantity: 12,
      description: 'Sent group links and class timetable to newly approved students.',
      created_at: daysAgo(0),
    },
    {
      id: 'act-3',
      user_id: 'u-media',
      date: daysAgo(2).slice(0, 10),
      activity_name: 'Short-form Amharic video reels',
      quantity: 3,
      description: 'Published 3 Tajwid enrollment clips across TikTok and Telegram channel.',
      created_at: daysAgo(2),
    },
  ];

  const submissions: Submission[] = [
    {
      id: 'sub-1',
      author_id: 'u-sup-1',
      author_role: 'supervisor',
      submitted_to_role: 'admin',
      type: 'report',
      title: 'Weekly Group A & B Retention Report',
      period: 'week',
      date_from: daysAgo(7).slice(0, 10),
      date_to: daysAgo(0).slice(0, 10),
      content: 'Attendance averaged 89% across Morning and Evening groups. Two students requested schedule adjustments and one needs extra Sarf support.',
      status: 'submitted',
      version: 1,
      versions: [
        {
          version: 1,
          title: 'Weekly Group A & B Retention Report',
          period: 'week',
          date_from: daysAgo(7).slice(0, 10),
          date_to: daysAgo(0).slice(0, 10),
          content: 'Attendance averaged 89% across Morning and Evening groups. Two students requested schedule adjustments and one needs extra Sarf support.',
          saved_at: daysAgo(1),
        },
      ],
      history: [
        {
          id: 'sh-1',
          actor_id: 'u-sup-1',
          action: 'submitted',
          version: 1,
          created_at: daysAgo(1),
        },
      ],
      created_at: daysAgo(1),
      updated_at: daysAgo(1),
    },
    {
      id: 'sub-2',
      author_id: 'u-admin',
      author_role: 'admin',
      submitted_to_role: 'owner',
      type: 'plan',
      title: 'Monthly Enrollment & Quality Plan',
      period: 'month',
      date_from: `${thisMo}-01`,
      date_to: `${thisMo}-28`,
      content: 'Target 35 new student enrollments across Tajwid and Juz Amma tracks, launch midterm Google Form assessments, and complete monthly payroll by the 28th.',
      status: 'submitted',
      version: 1,
      versions: [
        {
          version: 1,
          title: 'Monthly Enrollment & Quality Plan',
          period: 'month',
          date_from: `${thisMo}-01`,
          date_to: `${thisMo}-28`,
          content: 'Target 35 new student enrollments across Tajwid and Juz Amma tracks, launch midterm Google Form assessments, and complete monthly payroll by the 28th.',
          saved_at: daysAgo(3),
        },
      ],
      history: [
        {
          id: 'sh-2',
          actor_id: 'u-admin',
          action: 'submitted',
          version: 1,
          created_at: daysAgo(3),
        },
      ],
      created_at: daysAgo(3),
      updated_at: daysAgo(3),
    },
    {
      id: 'sub-3',
      author_id: 'u-operator',
      author_role: 'operator',
      submitted_to_role: 'admin',
      type: 'report',
      title: 'Lead Conversion Summary',
      period: 'week',
      date_from: daysAgo(7).slice(0, 10),
      date_to: daysAgo(0).slice(0, 10),
      content: 'Completed 28 outbound calls; 4 leads converted to pending registrations.',
      status: 'accepted',
      version: 1,
      reviewer_comment: 'Clear breakdown. Keep prioritizing warm Telegram leads.',
      reviewed_by: 'u-admin',
      reviewed_at: daysAgo(2),
      versions: [
        {
          version: 1,
          title: 'Lead Conversion Summary',
          period: 'week',
          date_from: daysAgo(7).slice(0, 10),
          date_to: daysAgo(0).slice(0, 10),
          content: 'Completed 28 outbound calls; 4 leads converted to pending registrations.',
          saved_at: daysAgo(3),
        },
      ],
      history: [
        { id: 'sh-3', actor_id: 'u-operator', action: 'submitted', version: 1, created_at: daysAgo(3) },
        {
          id: 'sh-4',
          actor_id: 'u-admin',
          action: 'accepted',
          version: 1,
          comment: 'Clear breakdown. Keep prioritizing warm Telegram leads.',
          created_at: daysAgo(2),
        },
      ],
      created_at: daysAgo(3),
      updated_at: daysAgo(2),
    },
  ];

  const salaries: SalaryRecord[] = [
    { id: 'sal-1', user_id: 'u-admin', monthly_salary: 14500, effective_from: `${lastMo}-01`, set_by: 'u-owner', created_at: daysAgo(45) },
    { id: 'sal-2', user_id: 'u-finance', monthly_salary: 13000, effective_from: `${lastMo}-01`, set_by: 'u-owner', created_at: daysAgo(45) },
    { id: 'sal-3', user_id: 'u-sup-1', monthly_salary: 10500, effective_from: `${lastMo}-01`, set_by: 'u-owner', created_at: daysAgo(45) },
    { id: 'sal-4', user_id: 'u-sup-2', monthly_salary: 10500, effective_from: `${lastMo}-01`, set_by: 'u-owner', created_at: daysAgo(45) },
    { id: 'sal-5', user_id: 'u-operator', monthly_salary: 8500, effective_from: `${lastMo}-01`, set_by: 'u-owner', created_at: daysAgo(45) },
    { id: 'sal-6', user_id: 'u-media', monthly_salary: 9500, effective_from: `${lastMo}-01`, set_by: 'u-owner', created_at: daysAgo(45) },
    { id: 'sal-7', user_id: 'u-qa', monthly_salary: 11000, effective_from: `${lastMo}-01`, set_by: 'u-owner', created_at: daysAgo(45) },
    { id: 'sal-8', user_id: 'u-ustaz-1', monthly_salary: 12000, effective_from: `${lastMo}-01`, set_by: 'u-owner', created_at: daysAgo(45) },
    { id: 'sal-9', user_id: 'u-ustaz-2', monthly_salary: 11500, effective_from: `${lastMo}-01`, set_by: 'u-owner', created_at: daysAgo(45) },
  ];

  const payrollAdjustments: PayrollAdjustment[] = [
    {
      id: 'adj-1',
      user_id: 'u-operator',
      month: thisMo,
      type: 'bonus',
      source: 'referral',
      amount: 150,
      reason: 'Approved student referral: Kamil Tadesse',
      student_id: 'st-3',
      waived: false,
      created_by: 'u-finance',
      created_at: daysAgo(12),
    },
    {
      id: 'adj-2',
      user_id: 'u-media',
      month: thisMo,
      type: 'bonus',
      source: 'referral',
      amount: 150,
      reason: 'Approved student referral: Nadia Yasin',
      student_id: 'st-6',
      waived: false,
      created_by: 'u-admin',
      created_at: daysAgo(8),
    },
    {
      id: 'adj-3',
      user_id: 'u-sup-1',
      month: thisMo,
      type: 'deduction',
      source: 'penalty',
      amount: 200,
      reason: 'Student left (Weak follow-up): Redwan Negash',
      student_id: 'st-5',
      waived: false,
      created_by: 'u-admin',
      created_at: daysAgo(6),
    },
  ];

  const payrollSettings: PayrollSettings = {
    referral_default: 150,
    referral_by_role: {
      operator: 200,
      media_officer: 150,
    },
    supervisor_penalty: 200,
  };

  const payrollRuns: PayrollRun[] = [
    {
      id: 'pr-prev',
      month: lastMo,
      status: 'paid',
      prepared_by: 'u-finance',
      prepared_at: daysAgo(31),
      approved_by: 'u-owner',
      approved_at: daysAgo(30),
      paid_by: 'u-finance',
      paid_at: daysAgo(29),
      lines: [
        { user_id: 'u-admin', base: 14500, bonuses: 0, deductions: 0, net: 14500, paid: true, paid_at: daysAgo(29) },
        { user_id: 'u-finance', base: 13000, bonuses: 0, deductions: 0, net: 13000, paid: true, paid_at: daysAgo(29) },
        { user_id: 'u-sup-1', base: 10500, bonuses: 500, deductions: 0, net: 11000, paid: true, paid_at: daysAgo(29) },
        { user_id: 'u-sup-2', base: 10500, bonuses: 0, deductions: 0, net: 10500, paid: true, paid_at: daysAgo(29) },
        { user_id: 'u-operator', base: 8500, bonuses: 400, deductions: 0, net: 8900, paid: true, paid_at: daysAgo(29) },
        { user_id: 'u-media', base: 9500, bonuses: 300, deductions: 0, net: 9800, paid: true, paid_at: daysAgo(29) },
        { user_id: 'u-qa', base: 11000, bonuses: 0, deductions: 0, net: 11000, paid: true, paid_at: daysAgo(29) },
      ],
    },
  ];

  const exams: Exam[] = [
    {
      id: 'ex-1',
      title: 'Tajwid Module 1 Assessment',
      course_id: 'c-1',
      total_points: 100,
      pass_mark: 60,
      instructions: 'Complete all Makharij multiple-choice and audio recitation questions within 30 minutes.',
      form_link: 'https://docs.google.com/forms/d/e/1FAIpQLSf_Tajwid_Module1_Demo/viewform',
      assigned_group_ids: ['g-1'],
      assigned_course_ids: ['c-1'],
      created_by: 'u-qa',
      created_at: daysAgo(10),
    },
    {
      id: 'ex-2',
      title: 'Arabic Grammar Midterm',
      course_id: 'c-2',
      total_points: 50,
      pass_mark: 30,
      instructions: 'Identify nominal vs verbal sentences and conjugate the listed trilateral roots.',
      form_link: 'https://docs.google.com/forms/d/e/1FAIpQLSf_Arabic_Midterm_Demo/viewform',
      assigned_group_ids: ['g-2', 'g-3'],
      assigned_course_ids: ['c-2'],
      created_by: 'u-qa',
      created_at: daysAgo(5),
    },
  ];

  const examResults: ExamResult[] = [
    {
      id: 'er-1',
      exam_id: 'ex-1',
      student_id: 'st-1',
      score: 88,
      recorded_by: 'u-qa',
      updated_at: daysAgo(4),
    },
    {
      id: 'er-2',
      exam_id: 'ex-1',
      student_id: 'st-2',
      score: 74,
      recorded_by: 'u-qa',
      updated_at: daysAgo(4),
    },
    {
      id: 'er-3',
      exam_id: 'ex-2',
      student_id: 'st-3',
      score: 41,
      recorded_by: 'u-qa',
      updated_at: daysAgo(2),
    },
  ];

  const notifications: NotificationItem[] = [
    {
      id: 'not-1',
      user_id: null,
      target_role: 'admin',
      title_en: 'New weekly report submitted by Yusuf Ibrahim',
      title_am: 'በዩሱፍ ኢብራሂም አዲስ ሳምንታዊ ሪፖርት ቀርቧል',
      link: '/submissions/sub-1',
      is_read: false,
      created_at: daysAgo(1),
    },
    {
      id: 'not-2',
      user_id: null,
      target_role: 'owner',
      title_en: 'Monthly plan submitted by Hanna Tesfaye',
      title_am: 'በሃና ተስፋዬ ወርሃዊ እቅድ ቀርቧል',
      link: '/submissions/sub-2',
      is_read: false,
      created_at: daysAgo(3),
    },
    {
      id: 'not-3',
      user_id: 'u-student-1',
      target_role: 'student',
      title_en: 'Tajwid Module 1 Assessment result posted: 88/100',
      title_am: 'የተጅዊድ ሞጁል 1 ፈተና ውጤት ተለጥፏል፦ 88/100',
      link: '/my-exams',
      is_read: false,
      created_at: daysAgo(4),
    },
    {
      id: 'not-4',
      user_id: null,
      target_role: 'finance',
      title_en: 'Pending student registration: Hayat Usman',
      title_am: 'ማጽደቅ የሚጠብቅ የተማሪ ምዝገባ፦ ሀያት ኡስማን',
      link: '/students',
      is_read: false,
      created_at: daysAgo(2),
    },
  ];

  const aiStudentChecks: AiStudentCheck[] = [
    {
      id: 'aic-1',
      user_id: 'u-sup-1',
      input: 'Redwan missed 4 morning sessions due to work shift changes. Amina improved her Tajwid fluency score from 62% to 74%.',
      result: {
        summary: 'One student (Redwan) shows immediate retention risk due to shift conflicts; Amina is progressing well.',
        atRisk: [
          {
            name: 'Redwan',
            risk: 'high',
            reason: 'Missed 4 consecutive morning sessions following a work schedule change.',
          },
        ],
        tips: [
          'Contact Redwan to offer Group B evening session transfer before full dropout.',
          'Acknowledge Amina’s 12% score gain during weekly check-in.',
        ],
      },
      created_at: daysAgo(6),
    },
  ];

  const aiFollowupReviews: AiFollowupReview[] = [];

  const nowTs = Date.now();
  const todayStr = new Date().toISOString().slice(0, 10);

  const studyProgressByUser: Record<string, StudentSrsProgress> = {
    'u-student-1': {
      user_id: 'u-student-1',
      cards: {
        q1: { ease: 2.65, interval: 24, reps: 4, due: nowTs + 15 * 86400000, lastRated: nowTs - 86400000 },
        q2: { ease: 2.5, interval: 10, reps: 3, due: nowTs + 5 * 86400000, lastRated: nowTs - 2 * 86400000 },
        q3: { ease: 2.5, interval: 21, reps: 4, due: nowTs + 12 * 86400000, lastRated: nowTs - 86400000 },
        q7: { ease: 2.3, interval: 1, reps: 1, due: nowTs - 3600000, lastRated: nowTs - 2 * 86400000 },
        q11: { ease: 2.5, interval: 3, reps: 2, due: nowTs - 7200000, lastRated: nowTs - 4 * 86400000 },
      },
      results: [
        { qId: 'q1', correct: true, ts: nowTs - 86400000 },
        { qId: 'q2', correct: true, ts: nowTs - 86400000 },
        { qId: 'q3', correct: true, ts: nowTs - 86400000 },
        { qId: 'q7', correct: false, ts: nowTs - 2 * 86400000 },
        { qId: 'q11', correct: true, ts: nowTs - 3 * 86400000 },
      ],
      streak: 4,
      lastStudyDay: todayStr,
      read: ['arkan-islam', 'arkan-iman', 'mukallaf', 'wudu-fard'],
      bookPage: 15,
      audioPos: { 'sefina-part-01': 115 },
      updated_at: new Date().toISOString(),
    },
  };

  const studyContentReviews: Record<string, StudyContentReviewItem> = {
    'sec:arkan-islam': {
      id: 'sec:arkan-islam',
      status: 'approved',
      edited_data: null,
      updated_by: 'u-qa',
      updated_at: daysAgo(5),
    },
    'q:q1': {
      id: 'q:q1',
      status: 'approved',
      edited_data: null,
      updated_by: 'u-qa',
      updated_at: daysAgo(5),
    },
  };

  const studyReviewNotes: StudyReviewNoteItem[] = [
    {
      id: 'srn-1',
      item_id: 'sec:arkan-islam',
      author_id: 'u-qa',
      author_name: 'Fetiya Hassan',
      body: 'Arabic Matn diacritics and Amharic translation verified with Ustaz Ahmed Umer lesson recording.',
      created_at: daysAgo(5),
    },
  ];

  const studyExamSettings: StudyExamSettings = {
    price: 200,
    payment_instructions:
      'Telebirr: 0971307180 (Al-Falah Center) / CBE: 1000-4528-91021 — ክፍያ ከፈጸሙ በኋላ የደረሰኝ ቁጥር (Transaction ID) እዚህ ያስገቡ።',
    updated_by: 'u-finance',
    updated_at: daysAgo(15),
  };

  const studyExamPayments: StudyExamPayment[] = [
    {
      id: 'spay-1',
      user_id: 'u-student-1',
      full_name: 'Abdurahman Jemal',
      phone: '+251 912 340 001',
      transaction_ref: 'TLB-884120',
      amount: 200,
      status: 'approved',
      reviewer_note: 'Verified via Telebirr statement',
      reviewed_by: 'u-finance',
      reviewed_at: daysAgo(7),
      created_at: daysAgo(8),
    },
    {
      id: 'spay-2',
      user_id: 'st-2',
      full_name: 'Amina Siraj',
      phone: '+251 912 340 002',
      transaction_ref: 'CBE-331904',
      amount: 200,
      status: 'pending',
      reviewer_note: null,
      reviewed_by: null,
      reviewed_at: null,
      created_at: daysAgo(1),
    },
  ];

  const studyExamAttempts: StudyExamAttempt[] = [
    {
      id: 'satt-1',
      user_id: 'u-student-1',
      full_name: 'Abdurahman Jemal',
      phone: '+251 912 340 001',
      feedback: 'የሰፊነቱ አነ-ነጃ ኪታብ ትምህርት በድምፅና በአነባበብ በጣም ግልጽ ነበር።',
      total_questions: 100,
      correct_count: 89,
      score_pct: 89,
      is_full: true,
      responses: [],
      certificate_issued_at: daysAgo(3),
      created_at: daysAgo(3),
    },
  ];

  const studyEvents: LearnerStudyEvent[] = [
    {
      id: 'sev-1',
      user_id: 'u-student-1',
      full_name: 'Abdurahman Jemal',
      event_type: 'section_read',
      target: 'wudu-fard',
      meta: { chapter: 'wudu' },
      created_at: daysAgo(1),
    },
    {
      id: 'sev-2',
      user_id: 'u-student-1',
      full_name: 'Abdurahman Jemal',
      event_type: 'audio_play',
      target: 'sefina-part-01',
      meta: { positionSec: 115 },
      created_at: daysAgo(1),
    },
    {
      id: 'sev-3',
      user_id: 'u-student-1',
      full_name: 'Abdurahman Jemal',
      event_type: 'exam_submit',
      target: 'satt-1',
      meta: { scorePct: 89, isFull: true },
      created_at: daysAgo(3),
    },
  ];

  const ustazSlots: UstazSlot[] = [
    {
      id: 'slot-1',
      ustaz_id: 'u-ustaz-1',
      label: 'Morning Fajr Tajwid & Safina',
      start_time: '06:30',
      end_time: '07:15',
      days: ['daily'],
      meeting_link: 'https://meet.google.com/alhuda-ustaz-fuad-am',
      max_students: 6,
      is_active: true,
      created_at: daysAgo(30),
    },
    {
      id: 'slot-2',
      ustaz_id: 'u-ustaz-2',
      label: 'Mid-Morning Fiqh & Qiraat',
      start_time: '09:30',
      end_time: '10:15',
      days: ['daily'],
      meeting_link: 'https://meet.google.com/alhuda-ustaza-sumeya-am',
      max_students: 6,
      is_active: true,
      created_at: daysAgo(28),
    },
    {
      id: 'slot-3',
      ustaz_id: 'u-ustaz-1',
      label: 'Midday Direct Halaqah',
      start_time: '11:00',
      end_time: '12:00',
      days: ['daily'],
      meeting_link: 'https://meet.google.com/alhuda-ustaz-fuad-noon',
      max_students: 6,
      is_active: true,
      created_at: daysAgo(25),
    },
    {
      id: 'slot-4',
      ustaz_id: 'u-ustaz-2',
      label: 'Afternoon Quran & Safina Review',
      start_time: '14:30',
      end_time: '15:15',
      days: ['daily'],
      meeting_link: 'https://meet.google.com/alhuda-ustaza-sumeya-pm',
      max_students: 6,
      is_active: true,
      created_at: daysAgo(20),
    },
    {
      id: 'slot-5',
      ustaz_id: 'u-ustaz-1',
      label: 'Evening Hifz & Tafsir Circle',
      start_time: '19:00',
      end_time: '19:45',
      days: ['daily'],
      meeting_link: 'https://meet.google.com/alhuda-ustaz-fuad-eve',
      max_students: 6,
      is_active: true,
      created_at: daysAgo(15),
    },
    {
      id: 'slot-6',
      ustaz_id: 'u-ustaz-2',
      label: 'Night Live Recitation Check',
      start_time: '21:00',
      end_time: '21:45',
      days: ['daily'],
      meeting_link: 'https://meet.google.com/alhuda-ustaza-sumeya-night',
      max_students: 6,
      is_active: true,
      created_at: daysAgo(12),
    },
  ];

  const studentMeetingAssignments: StudentMeetingAssignment[] = [];

  const today = new Date().toISOString().slice(0, 10);
  const staffAttendance: StaffAttendanceRecord[] = [
    {
      id: 'att-1',
      user_id: 'u-operator',
      user_name: 'Bilal Ahmed',
      role: 'operator',
      date: today,
      status: 'present',
      check_in_time: '08:02',
      check_out_time: null,
      note: 'Morning registration shift',
      marked_by: 'u-operator',
      created_at: daysAgo(0),
      updated_at: daysAgo(0),
    },
    {
      id: 'att-2',
      user_id: 'u-media',
      user_name: 'Selamawit Girma',
      role: 'media_officer',
      date: today,
      status: 'remote',
      check_in_time: '08:15',
      check_out_time: null,
      note: 'Editing Telegram & audio lessons remotely',
      marked_by: 'u-media',
      created_at: daysAgo(0),
      updated_at: daysAgo(0),
    },
    {
      id: 'att-3',
      user_id: 'u-sup-1',
      user_name: 'Yusuf Ibrahim',
      role: 'supervisor',
      date: today,
      status: 'present',
      check_in_time: '07:55',
      check_out_time: null,
      note: 'Group A & B follow-ups',
      marked_by: 'u-sup-1',
      created_at: daysAgo(0),
      updated_at: daysAgo(0),
    },
    {
      id: 'att-4',
      user_id: 'u-ustaz-1',
      user_name: 'Ustaz Fuad Seid',
      role: 'ustaz',
      date: today,
      status: 'present',
      check_in_time: '06:25',
      check_out_time: null,
      note: 'Fajr & Midday live sessions',
      marked_by: 'u-ustaz-1',
      created_at: daysAgo(0),
      updated_at: daysAgo(0),
    },
    {
      id: 'att-5',
      user_id: 'u-qa',
      user_name: 'Fetiya Hassan',
      role: 'qa',
      date: today,
      status: 'late',
      check_in_time: '08:40',
      check_out_time: null,
      note: 'Safinat quiz quality check',
      marked_by: 'u-qa',
      created_at: daysAgo(0),
      updated_at: daysAgo(0),
    },
  ];

  const staffMessages: StaffMessage[] = [
    {
      id: 'smsg-1',
      sender_id: 'u-operator',
      sender_name: 'Bilal Ahmed',
      sender_role: 'operator',
      target_role: 'admin',
      subject: 'New student wave ready for group placement',
      body: '6 newly registered students completed registration calls this morning and need group assignment.',
      is_read: false,
      created_at: daysAgo(0),
    },
    {
      id: 'smsg-2',
      sender_id: 'u-sup-1',
      sender_name: 'Yusuf Ibrahim',
      sender_role: 'supervisor',
      target_role: 'admin',
      subject: 'Weekly student follow-up report submitted',
      body: 'Please review the weekly attendance and follow-up report sent to Admin.',
      is_read: false,
      created_at: daysAgo(1),
    },
  ];

  const yesterday = daysAgo(1).slice(0, 10);
  const darsLogs: DarsLog[] = [
    {
      id: 'dars-1',
      student_id: 'st-1',
      ustaz_id: 'u-ustaz-1',
      date: today,
      subject: 'quran',
      start_point: 'Surah Al-Mulk 1',
      end_point: 'Surah Al-Mulk 15',
      evaluation: 'excellent',
      attendance_status: 'present',
      is_makeup: false,
      makeup_for_date: null,
      note: 'Fluent Makharij and Madd Rules',
      created_at: daysAgo(0),
      updated_at: daysAgo(0),
    },
    {
      id: 'dars-2',
      student_id: 'st-2',
      ustaz_id: 'u-ustaz-1',
      date: today,
      subject: 'kitab',
      start_point: 'Safinat Ch. 4',
      end_point: 'Safinat Ch. 5',
      evaluation: 'very_good',
      attendance_status: 'present',
      is_makeup: false,
      makeup_for_date: null,
      note: 'Reviewed pillars of Salah cleanly',
      created_at: daysAgo(0),
      updated_at: daysAgo(0),
    },
    {
      id: 'dars-3',
      student_id: 'st-3',
      ustaz_id: 'u-ustaz-2',
      date: today,
      subject: 'qaida',
      start_point: 'Lesson 9',
      end_point: 'Lesson 10',
      evaluation: 'good',
      attendance_status: 'makeup',
      is_makeup: true,
      makeup_for_date: yesterday,
      note: 'Completed yesterday makeup session',
      created_at: daysAgo(0),
      updated_at: daysAgo(0),
    },
    {
      id: 'dars-4',
      student_id: 'st-6',
      ustaz_id: 'u-ustaz-1',
      date: yesterday,
      subject: 'quran',
      start_point: 'Surah An-Naba 1',
      end_point: 'Surah An-Naba 20',
      evaluation: 'needs_practice',
      attendance_status: 'absent',
      is_makeup: false,
      makeup_for_date: null,
      note: 'Needs extra Tajwid practice',
      created_at: daysAgo(1),
      updated_at: daysAgo(1),
    },
  ];

  return {
    accounts,
    sessions: {},
    courses,
    groups,
    leaveReasons,
    students,
    leaveRequests,
    studentCases,
    caseNotes,
    submissions,
    activityLogs,
    salaries,
    financeTransactions: [],
    studentTuitionPayments: [],
    studentTuitionProofs: [],
    payrollAdjustments,
    payrollSettings,
    payrollRuns,
    exams,
    examResults,
    notifications,
    aiStudentChecks,
    aiFollowupReviews,
    studyProgressByUser,
    studyQuestions: [],
    studyContentReviews,
    studyReviewNotes,
    studyExamSettings,
    studyExamPayments,
    studyExamAttempts,
    studyEvents,
    ustazSlots,
    studentMeetingAssignments,
    staffAttendance,
    staffMessages,
    darsLogs,
    liveStream: {
      title_en: 'Al-Falah Direct Live Broadcast',
      title_am: 'የአል-ፈላህ ቀጥታ ስርጭት ክፍል',
      url: 'https://streamyard.com/6nb4y3w24j',
      embed_url: '',
      is_live: false,
      updated_by: 'u-admin',
      updated_at: daysAgo(0),
    },
    e2eeKeys: {},
    e2eeBackups: {},
    studentLoginLinks: [],
    centerProfile: {
      name_en: 'Al-Falah Center',
      name_am: 'አል-ፈላህ የቁርዓን እና የኢስላማዊ እውቀት ማዕከል',
      tagline_en: 'Center for Quran & Islamic Knowledge',
      tagline_am: 'የቁርዓን እና የኢስላማዊ እውቀት ማዕከል',
      about_en:
        'Al-Falah Center serves dedicated learners across Ethiopia and the diaspora with daily live Ustaz instruction, structured Tajwid & Fiqh cohorts, weekly supervisor follow-up, and direct platform study tools.',
      about_am:
        'አል-ፈላህ ማዕከል በኢትዮጵያና በውጭ አገር ለሚገኙ ተማሪዎች በቀጥታ የኡስታዝ ክትትል፣ በተደራጀ የተጅዊድ እና የፊቅህ ስርዓተ-ትምህርት እንዲሁም በሳምንታዊ የተቆጣጣሪ ድጋፍ ጥራት ያለው የዲን ትምህርት ይሰጣል።',
      phone: '0971307180',
      whatsapp: '0971307180',
      imo: '0971307180',
      email: 'info@alfalahcenter.et',
      address_en: 'Addis Ababa, Ethiopia · Online Worldwide',
      address_am: 'አዲስ አበባ፣ ኢትዮጵያ · በኦንላይን በዓለም ዙሪያ',
      website_url: 'https://t.me/alfelahacadamy',
      portal_base_url: '',
      telegram_url: 'https://t.me/alfelahacadamy',
      tiktok_url: 'https://www.tiktok.com/@alfelahacadamy',
      youtube_url: '',
      updated_at: daysAgo(0),
    },
    blogPosts: [
      {
        id: 'blog-1',
        slug: 'structured-tajwid-journey',
        title_en: 'How Daily 25-Minute Ustaz Sessions Build Lasting Quran Fluency',
        title_am: 'በየቀኑ የ25 ደቂቃ የኡስታዝ ክትትል ዘላቂ የቁርዓን ንባብ ጥራትን እንዴት ይገነባል?',
        excerpt_en:
          'Consistency beats marathon cramming. Inside our morning and evening cohort structure pairing live Ustaz slots with weekly supervisor check-ins.',
        excerpt_am:
          'ቀጣይነት ከአንድ ቀን ረዥም ንባብ ይበልጣል። የጠዋት እና የማታ ክፍለ-ጊዜያችን ከኡስታዝ እና ከተቆጣጣሪ ድጋፍ ጋር እንዴት እንደሚሰራ ይመልከቱ።',
        body_en:
          'Learning Makharij and Sifat accurately requires immediate oral feedback from a qualified teacher. At Al-Falah Center, every approved student receives a dedicated time window matched to their schedule.\n\nEach session focuses on concise revision of yesterday’s portion, targeted correction on the new lesson, and clear homework logged by your supervisor so parents and adult learners never lose momentum.',
        body_am:
          'መኻሪጅ እና ሲፋትን በትክክል ለመማር ብቁ ከሆነ ኡስታዝ ቀጥተኛ እርማት ማግኘት ወሳኝ ነው። በአል-ፈላህ ማዕከል እያንዳንዱ የጸደቀ ተማሪ ከሚመቸው ሰዓት ጋር የተገናኘ የኡስታዝ ክፍለ ጊዜ ይመደብለታል።\n\nበእያንዳንዱ ክፍለ ጊዜ የትላንቱን ክለሳ፣ የአዲሱን ትምህርት ትክክለኛ ንባብ እና የነገውን የቤት ስራ በተደራጀ መልኩ ይከታተላሉ።',
        category: 'Academics',
        cover_image_url: '',
        preset_image: 'hero_classroom',
        author_name: 'Sheikh Abdulkerim Mohammed',
        status: 'published',
        published_at: daysAgo(4),
        created_at: daysAgo(4),
        updated_at: daysAgo(4),
      },
      {
        id: 'blog-2',
        slug: 'direct-live-classes-on-web',
        title_en: 'Joining Al-Falah Live Gatherings Straight From Our Website',
        title_am: 'የአል-ፈላህ ቀጥታ ትምህርቶችን ያለምንም ተጨማሪ አፕ ከድረገጻችን በቀጥታ መከታተል',
        excerpt_en:
          'Students, parents, and community members can now watch weekly Tafsir and Fiqh broadcasts directly in the browser.',
        excerpt_am:
          'ተማሪዎች፣ ወላጆች እና ማህበረሰቡ ሳምንታዊ የተፍሲር እና የፊቅህ ቀጥታ ስርጭቶችን ያለምንም መግቢያ ችግር በቀጥታ መከታተል ይችላሉ።',
        body_en:
          'Our teaching studio broadcasts live video and clear low-bandwidth audio directly into both the student portal and our public academy website.\n\nWhether you visit from Addis Ababa or abroad, opening the live player automatically connects your browser with zero manual setup.',
        body_am:
          'የማዕከላችን የቀጥታ ስርጭት ስቱዲዮ ጥራት ያለው ምስልና ለዝቅተኛ ኢንተርኔት የተመቻቸ ድምፅ በቀጥታ ወደ ተማሪ ፖርታል እና ወደ ድረገጻችን ያስተላልፋል።\n\nከሀገር ውስጥም ሆነ ከውጭ ሀገር ሲከታተሉ ምንም ተጨማሪ ቅንብር ሳይነኩ በቀጥታ ማዳመጥና ማየት ይችላሉ።',
        category: 'Live Studio',
        cover_image_url: '',
        preset_image: 'live_studio',
        author_name: 'Selamawit Girma',
        status: 'published',
        published_at: daysAgo(2),
        created_at: daysAgo(2),
        updated_at: daysAgo(2),
      },
      {
        id: 'blog-3',
        slug: 'safinat-al-naja-study-companion',
        title_en: 'Blending Classical Kitab Study With Interactive Spaced Repetition',
        title_am: 'ጥንታዊ የኪታብ ትምህርትን ከዘመናዊ የክለሳ ዘዴ (SRS) ጋር ማቀናጀት',
        excerpt_en:
          'Read Safinat al-Naja bilingual sections, listen to Ustaz audio explanations, and track retention streaks.',
        excerpt_am:
          'የሰፊነቱ-ነጃ ትምህርቶችን በአማርኛና በአረብኛ እያነበቡ፣ የኡስታዝ ድምፅ ትንታኔን እያዳመጡ እውቀትዎን በጥያቄዎች ያረጋግጡ።',
        body_en:
          'Students enrolled in our Fiqh foundation track combine live Ustaz explanations with our bilingual Safinat al-Naja study reader and flashcard review system.\n\nGraduates who complete the full assessment receive a verified digital academy certificate.',
        body_am:
          'የፊቅህ መሰረታዊ ትምህርት የሚከታተሉ ተማሪዎች ከቀጥታ ትምህርቱ በተጨማሪ የሰፊነቱ-ነጃ ዲጂታል ኪታብ፣ የድምፅ ማብራሪያ እና የክለሳ ካርዶችን ይጠቀማሉ።\n\nሙሉ ፈተናውን ያጠናቀቁ ተማሪዎች የተረጋገጠ የማዕከሉን የምስክር ወረቀት ያገኛሉ።',
        category: 'Curriculum',
        cover_image_url: '',
        preset_image: 'library_kitab',
        author_name: 'Ustaz Fuad Seid',
        status: 'published',
        published_at: daysAgo(1),
        created_at: daysAgo(1),
        updated_at: daysAgo(1),
      },
    ],
    centerMedia: [
      {
        id: 'med-1',
        type: 'photo',
        title_en: 'Morning Tajwid & Mushaf Circle',
        title_am: 'የጠዋት የተጅዊድ እና የሙስሐፍ ክበብ',
        description_en: 'Students practicing Makharij recitation in our sunlit study hall.',
        description_am: 'ተማሪዎች በብርሃን በተሞላው የማዕከሉ ክፍል የተጅዊድ ንባብ ሲለማመዱ።',
        url: '',
        video_url: '',
        preset_image: 'hero_classroom',
        created_by: 'u-media',
        created_at: daysAgo(6),
      },
      {
        id: 'med-2',
        type: 'photo',
        title_en: 'Al-Falah Live Broadcast Desk',
        title_am: 'የአል-ፈላህ ቀጥታ ስርጭት ስቱዲዮ',
        description_en: 'Studio microphone and lectern prepared for daily Quran and Kitab broadcasts.',
        description_am: 'ለዕለታዊ የቁርዓን እና የኪታብ ቀጥታ ስርጭት የተዘጋጀው የስቱዲዮ ጠረጴዛ።',
        url: '',
        video_url: '',
        preset_image: 'live_studio',
        created_by: 'u-media',
        created_at: daysAgo(5),
      },
      {
        id: 'med-3',
        type: 'photo',
        title_en: 'Classical Fiqh & Tafsir Library',
        title_am: 'የፊቅህ እና የተፍሲር ኪታብ ቤተ-መጻሕፍት',
        description_en: 'Reference volumes used by our Ustazes during curriculum preparation.',
        description_am: 'ኡስታዞቻችን ለትምህርት ዝግጅት የሚጠቀሙባቸው የጥንታዊ ኪታቦች ክምችት።',
        url: '',
        video_url: '',
        preset_image: 'library_kitab',
        created_by: 'u-media',
        created_at: daysAgo(3),
      },
      {
        id: 'med-4',
        type: 'photo',
        title_en: 'Focused Hifz & Note-Taking Desk',
        title_am: 'የሂፍዝ እና የማስታወሻ ጠረጴዛ',
        description_en: 'Quiet study preparation before evening Ustaz check-in sessions.',
        description_am: 'ከማታው የኡስታዝ ክፍለ ጊዜ በፊት የሚደረግ የክለሳ ዝግጅት።',
        url: '',
        video_url: '',
        preset_image: 'hifz_circle',
        created_by: 'u-media',
        created_at: daysAgo(2),
      },
    ],
    centerComments: [
      {
        id: 'cmt-1',
        author_name: 'Haji Kemal Mohammed',
        author_role_label: 'Parent · Addis Ababa',
        rating: 5,
        message:
          'Both of my children stay consistent because their supervisor checks on them weekly and their Ustaz starts right on time every morning.',
        status: 'approved',
        reply_text: 'JazakumAllahu khayran. We are grateful to partner with your family.',
        created_at: daysAgo(5),
      },
      {
        id: 'cmt-2',
        author_name: 'Amina Abdullahi',
        author_role_label: 'Online Student · Diaspora',
        rating: 5,
        message:
          'አል-ፈላህ ማዕከል የስራ ሰዓቴን አክብሮ በሚመቸኝ የማታ ሰዓት ከኡስታዛዬ ጋር አገናኝቶኛል። የቀጥታ ስርጭቱም በስልኬ ላይ በግልጽ ይሰራል።',
        status: 'approved',
        reply_text: 'ባረከላሁ ፊኪ — በትምህርትዎ እንዲሁ በጥንካሬ ይቀጥሉ።',
        created_at: daysAgo(3),
      },
      {
        id: 'cmt-3',
        author_name: 'Mohammednur Tadesse',
        author_role_label: 'Tajwid Track Graduate',
        rating: 5,
        message:
          'Combining live teacher correction with Safinat al-Naja audio lessons and flashcards helped me retain rulings much faster.',
        status: 'approved',
        reply_text: '',
        created_at: daysAgo(1),
      },
    ],
    adminFooterLocked: false,
    adminSecurity: { recoveryKeyHash: null, updatedAt: null },
    quranBookmarks: {},
    quranStudySchedules: [],
    adhkarReminders: [],
  };
}

let stateCache: DatabaseState | null = null;
// Last known durable snapshot. Used to discard in-memory mutations after a failed save.
let lastPersistedSnapshot: string | null = null;

function ensureStudyCollections(db: DatabaseState): void {
  const seed = createSeedState();
  if (!Array.isArray(db.financeTransactions)) db.financeTransactions = [];
  if (!Array.isArray(db.studentTuitionPayments)) db.studentTuitionPayments = [];
  if (!Array.isArray(db.studentTuitionProofs)) db.studentTuitionProofs = [];
  if (!db.studyProgressByUser) db.studyProgressByUser = seed.studyProgressByUser;
  if (!Array.isArray(db.studyQuestions)) db.studyQuestions = [];
  if (!db.studyContentReviews) db.studyContentReviews = seed.studyContentReviews;
  if (!db.studyReviewNotes) db.studyReviewNotes = seed.studyReviewNotes;
  if (!db.studyExamSettings) db.studyExamSettings = seed.studyExamSettings;
  if (!db.studyExamPayments) db.studyExamPayments = seed.studyExamPayments;
  if (!db.studyExamAttempts) db.studyExamAttempts = seed.studyExamAttempts;
  if (!db.studyEvents) db.studyEvents = seed.studyEvents;
  if (!db.ustazSlots) db.ustazSlots = seed.ustazSlots;
  if (!db.studentMeetingAssignments) db.studentMeetingAssignments = seed.studentMeetingAssignments;
  if (!db.staffAttendance) db.staffAttendance = seed.staffAttendance;
  if (!db.staffMessages) db.staffMessages = seed.staffMessages;
  if (!Array.isArray(db.darsLogs)) {
    const existingStudentIds = new Set((db.students ?? []).map((s) => s.id));
    db.darsLogs = seed.darsLogs.filter((l) => existingStudentIds.has(l.student_id));
  }
  if (!db.e2eeKeys) db.e2eeKeys = {};
  if (!db.e2eeBackups) db.e2eeBackups = {};
  if (!db.studentLoginLinks) db.studentLoginLinks = [];
  if (!Array.isArray(db.pushSubscriptions)) db.pushSubscriptions = [];
  if (db.pushConfig === undefined) db.pushConfig = null;
  if (!db.centerProfile) {
    db.centerProfile = seed.centerProfile;
  } else {
    if (db.centerProfile.portal_base_url === undefined) {
      db.centerProfile.portal_base_url = '';
    }
    if (
      !db.centerProfile.phone ||
      db.centerProfile.phone === '+251 911 200 101' ||
      db.centerProfile.phone === '+271971307180'
    ) {
      db.centerProfile.phone = '0971307180';
    }
    if (
      !db.centerProfile.whatsapp ||
      db.centerProfile.whatsapp === '0971307280' ||
      db.centerProfile.whatsapp === '+251971307280'
    ) {
      db.centerProfile.whatsapp = '0971307180';
    }
    if (
      !db.centerProfile.imo ||
      db.centerProfile.imo === '0971307280' ||
      db.centerProfile.imo === '+251971307280'
    ) {
      db.centerProfile.imo = '0971307180';
    }
    if (!db.centerProfile.tiktok_url) {
      db.centerProfile.tiktok_url = 'https://www.tiktok.com/@alfelahacadamy';
    }
    if (
      !db.centerProfile.email ||
      db.centerProfile.email === 'info@alfewzacademy.et' ||
      isExclusiveAdminEmail(db.centerProfile.email)
    ) {
      db.centerProfile.email = 'info@alfalahcenter.et';
    }
    if (
      !db.centerProfile.telegram_url ||
      db.centerProfile.telegram_url === 'https://t.me/alfewzacademy'
    ) {
      db.centerProfile.telegram_url = 'https://t.me/alfelahacadamy';
    }
    if (!db.centerProfile.website_url) {
      db.centerProfile.website_url = 'https://t.me/alfelahacadamy';
    }
    if (!db.centerProfile.name_en || /alfewz/i.test(db.centerProfile.name_en)) {
      db.centerProfile.name_en = 'Al-Falah Center';
    }
    if (!db.centerProfile.name_am || db.centerProfile.name_am.includes('አል-ፈውዝ')) {
      db.centerProfile.name_am = 'አል-ፈላህ የቁርዓን እና የኢስላማዊ እውቀት ማዕከል';
    }
    if (!db.centerProfile.about_am || db.centerProfile.about_am.includes('አል-ፈውዝ')) {
      db.centerProfile.about_am = seed.centerProfile.about_am;
    }
    if (!db.centerProfile.about_en || /Alfewz/i.test(db.centerProfile.about_en)) {
      db.centerProfile.about_en = seed.centerProfile.about_en;
    }
  }
  if (!db.blogPosts) db.blogPosts = seed.blogPosts;
  if (!db.centerMedia) db.centerMedia = seed.centerMedia;
  if (!db.centerComments) db.centerComments = seed.centerComments;
  db.adminFooterLocked = false;
  if (!db.adminSecurity) db.adminSecurity = { recoveryKeyHash: null, updatedAt: null };
  if (!db.quranBookmarks) db.quranBookmarks = {};
  if (!db.quranStudySchedules) db.quranStudySchedules = [];
  if (!Array.isArray(db.adhkarReminders)) db.adhkarReminders = [];
  if (!Array.isArray(db.supportCalls)) db.supportCalls = [];
  for (const st of db.students ?? []) {
    if (st.status === 'left' || st.status === 'cancelled') continue;
    const exists = db.quranStudySchedules.some((s) => s.student_id === st.id);
    if (!exists && st.full_name.trim()) {
      const startSlot = st.preferred_start_time && /^\d{2}:\d{2}$/.test(st.preferred_start_time)
        ? st.preferred_start_time
        : '06:30';
      const nowIso = new Date().toISOString();
      db.quranStudySchedules.push({
        id: `qsch-${st.id}`,
        student_id: st.id,
        full_name: st.full_name.trim(),
        phone: st.phone || '',
        times: [startSlot, '16:00', '20:00'],
        enabled: true,
        last_called_slots: {},
        created_at: nowIso,
        updated_at: nowIso,
      });
    }
  }
  if (!db.liveStream) {
    db.liveStream = seed.liveStream;
  } else {
    if (db.liveStream.embed_url && db.liveStream.embed_url.includes('vdo.ninja')) {
      db.liveStream.embed_url = '';
    }
    if (db.liveStream.title_en === 'Alfewz Direct Live Broadcast') {
      db.liveStream.title_en = 'Al-Falah Direct Live Broadcast';
    }
    if (db.liveStream.title_am === 'የአል-ፈውዝ ቀጥታ ስርጭት ክፍል') {
      db.liveStream.title_am = 'የአል-ፈላህ ቀጥታ ስርጭት ክፍል';
    }
  }
  // Disable only untouched demo credentials on production startup; retain records and references.
  if (process.env.NODE_ENV === 'production') {
    for (const account of db.accounts ?? []) {
      if (account.password === 'Demo1234!') account.is_active = false;
    }
  }
  const existingOwnerAdmin = (db.accounts ?? []).find((a) => isExclusiveAdminEmail(a.email));
  if (!existingOwnerAdmin) {
    const legacyAdmin = (db.accounts ?? []).find(
      (a) =>
        a.id === 'u-admin' ||
        a.email.toLowerCase() === 'admin@alhudagateway.et' ||
        a.email.toLowerCase() === 'owner@alhudagateway.et'
    );
    if (legacyAdmin) {
      legacyAdmin.email = EXCLUSIVE_ADMIN_EMAIL;
      if (!legacyAdmin.roles.includes('admin')) legacyAdmin.roles.unshift('admin');
      if (!legacyAdmin.roles.includes('owner')) legacyAdmin.roles.unshift('owner');
    } else if (process.env.NODE_ENV !== 'production' && seed.accounts[0]) {
      db.accounts.unshift(seed.accounts[0]);
    }
  } else {
    if (!existingOwnerAdmin.roles.includes('admin')) existingOwnerAdmin.roles.unshift('admin');
    if (!existingOwnerAdmin.roles.includes('owner')) existingOwnerAdmin.roles.unshift('owner');
  }

  const removedAccountIds = new Set<string>();
  db.accounts = (db.accounts ?? []).filter((acc) => {
    if (isExclusiveAdminEmail(acc.email)) return true;
    const filteredRoles = acc.roles.filter((r) => !isAdminOrOwnerRole(r));
    if (filteredRoles.length !== acc.roles.length) {
      acc.roles = filteredRoles;
    }
    const isLegacyEmail =
      acc.email.toLowerCase() === 'admin@alhudagateway.et' ||
      acc.email.toLowerCase() === 'owner@alhudagateway.et';
    if (acc.roles.length === 0 || isLegacyEmail) {
      removedAccountIds.add(acc.id);
      return false;
    }
    return true;
  });

  const exclusiveIds = new Set(
    db.accounts.filter((a) => isExclusiveAdminEmail(a.email)).map((a) => a.id)
  );
  for (const [tok, sess] of Object.entries(db.sessions ?? {})) {
    if (
      !sess?.role ||
      removedAccountIds.has(sess.userId) ||
      (isAdminOrOwnerRole(sess.role) && !exclusiveIds.has(sess.userId))
    ) {
      delete db.sessions[tok];
    }
  }
  for (const c of db.courses ?? []) {
    if (c.monthly_fee_etb === undefined || !Number.isFinite(Number(c.monthly_fee_etb))) {
      c.monthly_fee_etb = c.id === 'c-1' ? 1200 : c.id === 'c-4' ? 1000 : 1500;
    }
  }
  for (const st of db.students ?? []) {
    if (st.ustaz_id === undefined) {
      if (st.status === 'approved') {
        const assign = (db.studentMeetingAssignments ?? []).find(
          (a) => a.student_id === st.id || (st.user_id && a.student_user_id === st.user_id)
        );
        const grp = st.group_id ? (db.groups ?? []).find((g) => g.id === st.group_id) : undefined;
        st.ustaz_id = assign?.ustaz_id ?? grp?.ustaz_id ?? null;
      } else {
        st.ustaz_id = null;
      }
    }
    if (st.start_date === undefined) {
      st.start_date = (st.approved_at || st.created_at || '').slice(0, 10) || null;
    }
  }
  const hasAdminOrOwnerSession = Object.values(db.sessions ?? {}).some(
    (s) => s.role === 'admin' || s.role === 'owner'
  );
  if (!hasAdminOrOwnerSession) {
    db.liveStream.is_live = false;
  }
  const hasSalaryUserIds = new Set((db.salaries ?? []).map((s) => s.user_id));
  const lastMo = prevMonth();
  for (const acc of db.accounts ?? []) {
    if (acc.is_active && acc.roles.includes('ustaz') && !hasSalaryUserIds.has(acc.id)) {
      db.salaries.push({
        id: `sal-ustaz-${acc.id}`,
        user_id: acc.id,
        monthly_salary: acc.id === 'u-ustaz-1' ? 12000 : 11500,
        effective_from: `${lastMo}-01`,
        set_by: 'u-admin',
        created_at: daysAgo(45),
      });
      hasSalaryUserIds.add(acc.id);
    }
  }
}

export function loadDb(): DatabaseState {
  if (stateCache) return stateCache;

  // An explicitly configured DATA_DIR is an operator promise that durable storage
  // is mounted there. Never silently fall back to ephemeral /tmp storage.
  if (CONFIGURED_DATA_DIR) {
    try {
      const dirStat = fs.statSync(DATA_DIR);
      if (!dirStat.isDirectory()) {
        throw new Error('Configured DATA_DIR is not a directory.');
      }
    } catch (err) {
      throw new Error(
        `Configured DATA_DIR is unavailable at ${DATA_DIR}; refusing to start with temporary storage.`,
        { cause: err }
      );
    }

    if (fs.existsSync(DB_FILE)) {
      try {
        stateCache = JSON.parse(fs.readFileSync(DB_FILE, 'utf-8')) as DatabaseState;
        ensureStudyCollections(stateCache);
        lastPersistedSnapshot = JSON.stringify(stateCache);
        activeDbFile = DB_FILE;
        return stateCache;
      } catch (err) {
        throw new Error(
          `Could not read the database in configured DATA_DIR at ${DB_FILE}; refusing to load a temporary or empty database.`,
          { cause: err }
        );
      }
    }

    stateCache = createSeedState();
    activeDbFile = DB_FILE;
    saveDb(stateCache);
    return stateCache;
  }

  const readFailures: string[] = [];
  for (const candidate of [activeDbFile, DB_FILE, FALLBACK_DB_FILE]) {
    try {
      if (fs.existsSync(candidate)) {
        const raw = fs.readFileSync(candidate, 'utf-8');
        stateCache = JSON.parse(raw) as DatabaseState;
        ensureStudyCollections(stateCache);
        lastPersistedSnapshot = JSON.stringify(stateCache);
        activeDbFile = candidate;
        return stateCache;
      }
    } catch (err) {
      readFailures.push(candidate);
      console.error(`Could not read database file ${candidate}; checking other configured fallback locations:`, err);
    }
  }
  if (readFailures.length > 0) {
    throw new Error(
      `No readable database was found. Refusing to replace an unreadable existing database with a new seed database. Check and restore one of these files: ${readFailures.join(', ')}.`
    );
  }
  stateCache = createSeedState();
  saveDb(stateCache);
  return stateCache;
}

function writeDbFileAtomically(file: string, serialized: string): void {
  // Keep the temporary file beside the destination so rename stays on the same
  // filesystem and readers never observe a partially-written JSON database.
  const temporaryFile = `${file}.${process.pid}.${randomUUID()}.tmp`;
  try {
    fs.writeFileSync(temporaryFile, serialized, { encoding: 'utf-8', flag: 'wx' });
    fs.renameSync(temporaryFile, file);
  } catch (error) {
    try {
      fs.unlinkSync(temporaryFile);
    } catch {
      // The temporary file may not exist if creation itself failed.
    }
    throw error;
  }
}

export function saveDb(next?: DatabaseState): void {
  const target = next ?? stateCache;
  if (!target) return;

  try {
    // Serialization can fail too (for example, if a circular value slips in).
    // Keep it inside the rollback boundary so the cache is restored on every failure.
    const serialized = JSON.stringify(target, null, 2);
    if (CONFIGURED_DATA_DIR) {
      const dirStat = fs.statSync(DATA_DIR);
      if (!dirStat.isDirectory()) {
        throw new Error('Configured DATA_DIR is not a directory.');
      }
      writeDbFileAtomically(DB_FILE, serialized);
      activeDbFile = DB_FILE;
    } else {
      const persistenceErrors: string[] = [];
      for (const [dir, file] of [
        [path.dirname(activeDbFile), activeDbFile],
        [FALLBACK_DATA_DIR, FALLBACK_DB_FILE],
      ] as const) {
        try {
          if (!fs.existsSync(dir)) {
            fs.mkdirSync(dir, { recursive: true });
          }
          writeDbFileAtomically(file, serialized);
          activeDbFile = file;
          break;
        } catch (err) {
          persistenceErrors.push(file);
          console.error(`Unable to persist DB to ${file}:`, err);
        }
      }
      if (persistenceErrors.length === 2) {
        throw new Error(
          `Database persistence failed for all configured storage locations: ${persistenceErrors.join(', ')}.`
        );
      }
    }

    // Publish the new in-memory state only after durable storage succeeds.
    stateCache = target;
    lastPersistedSnapshot = serialized;

    // Dispatch only notifications included in this successfully persisted snapshot.
    // Drop queued entries that were rolled back or otherwise removed before saving.
    const persistedNotificationIds = new Set(target.notifications.map((item) => item.id));
    const readyNotifications = pendingPushNotifications.filter(({ item }) =>
      persistedNotificationIds.has(item.id)
    );
    pendingPushNotifications.length = 0;
    for (const { db: notificationDb, item } of readyNotifications) {
      try {
        onPushNotificationHook?.(notificationDb, item);
      } catch {
        // Never fail a completed database save if background push dispatch fails.
      }
    }
  } catch (err) {
    // Callers often mutate loadDb()'s object in place before saving. Restore
    // the last durable version so later requests cannot observe an unsaved write.
    stateCache = lastPersistedSnapshot
      ? (JSON.parse(lastPersistedSnapshot) as DatabaseState)
      : null;
    if (CONFIGURED_DATA_DIR) {
      console.error(`Unable to persist database in configured DATA_DIR at ${DB_FILE}:`, err);
      throw new Error('Database persistence failed. The configured durable storage is unavailable.', {
        cause: err,
      });
    }
    throw err;
  }
}

export function sanitizeAccount(
  a: AccountRecord,
  opts?: { maskExclusiveEmail?: boolean }
): PublicUser {
  const isExclusiveAdmin = isExclusiveAdminEmail(a.email);
  return {
    id: a.id,
    email: opts?.maskExclusiveEmail && isExclusiveAdmin ? 'protected-admin@hidden.local' : a.email,
    full_name: a.full_name,
    phone: a.phone,
    is_active: a.is_active,
    roles: a.roles,
    student_id: a.student_id ?? null,
    is_exclusive_admin: isExclusiveAdmin,
    created_at: a.created_at,
  };
}

export function makeId(prefix: string): string {
  return `${prefix}-${randomUUID()}`;
}

export type PushNotificationHook = (db: DatabaseState, item: NotificationItem) => void;
let onPushNotificationHook: PushNotificationHook | null = null;
// Notifications are delivered to browsers only after their records are durably saved.
const pendingPushNotifications: Array<{ db: DatabaseState; item: NotificationItem }> = [];

export function setOnPushNotificationHook(hook: PushNotificationHook | null): void {
  onPushNotificationHook = hook;
}

export function pushNotification(
  db: DatabaseState,
  opts: { user_id?: string | null; target_role?: Role | null; title_en: string; title_am: string; link?: string | null }
): void {
  const item: NotificationItem = {
    id: makeId('not'),
    user_id: opts.user_id ?? null,
    target_role: opts.target_role ?? null,
    title_en: opts.title_en,
    title_am: opts.title_am,
    link: opts.link ?? null,
    is_read: false,
    created_at: new Date().toISOString(),
  };
  db.notifications.unshift(item);
  if (db.notifications.length > 600) {
    db.notifications = db.notifications.slice(0, 500);
  }
  pendingPushNotifications.push({ db, item });
}

