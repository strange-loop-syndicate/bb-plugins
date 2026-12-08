import { describe, expect, it } from "vitest";
import {
  actionOf,
  bindingOf,
  bindingProblem,
  defaultKeymap,
  keyLegend,
  parseBinding,
  readKeymap,
  storeKeymap,
} from "../shared/keymap";

const press = (key: string, code: string, mods: { alt?: boolean; shift?: boolean } = {}) => ({
  key,
  code,
  altKey: mods.alt ?? false,
  shiftKey: mods.shift ?? false,
});

describe("keymap", () => {
  it("lists the default keys as the shortcut line always did", () => {
    expect(keyLegend(defaultKeymap())).toEqual([
      ["↑ ↓", "todo"],
      ["Shift+↑ ↓", "option"],
      ["Alt+↑ ↓", "question"],
      ["Enter", "send and dismiss"],
      ["Alt+Enter", "send only"],
      ["→ ←", "details"],
      ["Shift+→ ←", "history"],
      ["Alt+A", "note"],
    ]);
  });

  it("reads letters from the physical key, so Alt and Shift do not change them", () => {
    const keymap = defaultKeymap();
    expect(actionOf(keymap, press("å", "KeyA", { alt: true }))).toBe("note");
    expect(actionOf(keymap, press("ArrowDown", "ArrowDown", { shift: true }))).toBe("optionNext");
    expect(actionOf(keymap, press("Enter", "Enter"))).toBe("send");
    expect(actionOf(keymap, { ...press("ArrowDown", "ArrowDown"), ctrlKey: true })).toBeNull();
    expect(bindingOf(press("Tab", "Tab"))).toBeNull();
    expect(bindingOf(press(" ", "Space"))).toEqual({ key: "Space", alt: false, shift: false });
  });

  it("parses stored keys and refuses Control, Command and unknown keys", () => {
    expect(parseBinding("alt+shift+j")).toEqual({ key: "J", alt: true, shift: true });
    expect(parseBinding("Ctrl+J")).toBeNull();
    expect(parseBinding("Alt+Alt+J")).toBeNull();
    expect(parseBinding("Escape")).toBeNull();
    expect(parseBinding("F5")).toEqual({ key: "F5", alt: false, shift: false });
  });

  it("keeps the user's keys first, and drops a clash or a default they took", () => {
    const keymap = readKeymap({ todoNext: "ArrowUp", todoPrev: "ArrowUp", note: "" });
    // todoNext took Up first, so todoPrev's own Up clashes and its default is gone.
    expect(storeKeymap(keymap)).toMatchObject({ todoNext: "ArrowUp", todoPrev: "", note: "" });
    expect(storeKeymap(readKeymap({ send: "S", sendOnly: "Bogus" }))).toMatchObject({
      send: "Enter",
      sendOnly: "Alt+Enter",
    });
  });

  it("says why a key cannot be had", () => {
    const keymap = defaultKeymap();
    expect(bindingProblem(keymap, "todoNext", { key: "ArrowUp", alt: false, shift: false })).toBe(
      'ArrowUp is already "Previous todo".',
    );
    expect(bindingProblem(keymap, "send", { key: "S", alt: false, shift: false })).toContain(
      "needs Enter or Alt",
    );
    expect(bindingProblem(keymap, "send", { key: "S", alt: true, shift: false })).toBeNull();
    expect(bindingProblem(keymap, "todoNext", { key: "J", alt: false, shift: false })).toBeNull();
  });
});
