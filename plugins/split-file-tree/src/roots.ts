import { randomUUID } from "node:crypto";

interface RootRecord {
  hostId: string;
  rootPath: string;
}

const MAX_ROOTS = 500;
const recordById = new Map<string, RootRecord>();
const idByKey = new Map<string, string>();

function keyOf(hostId: string, rootPath: string): string {
  return `${hostId}\0${rootPath}`;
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

  const id = randomUUID();
  recordById.set(id, { hostId, rootPath });
  idByKey.set(key, id);
  return id;
}

export function resolveRoot(rootId: string): RootRecord | undefined {
  return recordById.get(rootId);
}
