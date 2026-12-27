import {
  definePluginApp,
  experimental_THREAD_INFO_ROW_GROUPS,
  useRealtime,
  useRpc,
} from "@get-bb/plugin-sdk/app";
import { useEffect, useRef, useState } from "react";
import { ICON, RoleAction, RolePicker, RoleRow } from "./composer";
import {
  CHANGED,
  ROLE_REACHES,
  SKILL_REACHES,
  isEveryone,
  messageOf,
  ROLE_TEXT_LIMIT,
  type Page,
  type Role,
  type Rule,
  type Skill,
  type rpcContract,
} from "./contract";
import { OverviewTab } from "./overview";
import {
  Ask,
  describeRule,
  isGlobal,
  listOf,
  Select,
  SkillSet,
  useChange,
} from "./skills";
import "./app.css";

type Draft = Pick<Role, "name" | "text" | "version"> & { id: string | null };
const EMPTY: Draft = { id: null, name: "", text: "", version: 0 };

function RolesTab({ page, reload }: { page: Page; reload: () => unknown }) {
  const rpc = useRpc<typeof rpcContract>();
  const [selected, setSelected] = useState<string | null | undefined>(
    page.roles[0]?.id,
  );
  const [draft, setDraft] = useState<Draft>();
  const [problem, setProblem] = useState("");
  const [saved, setSaved] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [busy, setBusy] = useState(false);

  const stored = page.roles.find((r) => r.id === selected);
  const role = draft ?? stored ?? (selected === null ? EMPTY : undefined);
  const editing = draft !== undefined;
  const losing = page.skills.filter((s) =>
    s.rules.some((r) => r.roleId === selected),
  ).length;

  function open(id: string | null | undefined) {
    setSelected(id);
    setDraft(undefined);
    setProblem("");
    setSaved(false);
    setDeleting(false);
  }
  function edit(change: Partial<Draft>) {
    if (role) setDraft({ ...role, ...change });
    setSaved(false);
  }
  async function run(work: () => Promise<string | undefined>) {
    setBusy(true);
    setProblem("");
    try {
      const next = await work();
      await reload();
      open(next);
      setSaved(next !== undefined);
    } catch (error) {
      setProblem(messageOf(error));
    } finally {
      setBusy(false);
    }
  }
  const save = () =>
    run(async () => {
      const { id, name, text, version } = role!;
      return (await rpc.call("saveRole", { id, name, text, version })).id;
    });
  const remove = () =>
    run(async () => void (await rpc.call("deleteRole", { id: selected! })));

  return (
    <div className="pk-split">
      <nav aria-label="Roles">
        {page.roles.map((r) => (
          <button
            key={r.id}
            aria-pressed={r.id === selected}
            disabled={editing || busy}
            onClick={() => open(r.id)}
          >
            {r.name}
          </button>
        ))}
        <button
          aria-pressed={selected === null}
          disabled={editing || busy}
          onClick={() => open(null)}
        >
          + New role
        </button>
      </nav>
      {role ? (
        <section>
          <label>
            Name
            <input
              value={role.name}
              maxLength={60}
              disabled={busy}
              onChange={(e) => edit({ name: e.target.value })}
            />
          </label>
          <label>
            Instruction
            <textarea
              value={role.text}
              rows={8}
              disabled={busy}
              aria-describedby="pk-length"
              onChange={(e) => edit({ text: e.target.value })}
            />
          </label>
          <p id="pk-length" className="pk-length">
            {role.text.length.toLocaleString("en")} of{" "}
            {ROLE_TEXT_LIMIT.toLocaleString("en")} characters
            {role.text.length > ROLE_TEXT_LIMIT && (
              <strong className="pk-error"> · too long to save</strong>
            )}
          </p>
          <p>
            The agent gets the full text in its instructions. {ROLE_REACHES}
          </p>
          {problem && (
            <p role="alert" className="pk-error">
              {problem}
            </p>
          )}
          {deleting && stored ? (
            <Ask
              text={`Delete ${stored.name}? Threads with this role: ${stored.threads}. They lose it as with any change of a role. Skills that lose this role: ${losing}.`}
              yes="Delete role"
              no="Keep it"
              danger
              busy={busy}
              onYes={remove}
              onNo={() => setDeleting(false)}
            />
          ) : (
            <div className="pk-row">
              <button
                className="pk-primary"
                disabled={
                  busy ||
                  !editing ||
                  !role.name.trim() ||
                  !role.text.trim() ||
                  role.text.length > ROLE_TEXT_LIMIT
                }
                onClick={save}
              >
                Save role
              </button>
              {editing && (
                <button disabled={busy} onClick={() => open(selected)}>
                  Discard
                </button>
              )}
              {stored && !editing && (
                <button disabled={busy} onClick={() => setDeleting(true)}>
                  Delete…
                </button>
              )}
              {saved && <p role="status">Saved.</p>}
            </div>
          )}
          {stored && (
            <SkillSet
              key={stored.id}
              page={page}
              own={{ roleId: stored.id, projectId: null }}
              reload={reload}
            />
          )}
        </section>
      ) : (
        <p>
          A role is a name and one instruction text. Pick a role, or add one.
        </p>
      )}
    </div>
  );
}

function ProjectsTab({ page, reload }: { page: Page; reload: () => unknown }) {
  const [picked, setPicked] = useState<string>();
  const project =
    page.projects.find((p) => p.id === picked) ?? page.projects[0];
  return (
    <div className="pk-split">
      <nav aria-label="Projects">
        {page.projects.map((p) => (
          <button
            key={p.id}
            aria-pressed={p === project}
            onClick={() => setPicked(p.id)}
          >
            {p.name}
          </button>
        ))}
      </nav>
      {project && (
        <SkillSet
          key={project.id}
          page={page}
          own={{ roleId: null, projectId: project.id }}
          reload={reload}
        />
      )}
    </div>
  );
}

function SkillCard(props: {
  skill: Skill;
  page: Page;
  /** The reasons why the threads of the filters get the skill. */
  why?: string;
  reload: () => unknown;
}) {
  const { skill, page } = props;
  const change = useChange(page, props.reload);
  const [adding, setAdding] = useState<Rule>();
  const words = (rule: Rule) => describeRule(rule, page.roles, page.projects);
  const list = listOf(skill);
  const global = isGlobal(skill);
  const same = global && adding !== undefined && isEveryone(adding);
  const pick = (label: string, key: keyof Rule, empty: string) => (
    <Select
      label={label}
      empty={empty}
      value={adding?.[key] ?? ""}
      onChange={(id) => setAdding({ ...adding!, [key]: id || null })}
      rows={key === "roleId" ? page.roles : page.projects}
    />
  );
  function add() {
    setAdding(undefined);
    change.add(skill, adding!);
  }
  return (
    <li className="pk-card">
      <h3>{skill.name}</h3>
      {skill.description && <p className="pk-about">{skill.description}</p>}
      {props.why && <p className="pk-why">Why: {props.why}</p>}
      {skill.shared && (
        <p className="pk-note">
          The shared BB folder also has a skill with this name. Every thread
          gets it from there, so the choice below has no effect.
        </p>
      )}
      {skill.problem && (
        <p className="pk-note">
          {skill.shared
            ? "BB cannot load the skill in this plugin."
            : "No thread gets this skill, because BB cannot load it."}{" "}
          {skill.problem}
        </p>
      )}
      <div className="pk-row">
        <span>Who gets it:</span>
        {list.length === 0 && <strong>No thread</strong>}
        {list.map((rule) => (
          <span key={`${rule.roleId} ${rule.projectId}`} className="pk-rule">
            {words(rule)}
            <button
              aria-label={`Remove ${words(rule)} from ${skill.name}`}
              onClick={() => change.remove(skill, rule)}
            >
              ×
            </button>
          </span>
        ))}
        {!adding && (
          <button
            aria-label={`Change who gets ${skill.name}`}
            onClick={() => {
              change.cancel();
              setAdding({ roleId: null, projectId: null });
            }}
          >
            {global ? "Limit…" : "+ Add"}
          </button>
        )}
      </div>
      {change.view}
      {adding && (
        <div className="pk-row pk-add">
          {pick("Role", "roleId", "Any role or none")}
          {pick("Project", "projectId", "All projects")}
          <button className="pk-primary" disabled={same} onClick={add}>
            {global && !same ? "Limit to" : "Add"}: {words(adding)}
          </button>
          <button onClick={() => setAdding(undefined)}>Cancel</button>
        </div>
      )}
    </li>
  );
}

function SkillsTab({ page, reload }: { page: Page; reload: () => unknown }) {
  const [filter, setFilter] = useState({ role: "", project: "" });
  const role = page.roles.find((r) => r.id === filter.role);
  const project = page.projects.find((p) => p.id === filter.project);
  const on = role !== undefined || project !== undefined;
  const reasons = (skill: Skill) =>
    listOf(skill).filter(
      (r) =>
        (!role || !r.roleId || r.roleId === role.id) &&
        (!project || !r.projectId || r.projectId === project.id),
    );
  const skills = page.skills.filter(
    (s) => !on || s.shared || (!s.problem && reasons(s).length > 0),
  );
  const count = skills.length + page.shared.length;
  const why = (skill: Skill) =>
    skill.shared
      ? "The shared BB folder"
      : reasons(skill)
          .map((r) => describeRule(r, page.roles, page.projects))
          .join(", ");
  return (
    <section>
      <p>
        A skill is for everyone, or only for the roles and projects in its list.{" "}
        {SKILL_REACHES}
      </p>
      <div className="pk-row pk-add">
        <Select
          label="Filter by role"
          empty="All roles"
          value={role?.id ?? ""}
          onChange={(id) => setFilter({ ...filter, role: id })}
          rows={page.roles}
        />
        <Select
          label="Filter by project"
          empty="All projects"
          value={project?.id ?? ""}
          onChange={(id) => setFilter({ ...filter, project: id })}
          rows={page.projects}
        />
      </div>
      {on && (
        <p role="status">
          {role && project
            ? `${role.name} threads in ${project.name} get these ${count} skills`
            : `These ${count} skills reach ${role ? `${role.name} threads in at least one project` : `at least one thread in ${project!.name}`}`}
          . BB and its other plugins can bring more.
        </p>
      )}
      {page.skills.length === 0 && (
        <p className="pk-note">
          This plugin has no skills yet. Its README says how to link a folder of
          skills.
        </p>
      )}
      <ul className="pk-cards">
        {skills.map((skill) => (
          <SkillCard
            key={skill.name}
            skill={skill}
            page={page}
            why={on ? why(skill) : undefined}
            reload={reload}
          />
        ))}
      </ul>
      {page.shared.length > 0 && (
        <section aria-label="Shared BB skills">
          <h2>Skills in the shared BB folder</h2>
          <p>
            This plugin cannot limit these skills, because they are not in its
            folder. BB gives each of them to every thread, except where a
            project has its own skill with the same name. The README says how to
            link them to this plugin.
          </p>
          <ul className="pk-shared">
            {page.shared.map((skill) => (
              <li key={skill.name} title={skill.description}>
                {skill.name}
              </li>
            ))}
          </ul>
        </section>
      )}
    </section>
  );
}

const TABS = {
  Overview: OverviewTab,
  Roles: RolesTab,
  Projects: ProjectsTab,
  Skills: SkillsTab,
};

export function KitPage() {
  const rpc = useRpc<typeof rpcContract>();
  const [page, setPage] = useState<Page>();
  const [tab, setTab] = useState("Overview");
  const [problem, setProblem] = useState("");
  const latest = useRef(0);
  async function reload() {
    const call = ++latest.current;
    try {
      const next = await rpc.call("page", {});
      if (call !== latest.current) return;
      setPage(next);
      setProblem("");
    } catch (error) {
      if (call === latest.current) setProblem(messageOf(error));
    }
  }
  useEffect(() => {
    void reload();
  }, []);
  useRealtime(CHANGED, () => void reload());
  return (
    <main className="pk pk-page">
      <div className="pk-row pk-tabs">
        {Object.keys(TABS).map((name) => (
          <button
            key={name}
            aria-pressed={tab === name}
            onClick={() => setTab(name)}
          >
            {name}
          </button>
        ))}
      </div>
      {problem && (
        <p role="alert" className="pk-error">
          {problem}
        </p>
      )}
      {/* All tabs stay mounted, so an unsaved text survives a look at another tab. */}
      {page &&
        Object.entries(TABS).map(([name, Tab]) => (
          <div key={name} hidden={tab !== name}>
            <Tab page={page} reload={reload} />
          </div>
        ))}
    </main>
  );
}

export default definePluginApp((app) => {
  app.slots.navPanel({
    id: "project-kit",
    title: "Project Kit",
    path: "project-kit",
    icon: ICON,
    component: KitPage,
  });
  app.slots.settingsSection({
    id: "project-kit",
    component: () => (
      <div className="pk-settings">
        <KitPage />
      </div>
    ),
  });
  app.slots.experimental_threadInfoRow({
    id: "role",
    group: experimental_THREAD_INFO_ROW_GROUPS.environment,
    component: RoleRow,
  });
  app.composer.customize({
    id: "role",
    scopes: ["thread", "new-thread"],
    actions: [{ id: "role", component: RoleAction }],
    plusMenu: [
      {
        id: "role",
        label: "Choose a role…",
        icon: ICON,
        description: "Give this thread one of your roles",
        run: ({ composer }) => void composer.experimental_openPopup("role"),
      },
    ],
    experimental_popups: [
      { id: "role", label: "Role of this thread", component: RolePicker },
    ],
  });
});
