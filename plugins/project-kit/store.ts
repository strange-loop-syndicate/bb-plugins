import type { BbPluginApi } from "@get-bb/plugin-sdk";
import { randomUUID } from "node:crypto";
import type { Role, Rule } from "./contract";

type RoleRow = Omit<Role, "threads">;

export function openStore(storage: BbPluginApi["storage"]) {
  const db = storage.database();
  // An empty role or project in a rule means any role or any project.
  storage.migrate(db, [
    `CREATE TABLE roles (id TEXT PRIMARY KEY, name TEXT NOT NULL UNIQUE COLLATE NOCASE,
      text TEXT NOT NULL, version INTEGER NOT NULL)`,
    `CREATE TABLE rules (skill TEXT NOT NULL, role TEXT NOT NULL, project TEXT NOT NULL,
      PRIMARY KEY (skill, role, project))`,
    `CREATE TABLE threads (id TEXT PRIMARY KEY, role TEXT)`,
  ]);

  const role = (id: string | null | undefined) =>
    id
      ? (db.prepare(`SELECT * FROM roles WHERE id = ?`).get(id) as
          RoleRow | undefined)
      : undefined;
  const choice = (thread: string) =>
    db.prepare(`SELECT role FROM threads WHERE id = ?`).get(thread) as
      { role: string | null } | undefined;

  const store = {
    role,
    roles: () =>
      db
        .prepare(
          `SELECT roles.*, (SELECT COUNT(*) FROM threads WHERE role = roles.id) AS threads
            FROM roles ORDER BY name`,
        )
        .all() as Role[],
    saveRole(input: {
      id: string | null;
      name: string;
      text: string;
      version: number;
    }) {
      const twin = db
        .prepare(`SELECT id FROM roles WHERE name = ?`)
        .get(input.name) as { id: string } | undefined;
      if (twin && twin.id !== input.id)
        throw new Error("Another role has this name.");
      const id = input.id ?? randomUUID();
      if (input.id === null)
        db.prepare(`INSERT INTO roles VALUES (?, ?, ?, 1)`).run(
          id,
          input.name,
          input.text,
        );
      else if (
        !db
          .prepare(
            `UPDATE roles SET name = ?, text = ?, version = version + 1 WHERE id = ? AND version = ?`,
          )
          .run(input.name, input.text, id, input.version).changes
      )
        throw new Error(
          "This role changed or was deleted in another window. Copy your text, then reload the page.",
        );
      return store.roles().find((r) => r.id === id)!;
    },
    deleteRole: db.transaction((id: string) => {
      db.prepare(`DELETE FROM rules WHERE role = ?`).run(id);
      db.prepare(`UPDATE threads SET role = NULL WHERE role = ?`).run(id);
      db.prepare(`DELETE FROM roles WHERE id = ?`).run(id);
    }),

    rules: () =>
      (
        db.prepare(`SELECT * FROM rules ORDER BY rowid`).all() as {
          skill: string;
          role: string;
          project: string;
        }[]
      ).map((r) => ({
        skill: r.skill,
        roleId: r.role || null,
        projectId: r.project || null,
      })),
    /** The names of the skills that a thread gets, in order. */
    skillsOf: (thread: string, project: string) =>
      db
        .prepare(
          `SELECT DISTINCT skill FROM rules WHERE project IN ('', ?)
            AND role IN ('', (SELECT role FROM threads WHERE id = ?)) ORDER BY skill`,
        )
        .pluck()
        .all(project, thread) as string[],
    /** Saves who gets a skill. Throws when the owner's page showed another list than the stored one. */
    setRules: db.transaction((skill: string, shown: Rule[], rules: Rule[]) => {
      const held = store.rules().filter((r) => r.skill === skill);
      const text = (list: Rule[]) =>
        JSON.stringify(list.map((r) => [r.roleId, r.projectId]));
      if (text(held) !== text(shown))
        throw new Error(
          "Who gets this skill changed in another window. Look at it again, then repeat your change.",
        );
      db.prepare(`DELETE FROM rules WHERE skill = ?`).run(skill);
      const add = db.prepare(`INSERT OR IGNORE INTO rules VALUES (?, ?, ?)`);
      for (const r of rules) add.run(skill, r.roleId ?? "", r.projectId ?? "");
    }),

    threadRole: (thread: string) => role(choice(thread)?.role),
    setThread(thread: string, roleId: string | null) {
      db.prepare(`INSERT OR REPLACE INTO threads VALUES (?, ?)`).run(
        thread,
        roleId,
      );
    },
    /** Gives a thread its first role. A thread that already has a choice keeps it. */
    adopt(thread: string, roleId: string | null) {
      db.prepare(`INSERT OR IGNORE INTO threads VALUES (?, ?)`).run(
        thread,
        roleId,
      );
    },
    /** A fork keeps the role that its source has at that moment, also when that is no role. */
    adoptFork(thread: string, source: string | null) {
      if (source !== null) store.adopt(thread, choice(source)?.role ?? null);
    },
    forget(thread: string) {
      db.prepare(`DELETE FROM threads WHERE id = ?`).run(thread);
    },
  };
  return store;
}
