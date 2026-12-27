import { isEveryone, type Page, type Rule, type Skill } from "./contract";

const EVERYONE: Rule = { roleId: null, projectId: null };

/**
 * Tells if the lists of a skill give it to a thread, as `skillsOf` in store.ts does.
 * Null stands for a thread without a role, or for a project that no list names.
 */
const gets = (rules: Rule[], role: string | null, project: string | null) =>
  rules.some(
    (r) =>
      (r.roleId === null || r.roleId === role) &&
      (r.projectId === null || r.projectId === project),
  );

/** Who gets each skill now. It is for reading only. */
export function OverviewTab({ page }: { page: Page }) {
  const { roles, projects } = page;
  const anyone = { id: null, name: "Any role or none" };
  const columns = roles.length > 0 ? roles : [anyone];
  const all: Skill[] = [
    ...page.skills,
    ...page.shared.map((s) => ({ ...s, shared: true, rules: [] })),
  ].sort((a, b) => (a.name < b.name ? -1 : 1));
  const known = new Set([null, ...[...roles, ...projects].map((x) => x.id)]);
  const skills = all.map(({ name, shared, problem, rules: list }) => {
    const present = list.filter(
      (r) => known.has(r.roleId) && known.has(r.projectId),
    );
    // A shared copy reaches every thread, and a skill that BB cannot load reaches none.
    const rules = shared ? [EVERYONE] : problem ? [] : present;
    let why = "its list is empty";
    if (problem) why = "BB cannot load it";
    else if (list.length) why = "its list matches no present role or project";
    const note = rules.some(isEveryone) ? "For everyone" : "";
    return { name, rules, note: rules.length ? note : `No thread: ${why}` };
  });

  const everyone = skills.filter((s) => s.rules.some(isEveryone)).length;
  const lost = skills.filter((s) => !s.rules.length).length;
  const parts = [
    { label: "For everyone", kind: "all", n: everyone },
    {
      label: "Limited to a role or a project",
      kind: "some",
      n: skills.length - everyone - lost,
    },
    { label: "No thread", kind: "none", n: lost },
  ];

  const places = (rules: Rule[], role: string | null) =>
    gets(rules, role, null)
      ? "✓"
      : projects
          .filter((p) => gets(rules, role, p.id))
          .map((p) => p.name)
          .join(", ") || "–";

  const rows = projects.flatMap((project) => {
    /** What the threads get on top of the skills for everyone and for their role. */
    const extras = (role: string | null, who: string) => {
      const names = skills
        .filter(
          ({ rules }) =>
            gets(rules, role, project.id) &&
            !gets(rules, role, null) &&
            (role === null || !gets(rules, null, project.id)),
        )
        .map((s) => s.name);
      return names.length ? [who + names.join(", ")] : [];
    };
    const lines = [
      ...extras(null, ""),
      ...roles.flatMap((r) => extras(r.id, `For ${r.name} threads: `)),
    ];
    return lines.length ? [{ ...project, lines }] : [];
  });

  if (skills.length === 0) return <p>This plugin has no skills yet.</p>;
  return (
    <section className="pk-overview">
      <section>
        <div className="pk-bar" aria-hidden>
          {parts.map(({ label, kind, n }) => (
            <span
              key={label}
              className={`pk-${kind}`}
              style={{ flexGrow: n }}
            />
          ))}
        </div>
        <ul className="pk-row" aria-label="Summary">
          {parts.map(({ label, kind, n }) => (
            <li key={label}>
              <span className={`pk-dot pk-${kind}`} aria-hidden />
              {label}: <strong>{n}</strong> (
              {Math.round((100 * n) / skills.length)}%)
            </li>
          ))}
        </ul>
        <p>
          This page reads only the folder of this plugin and BB's own skills
          folder.
        </p>
      </section>
      <section aria-label="By role">
        <h2>By role</h2>
        <p>
          ✓ = in all projects. A project name = only in that project. – = not
          available.
        </p>
        <table>
          <thead>
            <tr>
              <th scope="col">Skill</th>
              {columns.map((role) => (
                <th key={role.id} scope="col">
                  {role.name}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {skills.map(({ name, rules, note }) => (
              <tr key={name} className={rules.length ? "" : "pk-lost"}>
                <th scope="row">
                  {name}
                  {note && <small>{note}</small>}
                </th>
                {columns.map((role) => (
                  <td key={role.id}>{places(rules, role.id)}</td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </section>
      <section aria-label="By project">
        <h2>By project</h2>
        <p>
          Each project also gets the skills for everyone and the skills of the
          thread's role.
        </p>
        <table>
          <thead>
            <tr>
              <th scope="col">Project</th>
              <th scope="col">Extra skills</th>
            </tr>
          </thead>
          <tbody>
            {rows.map(({ id, name, lines }) => (
              <tr key={id}>
                <th scope="row">{name}</th>
                <td>
                  {lines.map((line) => (
                    <div key={line}>{line}</div>
                  ))}
                </td>
              </tr>
            ))}
            {rows.length < projects.length && (
              <tr>
                <th scope="row">
                  {rows.length > 0 ? "Each other project" : "Each project"}
                </th>
                <td>–</td>
              </tr>
            )}
          </tbody>
        </table>
      </section>
    </section>
  );
}
