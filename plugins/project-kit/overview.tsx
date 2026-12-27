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
  const skills = all.map(({ name, shared, problem, rules: list }) => {
    // A shared copy reaches every thread, and a skill that BB cannot load reaches none.
    const rules = shared ? [EVERYONE] : problem ? [] : list;
    const reaches = [null, ...projects.map((p) => p.id)].some((project) =>
      [anyone, ...roles].some((role) => gets(rules, role.id, project)),
    );
    const why = list.length
      ? "BB no longer has its projects"
      : "its list is empty";
    return {
      name,
      rules,
      lost: reaches ? "" : problem ? "BB cannot load it" : why,
    };
  });

  const everyone = skills.filter((s) => s.rules.some(isEveryone)).length;
  const lost = skills.filter((s) => s.lost).length;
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

  /** What the threads of a project get on top of the skills for everyone and for their role. */
  const extras = (project: string) => {
    const names = (role: string | null) =>
      skills
        .filter(
          ({ rules }) =>
            gets(rules, role, project) &&
            !gets(rules, role, null) &&
            (role === null || !gets(rules, null, project)),
        )
        .map((s) => s.name)
        .join(", ");
    return [
      { id: null, text: names(null) },
      ...roles.map(({ id, name }) => ({
        id,
        text: names(id) && `${name} only: ${names(id)}`,
      })),
    ].filter((line) => line.text !== "");
  };
  const rows = projects
    .map((project) => ({ ...project, lines: extras(project.id) }))
    .filter((project) => project.lines.length > 0);

  if (skills.length === 0) return <p>This plugin has no skills yet.</p>;
  return (
    <section className="pk-overview">
      <div>
        <div className="pk-bar" aria-hidden>
          {parts.map(({ label, kind, n }) => (
            <span
              key={label}
              className={`pk-${kind}`}
              style={{ flexGrow: n }}
            />
          ))}
        </div>
        <ul className="pk-legend" aria-label="Summary">
          {parts.map(({ label, kind, n }) => (
            <li key={label}>
              <span className={`pk-dot pk-${kind}`} aria-hidden />
              {label}: <strong>{n}</strong> (
              {Math.round((100 * n) / skills.length)}%)
            </li>
          ))}
        </ul>
      </div>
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
            {skills.map(({ name, rules, lost }) => (
              <tr key={name} className={lost && "pk-lost"}>
                <th scope="row">
                  {name}
                  {lost && <small>No thread: {lost}</small>}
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
              <th scope="col">Extra skills for all its threads</th>
            </tr>
          </thead>
          <tbody>
            {rows.map(({ id, name, lines }) => (
              <tr key={id}>
                <th scope="row">{name}</th>
                <td>
                  {lines.map((line) => (
                    <div key={line.id}>{line.text}</div>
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
