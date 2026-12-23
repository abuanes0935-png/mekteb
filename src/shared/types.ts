export type Role =
  | 'owner'
  | 'admin'
  | 'finance'
  | 'supervisor'
  | 'operator'
  | 'media_officer'
  | 'qa'
  | 'ustaz'
  | 'student';

export type NavTab =
  | 'dashboard'
  | 'users'
  | 'submissions'
  | 'activity'
  | 'payroll'
  | 'financeReconciliation'
  | 'students'
  | 'followups'
  | 'aiCheck'
  | 'groups'
  | 'courses'
  | 'exams'
  | 'myExams'
  | 'reports'
  | 'leave'
  | 'attendance'
  | 'notifications'
  | 'meetings'
  | 'liveStream'
  | 'websiteCms'
  | 'studyHome'
  | 'studyLibrary'
  | 'studyBook'
  | 'studyAudio'
  | 'studyQuiz'
  | 'studyAdmin'
  | 'studyCertificate'
  | 'quranStudy'
  | 'nooraniyaStudy'
  | 'adhkarStudy'
  | 'workspaceHub';

export interface AccountRecord {
  id: string;
  email: string;
  password: string;
  full_name: string;
  phone: string;
  is_active: boolean;
  roles: Role[];
  student_id?: string | null;
  student_pin_hash?: string | null;
  sessions_revoked_before?: number;
  created_at: string;
}

export interface PublicUser {
  id: string;
  email: string;
  full_name: string;
  phone: string;
  is_active: boolean;
  roles: Role[];
  student_id?: string | null;
  is_exclusive_admin?: boolean;
  created_at: string;
}

export interface StudentGroup {
  id: string;
  name: string;
  supervisor_id: string | null;
  ustaz_id: string | null;
  created_at: string;
}

export interface LeaveReason {
  id: string;
  name_en: string;
  name_am: string;
  counts_penalty: boolean;
}

export interface Course {
  id: string;
  title: string;
  level: string;
  description: string;
  monthly_fee_etb?: number;
  is_active: boolean;
  created_at: string;
}

export type StudentStatus = 'pending' | 'approved' | 'left' | 'cancelled';

export interface Student {
  id: string;
  full_name: string;
  phone: string;
  group_id: string | null;
  ustaz_id?: string | null;
  course_id: string | null;
  status: StudentStatus;
  referrer_id: string | null;
  registered_by: string | null;
  source: string;
  start_date?: string | null;
  paid_months?: number | null;
  enrollment_type?: 'trial' | 'regular';
  fee_amount_etb?: number | null;
  website_reply?: string | null;
  website_replied_at?: string | null;
  website_replied_by?: string | null;
  website_trial_link?: string | null;
  remaining_lessons?: string | null;
  preferred_start_time?: string | null;
  preferred_end_time?: string | null;
  preferred_time_note?: string | null;
  leave_reason_id?: string | null;
  leave_note?: string | null;
  left_at?: string | null;
  approved_at?: string | null;
  user_id?: string | null;
  created_at: string;
}

export type LeaveRequestStatus = 'pending' | 'approved' | 'rejected';

export interface LeaveRequest {
  id: string;
  student_id: string;
  requested_by: string;
  from_date: string;
  to_date: string;
  reason: string;
  status: LeaveRequestStatus;
  decided_by?: string | null;
  decided_at?: string | null;
  created_at: string;
}

export type CaseCategory = 'dropout' | 'returning' | 'needs_help';
export type CaseOutcome = 'case_open' | 'case_in_progress' | 'case_resolved';
export type CasePriority = 'urgent' | 'high' | 'medium' | 'low';

export interface CaseNote {
  id: string;
  case_id: string;
  author_id: string;
  contact_method: 'call' | 'visit' | 'message' | 'meeting' | 'other';
  note: string;
  created_at: string;
}

export interface StudentCase {
  id: string;
  student_id: string | null;
  student_name: string;
  group_id: string | null;
  category: CaseCategory;
  details: string;
  outcome: CaseOutcome;
  priority: CasePriority | null;
  next_action: string | null;
  created_by: string;
  created_at: string;
  updated_at: string;
}

export type SubmissionType = 'plan' | 'report';
export type SubmissionPeriod = 'day' | 'week' | 'month' | 'year' | 'custom';
export type SubmissionStatus = 'draft' | 'submitted' | 'accepted' | 'returned';

export interface SubmissionVersion {
  version: number;
  title: string;
  period: SubmissionPeriod;
  date_from: string;
  date_to: string;
  content: string;
  saved_at: string;
}

export interface SubmissionHistoryItem {
  id: string;
  actor_id: string;
  action: 'submitted' | 'accepted' | 'returned';
  version: number;
  comment?: string;
  created_at: string;
}

export interface Submission {
  id: string;
  author_id: string;
  author_role: Role;
  submitted_to_role: Role;
  type: SubmissionType;
  title: string;
  period: SubmissionPeriod;
  date_from: string;
  date_to: string;
  content: string;
  status: SubmissionStatus;
  version: number;
  reviewer_comment?: string;
  reviewed_by?: string | null;
  reviewed_at?: string | null;
  versions: SubmissionVersion[];
  history: SubmissionHistoryItem[];
  created_at: string;
  updated_at: string;
}

export interface ActivityLog {
  id: string;
  user_id: string;
  date: string;
  activity_name: string;
  quantity: number | null;
  description: string;
  created_at: string;
}

export type StudentTuitionProofStatus = 'pending' | 'approved' | 'rejected';

export interface StudentTuitionProof {
  id: string;
  student_id: string;
  student_name: string;
  student_phone: string;
  amount_etb: number;
  covered_month: string;
  payment_method: 'telebirr' | 'bank';
  reference: string | null;
  paid_at: string;
  image_data_url: string;
  status: StudentTuitionProofStatus;
  review_note: string | null;
  reviewed_by: string | null;
  reviewed_at: string | null;
  payment_id: string | null;
  created_at: string;
}

export interface StudentTuitionPayment {
  id: string;
  student_id: string;
  student_name: string;
  student_phone: string;
  amount_etb: number;
  covered_month: string; // YYYY-MM
  payment_method: 'cash' | 'telebirr' | 'bank' | 'other';
  reference: string | null;
  receipt_no: string;
  paid_at: string;
  received_by: string;
  created_at: string;
}

export interface FinanceTransaction {
  id: string;
  type: 'income' | 'expense';
  category: string;
  amount_etb: number;
  description: string;
  payment_method: 'cash' | 'telebirr' | 'bank' | 'other';
  reference: string | null;
  occurred_at: string;
  created_by: string;
  created_at: string;
}

export interface SalaryRecord {
  id: string;
  user_id: string;
  monthly_salary: number;
  effective_from: string;
  set_by: string;
  created_at: string;
}

export interface PayrollAdjustment {
  id: string;
  user_id: string;
  month: string; // YYYY-MM
  type: 'bonus' | 'deduction';
  source: 'manual' | 'referral' | 'penalty';
  amount: number;
  reason: string;
  student_id?: string | null;
  waived: boolean;
  waive_reason?: string | null;
  waived_by?: string | null;
  waived_at?: string | null;
  created_by: string;
  created_at: string;
}

export interface PayrollSettings {
  referral_default: number;
  referral_by_role: Partial<Record<Role, number>>;
  supervisor_penalty: number;
}

export interface PayrollRunLine {
  user_id: string;
  base: number;
  bonuses: number;
  /** Legacy-compatible amount actually deducted from earned commission. */
  deductions: number;
  net: number;
  registration_commission?: number;
  performance_commission?: number;
  requested_deductions?: number;
  commission_deductions?: number;
  outstanding_deductions?: number;
  paid: boolean;
  paid_at?: string | null;
}

export interface PayrollRun {
  id: string;
  month: string; // YYYY-MM
  status: 'prepared' | 'approved' | 'paid';
  prepared_by: string;
  prepared_at: string;
  approved_by?: string | null;
  approved_at?: string | null;
  paid_by?: string | null;
  paid_at?: string | null;
  lines: PayrollRunLine[];
}

export interface Exam {
  id: string;
  title: string;
  course_id: string;
  total_points: number;
  pass_mark: number;
  instructions: string;
  form_link: string;
  assigned_group_ids: string[];
  assigned_course_ids: string[];
  created_by: string;
  created_at: string;
}

export interface ExamResult {
  id: string;
  exam_id: string;
  student_id: string;
  score: number;
  recorded_by: string;
  updated_at: string;
}

export interface NotificationItem {
  id: string;
  user_id: string | null; // null = broadcast to target_role
  target_role?: Role | null;
  title_en: string;
  title_am: string;
  link?: string | null;
  is_read: boolean;
  created_at: string;
}

export interface AiCheckResult {
  summary: string;
  atRisk: Array<{
    name: string;
    risk: 'low' | 'medium' | 'high';
    reason: string;
  }>;
  tips: string[];
}

export interface AiStudentCheck {
  id: string;
  user_id: string;
  input: string;
  result: AiCheckResult;
  created_at: string;
}

export interface AiFollowupReview {
  id: string;
  user_id: string;
  cases_count: number;
  summary: string;
  items: Array<{
    case_id: string;
    student_name: string;
    priority: CasePriority;
    next_action: string;
  }>;
  created_at: string;
}

// Safinat al-Naja Study Companion (merged LMS & SRS workflows)
export type SrsRating = 'hard' | 'good' | 'easy';

export interface SrsCardState {
  ease: number;
  interval: number;
  reps: number;
  due: number;
  lastRated?: number;
}

export interface StudyQuizResult {
  qId: string;
  correct: boolean;
  ts: number;
}

export interface StudentSrsProgress {
  user_id: string;
  cards: Record<string, SrsCardState>;
  results: StudyQuizResult[];
  streak: number;
  lastStudyDay: string | null;
  read: string[];
  bookPage: number;
  audioPos: Record<string, number>;
  updated_at: string;
}

export type StudyContentReviewStatus = 'approved' | 'pending';

export interface StudyContentReviewItem {
  id: string; // sec:<sectionId> or q:<questionId>
  status: StudyContentReviewStatus;
  edited_data: Record<string, unknown> | null;
  updated_by: string | null;
  updated_at: string;
}

export interface StudyReviewNoteItem {
  id: string;
  item_id: string;
  author_id: string;
  author_name: string;
  body: string;
  created_at: string;
}

export interface StudyExamSettings {
  price: number;
  payment_instructions: string;
  updated_by: string | null;
  updated_at: string;
}

export type StudyPaymentStatus = 'pending' | 'approved' | 'rejected';

export interface StudyExamPayment {
  id: string;
  user_id: string;
  full_name: string;
  phone: string;
  transaction_ref: string;
  amount: number;
  receipt_no?: string | null;
  status: StudyPaymentStatus;
  reviewer_note: string | null;
  reviewed_by: string | null;
  reviewed_at: string | null;
  created_at: string;
}

export interface StudyExamAttempt {
  id: string;
  user_id: string;
  full_name: string;
  phone: string;
  feedback: string;
  total_questions: number;
  correct_count: number;
  score_pct: number;
  is_full: boolean;
  responses: Array<{
    qId: string;
    selected?: string;
    correct: boolean;
  }>;
  certificate_issued_at: string | null;
  created_at: string;
}

export type StudyEventType =
  | 'page_view'
  | 'section_read'
  | 'audio_play'
  | 'book_page'
  | 'quiz_answer'
  | 'exam_submit'
  | 'payment_submit';

export interface LearnerStudyEvent {
  id: string;
  user_id: string;
  full_name: string;
  event_type: StudyEventType;
  target: string;
  meta?: Record<string, unknown>;
  created_at: string;
}

export interface UstazSlot {
  id: string;
  ustaz_id: string;
  label: string;
  start_time: string; // HH:mm
  end_time: string;   // HH:mm
  days: string[];     // e.g. ['daily'] or ['mon','wed','fri']
  meeting_link: string;
  max_students: number;
  is_active: boolean;
  created_at: string;
}

export interface StudentMeetingAssignmentHistoryItem {
  ustaz_id: string;
  slot_id: string;
  scheduled_time: string;
  end_time: string;
  slot_label: string;
  assigned_at: string;
  ended_at: string;
  changed_by: string | null;
}

export interface StudentMeetingAssignment {
  id: string;
  student_user_id: string;
  student_id: string | null;
  ustaz_id: string;
  slot_id: string;
  scheduled_time: string;
  end_time: string;
  slot_label: string;
  meeting_link: string;
  last_link_sent_date: string | null;
  last_link_sent_at: string | null;
  assigned_at: string;
  updated_at: string;
  history?: StudentMeetingAssignmentHistoryItem[];
}

export type StaffAttendanceStatus = 'present' | 'late' | 'absent' | 'excused' | 'remote';

export interface StaffAttendanceRecord {
  id: string;
  user_id: string;
  user_name: string;
  role: Role;
  date: string; // YYYY-MM-DD
  status: StaffAttendanceStatus;
  check_in_time: string | null;  // HH:mm
  check_out_time: string | null; // HH:mm
  note: string;
  marked_by: string;
  created_at: string;
  updated_at: string;
}

export interface E2eeRecipientBox {
  iv: string;
  wrappedKey: string;
}

export interface E2eeEnvelope {
  v: 1;
  ephemPub: JsonWebKey;
  iv: string;
  ciphertext: string;
  envelopes: Record<string, E2eeRecipientBox>;
}

export interface E2eePublicKeyRecord {
  user_id: string;
  public_key: JsonWebKey;
  fingerprint: string;
  updated_at: string;
}

export interface E2eeEncryptedBackup {
  v: 1;
  salt: string;
  iv: string;
  ciphertext: string;
  fingerprint: string;
  updated_at: string;
}

export interface E2eeSignalWrapper {
  e2ee: true;
  v: 1;
  ephemPub: JsonWebKey;
  iv: string;
  ciphertext: string;
}

export interface StaffMessage {
  id: string;
  sender_id: string;
  sender_name: string;
  sender_role: Role;
  target_role: Role;
  subject: string;
  body: string;
  e2ee?: E2eeEnvelope | null;
  is_read: boolean;
  reply_body?: string | null;
  reply_e2ee?: E2eeEnvelope | null;
  replied_by?: string | null;
  replied_at?: string | null;
  created_at: string;
}

export interface LiveStreamConfig {
  title_en: string;
  title_am: string;
  url: string;
  embed_url?: string;
  is_live: boolean;
  updated_by?: string;
  updated_at: string;
}

export interface StudentLoginLinkRecord {
  id: string;
  token_hash: string;
  student_id: string | null;
  user_id: string;
  target_role?: Role;
  created_by: string;
  created_at: string;
  expires_at: string;
  last_used_at?: string | null;
  use_count: number;
  revoked: boolean;
}

export type CenterPresetImageKey =
  | 'hero_classroom'
  | 'live_studio'
  | 'library_kitab'
  | 'hifz_circle'
  | 'logo';

export interface CenterProfile {
  name_en: string;
  name_am: string;
  tagline_en: string;
  tagline_am: string;
  about_en: string;
  about_am: string;
  phone: string;
  whatsapp?: string;
  imo?: string;
  email: string;
  address_en: string;
  address_am: string;
  website_url: string;
  portal_base_url?: string;
  telegram_url: string;
  tiktok_url?: string;
  youtube_url: string;
  updated_at: string;
}

export interface BlogPost {
  id: string;
  slug: string;
  title_en: string;
  title_am: string;
  excerpt_en: string;
  excerpt_am: string;
  body_en: string;
  body_am: string;
  category: string;
  cover_image_url: string;
  preset_image: CenterPresetImageKey;
  author_name: string;
  status: 'published' | 'draft';
  published_at: string;
  created_at: string;
  updated_at: string;
}

export interface CenterMediaItem {
  id: string;
  type: 'photo' | 'video';
  title_en: string;
  title_am: string;
  description_en: string;
  description_am: string;
  url: string;
  video_url: string;
  preset_image: CenterPresetImageKey;
  created_by: string;
  created_at: string;
}

export interface CenterComment {
  id: string;
  author_name: string;
  author_role_label: string;
  rating: number;
  message: string;
  status: 'pending' | 'approved' | 'rejected';
  reply_text: string;
  created_at: string;
}

export interface PublicSiteBundle {
  centerProfile: CenterProfile;
  publicAppUrl?: string;
  showAdminFooterLink?: boolean;
  blogPosts: BlogPost[];
  mediaItems: CenterMediaItem[];
  comments: CenterComment[];
  courses: Array<{
    id: string;
    title: string;
    level: string;
    description: string;
    monthly_fee_etb: number;
  }>;
  liveStream: {
    title_en: string;
    title_am: string;
    is_live: boolean;
    embed_url: string;
    hostActive: boolean;
    updated_at: string;
  };
}

export interface QuranReciter {
  id: string;
  name_en: string;
  name_am: string;
  name_ar: string;
  style: string;
  bitrate: 64 | 128;
}

export interface QuranBookmark {
  learner_key: string;
  student_name?: string;
  surah_number: number;
  surah_name_ar: string;
  surah_name_en: string;
  ayah_number: number;
  page_number: number;
  reciter_id: string;
  repeat_count: number;
  note?: string;
  updated_at: string;
}

export interface QuranStudentSchedule {
  id: string;
  student_id?: string | null;
  full_name: string;
  phone?: string;
  times: [string, string, string]; // 3 daily study times HH:mm
  enabled: boolean;
  last_called_slots?: Record<string, string>; // key -> YYYY-MM-DD
  created_at: string;
  updated_at: string;
}

export interface QuranAyahItem {
  number: number; // global 1..6236
  numberInSurah: number;
  surahNumber: number;
  surahNameAr: string;
  surahNameEn: string;
  surahRevelationType: string;
  juz: number;
  hizbQuarter: number;
  page: number;
  textTajweed: string;
  textClean: string;
  textAm: string;
  textEn: string;
}

export interface QuranPagePayload {
  page: number;
  juz: number;
  surahs: Array<{
    number: number;
    nameAr: string;
    nameEn: string;
    englishNameTranslation: string;
    revelationType: string;
    numberOfAyahs: number;
  }>;
  ayahs: QuranAyahItem[];
}

export interface QuranSurahMeta {
  number: number;
  nameAr: string;
  nameEn: string;
  englishNameTranslation: string;
  numberOfAyahs: number;
  revelationType: string;
  startPage: number;
}

export interface QuranMetaPayload {
  surahs: QuranSurahMeta[];
  juzPages: number[]; // length 30, index 0 = Juz 1 startPage
}

export interface AdhkarReminderConfig {
  id: string;
  device_key: string;
  user_id?: string | null;
  display_name?: string;
  morning_enabled: boolean;
  morning_time: string; // HH:mm
  evening_enabled: boolean;
  evening_time: string; // HH:mm
  voice_enabled: boolean;
  last_sent?: Record<string, string>; // e.g. { morning: 'YYYY-MM-DD', evening: 'YYYY-MM-DD' }
  created_at: string;
  updated_at: string;
}

export type DarsSubject = 'quran' | 'qaida' | 'kitab';
export type DarsEvaluation = 'excellent' | 'very_good' | 'good' | 'needs_practice';
export type StudentDailyAttendanceStatus = 'present' | 'absent' | 'late' | 'makeup';

export interface DarsLog {
  id: string;
  student_id: string;
  ustaz_id: string;
  date: string; // YYYY-MM-DD
  subject: DarsSubject;
  start_point: string;
  end_point: string;
  evaluation: DarsEvaluation;
  attendance_status: StudentDailyAttendanceStatus;
  is_makeup?: boolean;
  makeup_for_date?: string | null;
  note?: string;
  created_at: string;
  updated_at: string;
}

export type SupportCallStatus = 'ringing' | 'active' | 'missed' | 'ended' | 'declined' | 'callback';

export interface SupportCallMessage {
  id: string;
  sender: 'student' | 'staff';
  sender_name: string;
  text: string;
  ts: number;
}

export interface SupportCallRecord {
  id: string;
  caller_name: string;
  caller_phone: string;
  reference_code: string | null;
  student_id: string | null;
  topic: string;
  status: SupportCallStatus;
  answered_by: string | null;
  answered_by_name: string | null;
  reply_message: string | null;
  replied_at: string | null;
  replied_by_name: string | null;
  messages: SupportCallMessage[];
  created_at: string;
  ended_at: string | null;
}

