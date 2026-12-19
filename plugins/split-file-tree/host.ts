import { homedir } from "node:os";
import { experimental_defineHostEntry } from "@get-bb/plugin-sdk/host";
import { hostContract, hostSignals } from "./host-contract";
import { createDirectoryWatchManager } from "./src/directory-watch";
import { listHostDirectory } from "./src/host-listing";
import { searchHostDirectory } from "./src/host-search";

let manager: ReturnType<typeof createDirectoryWatchManager> | undefined;

export default experimental_defineHostEntry({
  experimental_signals: hostSignals,
  dispose: () => {
    manager?.dispose();
    manager = undefined;
  },
  contract: hostContract,
  handlers: {
    getHomeDirectory: async () => ({ homePath: homedir() }),
    listDirectory: ({ rootPath, relativePath, showSkipped, allowMissingRoot }) =>
      listHostDirectory(rootPath, relativePath, showSkipped, allowMissingRoot === true),
    searchDirectory: (input) => searchHostDirectory(input),
    syncDirectoryWatch: async (input, context) => {
      manager ??= createDirectoryWatchManager(
        (change) => context.experimental_emitSignal("directoriesChanged", change),
        (cause) => console.error("Split file tree watch:", cause),
      );
      const result = await manager.update(input, () => context.experimental_retainWorker());
      return { ok: true as const, ...result };
    },
  },
});
