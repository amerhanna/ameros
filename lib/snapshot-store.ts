"use client";

export interface SnapshotMetadata {
  key: string;
  projectId: string;
  depsHash: string;
  packageManager: "npm" | "pnpm" | "yarn";
  byteLength: number;
  createdAt: number;
  lastUsedAt: number;
}

export interface SnapshotRecord extends SnapshotMetadata {
  binary: Uint8Array;
}

const DB_NAME = "AmerOS_WebContainerSnapshots";
const DB_VERSION = 1;
const METADATA_STORE = "metadata";
const SNAPSHOTS_STORE = "snapshots";

function openSnapshotDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === "undefined") {
      reject(new Error("IndexedDB is not available in this environment."));
      return;
    }

    const request = indexedDB.open(DB_NAME, DB_VERSION);

    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(METADATA_STORE)) {
        db.createObjectStore(METADATA_STORE, { keyPath: "projectId" });
      }
      if (!db.objectStoreNames.contains(SNAPSHOTS_STORE)) {
        const snapshotsStore = db.createObjectStore(SNAPSHOTS_STORE, { keyPath: "key" });
        snapshotsStore.createIndex("byProjectId", "projectId", { unique: false });
      }
    };

    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error("Failed to open snapshot database."));
  });
}

function buildSnapshotKey(projectId: string, depsHash: string): string {
  return `${projectId}:${depsHash}`;
}

export async function getSnapshot(projectId: string, depsHash: string): Promise<SnapshotRecord | null> {
  const db = await openSnapshotDb();
  const key = buildSnapshotKey(projectId, depsHash);

  return new Promise((resolve, reject) => {
    const tx = db.transaction([SNAPSHOTS_STORE, METADATA_STORE], "readwrite");
    const snapshotsStore = tx.objectStore(SNAPSHOTS_STORE);
    const metadataStore = tx.objectStore(METADATA_STORE);
    const req = snapshotsStore.get(key);

    let result: SnapshotRecord | null = null;

    req.onsuccess = () => {
      const raw = req.result as SnapshotRecord | undefined;
      if (!raw || !raw.binary) {
        return;
      }

      const binary =
        raw.binary instanceof Uint8Array
          ? raw.binary
          : new Uint8Array(raw.binary as ArrayBufferLike);

      const now = Date.now();
      result = {
        ...raw,
        binary,
        lastUsedAt: now,
      };

      snapshotsStore.put(result);
      const { binary: _ignored, ...meta } = result;
      metadataStore.put(meta);
    };

    tx.oncomplete = () => {
      db.close();
      resolve(result);
    };
    tx.onerror = () => {
      db.close();
      reject(tx.error ?? new Error("Failed to read snapshot from IndexedDB."));
    };
  });
}

export async function saveSnapshot(params: {
  projectId: string;
  depsHash: string;
  packageManager: "npm" | "pnpm" | "yarn";
  binary: Uint8Array;
}): Promise<SnapshotMetadata> {
  const db = await openSnapshotDb();
  const now = Date.now();
  const key = buildSnapshotKey(params.projectId, params.depsHash);
  const metadata: SnapshotMetadata = {
    key,
    projectId: params.projectId,
    depsHash: params.depsHash,
    packageManager: params.packageManager,
    byteLength: params.binary.byteLength,
    createdAt: now,
    lastUsedAt: now,
  };
  const record: SnapshotRecord = {
    ...metadata,
    binary: params.binary,
  };

  return new Promise((resolve, reject) => {
    const tx = db.transaction([SNAPSHOTS_STORE, METADATA_STORE], "readwrite");
    const snapshotsStore = tx.objectStore(SNAPSHOTS_STORE);
    const metadataStore = tx.objectStore(METADATA_STORE);
    const index = snapshotsStore.index("byProjectId");

    // Prune older dependency-hash snapshots for the same project so cache doesn't grow unbounded.
    const cursorReq = index.openCursor(IDBKeyRange.only(params.projectId));
    cursorReq.onsuccess = () => {
      const cursor = cursorReq.result;
      if (cursor) {
        if (cursor.primaryKey !== key) {
          cursor.delete();
        }
        cursor.continue();
      } else {
        snapshotsStore.put(record);
        metadataStore.put(metadata);
      }
    };

    tx.oncomplete = () => {
      db.close();
      resolve(metadata);
    };
    tx.onerror = () => {
      db.close();
      reject(tx.error ?? new Error("Failed to save snapshot to IndexedDB."));
    };
  });
}

export async function getSnapshotMetaByProject(projectId: string): Promise<SnapshotMetadata | null> {
  const db = await openSnapshotDb();

  return new Promise((resolve, reject) => {
    const tx = db.transaction(METADATA_STORE, "readonly");
    const store = tx.objectStore(METADATA_STORE);
    const req = store.get(projectId);

    req.onsuccess = () => {
      resolve((req.result as SnapshotMetadata | undefined) ?? null);
    };
    tx.oncomplete = () => db.close();
    tx.onerror = () => {
      db.close();
      reject(tx.error ?? new Error("Failed to read snapshot metadata."));
    };
  });
}

export async function listAllSnapshotMetadata(): Promise<SnapshotMetadata[]> {
  const db = await openSnapshotDb();

  return new Promise((resolve, reject) => {
    const tx = db.transaction(METADATA_STORE, "readonly");
    const store = tx.objectStore(METADATA_STORE);
    const req = store.getAll();

    req.onsuccess = () => {
      resolve((req.result as SnapshotMetadata[] | undefined) ?? []);
    };
    tx.oncomplete = () => db.close();
    tx.onerror = () => {
      db.close();
      reject(tx.error ?? new Error("Failed to list snapshot metadata."));
    };
  });
}

export async function deleteProjectSnapshots(projectId: string): Promise<void> {
  const db = await openSnapshotDb();

  return new Promise((resolve, reject) => {
    const tx = db.transaction([SNAPSHOTS_STORE, METADATA_STORE], "readwrite");
    const snapshotsStore = tx.objectStore(SNAPSHOTS_STORE);
    const metadataStore = tx.objectStore(METADATA_STORE);
    const index = snapshotsStore.index("byProjectId");

    metadataStore.delete(projectId);

    const cursorReq = index.openCursor(IDBKeyRange.only(projectId));
    cursorReq.onsuccess = () => {
      const cursor = cursorReq.result;
      if (cursor) {
        cursor.delete();
        cursor.continue();
      }
    };

    tx.oncomplete = () => {
      db.close();
      resolve();
    };
    tx.onerror = () => {
      db.close();
      reject(tx.error ?? new Error("Failed to delete project snapshots."));
    };
  });
}

export async function clearAllSnapshots(): Promise<void> {
  const db = await openSnapshotDb();

  return new Promise((resolve, reject) => {
    const tx = db.transaction([SNAPSHOTS_STORE, METADATA_STORE], "readwrite");
    tx.objectStore(SNAPSHOTS_STORE).clear();
    tx.objectStore(METADATA_STORE).clear();

    tx.oncomplete = () => {
      db.close();
      resolve();
    };
    tx.onerror = () => {
      db.close();
      reject(tx.error ?? new Error("Failed to clear snapshot database."));
    };
  });
}
