import assert from "node:assert/strict";
import test from "node:test";

import {
  isDoubleEnter,
  isNavEntryKeyEvent,
  navChildren,
  navKeyAction,
  navRoots,
  stepNav,
} from "../src/keyboard-nav.js";

function key(name, mods = {}) {
  return { key: name, metaKey: false, ctrlKey: false, shiftKey: false, altKey: false, isComposing: false, ...mods };
}

function el(name, children = [], options = {}) {
  const node = {
    name,
    children,
    childNodes: [...(options.text ? [{ nodeType: 3, nodeValue: options.text }] : []), ...children],
  };
  for (const child of children) child.nodeType = 1;
  return node;
}

test("entering navigation needs Cmd+Arrow on Apple platforms and Ctrl+Arrow elsewhere", () => {
  assert.equal(isNavEntryKeyEvent(key("ArrowDown", { metaKey: true }), true), true);
  assert.equal(isNavEntryKeyEvent(key("ArrowUp", { ctrlKey: true }), false), true);
  assert.equal(isNavEntryKeyEvent(key("ArrowDown", { ctrlKey: true }), true), false);
  assert.equal(isNavEntryKeyEvent(key("ArrowDown", { metaKey: true }), false), false);
  assert.equal(isNavEntryKeyEvent(key("ArrowDown"), true), false);
  assert.equal(isNavEntryKeyEvent(key("ArrowDown", { metaKey: true, shiftKey: true }), true), false);
  assert.equal(isNavEntryKeyEvent(key("ArrowDown", { metaKey: true, altKey: true }), true), false);
  assert.equal(isNavEntryKeyEvent(key("Enter", { metaKey: true }), true), false);
});

test("navKeyAction captures unmodified keys only while navigation is active", () => {
  assert.equal(navKeyAction(key("ArrowRight", { metaKey: true }), { active: false, apple: true }), "top-next");
  assert.equal(navKeyAction(key("ArrowDown", { ctrlKey: true }), { active: true, apple: false }), "top-next");
  assert.equal(navKeyAction(key("ArrowUp", { metaKey: true }), { active: true, apple: true }), "top-prev");
  assert.equal(navKeyAction(key("ArrowLeft", { metaKey: true }), { active: true, apple: true }), "top-prev");
  for (const name of ["ArrowDown", "ArrowUp", "Enter", "Escape"]) {
    assert.equal(navKeyAction(key(name), { active: false, apple: true }), null, name);
  }
  assert.equal(navKeyAction(key("ArrowDown"), { active: true, apple: true }), "next");
  assert.equal(navKeyAction(key("ArrowRight"), { active: true, apple: true }), "next");
  assert.equal(navKeyAction(key("ArrowUp"), { active: true, apple: true }), "prev");
  assert.equal(navKeyAction(key("ArrowLeft"), { active: true, apple: true }), "prev");
  assert.equal(navKeyAction(key("Enter"), { active: true, apple: true }), "enter");
  assert.equal(navKeyAction(key("Escape"), { active: true, apple: true }), "escape");
  assert.equal(navKeyAction(key("Enter", { shiftKey: true }), { active: true, apple: true }), null);
  assert.equal(navKeyAction(key("ArrowDown", { altKey: true }), { active: true, apple: true }), null);
  assert.equal(navKeyAction(key("Enter", { isComposing: true }), { active: true, apple: true }), null);
  assert.equal(navKeyAction(key("a"), { active: true, apple: true }), null);
});

test("navChildren skips non-targets, flattens transparent wrappers, and collapses single-child wrappers", () => {
  const leafSvg = el("svg", [el("g")]);
  const inner = el("p", [], { text: "Hello" });
  const wrapper = el("div", [el("section", [inner])]);
  const contents = el("contents", [el("h2"), el("h3")]);
  const body = el("body", [el("script"), wrapper, contents, el("button"), leafSvg]);
  const kinds = { script: "skip", button: "skip", contents: "transparent", svg: "leaf" };
  const classify = (node) => kinds[node.name] || "target";
  assert.deepEqual(
    navChildren(body, classify).map((node) => node.name),
    ["p", "h2", "h3", "svg"],
  );
  assert.deepEqual(navChildren(leafSvg, classify), []);
});

test("a wrapper with its own text is a group of its own, not collapsed into its only child", () => {
  const strong = el("strong");
  const para = el("p", [strong], { text: "Lead text " });
  const body = el("body", [el("div", [para])]);
  assert.deepEqual(
    navChildren(body, () => "target"),
    [para],
  );
});

test("navRoots descends through a single page-wide group to the first real choice", () => {
  const a = el("section");
  const b = el("section");
  const main = el("main", [a, b]);
  const body = el("body", [main]);
  const roots = navRoots(body, () => "target");
  assert.deepEqual(roots, [a, b]);
});

test("stepNav moves between top-level groups, siblings, and levels", () => {
  const a1 = el("a1");
  const a2 = el("a2");
  const a = el("a", [a1, a2]);
  const b = el("b");
  const c = el("c");
  const tree = { roots: () => [a, b, c], children: (node) => node.children, entryIndex: () => 1 };

  assert.deepEqual(stepNav([], "top-next", tree), [b], "entry starts at the entry index");
  assert.deepEqual(stepNav([], "top-prev", tree), [b]);
  assert.deepEqual(stepNav([b], "top-next", tree), [c]);
  assert.deepEqual(stepNav([c], "top-next", tree), [c], "clamped at the end");
  assert.deepEqual(stepNav([a, a2], "top-next", tree), [b], "top-level moves leave the nested level");
  assert.deepEqual(stepNav([a], "top-prev", tree), [a]);

  assert.deepEqual(stepNav([a], "descend", tree), [a, a1]);
  assert.deepEqual(stepNav([a, a1], "descend", tree), [a, a1], "a leaf stays put");
  assert.deepEqual(stepNav([a, a1], "next", tree), [a, a2]);
  assert.deepEqual(stepNav([a, a2], "next", tree), [a, a2]);
  assert.deepEqual(stepNav([a, a2], "prev", tree), [a, a1]);
  assert.deepEqual(stepNav([b], "prev", tree), [a]);
  assert.deepEqual(stepNav([a, a2], "ascend", tree), [a]);
  assert.deepEqual(stepNav([a], "ascend", tree), [], "Esc at the top level leaves navigation");
  assert.deepEqual(stepNav([], "top-next", { roots: () => [], children: () => [] }), []);
});

test("stepNav recovers when the focused element is no longer among its siblings", () => {
  const a = el("a");
  const b = el("b");
  const gone = el("gone");
  const tree = { roots: () => [a, b], children: () => [] };
  assert.deepEqual(stepNav([gone], "next", tree), [a]);
});

test("isDoubleEnter pairs two Enters inside the window", () => {
  assert.equal(isDoubleEnter(1000, 1200, 350), true);
  assert.equal(isDoubleEnter(1000, 1400, 350), false);
  assert.equal(isDoubleEnter(0, 200, 350), false);
});
