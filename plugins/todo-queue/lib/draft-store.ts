// What the user has picked and typed in a todo's answer form, kept in the
// browser until it is sent. The form can go away under the user's hands: the
// page or the plugin reloads, or they look at another thread and come back.
// None of that may cost them a half-written answer.

import type { AttachedImage } from "../shared/model";

/** One question's part of an unsent answer. */
export interface StoredAnswer {
  /** The question's wording, to tell when an update replaced the question. */
  ask: string | null;
  option: number | null;
  text: string;
  noteOpen: boolean;
  /** Images already uploaded to BB; absent in answers kept before images. */
  images?: AttachedImage[];
}

export interface StoredForm {
  /** Stands for the questions and options the picks were made against. */
  key: string;
  answers: StoredAnswer[];
}

/** An unsent answer older than this is dropped: the todo is long gone. */
export const DRAFT_MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000;

function prefixOf(pluginId: string): string {
  return `${pluginId}:draft:`;
}

function isStoredImage(value: unknown): value is AttachedImage {
  if (typeof value !== "object" || value === null) return false;
  const { path, name, mimeType, sourceProjectId } = value as Record<string, unknown>;
  return (
    typeof path === "string" &&
    path !== "" &&
    typeof name === "string" &&
    (mimeType === null || typeof mimeType === "string") &&
    (sourceProjectId === null || typeof sourceProjectId === "string")
  );
}

function isStoredAnswer(value: unknown): value is StoredAnswer {
  if (typeof value !== "object" || value === null) return false;
  const { ask, option, text, noteOpen, images } = value as Record<string, unknown>;
  return (
    (images === undefined || (Array.isArray(images) && images.every(isStoredImage))) &&
    (ask === null || typeof ask === "string") &&
    (option === null || (typeof option === "number" && Number.isInteger(option))) &&
    typeof text === "string" &&
    typeof noteOpen === "boolean"
  );
}

function parse(raw: string, nowMs: number): StoredForm | null {
  const value: unknown = JSON.parse(raw);
  if (typeof value !== "object" || value === null) return null;
  const { key, answers, atMs } = value as Record<string, unknown>;
  if (typeof key !== "string" || typeof atMs !== "number") return null;
  if (nowMs - atMs > DRAFT_MAX_AGE_MS) return null;
  if (!Array.isArray(answers) || !answers.every(isStoredAnswer)) return null;
  return { key, answers };
}

/** The unsent answer kept for a todo, or null when there is none. */
export function loadDraft(
  pluginId: string,
  todoId: number,
  nowMs: number,
): StoredForm | null {
  try {
    const raw = window.localStorage.getItem(`${prefixOf(pluginId)}${todoId}`);
    return raw === null ? null : parse(raw, nowMs);
  } catch {
    // Unreadable or blocked storage only costs the kept answer.
    return null;
  }
}

/** Keep an unsent answer, or forget it with null. */
export function saveDraft(
  pluginId: string,
  todoId: number,
  form: StoredForm | null,
  nowMs: number,
): void {
  const storageKey = `${prefixOf(pluginId)}${todoId}`;
  try {
    if (form === null) window.localStorage.removeItem(storageKey);
    else {
      window.localStorage.setItem(
        storageKey,
        JSON.stringify({ ...form, atMs: nowMs }),
      );
    }
  } catch {
    // Same as above: the form still works, it is only not kept.
  }
}

/** Drop every kept answer: the user turned keeping them off. */
export function clearDrafts(pluginId: string): void {
  const prefix = prefixOf(pluginId);
  try {
    const kept: string[] = [];
    for (let index = 0; index < window.localStorage.length; index += 1) {
      const storageKey = window.localStorage.key(index);
      if (storageKey !== null && storageKey.startsWith(prefix)) kept.push(storageKey);
    }
    for (const storageKey of kept) window.localStorage.removeItem(storageKey);
  } catch {
    // Nothing to clear where storage is blocked.
  }
}

/** Drop the unsent answers that are too old or unreadable. */
export function sweepDrafts(pluginId: string, nowMs: number): void {
  const prefix = prefixOf(pluginId);
  try {
    const stale: string[] = [];
    for (let index = 0; index < window.localStorage.length; index += 1) {
      const storageKey = window.localStorage.key(index);
      if (storageKey === null || !storageKey.startsWith(prefix)) continue;
      let kept: StoredForm | null = null;
      try {
        kept = parse(window.localStorage.getItem(storageKey) ?? "", nowMs);
      } catch {
        kept = null;
      }
      if (kept === null) stale.push(storageKey);
    }
    for (const storageKey of stale) window.localStorage.removeItem(storageKey);
  } catch {
    // Nothing to clean where storage is blocked.
  }
}
