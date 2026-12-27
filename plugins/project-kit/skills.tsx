import { experimental_Icon as Icon, useRpc } from "@get-bb/plugin-sdk/app";
import { useState, type ReactNode } from "react";
import {
  isEveryone,
  messageOf,
  SKILL_REACHES,
  type Named,
  type Page,
  type Rule,
  type Skill,
  type rpcContract,
} from "./contract";

const EVERYONE: Rule = { roleId: null, projectId: null };

export const isGlobal = (skill: Skill) => skill.rules.some(isEveryone);
/** Who gets a skill, as the page shows it: everyone, or its list. */
export const listOf = (skill: Skill) =>
  isGlobal(skill) ? [EVERYONE] : skill.rules;

const nameOf = (rows: Named[], id: string, missing: string) =>
  rows.find((row) => row.id === id)?.name ?? missing;

export function describeRule(rule: Rule, roles: Named[], projects: Named[]) {
  const { roleId, projectId } = rule;
  const project =
    projectId && nameOf(projects, projectId, "a project that BB no longer has");
  if (!roleId) return project ? `Every thread in ${project}` : "Everyone";
  return `${nameOf(roles, roleId, "A deleted role")} in ${project ?? "all projects"}`;
}

export function Select(props: {
  label: string;
  /** Leaves the label to screen readers. */
  bare?: boolean;
  disabled?: boolean;
  value: string;
  onChange: (value: string) => unknown;
  /** The text of the empty choice. */
  empty: string;
  rows: Named[];
  children?: ReactNode;
}) {
  return (
    <label>
      {!props.bare && props.label}
      <span className="pk-select">
        <select
          aria-label={props.label}
          disabled={props.disabled}
          value={props.value}
          onChange={(e) => props.onChange(e.target.value)}
        >
          {props.children}
          <option value="">{props.empty}</option>
          {props.rows.map((row) => (
            <option key={row.id} value={row.id}>
              {row.name}
            </option>
          ))}
        </select>
        <Icon name="ChevronDown" className="pk-arrow" aria-hidden />
      </span>
    </label>
  );
}

/** One question before a change. */
export function Ask(props: {
  text: string;
  yes: string;
  no?: string;
  danger?: boolean;
  busy?: boolean;
  onYes: () => unknown;
  onNo: () => void;
}) {
  return (
    <div className="pk-note">
      <p>{props.text}</p>
      <div className="pk-row">
        <button
          className={props.danger ? "pk-danger" : "pk-primary"}
          disabled={props.busy}
          onClick={() => void props.onYes()}
        >
          {props.yes}
        </button>
        <button disabled={props.busy} onClick={props.onNo}>
          {props.no ?? "Cancel"}
        </button>
      </div>
    </div>
  );
}

/** Changes who gets a skill. `view` holds the question before a change, and the error after it. */
export function useChange(page: Page, reload: () => unknown) {
  const rpc = useRpc<typeof rpcContract>();
  const [problem, setProblem] = useState("");
  // The skill as the page showed it with the question. The server refuses a yes to an old list.
  const [asked, setAsked] = useState<{ skill: Skill; rule: Rule }>();
  const words = (rule: Rule) => describeRule(rule, page.roles, page.projects);

  async function save({ name, rules: shown }: Skill, rules: Rule[]) {
    setAsked(undefined);
    setProblem("");
    try {
      await rpc.call("setRules", { skill: name, shown, rules });
    } catch (error) {
      setProblem(messageOf(error));
    }
    await reload();
  }
  return {
    cancel: () => setAsked(undefined),
    /** "Everyone" and a list exclude each other, so this asks before one of them goes. */
    add(skill: Skill, rule: Rule) {
      const loses = isEveryone(rule) ? skill.rules.length > 0 : isGlobal(skill);
      if (loses) setAsked({ skill, rule });
      else void save(skill, [...skill.rules, rule]);
    },
    remove: (skill: Skill, rule: Rule) =>
      void save(
        skill,
        listOf(skill).filter((r) => r !== rule),
      ),
    view: (
      <>
        {problem && (
          <p role="alert" className="pk-error">
            {problem}
          </p>
        )}
        {asked && (
          <Ask
            text={
              isEveryone(asked.rule)
                ? `Give ${asked.skill.name} to everyone? This removes its list: ${asked.skill.rules.map(words).join(", ")}.`
                : `Everyone gets ${asked.skill.name} now. Limit it to ${words(asked.rule).replace(/^Every /u, "every ")}?`
            }
            yes={isEveryone(asked.rule) ? "Give it to everyone" : "Limit it"}
            onYes={() => save(asked.skill, [asked.rule])}
            onNo={() => setAsked(undefined)}
          />
        )}
      </>
    ),
  };
}

/** The skills of one role or of one project. `own` names it, and its other half is empty. */
export function SkillSet(props: {
  page: Page;
  own: Rule;
  reload: () => unknown;
}) {
  const { page, own, reload } = props;
  const change = useChange(page, reload);
  const isRole = own.roleId !== null;
  const key = isRole ? "roleId" : "projectId";
  const other = isRole ? "projectId" : "roleId";
  const others: Named[] = isRole ? page.projects : page.roles;
  const name = nameOf(isRole ? page.roles : page.projects, own[key]!, "");
  const everyone = page.skills.filter(
    (s) => s.shared || (isGlobal(s) && !s.problem),
  );
  const listed = page.skills.filter((s) => !s.shared && !isGlobal(s));

  const group = (title: string, wide: boolean) => {
    const rows = listed.flatMap((skill) =>
      skill.rules
        .filter((r) => r[key] === own[key] && (r[other] === null) === wide)
        .map((rule) => ({ skill, rule })),
    );
    const free = page.skills.filter(
      (s) =>
        !s.shared &&
        !s.problem &&
        !(wide && rows.some((row) => row.skill === s)),
    );
    return (
      <section aria-label={title}>
        <h3>{title}</h3>
        {rows.length === 0 && <p>No skill.</p>}
        <ul className="pk-list">
          {rows.map(({ skill, rule }) => (
            <li key={`${skill.name} ${rule[other]}`} title={skill.description}>
              <span>
                <strong>{skill.name}</strong>
                {!wide &&
                  ` ${isRole ? "in" : "for"} ${nameOf(others, rule[other]!, "one that BB no longer has")}`}
                {skill.problem && " · BB cannot load it"}
              </span>
              <button
                aria-label={`Remove ${skill.name} from ${describeRule(rule, page.roles, page.projects)}`}
                onClick={() => change.remove(skill, rule)}
              >
                ×
              </button>
            </li>
          ))}
        </ul>
        {free.length > 0 && (
          <Adder
            label={`${title}: add a skill`}
            page={page}
            own={own}
            skills={free}
            other={wide ? undefined : other}
            reload={reload}
          />
        )}
      </section>
    );
  };

  return (
    <section className="pk-set" aria-label={`Skills of ${name}`}>
      <h2>Skills of {name}</h2>
      <p>
        {isRole && `${name} threads also get the skills of their project. `}
        {SKILL_REACHES}
      </p>
      {change.view}
      {group(isRole ? "In all projects" : "For all its threads", true)}
      {group(isRole ? "In one project only" : "For one role in it", false)}
      <details>
        <summary>
          Skills that everyone gets ({everyone.length + page.shared.length})
        </summary>
        <ul className="pk-list">
          {[...everyone, ...page.shared].map((skill) => (
            <li key={skill.name} title={skill.description}>
              <strong>{skill.name}</strong>
              {(!("shared" in skill) || skill.shared === true) && (
                <span>from the shared BB folder</span>
              )}
            </li>
          ))}
        </ul>
      </details>
    </section>
  );
}

function Adder(props: {
  label: string;
  page: Page;
  own: Rule;
  skills: Skill[];
  /** The other half of the entry, when the owner picks one here. */
  other?: keyof Rule;
  reload: () => unknown;
}) {
  const { page, other } = props;
  const [name, setName] = useState("");
  const change = useChange(page, () => {
    setName("");
    return props.reload();
  });
  const [id, setId] = useState("");
  const others = other === "projectId" ? page.projects : page.roles;
  const word = other === "projectId" ? "Project" : "Role";
  const skill = props.skills.find((s) => s.name === name);
  const ready = skill && (!other || others.some((o) => o.id === id));
  return (
    <>
      <div className="pk-row pk-add" onChange={change.cancel}>
        <Select
          bare
          label={props.label}
          empty="Choose a skill"
          value={name}
          onChange={setName}
          rows={props.skills.map((s) => ({ id: s.name, name: s.name }))}
        />
        {other && (
          <Select
            bare
            label={`${word} for this skill`}
            empty={`Choose a ${word.toLowerCase()}`}
            value={id}
            onChange={setId}
            rows={others}
          />
        )}
        <button
          disabled={!ready}
          onClick={() =>
            change.add(
              skill!,
              other ? { ...props.own, [other]: id } : props.own,
            )
          }
        >
          Add
        </button>
      </div>
      {change.view}
    </>
  );
}
