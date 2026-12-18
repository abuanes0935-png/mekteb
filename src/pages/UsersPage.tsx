import React, { useCallback, useEffect, useState } from 'react';
import { Check, Copy, KeyRound, Link2, Pencil, Plus, ShieldOff, Trash2, WandSparkles } from 'lucide-react';
import { useParams } from 'react-router-dom';
import { AdminSecurityModal } from '../components/AdminSecurityModal.tsx';
import {
  Button,
  Card,
  ConfirmModal,
  DataTable,
  EmptyState,
  Field,
  Input,
  Modal,
  PageHeader,
  Select,
  StatusTag,
  cn,
} from '../components/ui.tsx';
import { apiFetch, useAppData, useToast } from '../lib/api.tsx';
import { useI18n } from '../lib/i18n.tsx';
import { buildPublicPortalUrl, resolvePublicPortalOrigin } from '../shared/publicUrl.ts';
import {
  ROLE_TABS,
  ROLES,
  isAdminOrOwnerRole,
  isValidRole,
  perms,
} from '../shared/roles.ts';
import type { PublicUser, Role, Student } from '../shared/types.ts';

function generatePassword(): string {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789!@#$';
  let out = '';
  for (let i = 0; i < 12; i++) {
    out += chars[Math.floor(Math.random() * chars.length)];
  }
  return out;
}

export function UsersPage() {
  const { role } = useParams<{ role: string }>();
  const { t, roleLabel } = useI18n();
  const { data: appData, refresh } = useAppData();
  const toast = useToast();

  const activeRole = isValidRole(role) ? role : 'admin';
  const canDelete = perms.deleteAccounts(activeRole);
  const canIssueLink = perms.issueUserLoginLink(activeRole);

  const [users, setUsers] = useState<PublicUser[]>([]);
  const [students, setStudents] = useState<Student[]>([]);
  const [loading, setLoading] = useState(true);
  const [roleFilter, setRoleFilter] = useState<string>('');
  const [busy, setBusy] = useState(false);

  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<PublicUser | null>(null);
  const [detailUser, setDetailUser] = useState<PublicUser | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<PublicUser | null>(null);
  const [form, setForm] = useState({
    full_name: '',
    email: '',
    phone: '',
    password: '',
    roles: ['operator'] as Role[],
    student_id: '',
    student_pin: '',
    is_active: true,
  });

  const [createdCreds, setCreatedCreds] = useState<{
    userId: string;
    fullName: string;
    email: string;
    password: string;
    role: Role;
    studentPin?: string;
    studentId?: string;
    directLoginUrl?: string;
  } | null>(null);
  const [linkBusyId, setLinkBusyId] = useState<string | null>(null);
  const [copiedUserId, setCopiedUserId] = useState<string | null>(null);
  const [manualLinkModal, setManualLinkModal] = useState<{ name: string; url: string } | null>(null);
  const [adminSecurityOpen, setAdminSecurityOpen] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await apiFetch<{ users: PublicUser[]; students: Student[] }>('/api/users', {
        role: activeRole,
      });
      setUsers(res.users);
      setStudents(res.students);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }, [activeRole, toast]);

  useEffect(() => {
    load();
  }, [load]);

  function openNew() {
    setEditing(null);
    setForm({
      full_name: '',
      email: '',
      phone: '',
      password: generatePassword(),
      roles: ['operator'],
      student_id: '',
      student_pin: '',
      is_active: true,
    });
    setModalOpen(true);
  }

  function openEdit(u: PublicUser) {
    setEditing(u);
    setForm({
      full_name: u.full_name,
      email: u.email,
      phone: u.phone,
      password: '',
      roles: [...u.roles],
      student_id: u.student_id ?? '',
      student_pin: '',
      is_active: u.is_active,
    });
    setModalOpen(true);
  }

  async function handleSave(e: React.FormEvent) {
    e.preventDefault();
    if (form.roles.length === 0) {
      toast.error(t('pickRole'));
      return;
    }
    if (form.roles.includes('student') && form.student_id && form.student_pin && !/^\d{6}$/.test(form.student_pin)) {
      toast.error('Student PIN must contain exactly 6 digits.');
      return;
    }
    if (form.roles.includes('student') && !editing && (!form.student_id || !/^\d{6}$/.test(form.student_pin))) {
      toast.error('Choose a student record and enter a 6-digit PIN.');
      return;
    }
    if (form.roles.includes('student') && editing && form.student_id !== (editing.student_id ?? '') && form.student_id && !/^\d{6}$/.test(form.student_pin)) {
      toast.error('Enter a new 6-digit PIN when changing the linked student record.');
      return;
    }
    if (form.roles.includes('student') && form.student_pin && !form.student_id) {
      toast.error('Choose a linked student record before setting a PIN.');
      return;
    }
    setBusy(true);
    try {
      if (editing) {
        await apiFetch(`/api/users/${editing.id}`, {
          method: 'PATCH',
          role: activeRole,
          body: JSON.stringify({
            full_name: form.full_name,
            phone: form.phone,
            is_active: form.is_active,
            roles: form.roles,
            student_id: form.student_id || null,
            ...(form.student_pin ? { student_pin: form.student_pin } : {}),
            ...(form.password.trim() ? { password: form.password } : {}),
          }),
        });
        toast.success(t('accountUpdated'));
      } else {
        const created = await apiFetch<{
          user: PublicUser;
          directLoginPath?: string;
          directLoginUrl?: string;
          directLoginRole?: Role;
          publicAppUrl?: string;
        }>('/api/users', {
          method: 'POST',
          role: activeRole,
          body: JSON.stringify({
            full_name: form.full_name,
            email: form.email,
            phone: form.phone,
            password: form.password,
            roles: form.roles,
            student_id: form.student_id || null,
            ...(form.roles.includes('student') ? { student_pin: form.student_pin } : {}),
          }),
        });
        toast.success(t('accountCreated'));
        const resolvedRole = created.directLoginRole ?? form.roles.find((r) => r !== 'student') ?? form.roles[0];
        const directUrl =
          created.directLoginUrl ||
          (created.directLoginPath
            ? buildPublicPortalUrl(created.directLoginPath, {
                serverPublicUrl: created.publicAppUrl || appData?.publicAppUrl,
                currentOrigin: typeof window !== 'undefined' ? window.location.origin : '',
              })
            : undefined);
        setCreatedCreds({
          userId: created.user.id,
          fullName: form.full_name,
          email: form.email,
          password: form.password,
          role: resolvedRole,
          studentPin: form.roles.includes('student') ? form.student_pin : undefined,
          studentId: form.roles.includes('student') ? form.student_id : undefined,
          directLoginUrl: directUrl,
        });
      }
      setModalOpen(false);
      await load();
      await refresh();
    } catch (err) {
      const code = err instanceof Error ? err.message : String(err);
      toast.error(code === 'ADMIN_EMAIL_RESTRICTED' ? t('adminEmailRestrictedError') : code);
    } finally {
      setBusy(false);
    }
  }

  async function handleCopyUserLoginLink(userId: string, fullName: string, targetRole?: Role) {
    setLinkBusyId(userId);
    try {
      const res = await apiFetch<{
        loginPath: string;
        loginUrl?: string;
        publicAppUrl?: string;
      }>(`/api/users/${userId}/login-link`, {
        method: 'POST',
        role: activeRole,
        body: JSON.stringify(targetRole ? { role: targetRole } : {}),
      });
      const fullUrl =
        res.loginUrl ||
        buildPublicPortalUrl(res.loginPath, {
          serverPublicUrl: res.publicAppUrl || appData?.publicAppUrl,
          currentOrigin: typeof window !== 'undefined' ? window.location.origin : '',
        });
      try {
        if (navigator.clipboard?.writeText) {
          await navigator.clipboard.writeText(fullUrl);
          setCopiedUserId(userId);
          toast.success(t('userLinkCopied', { name: fullName }));
          window.setTimeout(() => {
            setCopiedUserId((prev) => (prev === userId ? null : prev));
          }, 2500);
        } else {
          setManualLinkModal({ name: fullName, url: fullUrl });
        }
      } catch {
        setManualLinkModal({ name: fullName, url: fullUrl });
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    } finally {
      setLinkBusyId(null);
    }
  }

  async function handleRevokeUserLinks(u: PublicUser) {
    setBusy(true);
    try {
      await apiFetch(`/api/users/${u.id}/revoke-login-links`, {
        method: 'POST',
        role: activeRole,
      });
      toast.success(t('userLinksRevoked', { name: u.full_name }));
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  async function handleDeleteUser() {
    if (!deleteTarget) return;
    setBusy(true);
    try {
      await apiFetch(`/api/users/${deleteTarget.id}`, {
        method: 'DELETE',
        role: activeRole,
      });
      toast.success(t('deleted'));
      if (detailUser?.id === deleteTarget.id) setDetailUser(null);
      setDeleteTarget(null);
      await load();
      await refresh();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  const visible = roleFilter ? users.filter((u) => u.roles.includes(roleFilter as Role)) : users;

  const previewTabs = Array.from(new Set((form?.roles ?? []).flatMap((r) => ROLE_TABS?.[r] ?? [])));

  return (
    <div>
      <PageHeader
        title={t('users')}
        sub={t('usersSub')}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            {isAdminOrOwnerRole(activeRole) && appData?.user?.id && (
              <Button variant="outline" onClick={() => setAdminSecurityOpen(true)}>
                <KeyRound className="size-4" />
                {t('adminSecurityCenter')}
              </Button>
            )}
            <Button onClick={openNew}>
              <Plus className="size-4" />
              {t('newAccount')}
            </Button>
          </div>
        }
      />

      <div className="mb-4 max-w-xs">
        <Select value={roleFilter} onChange={(e) => setRoleFilter(e.target.value)}>
          <option value="">{t('allRoles')}</option>
          {ROLES.map((r) => (
            <option key={r} value={r}>
              {roleLabel(r)}
            </option>
          ))}
        </Select>
      </div>

      <Card>
        {loading ? (
          <EmptyState message="…" />
        ) : (
          <DataTable
            rows={visible}
            cols={[
              {
                key: 'name',
                label: t('fullName'),
                value: (u) => u.full_name,
                render: (u) => {
                  const isLinkable = canIssueLink && u.is_active && u.roles.length > 0;
                  return (
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        onClick={() => setDetailUser(u)}
                        className="text-left group"
                      >
                        <p className="font-medium text-primary group-hover:underline">{u.full_name}</p>
                        <p className="text-xs text-muted-foreground">
                          {u.is_exclusive_admin || u.roles.some((r) => isAdminOrOwnerRole(r))
                            ? t('hiddenEmailLabel')
                            : u.email}
                        </p>
                      </button>
                      {isLinkable && (() => {
                        const primaryRole = u.roles.find((r) => r !== 'student') ?? u.roles[0];
                        return (
                        <button
                          type="button"
                          disabled={linkBusyId === u.id}
                          onClick={() => handleCopyUserLoginLink(u.id, u.full_name, primaryRole)}
                          title={t('copyUserLoginLinkTitle')}
                          className={cn(
                            'inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-[11px] font-medium transition-colors whitespace-nowrap shrink-0',
                            copiedUserId === u.id
                              ? 'border-success/40 bg-success/15 text-success'
                              : 'border-primary/25 bg-primary/5 text-primary hover:bg-primary/15',
                            linkBusyId === u.id && 'opacity-60 pointer-events-none'
                          )}
                        >
                          {copiedUserId === u.id ? (
                            <>
                              <Check className="size-3" />
                              {t('copied')}
                            </>
                          ) : (
                            <>
                              <Link2 className="size-3" />
                              {t('copyLoginLink')}
                            </>
                          )}
                        </button>
                        );
                      })()}
                    </div>
                  );
                },
              },
              { key: 'phone', label: t('phone'), value: (u) => u.phone || '—' },
              {
                key: 'roles',
                label: t('roles'),
                value: (u) => u.roles.map((r) => roleLabel(r)).join(', '),
              },
              {
                key: 'status',
                label: t('status'),
                value: (u) => (u.is_active ? t('active') : t('inactiveLabel')),
                render: (u) => <StatusTag status={u.is_active ? 'active' : 'inactiveLabel'} />,
              },
              {
                key: 'actions',
                label: t('actions'),
                value: () => '',
                render: (u) => (
                  <div className="flex items-center gap-1">
                    <Button size="sm" variant="ghost" onClick={() => openEdit(u)} aria-label={t('edit')}>
                      <Pencil className="size-3.5" />
                    </Button>
                    {canDelete &&
                      u.id !== appData?.user.id &&
                      !u.roles.some((r) => isAdminOrOwnerRole(r)) && (
                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={() => setDeleteTarget(u)}
                        aria-label={t('delete')}
                      >
                        <Trash2 className="size-3.5 text-destructive" />
                      </Button>
                    )}
                  </div>
                ),
              },
            ]}
          />
        )}
      </Card>

      <Modal
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        title={editing ? t('editAccount') : t('newAccount')}
        maxWidth="max-w-xl"
      >
        <form onSubmit={handleSave} className="space-y-4">
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label={t('fullName')}>
              <Input
                required
                value={form.full_name}
                onChange={(e) => setForm({ ...form, full_name: e.target.value })}
              />
            </Field>
            <Field label={t('phone')}>
              <Input
                value={form.phone}
                onChange={(e) => setForm({ ...form, phone: e.target.value })}
              />
            </Field>
          </div>

          {!editing && (
            <Field label={t('email')}>
              <Input
                type="email"
                required
                value={form.email}
                onChange={(e) => {
                  const nextEmail = e.target.value;
                  setForm({
                    ...form,
                    email: nextEmail,
                    roles: form.roles.filter((r) => !isAdminOrOwnerRole(r)),
                  });
                }}
              />
            </Field>
          )}

          <Field label={editing ? t('resetPasswordOptional') : `${t('password')} (${t('passwordMin')})`}>
            <div className="flex gap-2">
              <Input
                type="text"
                minLength={editing ? undefined : 8}
                required={!editing}
                value={form.password}
                onChange={(e) => setForm({ ...form, password: e.target.value })}
              />
              <Button
                type="button"
                variant="outline"
                onClick={() => setForm({ ...form, password: generatePassword() })}
              >
                <WandSparkles className="size-3.5" />
                {t('generate')}
              </Button>
            </div>
          </Field>

          <div>
            <p className="mb-2 text-xs font-medium text-muted-foreground">{t('roles')}</p>
            <div className="grid gap-2 sm:grid-cols-3">
              {ROLES.map((r) => {
                const isExclusiveAdminRecord = Boolean(
                  editing && (editing.is_exclusive_admin || editing.roles.some((er) => isAdminOrOwnerRole(er)))
                );
                const adminLocked = isAdminOrOwnerRole(r) && !isExclusiveAdminRecord;
                return (
                  <label
                    key={r}
                    className={cn(
                      'flex items-center gap-2 text-sm',
                      adminLocked && 'cursor-not-allowed opacity-45'
                    )}
                    title={adminLocked ? t('adminOnlyEmailNote') : undefined}
                  >
                    <input
                      type="checkbox"
                      disabled={adminLocked}
                      checked={form.roles.includes(r)}
                      onChange={(e) => {
                        if (adminLocked) return;
                        const next = e.target.checked
                          ? [...form.roles, r]
                          : form.roles.filter((item) => item !== r);
                        setForm({ ...form, roles: next });
                      }}
                    />
                    {roleLabel(r)}
                  </label>
                );
              })}
            </div>
            <p className="mt-1.5 text-[11px] text-muted-foreground">{t('adminOnlyEmailNote')}</p>
          </div>

          {previewTabs.length > 0 && (
            <div className="rounded-lg border border-border bg-muted/40 p-3 text-xs">
              <p className="mb-1 font-semibold text-muted-foreground">{t('rolePermissions')}</p>
              <p className="text-foreground">{previewTabs.map((tab) => t(tab)).join(' · ')}</p>
            </div>
          )}

          {form.roles.includes('student') && (
            <Field label="Student record (required for Student ID/PIN login)">
              <Select
                value={form.student_id}
                onChange={(e) => setForm({ ...form, student_id: e.target.value })}
              >
                <option value="">{t('none')}</option>
                {students.map((st) => (
                  <option key={st.id} value={st.id}>
                    {st.full_name} ({st.phone})
                  </option>
                ))}
              </Select>
            </Field>
          )}

          {form.roles.includes('student') && (
            <Field label={editing ? 'New 6-digit Student PIN (leave blank to keep current)' : '6-digit Student PIN'}>
              <Input
                type="password"
                inputMode="numeric"
                maxLength={6}
                required={!editing}
                value={form.student_pin}
                onChange={(e) => setForm({ ...form, student_pin: e.target.value.replace(/\D/g, '').slice(0, 6) })}
                placeholder="••••••"
              />
            </Field>
          )}

          {editing && (
            <label className="flex items-center gap-2 text-sm">
              <input
                type="checkbox"
                checked={form.is_active}
                onChange={(e) => setForm({ ...form, is_active: e.target.checked })}
              />
              {t('accountActive')}
            </label>
          )}

          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="outline" onClick={() => setModalOpen(false)}>
              {t('cancel')}
            </Button>
            <Button type="submit" disabled={busy}>
              {t('save')}
            </Button>
          </div>
        </form>
      </Modal>

      <Modal
        open={Boolean(createdCreds)}
        onClose={() => setCreatedCreds(null)}
        title={t('accountCreated')}
      >
        {createdCreds && (() => {
          const publicOrigin = resolvePublicPortalOrigin({
            serverPublicUrl: appData?.publicAppUrl,
            currentOrigin: typeof window !== 'undefined' ? window.location.origin : '',
          });
          const loginPageUrl = `${publicOrigin}/login/${createdCreds.role}`;
          const shareLink = createdCreds.directLoginUrl || loginPageUrl;
          return (
            <div className="space-y-4">
              <p className="text-sm text-muted-foreground">{t('shareCredentials')}</p>
              <div className="space-y-2 rounded-xl border border-border bg-muted/40 p-4 font-mono text-xs">
                {createdCreds.directLoginUrl && (
                  <div>
                    <span className="text-muted-foreground">{t('directLoginLink')}: </span>
                    <span className="break-all font-semibold text-primary">{createdCreds.directLoginUrl}</span>
                  </div>
                )}
                <div>
                  <span className="text-muted-foreground">{t('loginPage')}: </span>
                  <span className="break-all">{loginPageUrl}</span>
                </div>
                <div>
                  <span className="text-muted-foreground">{t('email')}: </span>
                  <span>{createdCreds.email}</span>
                </div>
                <div>
                  <span className="text-muted-foreground">{t('password')}: </span>
                  <span>{createdCreds.password}</span>
                </div>
                {createdCreds.studentId && (
                  <div>
                    <span className="text-muted-foreground">Student ID: </span>
                    <span>{createdCreds.studentId}</span>
                  </div>
                )}
                {createdCreds.studentPin && (
                  <div>
                    <span className="text-muted-foreground">Student PIN: </span>
                    <span>{createdCreds.studentPin}</span>
                  </div>
                )}
              </div>
              <div className="flex flex-wrap justify-end gap-2">
                {canIssueLink && (
                  <Button
                    variant="secondary"
                    disabled={linkBusyId === createdCreds.userId}
                    onClick={async () => {
                      if (createdCreds.directLoginUrl && navigator.clipboard?.writeText) {
                        try {
                          await navigator.clipboard.writeText(createdCreds.directLoginUrl);
                          setCopiedUserId(createdCreds.userId);
                          toast.success(t('userLinkCopied', { name: createdCreds.fullName }));
                          window.setTimeout(() => {
                            setCopiedUserId((prev) => (prev === createdCreds.userId ? null : prev));
                          }, 2500);
                          return;
                        } catch {
                          // fallback to server issue + modal
                        }
                      }
                      await handleCopyUserLoginLink(
                        createdCreds.userId,
                        createdCreds.fullName,
                        createdCreds.role
                      );
                    }}
                  >
                    <Link2 className="size-4" />
                    {t('copyLoginLink')}
                  </Button>
                )}
                <Button
                  variant="outline"
                  onClick={async () => {
                    const text = `${shareLink}\nEmail: ${createdCreds.email}\nPassword: ${createdCreds.password}`;
                    try {
                      await navigator.clipboard?.writeText(text);
                      toast.success(t('copied'));
                    } catch {
                      setManualLinkModal({ name: createdCreds.fullName, url: shareLink });
                    }
                  }}
                >
                  <Copy className="size-4" />
                  {t('copy')}
                </Button>
                <Button onClick={() => setCreatedCreds(null)}>{t('done')}</Button>
              </div>
            </div>
          );
        })()}
      </Modal>

      <Modal
        open={Boolean(detailUser)}
        onClose={() => setDetailUser(null)}
        title={t('accountDetails')}
        maxWidth="max-w-lg"
      >
        {detailUser && (() => {
          const allowedTabs = Array.from(new Set((detailUser?.roles ?? []).flatMap((r) => ROLE_TABS?.[r] ?? [])));
          const linkedStudent = detailUser.student_id
            ? students.find((s) => s.id === detailUser.student_id)
            : null;
          return (
            <div className="space-y-4">
              <div className="flex items-start justify-between gap-3 border-b border-border pb-3">
                <div>
                  <h3 className="text-lg font-semibold text-foreground">{detailUser.full_name}</h3>
                  <p className="text-xs text-muted-foreground">
                    {detailUser.is_exclusive_admin || detailUser.roles.some((r) => isAdminOrOwnerRole(r))
                      ? t('hiddenEmailLabel')
                      : detailUser.email}
                  </p>
                </div>
                <StatusTag status={detailUser.is_active ? 'active' : 'inactiveLabel'} />
              </div>

              <div className="grid gap-3 sm:grid-cols-2 text-sm">
                <div className="rounded-lg bg-muted/40 p-3">
                  <p className="text-xs text-muted-foreground">{t('phone')}</p>
                  <p className="font-mono font-medium text-foreground">{detailUser.phone || '—'}</p>
                </div>
                <div className="rounded-lg bg-muted/40 p-3">
                  <p className="text-xs text-muted-foreground">{t('roles')}</p>
                  <p className="font-medium text-foreground">
                    {detailUser.roles.map((r) => roleLabel(r)).join(' · ')}
                  </p>
                </div>
              </div>

              {linkedStudent && (
                <div className="rounded-lg bg-muted/40 p-3 text-sm">
                  <p className="text-xs text-muted-foreground">{t('student')}</p>
                  <p className="font-medium text-foreground">
                    {linkedStudent.full_name} ({linkedStudent.phone})
                  </p>
                </div>
              )}

              <div className="rounded-lg border border-border bg-card p-3 text-xs">
                <p className="mb-1.5 font-semibold text-muted-foreground">{t('rolePermissions')}</p>
                <p className="leading-relaxed text-foreground">
                  {allowedTabs.map((tab) => t(tab)).join(' · ')}
                </p>
              </div>

              <div className="flex flex-wrap justify-end gap-2 pt-2">
                {canIssueLink && detailUser.is_active && detailUser.roles.length > 0 && (
                  detailUser.roles.length === 1 ? (
                    <Button
                      variant="secondary"
                      disabled={linkBusyId === detailUser.id}
                      onClick={() =>
                        handleCopyUserLoginLink(detailUser.id, detailUser.full_name, detailUser.roles[0])
                      }
                    >
                      <Link2 className="size-3.5" />
                      {t('copyLoginLink')}
                    </Button>
                  ) : (
                    detailUser.roles.map((r) => (
                      <Button
                        key={r}
                        variant="secondary"
                        disabled={linkBusyId === detailUser.id}
                        onClick={() => handleCopyUserLoginLink(detailUser.id, detailUser.full_name, r)}
                      >
                        <Link2 className="size-3.5" />
                        {`${t('copyLoginLink')} (${roleLabel(r)})`}
                      </Button>
                    ))
                  )
                )}
                {canIssueLink && (
                  <Button
                    variant="outline"
                    disabled={busy}
                    onClick={() => handleRevokeUserLinks(detailUser)}
                  >
                    <ShieldOff className="size-3.5" />
                    {t('revokeUserLinks')}
                  </Button>
                )}
                {canDelete &&
                  detailUser.id !== appData?.user.id &&
                  !detailUser.roles.some((r) => isAdminOrOwnerRole(r)) && (
                  <Button
                    variant="danger"
                    disabled={busy}
                    onClick={() => setDeleteTarget(detailUser)}
                  >
                    <Trash2 className="size-3.5" />
                    {t('delete')}
                  </Button>
                )}
                <Button
                  variant="outline"
                  onClick={() => {
                    const target = detailUser;
                    setDetailUser(null);
                    openEdit(target);
                  }}
                >
                  <Pencil className="size-3.5" />
                  {t('edit')}
                </Button>
                <Button onClick={() => setDetailUser(null)}>{t('close')}</Button>
              </div>
            </div>
          );
        })()}
      </Modal>

      <ConfirmModal
        open={Boolean(deleteTarget)}
        title={t('confirmDeleteAccount')}
        onCancel={() => setDeleteTarget(null)}
        onConfirm={handleDeleteUser}
        busy={busy}
      />

      <Modal
        open={Boolean(manualLinkModal)}
        onClose={() => setManualLinkModal(null)}
        title={t('studentLinkManualCopyTitle')}
      >
        {manualLinkModal && (
          <div className="space-y-4">
            <p className="text-sm text-muted-foreground">
              {t('studentLinkManualCopySub', { name: manualLinkModal.name })}
            </p>
            <Input
              readOnly
              value={manualLinkModal.url}
              onFocus={(e) => e.currentTarget.select()}
              className="font-mono text-xs"
            />
            <p className="text-xs text-muted-foreground">{t('studentLinkPublicHint')}</p>
            <div className="flex justify-end gap-2">
              <Button
                variant="outline"
                onClick={async () => {
                  try {
                    await navigator.clipboard?.writeText(manualLinkModal.url);
                    toast.success(t('copied'));
                    setManualLinkModal(null);
                  } catch {
                    toast.error(t('error'));
                  }
                }}
              >
                <Copy className="size-4" />
                {t('copy')}
              </Button>
              <Button onClick={() => setManualLinkModal(null)}>{t('done')}</Button>
            </div>
          </div>
        )}
      </Modal>

      {isAdminOrOwnerRole(activeRole) && appData?.user?.id && (
        <AdminSecurityModal
          open={adminSecurityOpen}
          onClose={() => setAdminSecurityOpen(false)}
          role={activeRole}
          userId={appData.user.id}
          publicAppUrl={appData.publicAppUrl}
        />
      )}
    </div>
  );
}
