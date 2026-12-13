import type { E2eeEncryptedBackup, E2eeEnvelope, E2eeSignalWrapper } from '../shared/types.ts';

export interface LocalE2eeIdentity {
  userId: string;
  privateKey: CryptoKey;
  publicKey: CryptoKey;
  publicJwk: JsonWebKey;
  fingerprint: string;
  createdAt: string;
}

const DB_NAME = 'alfewz-e2ee-keystore';
const DB_VERSION = 1;
const STORE_NAME = 'identities';

const memoryStore = new Map<string, LocalE2eeIdentity>();

function toBase64(bytes: Uint8Array): string {
  let bin = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    bin += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(bin);
}

function fromBase64(b64: string): Uint8Array<ArrayBuffer> {
  const bin = atob(b64);
  const buf = new ArrayBuffer(bin.length);
  const out = new Uint8Array(buf);
  for (let i = 0; i < bin.length; i++) {
    out[i] = bin.charCodeAt(i);
  }
  return out;
}

function utf8(text: string): Uint8Array<ArrayBuffer> {
  const encoded = new TextEncoder().encode(text);
  const buf = new ArrayBuffer(encoded.byteLength);
  const out = new Uint8Array(buf);
  out.set(encoded);
  return out;
}

function openIdb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB unavailable'));
      return;
    }
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME, { keyPath: 'userId' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error('Failed to open keystore'));
  });
}

async function idbGetIdentity(userId: string): Promise<LocalE2eeIdentity | null> {
  try {
    const db = await openIdb();
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const req = tx.objectStore(STORE_NAME).get(userId);
      req.onsuccess = () => resolve((req.result as LocalE2eeIdentity | undefined) ?? null);
      req.onerror = () => reject(req.error);
    });
  } catch {
    return null;
  }
}

async function idbPutIdentity(identity: LocalE2eeIdentity): Promise<void> {
  try {
    const db = await openIdb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).put(identity);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    // fallback silently to in-memory keystore
  }
}

export async function computePublicFingerprint(pub: JsonWebKey): Promise<string> {
  const canonical = JSON.stringify({ crv: pub.crv, kty: pub.kty, x: pub.x, y: pub.y });
  const digest = await crypto.subtle.digest('SHA-256', utf8(canonical));
  const hex = Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('')
    .toUpperCase();
  return `${hex.slice(0, 4)}-${hex.slice(4, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}`;
}

function cleanPublicJwk(raw: JsonWebKey): JsonWebKey {
  return {
    kty: 'EC',
    crv: 'P-256',
    x: raw.x,
    y: raw.y,
    ext: true,
  };
}

export async function ensureUserE2eeIdentity(userId: string): Promise<LocalE2eeIdentity> {
  const cached = memoryStore.get(userId);
  if (cached) return cached;

  const stored = await idbGetIdentity(userId);
  if (stored?.privateKey && stored?.publicKey && stored?.publicJwk) {
    memoryStore.set(userId, stored);
    return stored;
  }

  const pair = await crypto.subtle.generateKey(
    { name: 'ECDH', namedCurve: 'P-256' },
    true,
    ['deriveBits']
  );
  const exportedPub = await crypto.subtle.exportKey('jwk', pair.publicKey);
  const publicJwk = cleanPublicJwk(exportedPub);
  const fingerprint = await computePublicFingerprint(publicJwk);

  const identity: LocalE2eeIdentity = {
    userId,
    privateKey: pair.privateKey,
    publicKey: pair.publicKey,
    publicJwk,
    fingerprint,
    createdAt: new Date().toISOString(),
  };

  memoryStore.set(userId, identity);
  await idbPutIdentity(identity);
  return identity;
}

async function deriveEcdhAesKey(
  privateKey: CryptoKey,
  peerPubJwk: JsonWebKey,
  saltLabel: string,
  infoLabel: string,
  usage: 'encrypt' | 'decrypt'
): Promise<CryptoKey> {
  const peerKey = await crypto.subtle.importKey(
    'jwk',
    cleanPublicJwk(peerPubJwk),
    { name: 'ECDH', namedCurve: 'P-256' },
    false,
    []
  );
  const sharedBits = await crypto.subtle.deriveBits(
    { name: 'ECDH', public: peerKey },
    privateKey,
    256
  );
  const hkdfBase = await crypto.subtle.importKey('raw', sharedBits, 'HKDF', false, ['deriveKey']);
  return crypto.subtle.deriveKey(
    {
      name: 'HKDF',
      hash: 'SHA-256',
      salt: utf8(saltLabel),
      info: utf8(infoLabel),
    },
    hkdfBase,
    { name: 'AES-GCM', length: 256 },
    false,
    [usage]
  );
}

export async function encryptEnvelope(
  payload: unknown,
  recipientPubKeys: Record<string, JsonWebKey>
): Promise<E2eeEnvelope> {
  const entries = Object.entries(recipientPubKeys);
  if (entries.length === 0) {
    throw new Error('No recipient E2EE public keys available');
  }

  const cek = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, true, [
    'encrypt',
    'decrypt',
  ]);
  const rawCek = new Uint8Array(await crypto.subtle.exportKey('raw', cek));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const cipherBuf = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv },
    cek,
    utf8(JSON.stringify(payload))
  );

  const ephemPair = await crypto.subtle.generateKey(
    { name: 'ECDH', namedCurve: 'P-256' },
    false,
    ['deriveBits']
  );
  const ephemPub = cleanPublicJwk(await crypto.subtle.exportKey('jwk', ephemPair.publicKey));

  const envelopes: E2eeEnvelope['envelopes'] = {};
  for (const [uid, recJwk] of entries) {
    const wrapKey = await deriveEcdhAesKey(
      ephemPair.privateKey,
      recJwk,
      'alfewz-e2ee-v1',
      uid,
      'encrypt'
    );
    const wrapIv = crypto.getRandomValues(new Uint8Array(12));
    const wrappedBuf = await crypto.subtle.encrypt(
      { name: 'AES-GCM', iv: wrapIv },
      wrapKey,
      rawCek
    );
    envelopes[uid] = {
      iv: toBase64(wrapIv),
      wrappedKey: toBase64(new Uint8Array(wrappedBuf)),
    };
  }

  return {
    v: 1,
    ephemPub,
    iv: toBase64(iv),
    ciphertext: toBase64(new Uint8Array(cipherBuf)),
    envelopes,
  };
}

export async function decryptEnvelope<T>(
  envelope: E2eeEnvelope,
  identity: LocalE2eeIdentity
): Promise<T | null> {
  const box = envelope?.envelopes?.[identity.userId];
  if (!box) return null;
  try {
    const unwrapKey = await deriveEcdhAesKey(
      identity.privateKey,
      envelope.ephemPub,
      'alfewz-e2ee-v1',
      identity.userId,
      'decrypt'
    );
    const rawCek = await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: fromBase64(box.iv) },
      unwrapKey,
      fromBase64(box.wrappedKey)
    );
    const cek = await crypto.subtle.importKey(
      'raw',
      rawCek,
      { name: 'AES-GCM', length: 256 },
      false,
      ['decrypt']
    );
    const plainBuf = await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: fromBase64(envelope.iv) },
      cek,
      fromBase64(envelope.ciphertext)
    );
    const json = new TextDecoder().decode(plainBuf);
    return JSON.parse(json) as T;
  } catch {
    return null;
  }
}

export function isE2eeSignalWrapper(raw: unknown): raw is E2eeSignalWrapper {
  if (!raw || typeof raw !== 'object') return false;
  const r = raw as Record<string, unknown>;
  return r.e2ee === true && r.v === 1 && typeof r.ciphertext === 'string' && typeof r.iv === 'string';
}

export async function encryptSignalPayload(
  payload: unknown,
  peerPubJwk: JsonWebKey
): Promise<E2eeSignalWrapper> {
  const ephemPair = await crypto.subtle.generateKey(
    { name: 'ECDH', namedCurve: 'P-256' },
    false,
    ['deriveBits']
  );
  const ephemPub = cleanPublicJwk(await crypto.subtle.exportKey('jwk', ephemPair.publicKey));
  const aesKey = await deriveEcdhAesKey(
    ephemPair.privateKey,
    peerPubJwk,
    'alfewz-live-e2ee-v1',
    'webrtc-signal',
    'encrypt'
  );
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const cipherBuf = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv },
    aesKey,
    utf8(JSON.stringify(payload))
  );
  return {
    e2ee: true,
    v: 1,
    ephemPub,
    iv: toBase64(iv),
    ciphertext: toBase64(new Uint8Array(cipherBuf)),
  };
}

export async function decryptSignalPayload<T>(
  wrapper: E2eeSignalWrapper,
  identity: LocalE2eeIdentity
): Promise<T | null> {
  try {
    const aesKey = await deriveEcdhAesKey(
      identity.privateKey,
      wrapper.ephemPub,
      'alfewz-live-e2ee-v1',
      'webrtc-signal',
      'decrypt'
    );
    const plainBuf = await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: fromBase64(wrapper.iv) },
      aesKey,
      fromBase64(wrapper.ciphertext)
    );
    return JSON.parse(new TextDecoder().decode(plainBuf)) as T;
  } catch {
    return null;
  }
}

async function derivePassphraseKey(
  passphrase: string,
  salt: Uint8Array<ArrayBuffer>,
  usage: 'encrypt' | 'decrypt'
): Promise<CryptoKey> {
  const base = await crypto.subtle.importKey('raw', utf8(passphrase), 'PBKDF2', false, [
    'deriveKey',
  ]);
  return crypto.subtle.deriveKey(
    {
      name: 'PBKDF2',
      salt,
      iterations: 250_000,
      hash: 'SHA-256',
    },
    base,
    { name: 'AES-GCM', length: 256 },
    false,
    [usage]
  );
}

export async function createPassphraseBackup(
  identity: LocalE2eeIdentity,
  passphrase: string
): Promise<Omit<E2eeEncryptedBackup, 'updated_at'>> {
  if (!passphrase || passphrase.length < 8) {
    throw new Error('Recovery passphrase must be at least 8 characters');
  }
  const pkcs8 = new Uint8Array(await crypto.subtle.exportKey('pkcs8', identity.privateKey));
  const secretPayload = JSON.stringify({
    pkcs8: toBase64(pkcs8),
    publicJwk: identity.publicJwk,
  });
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const aesKey = await derivePassphraseKey(passphrase, salt, 'encrypt');
  const cipherBuf = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv },
    aesKey,
    utf8(secretPayload)
  );
  return {
    v: 1,
    salt: toBase64(salt),
    iv: toBase64(iv),
    ciphertext: toBase64(new Uint8Array(cipherBuf)),
    fingerprint: identity.fingerprint,
  };
}

export async function restorePassphraseBackup(
  userId: string,
  backup: E2eeEncryptedBackup,
  passphrase: string
): Promise<LocalE2eeIdentity> {
  const salt = fromBase64(backup.salt);
  const iv = fromBase64(backup.iv);
  const aesKey = await derivePassphraseKey(passphrase, salt, 'decrypt');
  const plainBuf = await crypto.subtle.decrypt(
    { name: 'AES-GCM', iv },
    aesKey,
    fromBase64(backup.ciphertext)
  );
  const parsed = JSON.parse(new TextDecoder().decode(plainBuf)) as {
    pkcs8: string;
    publicJwk: JsonWebKey;
  };
  const privateKey = await crypto.subtle.importKey(
    'pkcs8',
    fromBase64(parsed.pkcs8),
    { name: 'ECDH', namedCurve: 'P-256' },
    true,
    ['deriveBits']
  );
  const publicJwk = cleanPublicJwk(parsed.publicJwk);
  const publicKey = await crypto.subtle.importKey(
    'jwk',
    publicJwk,
    { name: 'ECDH', namedCurve: 'P-256' },
    true,
    []
  );
  const fingerprint = await computePublicFingerprint(publicJwk);
  const identity: LocalE2eeIdentity = {
    userId,
    privateKey,
    publicKey,
    publicJwk,
    fingerprint,
    createdAt: new Date().toISOString(),
  };
  memoryStore.set(userId, identity);
  await idbPutIdentity(identity);
  return identity;
}
