import type { NavTab, Role } from './types.ts';

export const ROLES: Role[] = [
  'owner',
  'admin',
  'finance',
  'supervisor',
  'operator',
  'media_officer',
  'qa',
  'ustaz',
  'student',
];

export const STAFF_ROLES: Role[] = [
  'owner',
  'admin',
  'finance',
  'supervisor',
  'operator',
  'media_officer',
  'qa',
];

export const TEACHING_ROLES: Role[] = ['ustaz', 'student'];

export function isAdminOrOwnerRole(role?: string | null): boolean {
  return role === 'admin' || role === 'owner';
}

export function isValidRole(value: string | undefined): value is Role {
  return Boolean(value && (ROLES as string[]).includes(value));
}

export const ROLE_TABS: Record<Role, NavTab[]> = {
  owner: [
    'dashboard',
    'liveStream',
    'websiteCms',
    'submissions',
    'attendance',
    'payroll',
    'students',
    'meetings',
    'workspaceHub',
    'followups',
    'reports',
    'studyAdmin',
    'quranStudy',
    'nooraniyaStudy',
    'adhkarStudy',
    'activity',
    'notifications',
  ],
  admin: [
    'dashboard',
    'liveStream',
    'websiteCms',
    'users',
    'submissions',
    'attendance',
    'students',
    'meetings',
    'workspaceHub',
    'followups',
    'groups',
    'courses',
    'exams',
    'studyAdmin',
    'quranStudy',
    'nooraniyaStudy',
    'adhkarStudy',
    'reports',
    'activity',
    'leave',
    'payroll',
    'notifications',
  ],
  finance: ['dashboard', 'liveStream', 'submissions', 'attendance', 'payroll', 'students', 'reports', 'meetings', 'studyAdmin', 'adhkarStudy', 'notifications'],
  supervisor: [
    'dashboard',
    'liveStream',
    'submissions',
    'attendance',
    'students',
    'meetings',
    'workspaceHub',
    'followups',
    'aiCheck',
    'leave',
    'studyAdmin',
    'quranStudy',
    'nooraniyaStudy',
    'adhkarStudy',
    'reports',
    'payroll',
    'notifications',
  ],
  operator: ['dashboard', 'liveStream', 'websiteCms', 'submissions', 'attendance', 'activity', 'students', 'meetings', 'workspaceHub', 'adhkarStudy', 'payroll', 'notifications'],
  media_officer: ['dashboard', 'liveStream', 'websiteCms', 'submissions', 'attendance', 'activity', 'students', 'payroll', 'quranStudy', 'nooraniyaStudy', 'adhkarStudy', 'notifications'],
  qa: ['dashboard', 'liveStream', 'submissions', 'attendance', 'students', 'courses', 'exams', 'studyAdmin', 'adhkarStudy', 'payroll', 'notifications'],
  ustaz: ['dashboard', 'liveStream', 'submissions', 'attendance', 'students', 'meetings', 'workspaceHub', 'payroll', 'exams', 'studyLibrary', 'studyAdmin', 'quranStudy', 'nooraniyaStudy', 'adhkarStudy', 'notifications'],
  student: [
    'dashboard',
    'liveStream',
    'meetings',
    'workspaceHub',
    'quranStudy',
    'nooraniyaStudy',
    'adhkarStudy',
    'studyHome',
    'studyLibrary',
    'studyBook',
    'studyAudio',
    'studyQuiz',
    'myExams',
    'notifications',
  ],
};

export function hasTab(role: Role, tab: NavTab): boolean {
  if (tab === 'studyCertificate') {
    return ['student', 'finance', 'admin', 'owner', 'qa'].includes(role);
  }
  return (ROLE_TABS?.[role] ?? []).includes(tab);
}

const allow = (...roles: Role[]) => (role: Role) => roles.includes(role);

export const perms = {
  setSalariesBonusesPenalties: allow('owner'),
  preparePayroll: allow('finance'),
  approvePayroll: allow('owner'),
  markPayrollPaid: allow('finance'),
  viewAllSalaries: allow('owner', 'admin', 'finance'),
  viewOwnSalary: allow('admin', 'finance', 'supervisor', 'operator', 'media_officer', 'qa', 'ustaz'),
  registerStudents: allow('owner', 'admin', 'finance'),
  addStudentLead: allow('owner', 'admin', 'finance', 'supervisor', 'operator', 'media_officer', 'qa', 'ustaz'),
  approveStudentRegistration: allow('finance', 'owner'),
  markStudentLeft: allow('admin', 'owner'),
  deleteStudents: allow('admin', 'owner'),
  waivePenalty: allow('owner', 'admin'),
  reviewSubmissions: allow('owner', 'admin'),
  viewAllAutoReports: allow('owner', 'admin'),
  viewOwnGroupAutoReports: allow('supervisor'),
  viewBonusPenaltyReports: allow('owner', 'admin', 'finance'),
  manageCourses: allow('admin', 'qa'),
  manageExams: allow('admin', 'qa'),
  viewOwnStudentsResults: allow('ustaz'),
  requestStudentLeave: allow('supervisor'),
  decideStudentLeave: allow('admin'),
  logActivity: allow('operator', 'media_officer'),
  viewStaffActivity: allow('admin', 'owner'),
  createAccounts: allow('admin'),
  deleteAccounts: allow('admin', 'owner'),
  registerStudentCases: allow('admin', 'supervisor'),
  deleteStudentCases: allow('admin'),
  runFollowupPriority: allow('supervisor'),
  reviewStudyContent: allow('qa', 'ustaz', 'admin', 'owner'),
  manageStudyPayments: allow('finance', 'admin', 'owner'),
  viewStudyActivity: allow('admin', 'owner', 'supervisor', 'ustaz'),
  fullStudyAccess: allow('admin', 'owner', 'qa', 'finance', 'ustaz'),
  manageUstazSlots: allow('owner', 'admin', 'supervisor', 'ustaz'),
  assignStudentSchedules: allow('owner', 'admin', 'finance', 'supervisor', 'operator'),
  manageStaffAttendance: allow('owner', 'admin'),
  recordOwnAttendance: allow('admin', 'finance', 'supervisor', 'operator', 'media_officer', 'qa', 'ustaz'),
  issueStudentLoginLink: allow('owner', 'admin', 'finance', 'supervisor'),
  issueUserLoginLink: allow('owner', 'admin'),
  manageWebsiteContent: allow('owner', 'admin', 'media_officer', 'operator'),
  manageLiveStream: allow('owner', 'admin', 'media_officer'),
};

export function submissionTarget(role: Role): Role | null {
  if (role === 'admin') return 'owner';
  if (['finance', 'supervisor', 'operator', 'media_officer', 'qa', 'ustaz'].includes(role)) {
    return 'admin';
  }
  return null;
}
