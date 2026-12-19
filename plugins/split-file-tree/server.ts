import type { BbPluginApi } from "@get-bb/plugin-sdk";
import { DEFAULT_EDITOR_CHANGED, rpcContract, type SearchHit } from "./contract";
import { hostContract, hostSignals } from "./host-contract";
import { joinTreePath } from "./lib/path-syntax";
import { invalidateListings, listDir } from "./src/listing";
import { canonicalRelative, rootRules } from "./src/paths";
import { hydrateRoots, resolveRoot } from "./src/roots";
import { syncSidebarFooterButton } from "./src/sidebar-footer";
import { resolveThreadRoots } from "./src/workspaces";

const DEFAULT_EDITOR_KV_KEY = "default-editor";

export { rpcContract } from "./contract";

export default async function plugin(bb: BbPluginApi): Promise<void> {
  bb.log.info("loaded");
  await hydrateRoots(bb.storage.kv);
  const host = bb.hosts.experimental_client({
    contract: hostContract,
    experimental_signals: hostSignals,
  });

  const settings = bb.settings.define({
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
    showTitleBarButton: {
      type: "boolean",
      label: "Show toggle button in window title bar",
      default: true,
    },
    showThreadHeaderButton: {
      type: "boolean",
      label: "Show Files button in thread header",
      default: true,
    },
    showNewThreadButton: {
      type: "boolean",
      label: "Show toggle button in New Thread composer",
      default: true,
    },
    showSidebarFooterButton: {
      type: "boolean",
      label: "Show toggle button in sidebar footer",
      default: true,
    },
  });

  settings.onChange((next, previous) => {
    if (next.showSidebarFooterButton !== previous.showSidebarFooterButton) {
      void syncSidebarFooterButton(bb, next.showSidebarFooterButton !== false);
    }
  });

  void settings.get().then((current) => {
    if (current.showSidebarFooterButton === false) {
      return syncSidebarFooterButton(bb, false);
    }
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
        changes.includes("environment-changed")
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

  const homeDirByHost = new Map<string, string>();
  const resolveHostHomeDir = async (hostId: string): Promise<string | null> => {
    const cached = homeDirByHost.get(hostId);
    if (cached !== undefined) return cached;
    const { homePath } = await host.call("getHomeDirectory", {}, { hostId });
    if (homePath.length > 0) homeDirByHost.set(hostId, homePath);
    return homePath.length > 0 ? homePath : null;
  };

  bb.rpc.register(rpcContract, {
    threadRoots: (input) => resolveThreadRoots(bb, input, resolveHostHomeDir),
    listDir: (input) =>
      listDir(input, ({ hostId, ...request }) => host.call("listDirectory", request, { hostId })),
    searchFiles: async ({ threadRootId, projectRootId, homeRootId = null, query, showSkipped, limit }) => {
      type RankedHit = SearchHit & { score: number; dedupeKey: string };
      const sectionOrder: Record<SearchHit["section"], number> = {
        thread: 0,
        project: 1,
        home: 2,
      };
      const targets: Array<{
        section: SearchHit["section"];
        rootId: string;
        allowMissingRoot: boolean;
      }> = [];
      if (threadRootId !== null) {
        targets.push({ section: "thread", rootId: threadRootId, allowMissingRoot: true });
      }
      if (projectRootId !== null) {
        targets.push({ section: "project", rootId: projectRootId, allowMissingRoot: false });
      }
      if (homeRootId !== null) {
        targets.push({ section: "home", rootId: homeRootId, allowMissingRoot: false });
      }

      const batches = await Promise.all(
        targets.map(async (target): Promise<RankedHit[]> => {
          const root = resolveRoot(target.rootId);
          if (!root) return [];
          try {
            const { hits } = await host.call(
              "searchDirectory",
              {
                rootPath: root.rootPath,
                query,
                showSkipped,
                allowMissingRoot: target.allowMissingRoot,
                limit,
              },
              { hostId: root.hostId },
            );
            return hits.map((hit) => ({
              section: target.section,
              rootId: target.rootId,
              name: hit.name,
              relativePath: hit.relativePath,
              score: hit.score,
              dedupeKey: `${root.hostId}\0${joinTreePath(root.rootPath, hit.relativePath)}`,
            }));
          } catch {
            return [];
          }
        }),
      );

      const sorted = batches
        .flat()
        .sort(
          (a, b) =>
            b.score - a.score ||
            sectionOrder[a.section] - sectionOrder[b.section] ||
            a.relativePath.length - b.relativePath.length ||
            a.name.localeCompare(b.name, undefined, { sensitivity: "base" }),
        );

      const seen = new Set<string>();
      const merged: SearchHit[] = [];
      for (const hit of sorted) {
        if (seen.has(hit.dedupeKey)) continue;
        seen.add(hit.dedupeKey);
        merged.push({
          section: hit.section,
          rootId: hit.rootId,
          name: hit.name,
          relativePath: hit.relativePath,
        });
        if (merged.length >= limit) break;
      }

      return { hits: merged };
    },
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
    getDefaultEditor: async () => {
      const stored = await bb.storage.kv.get<unknown>(DEFAULT_EDITOR_KV_KEY);
      return { defaultEditor: typeof stored === "string" ? stored.trim() : "" };
    },
    setDefaultEditor: async ({ defaultEditor }) => {
      const normalized = defaultEditor.trim();
      if (normalized.length === 0) {
        await bb.storage.kv.delete(DEFAULT_EDITOR_KV_KEY);
      } else {
        await bb.storage.kv.set(DEFAULT_EDITOR_KV_KEY, normalized);
      }
      bb.realtime.publish(DEFAULT_EDITOR_CHANGED, { defaultEditor: normalized });
      return { defaultEditor: normalized };
    },
  });

  bb.onDispose(() => {
    bb.log.info("disposed");
  });
}
