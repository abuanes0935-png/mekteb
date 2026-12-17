import { and, desc, eq } from 'drizzle-orm';
import { db } from './index.ts';
import { savedClassrooms, savedContacts, savedMeetSpaces, users } from './schema.ts';

function sanitizeDbError(context: string, error: unknown): never {
  console.error(`[cloudsql:${context}]`, error);
  throw new Error('Database query failed. Please try again later.', { cause: error });
}

export async function getOrCreateSqlUser(uid: string, email: string, displayName = '') {
  try {
    const cleanUid = uid.trim().slice(0, 128);
    const cleanEmail = (email || '').trim().slice(0, 200);
    const cleanName = (displayName || '').trim().slice(0, 160);
    const rows = await db
      .insert(users)
      .values({
        uid: cleanUid,
        email: cleanEmail,
        displayName: cleanName,
        updatedAt: new Date(),
      })
      .onConflictDoUpdate({
        target: users.uid,
        set: {
          email: cleanEmail,
          ...(cleanName ? { displayName: cleanName } : {}),
          updatedAt: new Date(),
        },
      })
      .returning();
    return rows[0];
  } catch (error) {
    sanitizeDbError('getOrCreateSqlUser', error);
  }
}

export async function listSavedWorkspaceData(uid: string) {
  try {
    const [classrooms, meetSpaces, contacts] = await Promise.all([
      db
        .select({
          id: savedClassrooms.id,
          courseId: savedClassrooms.courseId,
          name: savedClassrooms.name,
          section: savedClassrooms.section,
          room: savedClassrooms.room,
          enrollmentCode: savedClassrooms.enrollmentCode,
          alternateLink: savedClassrooms.alternateLink,
          courseState: savedClassrooms.courseState,
          createdAt: savedClassrooms.createdAt,
          updatedAt: savedClassrooms.updatedAt,
        })
        .from(savedClassrooms)
        .innerJoin(users, eq(savedClassrooms.userId, users.id))
        .where(eq(users.uid, uid))
        .orderBy(desc(savedClassrooms.updatedAt)),
      db
        .select({
          id: savedMeetSpaces.id,
          spaceName: savedMeetSpaces.spaceName,
          meetingCode: savedMeetSpaces.meetingCode,
          meetingUri: savedMeetSpaces.meetingUri,
          title: savedMeetSpaces.title,
          accessType: savedMeetSpaces.accessType,
          createdAt: savedMeetSpaces.createdAt,
        })
        .from(savedMeetSpaces)
        .innerJoin(users, eq(savedMeetSpaces.userId, users.id))
        .where(eq(users.uid, uid))
        .orderBy(desc(savedMeetSpaces.createdAt)),
      db
        .select({
          id: savedContacts.id,
          resourceName: savedContacts.resourceName,
          displayName: savedContacts.displayName,
          email: savedContacts.email,
          phone: savedContacts.phone,
          organization: savedContacts.organization,
          notes: savedContacts.notes,
          createdAt: savedContacts.createdAt,
          updatedAt: savedContacts.updatedAt,
        })
        .from(savedContacts)
        .innerJoin(users, eq(savedContacts.userId, users.id))
        .where(eq(users.uid, uid))
        .orderBy(desc(savedContacts.updatedAt)),
    ]);

    return { classrooms, meetSpaces, contacts };
  } catch (error) {
    sanitizeDbError('listSavedWorkspaceData', error);
  }
}

export async function listPublicSavedWorkspaceCatalog() {
  try {
    const [classrooms, meetSpaces] = await Promise.all([
      db
        .select({
          id: savedClassrooms.id,
          courseId: savedClassrooms.courseId,
          name: savedClassrooms.name,
          section: savedClassrooms.section,
          room: savedClassrooms.room,
          enrollmentCode: savedClassrooms.enrollmentCode,
          alternateLink: savedClassrooms.alternateLink,
          courseState: savedClassrooms.courseState,
          createdAt: savedClassrooms.createdAt,
          updatedAt: savedClassrooms.updatedAt,
        })
        .from(savedClassrooms)
        .orderBy(desc(savedClassrooms.updatedAt))
        .limit(40),
      db
        .select({
          id: savedMeetSpaces.id,
          spaceName: savedMeetSpaces.spaceName,
          meetingCode: savedMeetSpaces.meetingCode,
          meetingUri: savedMeetSpaces.meetingUri,
          title: savedMeetSpaces.title,
          accessType: savedMeetSpaces.accessType,
          createdAt: savedMeetSpaces.createdAt,
        })
        .from(savedMeetSpaces)
        .orderBy(desc(savedMeetSpaces.createdAt))
        .limit(40),
    ]);
    return { classrooms, meetSpaces };
  } catch (err) {
    console.warn('[cloudsql:listPublicSavedWorkspaceCatalog] falling back to empty catalog:', err);
    return { classrooms: [], meetSpaces: [] };
  }
}

export async function upsertSavedClassroom(
  uid: string,
  email: string,
  displayName: string,
  input: {
    courseId: string;
    name: string;
    section?: string;
    room?: string;
    enrollmentCode?: string;
    alternateLink?: string;
    courseState?: string;
  }
) {
  try {
    const user = await getOrCreateSqlUser(uid, email, displayName);
    const cleanCourseId = input.courseId.trim().slice(0, 128);
    const existing = await db
      .select()
      .from(savedClassrooms)
      .where(and(eq(savedClassrooms.userId, user.id), eq(savedClassrooms.courseId, cleanCourseId)))
      .limit(1);

    const payload = {
      name: input.name.trim().slice(0, 200) || 'Google Classroom',
      section: (input.section ?? '').trim().slice(0, 160),
      room: (input.room ?? '').trim().slice(0, 120),
      enrollmentCode: (input.enrollmentCode ?? '').trim().slice(0, 60),
      alternateLink: (input.alternateLink ?? '').trim().slice(0, 400),
      courseState: (input.courseState ?? 'ACTIVE').trim().slice(0, 40),
      updatedAt: new Date(),
    };

    if (existing[0]) {
      const updated = await db
        .update(savedClassrooms)
        .set(payload)
        .where(eq(savedClassrooms.id, existing[0].id))
        .returning();
      return updated[0];
    }

    const inserted = await db
      .insert(savedClassrooms)
      .values({
        userId: user.id,
        courseId: cleanCourseId,
        ...payload,
      })
      .returning();
    return inserted[0];
  } catch (error) {
    sanitizeDbError('upsertSavedClassroom', error);
  }
}

export async function deleteSavedClassroom(uid: string, id: number) {
  try {
    const [row] = await db
      .select({ id: savedClassrooms.id })
      .from(savedClassrooms)
      .innerJoin(users, eq(savedClassrooms.userId, users.id))
      .where(and(eq(savedClassrooms.id, id), eq(users.uid, uid)))
      .limit(1);
    if (!row) return false;
    await db.delete(savedClassrooms).where(eq(savedClassrooms.id, row.id));
    return true;
  } catch (error) {
    sanitizeDbError('deleteSavedClassroom', error);
  }
}

export async function insertSavedMeetSpace(
  uid: string,
  email: string,
  displayName: string,
  input: {
    spaceName: string;
    meetingCode?: string;
    meetingUri: string;
    title: string;
    accessType?: string;
  }
) {
  try {
    const user = await getOrCreateSqlUser(uid, email, displayName);
    const cleanUri = input.meetingUri.trim().slice(0, 300);
    const existing = await db
      .select()
      .from(savedMeetSpaces)
      .where(and(eq(savedMeetSpaces.userId, user.id), eq(savedMeetSpaces.meetingUri, cleanUri)))
      .limit(1);

    if (existing[0]) {
      return existing[0];
    }

    const inserted = await db
      .insert(savedMeetSpaces)
      .values({
        userId: user.id,
        spaceName: input.spaceName.trim().slice(0, 200),
        meetingCode: (input.meetingCode ?? '').trim().slice(0, 60),
        meetingUri: cleanUri,
        title: input.title.trim().slice(0, 200) || 'Google Meet Session',
        accessType: (input.accessType ?? 'TRUSTED').trim().slice(0, 60),
      })
      .returning();
    return inserted[0];
  } catch (error) {
    sanitizeDbError('insertSavedMeetSpace', error);
  }
}

export async function deleteSavedMeetSpace(uid: string, id: number) {
  try {
    const [row] = await db
      .select({ id: savedMeetSpaces.id })
      .from(savedMeetSpaces)
      .innerJoin(users, eq(savedMeetSpaces.userId, users.id))
      .where(and(eq(savedMeetSpaces.id, id), eq(users.uid, uid)))
      .limit(1);
    if (!row) return false;
    await db.delete(savedMeetSpaces).where(eq(savedMeetSpaces.id, row.id));
    return true;
  } catch (error) {
    sanitizeDbError('deleteSavedMeetSpace', error);
  }
}

export async function upsertSavedContact(
  uid: string,
  email: string,
  displayName: string,
  input: {
    resourceName: string;
    displayName: string;
    email?: string;
    phone?: string;
    organization?: string;
    notes?: string;
  }
) {
  try {
    const user = await getOrCreateSqlUser(uid, email, displayName);
    const cleanResource = input.resourceName.trim().slice(0, 180);
    const existing = await db
      .select()
      .from(savedContacts)
      .where(and(eq(savedContacts.userId, user.id), eq(savedContacts.resourceName, cleanResource)))
      .limit(1);

    const payload = {
      displayName: input.displayName.trim().slice(0, 160) || 'Contact',
      email: (input.email ?? '').trim().slice(0, 180),
      phone: (input.phone ?? '').trim().slice(0, 60),
      organization: (input.organization ?? '').trim().slice(0, 160),
      notes: (input.notes ?? '').trim().slice(0, 500),
      updatedAt: new Date(),
    };

    if (existing[0]) {
      const updated = await db
        .update(savedContacts)
        .set(payload)
        .where(eq(savedContacts.id, existing[0].id))
        .returning();
      return updated[0];
    }

    const inserted = await db
      .insert(savedContacts)
      .values({
        userId: user.id,
        resourceName: cleanResource,
        ...payload,
      })
      .returning();
    return inserted[0];
  } catch (error) {
    sanitizeDbError('upsertSavedContact', error);
  }
}

export async function deleteSavedContact(uid: string, id: number) {
  try {
    const [row] = await db
      .select({ id: savedContacts.id })
      .from(savedContacts)
      .innerJoin(users, eq(savedContacts.userId, users.id))
      .where(and(eq(savedContacts.id, id), eq(users.uid, uid)))
      .limit(1);
    if (!row) return false;
    await db.delete(savedContacts).where(eq(savedContacts.id, row.id));
    return true;
  } catch (error) {
    sanitizeDbError('deleteSavedContact', error);
  }
}
