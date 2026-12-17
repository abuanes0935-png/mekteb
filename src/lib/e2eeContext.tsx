import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { apiFetch, useAppData } from './api.tsx';
import {
  createPassphraseBackup,
  decryptEnvelope,
  decryptSignalPayload,
  encryptEnvelope,
  encryptSignalPayload,
  ensureUserE2eeIdentity,
  isE2eeSignalWrapper,
  restorePassphraseBackup,
  type LocalE2eeIdentity,
} from './e2ee.ts';
import type {
  E2eeEncryptedBackup,
  E2eeEnvelope,
  E2eePublicKeyRecord,
  E2eeSignalWrapper,
  Role,
} from '../shared/types.ts';

interface E2eeContextValue {
  ready: boolean;
  identity: LocalE2eeIdentity | null;
  fingerprint: string;
  publicKeyJwk: JsonWebKey | null;
  peerKeys: Record<string, E2eePublicKeyRecord>;
  serverBackup: E2eeEncryptedBackup | null;
  hasKeyMismatchWithBackup: boolean;
  refreshKeys: () => Promise<void>;
  getRecipientKeysForRole: (targetRole: Role, extraUserIds?: string[]) => Record<string, JsonWebKey>;
  encryptMessagePayload: (
    payload: unknown,
    recipientKeys: Record<string, JsonWebKey>
  ) => Promise<E2eeEnvelope>;
  decryptEnvelopeForMe: <T>(envelope?: E2eeEnvelope | null) => Promise<T | null>;
  encryptSignalForPeer: (payload: unknown, peerPubJwk: JsonWebKey) => Promise<E2eeSignalWrapper>;
  decryptSignalFromPeer: <T>(raw: unknown) => Promise<T | null>;
  savePassphraseBackup: (passphrase: string) => Promise<void>;
  restoreFromBackup: (passphrase: string) => Promise<void>;
}

const E2eeContext = createContext<E2eeContextValue | null>(null);

export function E2eeProvider({ role, children }: { role: Role; children: React.ReactNode }) {
  const { data } = useAppData();
  const userId = data?.user?.id;

  const [identity, setIdentity] = useState<LocalE2eeIdentity | null>(null);
  const [peerKeys, setPeerKeys] = useState<Record<string, E2eePublicKeyRecord>>({});
  const [serverBackup, setServerBackup] = useState<E2eeEncryptedBackup | null>(null);
  const [ready, setReady] = useState(false);

  const refreshKeys = useCallback(async () => {
    if (!userId) return;
    try {
      const [keysRes, backupRes] = await Promise.all([
        apiFetch<{ keys: Record<string, E2eePublicKeyRecord> }>('/api/e2ee/keys', { role }),
        apiFetch<{ backup: E2eeEncryptedBackup | null }>('/api/e2ee/backup', { role }),
      ]);
      setPeerKeys(keysRes.keys ?? {});
      setServerBackup(backupRes.backup ?? null);
    } catch {
      // ignore transient key fetch failure
    }
  }, [role, userId]);

  useEffect(() => {
    if (!userId) return;
    let cancelled = false;
    async function init() {
      try {
        const id = await ensureUserE2eeIdentity(userId!);
        if (cancelled) return;
        setIdentity(id);

        await apiFetch<{ key: E2eePublicKeyRecord }>('/api/e2ee/public-key', {
          method: 'POST',
          role,
          body: JSON.stringify({ public_key: id.publicJwk }),
        });

        const [keysRes, backupRes] = await Promise.all([
          apiFetch<{ keys: Record<string, E2eePublicKeyRecord> }>('/api/e2ee/keys', { role }),
          apiFetch<{ backup: E2eeEncryptedBackup | null }>('/api/e2ee/backup', { role }),
        ]);
        if (cancelled) return;
        setPeerKeys(keysRes.keys ?? {});
        setServerBackup(backupRes.backup ?? null);
      } catch {
        // non-blocking init fallback
      } finally {
        if (!cancelled) setReady(true);
      }
    }
    void init();
    return () => {
      cancelled = true;
    };
  }, [role, userId]);

  const getRecipientKeysForRole = useCallback(
    (targetRole: Role, extraUserIds: string[] = []) => {
      const out: Record<string, JsonWebKey> = {};
      if (identity) {
        out[identity.userId] = identity.publicJwk;
      }
      const people = data?.people ?? [];
      for (const person of people) {
        if (!person.is_active) continue;
        const matchesRole =
          person.roles.includes(targetRole) ||
          (targetRole === 'admin' && person.roles.includes('owner'));
        if (matchesRole || extraUserIds.includes(person.id)) {
          const rec = peerKeys[person.id];
          if (rec?.public_key) {
            out[person.id] = rec.public_key;
          }
        }
      }
      for (const extraId of extraUserIds) {
        const rec = peerKeys[extraId];
        if (rec?.public_key) {
          out[extraId] = rec.public_key;
        }
      }
      return out;
    },
    [data?.people, identity, peerKeys]
  );

  const encryptMessagePayload = useCallback(
    (payload: unknown, recipientKeys: Record<string, JsonWebKey>) =>
      encryptEnvelope(payload, recipientKeys),
    []
  );

  const decryptEnvelopeForMe = useCallback(
    async <T,>(envelope?: E2eeEnvelope | null): Promise<T | null> => {
      if (!envelope || !identity) return null;
      return decryptEnvelope<T>(envelope, identity);
    },
    [identity]
  );

  const encryptSignalForPeer = useCallback(
    (payload: unknown, peerPubJwk: JsonWebKey) => encryptSignalPayload(payload, peerPubJwk),
    []
  );

  const decryptSignalFromPeer = useCallback(
    async <T,>(raw: unknown): Promise<T | null> => {
      if (!raw) return null;
      if (isE2eeSignalWrapper(raw)) {
        if (!identity) return null;
        return decryptSignalPayload<T>(raw, identity);
      }
      return raw as T;
    },
    [identity]
  );

  const savePassphraseBackup = useCallback(
    async (passphrase: string) => {
      if (!identity) throw new Error('E2EE identity not ready');
      const payload = await createPassphraseBackup(identity, passphrase);
      const res = await apiFetch<{ backup: E2eeEncryptedBackup }>('/api/e2ee/backup', {
        method: 'POST',
        role,
        body: JSON.stringify(payload),
      });
      setServerBackup(res.backup);
    },
    [identity, role]
  );

  const restoreFromBackup = useCallback(
    async (passphrase: string) => {
      if (!userId || !serverBackup) throw new Error('No encrypted backup found on server');
      const restored = await restorePassphraseBackup(userId, serverBackup, passphrase);
      setIdentity(restored);
      await apiFetch<{ key: E2eePublicKeyRecord }>('/api/e2ee/public-key', {
        method: 'POST',
        role,
        body: JSON.stringify({ public_key: restored.publicJwk }),
      });
      await refreshKeys();
    },
    [refreshKeys, role, serverBackup, userId]
  );

  const hasKeyMismatchWithBackup = Boolean(
    identity && serverBackup && serverBackup.fingerprint !== identity.fingerprint
  );

  const value = useMemo<E2eeContextValue>(
    () => ({
      ready,
      identity,
      fingerprint: identity?.fingerprint ?? '',
      publicKeyJwk: identity?.publicJwk ?? null,
      peerKeys,
      serverBackup,
      hasKeyMismatchWithBackup,
      refreshKeys,
      getRecipientKeysForRole,
      encryptMessagePayload,
      decryptEnvelopeForMe,
      encryptSignalForPeer,
      decryptSignalFromPeer,
      savePassphraseBackup,
      restoreFromBackup,
    }),
    [
      decryptEnvelopeForMe,
      decryptSignalFromPeer,
      encryptMessagePayload,
      encryptSignalForPeer,
      getRecipientKeysForRole,
      hasKeyMismatchWithBackup,
      identity,
      peerKeys,
      ready,
      refreshKeys,
      restoreFromBackup,
      savePassphraseBackup,
      serverBackup,
    ]
  );

  return <E2eeContext.Provider value={value}>{children}</E2eeContext.Provider>;
}

export function useOptionalE2ee(): E2eeContextValue | null {
  return useContext(E2eeContext);
}

export function useE2ee(): E2eeContextValue {
  const ctx = useContext(E2eeContext);
  if (!ctx) throw new Error('useE2ee must be used inside E2eeProvider');
  return ctx;
}
