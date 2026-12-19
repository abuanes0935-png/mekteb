import 'dotenv/config';
import { applicationDefault, getApps, initializeApp } from 'firebase-admin/app';
import { getFirestore, Timestamp, GeoPoint, type DocumentData, type DocumentReference, type CollectionReference } from 'firebase-admin/firestore';
import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import { mkdir, open } from 'node:fs/promises';
import path from 'node:path';
import firebaseConfig from '../firebase-applet-config.json' with { type: 'json' };

const DEFAULT_DATABASE_ID = 'ai-studio-staffoperationsg-e2f8d130-aa23-4053-bece-1bd96496ac16';
const PROJECT_ID = (process.env.FIREBASE_PROJECT_ID || firebaseConfig.projectId || '').trim();
const DATABASE_ID = (process.env.FIRESTORE_DATABASE_ID || DEFAULT_DATABASE_ID).trim();
const KEY_HEX = (process.env.BACKUP_ENCRYPTION_KEY || '').trim();

function getEncryptionKey(): Buffer {
  if (!/^[a-fA-F0-9]{64}$/.test(KEY_HEX)) {
    throw new Error('BACKUP_ENCRYPTION_KEY must be exactly 64 hexadecimal characters (32 bytes).');
  }
  return Buffer.from(KEY_HEX, 'hex');
}

function encodeValue(value: unknown): unknown {
  if (value instanceof Timestamp) {
    return { $type: 'firestore.Timestamp', seconds: value.seconds, nanoseconds: value.nanoseconds };
  }
  if (value instanceof Date) return { $type: 'Date', value: value.toISOString() };
  if (value instanceof GeoPoint) return { $type: 'firestore.GeoPoint', latitude: value.latitude, longitude: value.longitude };
  if (Buffer.isBuffer(value) || value instanceof Uint8Array) {
    return { $type: 'firestore.Bytes', base64: Buffer.from(value).toString('base64') };
  }
  if (value && typeof value === 'object') {
    const candidate = value as Record<string, unknown>;
    if (typeof candidate.path === 'string' && candidate.firestore && typeof candidate.firestore === 'object') {
      return { $type: 'firestore.DocumentReference', path: (value as DocumentReference).path };
    }
  }
  if (Array.isArray(value)) return value.map(encodeValue);
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value as Record<string, unknown>).map(([key, item]) => [key, encodeValue(item)]));
  }
  if (typeof value === 'bigint') return { $type: 'bigint', value: value.toString() };
  return value;
}

async function readCollectionTree(collectionRef: CollectionReference, counts: Record<string, number>): Promise<unknown[]> {
  const snapshot = await collectionRef.get();
  counts[collectionRef.path] = snapshot.size;
  const records = [];
  for (const document of snapshot.docs) {
    const subcollections = await document.ref.listCollections();
    const nested: Record<string, unknown[]> = {};
    for (const subcollection of subcollections) {
      nested[subcollection.id] = await readCollectionTree(subcollection, counts);
    }
    records.push({
      id: document.id,
      path: document.ref.path,
      data: encodeValue(document.data() as DocumentData),
      subcollections: nested,
    });
  }
  return records;
}

async function main(): Promise<void> {
  if (!PROJECT_ID) throw new Error('Firebase project ID is missing.');
  const key = getEncryptionKey();
  const app = getApps()[0] ?? initializeApp({ credential: applicationDefault(), projectId: PROJECT_ID });
  const db = getFirestore(app, DATABASE_ID);

  const startedAt = new Date().toISOString();
  const rootCollections = await db.listCollections();
  const counts: Record<string, number> = {};
  const collections: Record<string, unknown[]> = {};
  for (const collection of rootCollections) {
    collections[collection.id] = await readCollectionTree(collection, counts);
  }

  const documentCount = Object.values(counts).reduce((sum, count) => sum + count, 0);
  const payload = {
    format: 'al-falah-firestore-backup',
    formatVersion: 1,
    projectId: PROJECT_ID,
    databaseId: DATABASE_ID,
    startedAt,
    completedAt: new Date().toISOString(),
    rootCollections: rootCollections.map((item) => item.id).sort(),
    collectionDocumentCounts: counts,
    totalDocumentsIncludingSubcollections: documentCount,
    collections,
  };

  const plaintext = Buffer.from(JSON.stringify(payload), 'utf8');
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  const ciphertext = Buffer.concat([cipher.update(plaintext), cipher.final()]);
  const authTag = cipher.getAuthTag();
  const fileBytes = Buffer.concat([Buffer.from('ALFALAH-FS-BACKUP-V1\\0', 'utf8'), iv, authTag, ciphertext]);

  // Verify the encrypted payload before writing any backup file.
  const verifier = createDecipheriv('aes-256-gcm', key, iv);
  verifier.setAuthTag(authTag);
  const verified = Buffer.concat([verifier.update(ciphertext), verifier.final()]);
  const parsed = JSON.parse(verified.toString('utf8')) as typeof payload;
  if (parsed.totalDocumentsIncludingSubcollections !== documentCount || parsed.projectId !== PROJECT_ID || parsed.databaseId !== DATABASE_ID) {
    throw new Error('Backup verification failed; no file was written.');
  }

  const outputDir = path.resolve(process.env.BACKUP_OUTPUT_DIR || './private-backups');
  await mkdir(outputDir, { recursive: true, mode: 0o700 });
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const outputPath = path.join(outputDir, `firestore-${DATABASE_ID}-${stamp}.firestore-backup.enc`);
  const handle = await open(outputPath, 'wx', 0o600);
  try {
    await handle.writeFile(fileBytes);
    await handle.sync();
  } finally {
    await handle.close();
  }

  console.log(JSON.stringify({
    status: 'success',
    outputPath,
    projectId: PROJECT_ID,
    databaseId: DATABASE_ID,
    rootCollectionCount: rootCollections.length,
    collectionPaths: Object.keys(counts).length,
    totalDocumentsIncludingSubcollections: documentCount,
    encrypted: true,
    verifiedBeforeWrite: true,
  }, null, 2));
}

main().catch((error: unknown) => {
  const message = error instanceof Error ? error.message : String(error);
  console.error(`Firestore backup failed: ${message}`);
  process.exitCode = 1;
});
