import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { isBlockContentEmpty, isListBlockType, matchListShortcut } from "./listShortcuts.ts";

describe("blockEditor listShortcuts", () => {
  it("recognizes list block types", () => {
    assert.equal(isListBlockType("bullet"), true);
    assert.equal(isListBlockType("number"), true);
    assert.equal(isListBlockType("todo"), true);
    assert.equal(isListBlockType("paragraph"), false);
    assert.equal(isListBlockType("code"), false);
  });

  it("detects empty content including br, nbsp, and zero-width spaces", () => {
    assert.equal(isBlockContentEmpty(""), true);
    assert.equal(isBlockContentEmpty("<br>"), true);
    assert.equal(isBlockContentEmpty("&nbsp;"), true);
    assert.equal(isBlockContentEmpty(" \u00A0\u200B "), true);
    assert.equal(isBlockContentEmpty("Hello"), false);
    assert.equal(isBlockContentEmpty("<b>Item</b>"), false);
  });

  it("converts bullet/number/checklist markers on space trigger", () => {
    assert.deepEqual(matchListShortcut("- ", "paragraph", "space"), {
      type: "bullet",
      content: "",
      insertNext: false,
    });
    assert.deepEqual(matchListShortcut("*&nbsp;", "paragraph", "space"), {
      type: "bullet",
      content: "",
      insertNext: false,
    });
    assert.deepEqual(matchListShortcut("1. ", "paragraph", "space"), {
      type: "number",
      content: "",
      insertNext: false,
    });
    assert.deepEqual(matchListShortcut("1) ", "paragraph", "space"), {
      type: "number",
      content: "",
      insertNext: false,
    });
    assert.deepEqual(matchListShortcut("[ ] ", "paragraph", "space"), {
      type: "todo",
      checked: false,
      content: "",
      insertNext: false,
    });
    assert.deepEqual(matchListShortcut("[] ", "paragraph", "space"), {
      type: "todo",
      checked: false,
      content: "",
      insertNext: false,
    });
    assert.deepEqual(matchListShortcut("( ) ", "paragraph", "space"), {
      type: "todo",
      checked: false,
      content: "",
      insertNext: false,
    });
    assert.deepEqual(matchListShortcut("()&nbsp;", "paragraph", "space"), {
      type: "todo",
      checked: false,
      content: "",
      insertNext: false,
    });
    assert.deepEqual(matchListShortcut("[x] Done", "paragraph", "space"), {
      type: "todo",
      checked: true,
      content: "Done",
      insertNext: false,
    });
    assert.deepEqual(matchListShortcut("(X) Checked", "paragraph", "space"), {
      type: "todo",
      checked: true,
      content: "Checked",
      insertNext: false,
    });
    assert.deepEqual(matchListShortcut("- [ ] Buy milk", "paragraph", "space"), {
      type: "todo",
      checked: false,
      content: "Buy milk",
      insertNext: false,
    });
  });

  it("upgrades bullet blocks to checklist when typing [ ] or ( )", () => {
    assert.deepEqual(matchListShortcut("[ ] ", "bullet", "space"), {
      type: "todo",
      checked: false,
      content: "",
      insertNext: false,
    });
    assert.deepEqual(matchListShortcut("( ) Task", "bullet", "enter"), {
      type: "todo",
      checked: false,
      content: "Task",
      insertNext: true,
    });
    // Does not re-trigger bullet on an existing bullet block
    assert.equal(matchListShortcut("- item", "bullet", "enter"), null);
  });

  it("handles enter trigger for bare markers and marker + text", () => {
    assert.deepEqual(matchListShortcut("-", "paragraph", "enter"), {
      type: "bullet",
      content: "",
      insertNext: false,
    });
    assert.deepEqual(matchListShortcut("*", "paragraph", "enter"), {
      type: "bullet",
      content: "",
      insertNext: false,
    });
    assert.deepEqual(matchListShortcut("[ ]", "paragraph", "enter"), {
      type: "todo",
      checked: false,
      content: "",
      insertNext: false,
    });
    assert.deepEqual(matchListShortcut("( )", "paragraph", "enter"), {
      type: "todo",
      checked: false,
      content: "",
      insertNext: false,
    });
    assert.deepEqual(matchListShortcut("- First item", "paragraph", "enter"), {
      type: "bullet",
      content: "First item",
      insertNext: true,
    });
    assert.deepEqual(matchListShortcut("[ ] Check one", "paragraph", "enter"), {
      type: "todo",
      checked: false,
      content: "Check one",
      insertNext: true,
    });
    assert.deepEqual(matchListShortcut("1. Step one", "paragraph", "enter"), {
      type: "number",
      content: "Step one",
      insertNext: true,
    });
  });

  it("does not falsely match non-list text", () => {
    assert.equal(matchListShortcut("*bold*", "paragraph", "space"), null);
    assert.equal(matchListShortcut("*bold*", "paragraph", "enter"), null);
    assert.equal(matchListShortcut("-100", "paragraph", "space"), null);
    assert.equal(matchListShortcut("-50", "paragraph", "enter"), null);
    assert.equal(matchListShortcut("[TCK-12] note", "paragraph", "space"), null);
    assert.equal(matchListShortcut("(optional)", "paragraph", "enter"), null);
    assert.equal(matchListShortcut("123", "paragraph", "enter"), null);
    assert.equal(matchListShortcut("- item", "heading1" as any, "enter"), null);
  });
});
