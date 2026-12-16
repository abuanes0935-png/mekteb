import { relations } from 'drizzle-orm';
import { integer, pgTable, serial, text, timestamp } from 'drizzle-orm/pg-core';

export const users = pgTable('users', {
  id: serial('id').primaryKey(),
  uid: text('uid').notNull().unique(),
  email: text('email').notNull(),
  displayName: text('display_name').default('').notNull(),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

export const savedClassrooms = pgTable('saved_classrooms', {
  id: serial('id').primaryKey(),
  userId: integer('user_id')
    .references(() => users.id, { onDelete: 'cascade' })
    .notNull(),
  courseId: text('course_id').notNull(),
  name: text('name').notNull(),
  section: text('section').default('').notNull(),
  room: text('room').default('').notNull(),
  enrollmentCode: text('enrollment_code').default('').notNull(),
  alternateLink: text('alternate_link').default('').notNull(),
  courseState: text('course_state').default('ACTIVE').notNull(),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

export const savedMeetSpaces = pgTable('saved_meet_spaces', {
  id: serial('id').primaryKey(),
  userId: integer('user_id')
    .references(() => users.id, { onDelete: 'cascade' })
    .notNull(),
  spaceName: text('space_name').notNull(),
  meetingCode: text('meeting_code').default('').notNull(),
  meetingUri: text('meeting_uri').notNull(),
  title: text('title').notNull(),
  accessType: text('access_type').default('TRUSTED').notNull(),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const savedContacts = pgTable('saved_contacts', {
  id: serial('id').primaryKey(),
  userId: integer('user_id')
    .references(() => users.id, { onDelete: 'cascade' })
    .notNull(),
  resourceName: text('resource_name').notNull(),
  displayName: text('display_name').notNull(),
  email: text('email').default('').notNull(),
  phone: text('phone').default('').notNull(),
  organization: text('organization').default('').notNull(),
  notes: text('notes').default('').notNull(),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

export const usersRelations = relations(users, ({ many }) => ({
  classrooms: many(savedClassrooms),
  meetSpaces: many(savedMeetSpaces),
  contacts: many(savedContacts),
}));

export const savedClassroomsRelations = relations(savedClassrooms, ({ one }) => ({
  owner: one(users, {
    fields: [savedClassrooms.userId],
    references: [users.id],
  }),
}));

export const savedMeetSpacesRelations = relations(savedMeetSpaces, ({ one }) => ({
  owner: one(users, {
    fields: [savedMeetSpaces.userId],
    references: [users.id],
  }),
}));

export const savedContactsRelations = relations(savedContacts, ({ one }) => ({
  owner: one(users, {
    fields: [savedContacts.userId],
    references: [users.id],
  }),
}));
