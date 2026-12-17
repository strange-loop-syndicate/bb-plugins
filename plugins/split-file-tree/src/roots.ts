import { createHash } from "node:crypto";

export interface RootRecord {
  hostId: string;
  rootPath: string;
}

export interface RootKvStore {
  get<T>(key: string): Promise<T | undefined>;
  set(key: string, value: unknown): Promise<void>;
}

const MAX_ROOTS = 500;
const KV_KEY = "registered-roots";

const recordById = new Map<string, RootRecord>();
const idByKey = new Map<string, string>();
let backingKv: RootKvStore | null = null;
let persistTimer: ReturnType<typeof setTimeout> | null = null;

function keyOf(hostId: string, rootPath: string): string {
  return `${hostId}\0${rootPath}`;
}

function deterministicRootId(key: string): string {
  return createHash("sha256").update(key).digest("hex").slice(0, 24);
}

function schedulePersist(): void {
  const kv = backingKv;
  if (kv === null || persistTimer !== null) return;
  persistTimer = setTimeout(() => {
    persistTimer = null;
    const entries = [...recordById.entries()];
    void kv.set(KV_KEY, entries).catch(() => undefined);
  }, 50);
}

export async function hydrateRoots(kv: RootKvStore): Promise<void> {
  backingKv = kv;
  try {
    const saved = await kv.get<unknown>(KV_KEY);
    if (!Array.isArray(saved)) return;
    for (const item of saved) {
      if (!Array.isArray(item) || item.length !== 2) continue;
      const [id, record] = item;
      if (
        typeof id !== "string" ||
        id.length === 0 ||
        typeof record !== "object" ||
        record === null
      ) {
        continue;
      }
      const { hostId, rootPath } = record as Partial<RootRecord>;
      if (typeof hostId !== "string" || typeof rootPath !== "string") continue;
      const key = keyOf(hostId, rootPath);
      if (recordById.size >= MAX_ROOTS) break;
      recordById.set(id, { hostId, rootPath });
      idByKey.set(key, id);
    }
  } catch {
    // Corrupt or missing KV state starts fresh; new threadRoots calls repopulate it.
  }
}

export function registerRoot(hostId: string, rootPath: string): string {
  const key = keyOf(hostId, rootPath);
  const existing = idByKey.get(key);
  if (existing !== undefined) return existing;

  if (recordById.size >= MAX_ROOTS) {
    const oldestId = recordById.keys().next().value;
    if (oldestId !== undefined) {
      const oldest = recordById.get(oldestId);
      recordById.delete(oldestId);
      if (oldest !== undefined) idByKey.delete(keyOf(oldest.hostId, oldest.rootPath));
    }
  }

  const id = deterministicRootId(key);
  recordById.set(id, { hostId, rootPath });
  idByKey.set(key, id);
  schedulePersist();
  return id;
}

export function resolveRoot(rootId: string): RootRecord | undefined {
  return recordById.get(rootId);
}

export function clearRootsForTests(): void {
  if (persistTimer !== null) {
    clearTimeout(persistTimer);
    persistTimer = null;
  }
  recordById.clear();
  idByKey.clear();
  backingKv = null;
}
