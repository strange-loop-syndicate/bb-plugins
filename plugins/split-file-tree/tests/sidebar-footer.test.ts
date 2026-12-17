import { describe, expect, it, vi } from "vitest";
import { sidebarFooterItemKey, syncSidebarFooterButton } from "../src/sidebar-footer";

describe("syncSidebarFooterButton", () => {
  it("adds our footer key when hidden without dropping other hidden items", async () => {
    const set = vi.fn(async () => ({}));
    const bb = {
      pluginId: "split-file-tree",
      log: { warn: vi.fn() },
      sdk: {
        system: {
          uiPreferences: {
            list: vi.fn(async () => ({
              preferences: {
                "sidebar.hiddenFooterItems": {
                  revision: 4,
                  value: ["builtin:mobile"],
                },
              },
            })),
            set,
          },
        },
      },
    } as unknown as Parameters<typeof syncSidebarFooterButton>[0];

    await syncSidebarFooterButton(bb, false);

    expect(set).toHaveBeenCalledWith({
      key: "sidebar.hiddenFooterItems",
      expectedRevision: 4,
      value: ["builtin:mobile", sidebarFooterItemKey("split-file-tree")],
    });
  });

  it("removes only our footer key when shown again", async () => {
    const set = vi.fn(async () => ({}));
    const key = sidebarFooterItemKey("split-file-tree");
    const bb = {
      pluginId: "split-file-tree",
      log: { warn: vi.fn() },
      sdk: {
        system: {
          uiPreferences: {
            list: vi.fn(async () => ({
              preferences: {
                "sidebar.hiddenFooterItems": {
                  revision: 5,
                  value: ["builtin:mobile", key],
                },
              },
            })),
            set,
          },
        },
      },
    } as unknown as Parameters<typeof syncSidebarFooterButton>[0];

    await syncSidebarFooterButton(bb, true);

    expect(set).toHaveBeenCalledWith({
      key: "sidebar.hiddenFooterItems",
      expectedRevision: 5,
      value: ["builtin:mobile"],
    });
  });

  it("is a no-op when visibility already matches preference", async () => {
    const set = vi.fn(async () => ({}));
    const bb = {
      pluginId: "split-file-tree",
      log: { warn: vi.fn() },
      sdk: {
        system: {
          uiPreferences: {
            list: vi.fn(async () => ({
              preferences: {
                "sidebar.hiddenFooterItems": {
                  revision: 2,
                  value: ["builtin:mobile"],
                },
              },
            })),
            set,
          },
        },
      },
    } as unknown as Parameters<typeof syncSidebarFooterButton>[0];

    await syncSidebarFooterButton(bb, true);
    expect(set).not.toHaveBeenCalled();
  });
});
