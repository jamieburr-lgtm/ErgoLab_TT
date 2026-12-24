import type { RecordedSession } from '../types/ergometer';
import type { TrialCheckpoint } from './trialCheckpoint';

const DB_NAME = 'ergolab_tt_research_db_v1';
const DB_VERSION = 1;
const STORE_SESSIONS = 'sessions';
const STORE_META = 'meta';

const LEGACY_SESSIONS_KEY = 'ergolab_tt_sessions_v1';
const LEGACY_CHECKPOINT_KEY = 'ergolab_tt_live_checkpoint_v1';

export interface StorageDiagnostics {
  engine: 'IndexedDB' | 'localStorage';
  usedBytes: number | null;
  quotaBytes: number | null;
  sessionCount: number;
}

let dbPromise: Promise<IDBDatabase | null> | null = null;

function isIndexedDbAvailable(): boolean {
  return typeof window !== 'undefined' && typeof window.indexedDB !== 'undefined';
}

function openResearchDb(): Promise<IDBDatabase | null> {
  if (!isIndexedDbAvailable()) return Promise.resolve(null);
  if (dbPromise) return dbPromise;

  dbPromise = new Promise<IDBDatabase | null>((resolve) => {
    try {
      const req = window.indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE_SESSIONS)) {
          db.createObjectStore(STORE_SESSIONS, { keyPath: 'id' });
        }
        if (!db.objectStoreNames.contains(STORE_META)) {
          db.createObjectStore(STORE_META, { keyPath: 'key' });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => {
        dbPromise = null;
        resolve(null);
      };
      req.onblocked = () => {
        dbPromise = null;
        resolve(null);
      };
    } catch {
      dbPromise = null;
      resolve(null);
    }
  });

  return dbPromise;
}

function txPromise<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

function waitTransaction(tx: IDBTransaction): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error);
  });
}

function readLegacyLocalSessions(): RecordedSession[] {
  try {
    const raw = window.localStorage.getItem(LEGACY_SESSIONS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as RecordedSession[];
    return Array.isArray(parsed) ? parsed.filter((s) => s && typeof s.id === 'string' && s.ttAnalysis) : [];
  } catch {
    return [];
  }
}

function sortSessionsNewestFirst(list: RecordedSession[]): RecordedSession[] {
  return [...list].sort((a, b) => (b.createdAtIso || '').localeCompare(a.createdAtIso || ''));
}

/**
 * Loads all recorded sessions from IndexedDB (migrating any legacy localStorage sessions
 * automatically on first run and freeing localStorage space). Falls back gracefully to
 * localStorage if IndexedDB is blocked in private browsing.
 */
export async function loadAllSessionsFromDb(): Promise<{
  sessions: RecordedSession[];
  engine: 'IndexedDB' | 'localStorage';
  migratedCount: number;
}> {
  const db = await openResearchDb();
  const legacy = typeof window !== 'undefined' ? readLegacyLocalSessions() : [];

  if (!db) {
    return {
      sessions: sortSessionsNewestFirst(legacy),
      engine: 'localStorage',
      migratedCount: 0,
    };
  }

  try {
    const readTx = db.transaction(STORE_SESSIONS, 'readonly');
    const existing = (await txPromise(readTx.objectStore(STORE_SESSIONS).getAll())) as RecordedSession[];
    const existingMap = new Map<string, RecordedSession>();
    for (const s of existing) {
      if (s && typeof s.id === 'string' && s.ttAnalysis) {
        existingMap.set(s.id, s);
      }
    }

    let migratedCount = 0;
    if (legacy.length > 0) {
      const writeTx = db.transaction([STORE_SESSIONS, STORE_META], 'readwrite');
      const sStore = writeTx.objectStore(STORE_SESSIONS);
      for (const s of legacy) {
        if (!existingMap.has(s.id)) {
          sStore.put(s);
          existingMap.set(s.id, s);
          migratedCount += 1;
        }
      }
      writeTx.objectStore(STORE_META).put({
        key: 'legacy_migration_v1',
        migratedAtIso: new Date().toISOString(),
        migratedCount,
      });
      await waitTransaction(writeTx);
      // Safely clear heavy legacy localStorage sessions key now that IndexedDB holds all records
      try {
        window.localStorage.removeItem(LEGACY_SESSIONS_KEY);
      } catch {
        // Ignore
      }
    }

    return {
      sessions: sortSessionsNewestFirst(Array.from(existingMap.values())),
      engine: 'IndexedDB',
      migratedCount,
    };
  } catch {
    return {
      sessions: sortSessionsNewestFirst(legacy),
      engine: 'localStorage',
      migratedCount: 0,
    };
  }
}

export async function putSessionToDb(session: RecordedSession): Promise<boolean> {
  const db = await openResearchDb();
  if (!db) {
    try {
      const cur = readLegacyLocalSessions().filter((s) => s.id !== session.id);
      window.localStorage.setItem(LEGACY_SESSIONS_KEY, JSON.stringify([session, ...cur]));
      return true;
    } catch {
      return false;
    }
  }
  try {
    const tx = db.transaction(STORE_SESSIONS, 'readwrite');
    tx.objectStore(STORE_SESSIONS).put(session);
    await waitTransaction(tx);
    return true;
  } catch {
    return false;
  }
}

export async function putSessionsBulkToDb(sessions: RecordedSession[]): Promise<boolean> {
  if (sessions.length === 0) return true;
  const db = await openResearchDb();
  if (!db) {
    try {
      const existing = readLegacyLocalSessions();
      const map = new Map<string, RecordedSession>();
      for (const s of existing) map.set(s.id, s);
      for (const s of sessions) map.set(s.id, s);
      window.localStorage.setItem(
        LEGACY_SESSIONS_KEY,
        JSON.stringify(sortSessionsNewestFirst(Array.from(map.values())))
      );
      return true;
    } catch {
      return false;
    }
  }
  try {
    const tx = db.transaction(STORE_SESSIONS, 'readwrite');
    const store = tx.objectStore(STORE_SESSIONS);
    for (const s of sessions) {
      store.put(s);
    }
    await waitTransaction(tx);
    return true;
  } catch {
    return false;
  }
}

export async function deleteSessionFromDb(sessionId: string): Promise<boolean> {
  const db = await openResearchDb();
  if (!db) {
    try {
      const next = readLegacyLocalSessions().filter((s) => s.id !== sessionId);
      window.localStorage.setItem(LEGACY_SESSIONS_KEY, JSON.stringify(next));
      return true;
    } catch {
      return false;
    }
  }
  try {
    const tx = db.transaction(STORE_SESSIONS, 'readwrite');
    tx.objectStore(STORE_SESSIONS).delete(sessionId);
    await waitTransaction(tx);
    return true;
  } catch {
    return false;
  }
}

export async function saveCheckpointToDb(checkpoint: TrialCheckpoint): Promise<void> {
  if (!checkpoint.samples || checkpoint.samples.length < 3) return;
  const db = await openResearchDb();
  if (!db) {
    try {
      window.localStorage.setItem(LEGACY_CHECKPOINT_KEY, JSON.stringify(checkpoint));
    } catch {
      // Ignore quota errors on fallback
    }
    return;
  }
  try {
    const tx = db.transaction(STORE_META, 'readwrite');
    tx.objectStore(STORE_META).put({ key: 'live_checkpoint', value: checkpoint });
    await waitTransaction(tx);
  } catch {
    // Non-fatal during live telemetry
  }
}

export async function loadCheckpointFromDb(): Promise<TrialCheckpoint | null> {
  const db = await openResearchDb();
  if (db) {
    try {
      const tx = db.transaction(STORE_META, 'readonly');
      const rec = (await txPromise(tx.objectStore(STORE_META).get('live_checkpoint'))) as
        | { key: string; value?: TrialCheckpoint }
        | undefined;
      if (rec?.value && Array.isArray(rec.value.samples) && rec.value.samples.length >= 3) {
        return rec.value;
      }
    } catch {
      // Fall through to check legacy localStorage checkpoint
    }
  }
  // Check legacy localStorage checkpoint for backward compatibility
  try {
    const raw = window.localStorage.getItem(LEGACY_CHECKPOINT_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as TrialCheckpoint;
    if (parsed && Array.isArray(parsed.samples) && parsed.samples.length >= 3) {
      return parsed;
    }
    return null;
  } catch {
    return null;
  }
}

export async function clearCheckpointFromDb(): Promise<void> {
  try {
    window.localStorage.removeItem(LEGACY_CHECKPOINT_KEY);
  } catch {
    // Ignore
  }
  const db = await openResearchDb();
  if (!db) return;
  try {
    const tx = db.transaction(STORE_META, 'readwrite');
    tx.objectStore(STORE_META).delete('live_checkpoint');
    await waitTransaction(tx);
  } catch {
    // Ignore
  }
}

export async function getStorageDiagnostics(sessionCount: number): Promise<StorageDiagnostics> {
  const db = await openResearchDb();
  const engine: 'IndexedDB' | 'localStorage' = db ? 'IndexedDB' : 'localStorage';
  let usedBytes: number | null = null;
  let quotaBytes: number | null = null;

  if (typeof navigator !== 'undefined' && navigator.storage && typeof navigator.storage.estimate === 'function') {
    try {
      const est = await navigator.storage.estimate();
      usedBytes = typeof est.usage === 'number' ? est.usage : null;
      quotaBytes = typeof est.quota === 'number' ? est.quota : null;
    } catch {
      // Ignore estimate errors
    }
  }

  return { engine, usedBytes, quotaBytes, sessionCount };
}

export function formatStorageBytes(bytes: number | null): string {
  if (bytes === null || !Number.isFinite(bytes) || bytes < 0) return '—';
  if (bytes < 1024) return `${Math.round(bytes)} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}
