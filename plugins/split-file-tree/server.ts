import type { BbPluginApi } from "@get-bb/plugin-sdk";
import { rpcContract } from "./contract";
import { hostContract, hostSignals } from "./host-contract";
import { invalidateListings, listDir } from "./src/listing";
import { canonicalRelative, rootRules } from "./src/paths";
import { resolveRoot } from "./src/roots";
import { resolveThreadRoots } from "./src/workspaces";

export { rpcContract } from "./contract";

export default async function plugin(bb: BbPluginApi): Promise<void> {
  bb.log.info("loaded");
  const host = bb.hosts.experimental_client({
    contract: hostContract,
    experimental_signals: hostSignals,
  });

  bb.settings.define({
    openByDefault: {
      type: "boolean",
      label: "Show the split file tree when BB opens",
      default: true,
    },
    showSkipped: {
      type: "boolean",
      label: "Show hidden and ignored folders (.git, node_modules, …)",
      default: false,
    },
  });

  const offWatch = host.experimental_onSignal("directoriesChanged", ({ hostId, payload }) => {
    const root = resolveRoot(payload.rootId);
    if (!root || root.hostId !== hostId) return;
    const rules = rootRules(root.rootPath);
    const relativePaths = payload.relativePaths.flatMap((value) => {
      try {
        return [canonicalRelative(value, rules)];
      } catch {
        return [];
      }
    });
    invalidateListings(payload.rootId, relativePaths);
    bb.realtime.publish("directoriesChanged", {
      watchId: payload.watchId,
      rootId: payload.rootId,
      relativePaths,
    });
  });
  bb.onDispose(offWatch);

  const offThreadChanged = bb.sdk.subscribe({
    event: "thread:changed",
    callback: (event) => {
      const changes = event.changes ?? [];
      if (
        changes.includes("storage-changed") ||
        changes.includes("environment-changed") ||
        changes.includes("title-changed")
      ) {
        invalidateListings();
        bb.realtime.publish("threadRootsChanged", {
          threadId: event.id ?? null,
          changes,
        });
      }
    },
  });
  bb.onDispose(offThreadChanged);

  bb.rpc.register(rpcContract, {
    threadRoots: (input) => resolveThreadRoots(bb, input),
    listDir: (input) =>
      listDir(input, ({ hostId, ...request }) => host.call("listDirectory", request, { hostId })),
    syncDirectoryWatch: async (input) => {
      const root = resolveRoot(input.rootId);
      if (!root) throw new Error("File tree root expired. Refresh the panel.");
      const relativePaths = input.relativePaths.map((value) =>
        canonicalRelative(value, rootRules(root.rootPath)),
      );
      return host.call(
        "syncDirectoryWatch",
        { ...input, relativePaths, rootPath: root.rootPath },
        { hostId: root.hostId },
      );
    },
  });

  bb.onDispose(() => {
    bb.log.info("disposed");
  });
}
