import {
  experimental_DetailRow as DetailRow,
  useComposer,
  useRealtime,
  useRpc,
  type ExperimentalThreadInfoProps,
} from "@get-bb/plugin-sdk/app";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import {
  CHANGED,
  messageOf,
  NOT_READY,
  ONLY_NEW,
  ROLE_REACHES,
  type ThreadState,
  type rpcContract,
} from "./contract";
import { Ask, Select } from "./skills";

/** The plugin ID and a name in its manifest, so one file holds the icon for each place. */
export const ICON = "project-kit/project-kit";

/** The roles, and the role of one thread. A thread that does not exist yet has the ID null. */
function useThread(threadId: string | null) {
  const rpc = useRpc<typeof rpcContract>();
  const [loaded, setLoaded] = useState<{
    of: string | null;
    is: ThreadState;
  }>();
  const [problem, setProblem] = useState("");
  const latest = useRef(0);
  async function load() {
    const call = ++latest.current;
    try {
      const next = await rpc.call("thread", { threadId });
      if (call === latest.current) setLoaded({ of: threadId, is: next });
    } catch (error) {
      if (call === latest.current) setProblem(messageOf(error));
    }
  }
  useEffect(() => {
    void load();
  }, [threadId]);
  useRealtime(CHANGED, () => void load());
  const state = loaded?.of === threadId ? loaded.is : undefined;
  return { rpc, state, problem, setProblem };
}

function useComposerThread() {
  const composer = useComposer();
  const { scope } = composer;
  const threadId = scope.kind === "thread" ? scope.threadId : null;
  return { composer, threadId, ...useThread(threadId) };
}

/** The role beside the model picker. */
export function RoleAction() {
  const { composer, state } = useComposerThread();
  const ref = useRef<HTMLSpanElement>(null);
  const name = state?.missing ? "Role missing" : state?.role?.name;
  useLayoutEffect(() => {
    const slot = ref.current?.closest(
      '[data-plugin-composer-action-plugin="project-kit"][data-plugin-composer-action-placement="inline"]',
    );
    const group = slot?.parentElement;
    const row = group?.parentElement;
    if (!group || !row) return;
    const lead =
      group.previousElementSibling instanceof HTMLElement
        ? group.previousElementSibling
        : null;
    group.dataset.pkRoleGroup = "";
    row.dataset.pkRoleRow = "";
    if (lead) lead.dataset.pkRoleLead = "";
    return () => {
      delete group.dataset.pkRoleGroup;
      delete row.dataset.pkRoleRow;
      if (lead) delete lead.dataset.pkRoleLead;
    };
  }, [name]);
  if (!name) return null;
  return (
    <span ref={ref} className="pk pk-action">
      <button
        className={state?.missing ? "pk-error" : undefined}
        title={name}
        onClick={() => composer.experimental_openPopup("role")}
      >
        {name}
      </button>
    </span>
  );
}

/** The role in the Info panel of a thread. */
export function RoleRow({ threadId }: ExperimentalThreadInfoProps) {
  const { rpc, state, problem, setProblem } = useThread(threadId);
  const [changed, setChanged] = useState(false);
  const [busy, setBusy] = useState(false);
  async function choose(roleId: string) {
    setBusy(true);
    setProblem("");
    setChanged(false);
    try {
      await rpc.call("setThread", { threadId, roleId: roleId || null });
      setChanged(true);
    } catch (error) {
      setProblem(messageOf(error));
    } finally {
      setBusy(false);
    }
  }
  if (!state) return null;
  return (
    <DetailRow label="Role" icon={ICON}>
      <div className="pk pk-info">
        <Select
          bare
          label="Role of this thread"
          disabled={busy}
          empty="None"
          value={state.missing ? "missing" : (state.role?.id ?? "")}
          onChange={choose}
          rows={state.roles}
        >
          {state.missing && (
            <option value="missing" disabled>
              Role missing
            </option>
          )}
        </Select>
        {changed && <p role="status">{ROLE_REACHES}</p>}
        {problem && (
          <p role="alert" className="pk-error">
            {problem}
          </p>
        )}
      </div>
    </DetailRow>
  );
}

export function RolePicker() {
  const { rpc, composer, threadId, state, problem, setProblem } =
    useComposerThread();
  const [busy, setBusy] = useState(false);
  const [asking, setAsking] = useState(false);
  const [can, setCan] = useState<{ supported: boolean; ready: boolean }>();
  const isNew = threadId === null;
  const blocked = isNew && composer.isSubmittingBlocked;
  useEffect(() => {
    let open = true;
    if (threadId !== null)
      rpc.call("canApply", { threadId }).then(
        (next) => open && setCan(next),
        (error) => open && setProblem(messageOf(error)),
      );
    return () => void (open = false);
  }, [threadId, composer.isRunning, busy]);
  async function run(work: () => Promise<unknown>, close: boolean) {
    setBusy(true);
    setProblem("");
    try {
      await work();
      if (close) composer.experimental_closePopup();
    } catch (error) {
      setProblem(messageOf(error));
    } finally {
      setBusy(false);
      setAsking(false);
    }
  }
  // In an open thread "Apply now" is the next step, so the picker stays.
  const choose = (roleId: string | null) =>
    run(
      () =>
        isNew
          ? composer.submit({ experimental_data: { roleId } })
          : rpc.call("setThread", { threadId, roleId }),
      isNew,
    );
  const current = state?.role?.id ?? null;
  return (
    <div className="pk pk-picker">
      {isNew && (
        <p>
          Pick a role to send your message now. The new thread has the role from
          this first message.
        </p>
      )}
      {blocked && <p role="status">{composer.submittingBlockedReason}</p>}
      {problem && (
        <p role="alert" className="pk-error">
          {problem}
        </p>
      )}
      {isNew && state?.roles.length === 0 && (
        <p>There is no role yet. Add one on the Project Kit page.</p>
      )}
      {state && (
        <div className="pk-choices">
          {state.roles.map((role) => (
            <button
              key={role.id}
              disabled={busy || blocked}
              aria-pressed={isNew ? undefined : role.id === current}
              onClick={() => void choose(role.id)}
            >
              {isNew ? `Send as ${role.name}` : role.name}
              {!isNew && role.id === current && <span aria-hidden> ✓</span>}
            </button>
          ))}
        </div>
      )}
      {!isNew && state && (
        <button
          className="pk-clear"
          disabled={busy || (!state.role && !state.missing)}
          onClick={() => void choose(null)}
        >
          Clear role
        </button>
      )}
      {!isNew && can && !asking && (
        <div className="pk-apply">
          <p>
            {!can.supported
              ? ONLY_NEW
              : can.ready
                ? "This thread gets a changed role when you apply it."
                : NOT_READY}
          </p>
          {can.supported && (
            <button
              disabled={busy || !can.ready}
              onClick={() => setAsking(true)}
            >
              Apply now
            </button>
          )}
        </div>
      )}
      {!isNew && asking && (
        <Ask
          text="BB restarts the session and compacts the chat, so the agent keeps a summary of it. It then has the role that is set now."
          yes="Restart and compact"
          busy={busy}
          onYes={() => run(() => rpc.call("apply", { threadId }), true)}
          onNo={() => setAsking(false)}
        />
      )}
    </div>
  );
}
