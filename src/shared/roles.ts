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
    'financeReconciliation',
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
    'financeReconciliation',
    'notifications',
  ],
  finance: ['dashboard', 'attendance', 'payroll', 'financeReconciliation', 'studyAdmin', 'reports', 'notifications'],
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
    return ['student', 'admin', 'owner', 'qa'].includes(role);
  }
  return (ROLE_TABS?.[role] ?? []).includes(tab);
}

const allow = (...roles: Role[]) => (role: Role) => roles.includes(role);

export const perms = {
  setSalariesBonusesPenalties: allow('owner', 'admin', 'finance'),
  preparePayroll: allow('owner', 'admin', 'finance'),
  approvePayroll: allow('owner', 'admin', 'finance'),
  markPayrollPaid: allow('owner', 'admin', 'finance'),
  viewAllSalaries: allow('owner', 'admin', 'finance'),
  viewOwnSalary: allow('admin', 'finance', 'supervisor', 'operator', 'media_officer', 'qa', 'ustaz'),
  registerStudents: allow('owner', 'admin'),
  addStudentLead: allow('owner', 'admin', 'supervisor', 'operator', 'media_officer', 'qa', 'ustaz'),
  approveStudentRegistration: allow('admin', 'owner'),
  markStudentLeft: allow('admin', 'owner'),
  deleteStudents: allow('admin', 'owner'),
  waivePenalty: allow('owner', 'admin', 'finance'),
  reviewSubmissions: allow('owner', 'admin'),
  viewAllAutoReports: allow('owner', 'admin'),
  viewOwnGroupAutoReports: allow('supervisor'),
  viewBonusPenaltyReports: allow('owner', 'admin', 'finance'),
  manageCommissionRules: allow('owner', 'admin', 'finance'),
  createCommissionEarnings: allow('owner', 'admin', 'finance'),
  reviewCommissionEarnings: allow('owner', 'admin', 'finance'),
  approveCommissionAdjustments: allow('owner', 'admin', 'finance'),
  viewAllCommissionRecords: allow('owner', 'admin', 'finance'),
  viewOwnCommissionRecords: allow('admin', 'finance', 'supervisor', 'operator', 'media_officer', 'qa', 'ustaz'),
  manageCourses: allow('admin', 'qa'),
  manageExams: allow('admin', 'qa'),
  viewOwnStudentsResults: allow('ustaz'),
  requestStudentLeave: allow('supervisor'),
  decideStudentLeave: allow('admin', 'owner'),
  logActivity: allow('operator', 'media_officer'),
  viewStaffActivity: allow('admin', 'owner'),
  createAccounts: allow('admin', 'owner'),
  deleteAccounts: allow('admin', 'owner'),
  registerStudentCases: allow('admin', 'supervisor'),
  deleteStudentCases: allow('admin'),
  runFollowupPriority: allow('supervisor'),
  reviewStudyContent: allow('qa', 'ustaz', 'admin', 'owner'),
  manageStudyPayments: allow('finance', 'admin', 'owner'),
  viewStudyActivity: allow('admin', 'owner', 'supervisor', 'ustaz'),
  fullStudyAccess: allow('admin', 'owner', 'qa', 'ustaz'),
  manageUstazSlots: allow('owner', 'admin', 'supervisor', 'ustaz'),
  assignStudentSchedules: allow('owner', 'admin', 'supervisor', 'operator'),
  manageStaffAttendance: allow('owner', 'admin'),
  recordOwnAttendance: allow('admin', 'finance', 'supervisor', 'operator', 'media_officer', 'qa', 'ustaz'),
  issueStudentLoginLink: allow('owner', 'admin', 'supervisor'),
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
