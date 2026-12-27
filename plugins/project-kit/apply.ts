import type { BbPluginApi } from "@get-bb/plugin-sdk";
import { messageOf, NOT_READY, ONLY_NEW } from "./contract";

/** These programs read their instructions again when BB compacts a new session. Others keep the first ones. */
const SUPPORTED = ["claude-code", "codex"];

/** Says if a role can come into an open thread, and if BB can end its session now without a loss. */
export async function canApply(sdk: BbPluginApi["sdk"], threadId: string) {
  const [thread, { backgroundTasks }, questions] = await Promise.all([
    sdk.threads.get({ threadId }),
    sdk.threads.experimental_backgroundTasks.list({ threadId }),
    sdk.threads.interactions.list({ threadId }),
  ]);
  return {
    supported: SUPPORTED.includes(thread.providerId),
    ready:
      thread.status === "idle" &&
      thread.archivedAt === null &&
      thread.queuedMessageCount === 0 &&
      backgroundTasks.length === 0 &&
      questions.length === 0,
  };
}

/** Brings a changed role into an open thread. Throws and stops nothing when the thread is at work. */
export async function applyNow(sdk: BbPluginApi["sdk"], threadId: string) {
  const { supported, ready } = await canApply(sdk, threadId);
  if (!supported) throw new Error(ONLY_NEW);
  if (!ready) throw new Error(NOT_READY);
  try {
    const { status } = await sdk.threads.stop({ threadId });
    if (status !== "idle")
      await sdk.threads.wait({ threadId, status: "idle", timeoutMs: 60_000 });
    await sdk.threads.compact({ threadId });
    return null;
  } catch (error) {
    throw new Error(`The change is not applied: ${messageOf(error)}`);
  }
}

/** The open Claude Code threads. In a shared folder, only a new session of theirs reads the skills again. */
export async function claudeThreads(sdk: BbPluginApi["sdk"]) {
  const query = { archived: false, includeHidden: true, limit: 200 };
  const all = [];
  for (let offset = 0; ; offset += query.limit) {
    const page = await sdk.threads.list({ ...query, offset });
    all.push(...page.filter((t) => t.providerId === "claude-code"));
    if (page.length < query.limit) return all;
  }
}

/** Ends the sessions of the threads that are ready, all at the same time. Each next message then starts a new one. */
export async function release(bb: BbPluginApi, threads: { id: string }[]) {
  const end = async ({ id: threadId }: { id: string }) => {
    try {
      const { ready } = await canApply(bb.sdk, threadId);
      if (ready) await bb.sdk.threads.stop({ threadId });
      else
        bb.log.info(`Skipped session stop for thread ${threadId}: not ready.`);
    } catch (error) {
      bb.log.error(`Cannot end the session of thread ${threadId}: ${error}`);
    }
  };
  await Promise.all(threads.map(end));
}
