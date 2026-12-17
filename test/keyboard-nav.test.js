import assert from "node:assert/strict";
import test from "node:test";

import {
  isDoubleEnter,
  isNavEntryKeyEvent,
  navAfter,
  navChildren,
  navKeyAction,
  navRectBeside,
  navRowStart,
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
  for (const name of ["ArrowDown", "ArrowUp", "Escape", " ", "i", "j", "k", "l"]) {
    assert.equal(navKeyAction(key(name), { active: false, apple: true }), null, name);
  }
  assert.equal(navKeyAction(key("ArrowDown"), { active: true, apple: true }), "next");
  assert.equal(navKeyAction(key("ArrowRight"), { active: true, apple: true }), "forward");
  assert.equal(navKeyAction(key("ArrowUp"), { active: true, apple: true }), "up");
  assert.equal(navKeyAction(key("ArrowLeft"), { active: true, apple: true }), "back");
  assert.equal(navKeyAction(key("Enter"), { active: true, apple: true }), "enter");
  assert.equal(navKeyAction(key("Escape"), { active: true, apple: true }), "escape");
  assert.equal(navKeyAction(key("Enter", { shiftKey: true }), { active: true, apple: true }), null);
  assert.equal(navKeyAction(key("ArrowDown", { altKey: true }), { active: true, apple: true }), null);
  assert.equal(navKeyAction(key("Enter", { isComposing: true }), { active: true, apple: true }), null);
  assert.equal(navKeyAction(key("a"), { active: true, apple: true }), null);
});

test("i, j, k, and l act as the arrow keys while navigation is active", () => {
  const active = { active: true, apple: true };
  assert.equal(navKeyAction(key("i"), active), "up");
  assert.equal(navKeyAction(key("j"), active), "back");
  assert.equal(navKeyAction(key("k"), active), "next");
  assert.equal(navKeyAction(key("l"), active), "forward");
  assert.equal(navKeyAction(key("K"), active), "next", "Caps Lock does not disable the letter keys");
  // Cmd+I toggles annotate mode and Cmd+L belongs to the browser, so a modifier is never a move.
  for (const mods of [{ metaKey: true }, { ctrlKey: true }, { altKey: true }, { shiftKey: true }]) {
    assert.equal(navKeyAction(key("i", mods), active), null);
    assert.equal(navKeyAction(key("l", mods), active), null);
  }
});

test("Cmd+Enter or Ctrl+Enter sends the queued notes only while navigation is active", () => {
  for (const apple of [true, false]) {
    assert.equal(navKeyAction(key("Enter", { metaKey: true }), { active: true, apple }), "send");
    assert.equal(navKeyAction(key("Enter", { ctrlKey: true }), { active: true, apple }), "send");
    assert.equal(navKeyAction(key("Enter", { metaKey: true }), { active: false, apple }), null);
    assert.equal(navKeyAction(key("Enter", { ctrlKey: true }), { active: false, apple }), null);
  }
  assert.equal(navKeyAction(key("Enter", { metaKey: true, shiftKey: true }), { active: true, apple: true }), null);
  assert.equal(navKeyAction(key("Enter", { metaKey: true, altKey: true }), { active: true, apple: true }), null);
});

// page: a [a1 [a1x], a2], b [b1, b2 [b2x]], c. `beside` stands in for rendered geometry: only b1
// and b2 share a row, b1 on the left.
function directionalTree() {
  const a1x = el("a1x");
  const a1 = el("a1", [a1x]);
  const a2 = el("a2");
  const a = el("a", [a1, a2]);
  const b1 = el("b1");
  const b2x = el("b2x");
  const b2 = el("b2", [b2x]);
  const b = el("b", [b1, b2]);
  const c = el("c");
  const beside = (siblings, index, side) => {
    if (siblings[index] === b1 && side === "right") return siblings.indexOf(b2);
    if (siblings[index] === b2 && side === "left") return siblings.indexOf(b1);
    // a1 and a2 are a stack, and so are the top-level groups.
    if (side === "above" && siblings[index] !== b2) return index - 1;
    return -1;
  };
  const tree = { roots: () => [a, b, c], children: (node) => node.children, beside };
  return { a, a1, a1x, a2, b, b1, b2, b2x, c, tree };
}

test("stepNav up moves to the box above, else climbs to the parent", () => {
  const { a, a1, a1x, a2, b, b2, c, tree } = directionalTree();
  assert.deepEqual(stepNav([a, a2], "up", tree), [a, a1], "a stack walks back to the block above");
  assert.deepEqual(stepNav([a, a1], "up", tree), [a], "the first block of a stack climbs");
  assert.deepEqual(stepNav([a, a1, a1x], "up", tree), [a, a1]);
  assert.deepEqual(stepNav([b, b2], "up", tree), [b], "nothing sits above a box in a row");
  assert.deepEqual(stepNav([c], "up", tree), [b], "the top-level groups are a stack too");
  assert.deepEqual(stepNav([a], "up", tree), [a], "the top of the page stays and never leaves navigation");
});

test("stepNav next walks document order and continues past the last sibling", () => {
  const { a, a1, a1x, a2, b, b1, b2, b2x, c, tree } = directionalTree();
  assert.deepEqual(stepNav([a, a1], "next", tree), [a, a2]);
  assert.deepEqual(stepNav([a, a2], "next", tree), [b], "the last sibling climbs and takes the parent's next");
  assert.deepEqual(stepNav([a, a1, a1x], "next", tree), [a, a2], "one level up is enough when it has a next");
  assert.deepEqual(stepNav([b, b2, b2x], "next", tree), [c], "it keeps climbing until a level has a next");
  assert.deepEqual(stepNav([b, b1], "next", tree), [b, b2], "geometry is never consulted");
  assert.deepEqual(stepNav([a], "next", tree), [b]);
  assert.deepEqual(stepNav([c], "next", tree), [c], "the end of the page stays put");
});

test("stepNav forward moves to the box on the right, stays at a row's end, and climbs from a stack", () => {
  const { a, a1, a2, b, b1, b2, b2x, c, tree } = directionalTree();
  assert.deepEqual(stepNav([b, b1], "forward", tree), [b, b2], "a box on the right is a plain move");
  assert.deepEqual(stepNav([b, b2], "forward", tree), [b, b2], "the right end of a row is a wall");
  assert.deepEqual(stepNav([a, a1], "forward", tree), [b], "a stacked box never moves down or steps in");
  assert.deepEqual(stepNav([a, a2], "forward", tree), [b]);
  assert.deepEqual(stepNav([b, b2, b2x], "forward", tree), [c], "it keeps climbing until a level has a next");
  assert.deepEqual(stepNav([a], "forward", tree), [a], "the top level has no parent, so it stays");
  assert.deepEqual(stepNav([c], "forward", tree), [c]);
});

test("stepNav forward steps into a row when nothing is on its right", () => {
  const { a, b, b1, tree } = directionalTree();
  assert.deepEqual(stepNav([b], "forward", tree), [b, b1], "a row is entered at its leftmost box");
  assert.deepEqual(stepNav([a], "forward", tree), [a], "a stack is never stepped into");
  // A row of two boxes, each a row of its own: a box on the right wins over stepping in.
  const x = el("x", [el("x1"), el("x2")]);
  const y = el("y", [el("y1"), el("y2")]);
  const row = el("row", [x, y]);
  const after = el("after");
  const rowsOnly = (siblings, index, side) => (siblings.includes(after) ? -1 : index + (side === "right" ? 1 : -1));
  const nested = {
    roots: () => [row, after],
    children: (node) => node.children,
    beside: (siblings, index, side) => {
      const beside = rowsOnly(siblings, index, side);
      return side !== "above" && siblings[beside] ? beside : -1;
    },
  };
  assert.deepEqual(stepNav([row, x], "forward", nested), [row, y]);
  assert.deepEqual(stepNav([row, y], "forward", nested), [row, y, y.children[0]], "the last box is entered too");
  assert.deepEqual(stepNav([row, y, y.children[1]], "forward", nested), [row, y, y.children[1]], "its end stays");
  // Without geometry nothing says what is a row, so Right never steps in.
  const blind = { roots: () => [row, after], children: (node) => node.children };
  assert.deepEqual(stepNav([row], "forward", blind), [after]);
});

test("navRowStart answers the leftmost box of the first child's row, or -1 for a stack", () => {
  const order = (positions) => (siblings, index, side) => {
    const at = positions[index] + (side === "right" ? 1 : side === "left" ? -1 : NaN);
    return positions.indexOf(at);
  };
  const kids = [el("k0"), el("k1"), el("k2")];
  assert.equal(navRowStart(kids, order([0, 1, 2])), 0);
  assert.equal(navRowStart(kids, order([2, 1, 0])), 2, "a reversed row starts at its last child");
  assert.equal(navRowStart(kids, order([1, 0, 2])), 1);
  assert.equal(
    navRowStart(kids, () => -1),
    -1,
    "a stack has no row",
  );
  assert.equal(navRowStart([kids[0]], order([0])), -1, "an only child is not a row");
  assert.equal(
    navRowStart([], () => -1),
    -1,
  );
});

test("stepNav back moves to the box on the left, else climbs to the parent", () => {
  const { a, a1, a2, b, b1, b2, tree } = directionalTree();
  assert.deepEqual(stepNav([b, b2], "back", tree), [b, b1], "a box on the left is a plain move");
  assert.deepEqual(stepNav([b, b1], "back", tree), [b], "the leftmost box climbs to the parent");
  assert.deepEqual(stepNav([a, a2], "back", tree), [a], "a stacked box climbs, it never moves up");
  assert.deepEqual(stepNav([a, a1], "back", tree), [a]);
  assert.deepEqual(stepNav([b], "back", tree), [b], "the top level has no parent, so it stays");
});

test("stepNav forward, back, and up without geometry fall back to document order", () => {
  const a1 = el("a1");
  const a2 = el("a2");
  const a = el("a", [a1, a2]);
  const b = el("b");
  const tree = { roots: () => [a, b], children: (node) => node.children };
  assert.deepEqual(stepNav([a, a1], "forward", tree), [a, a2]);
  assert.deepEqual(stepNav([a, a2], "forward", tree), [b]);
  assert.deepEqual(stepNav([a, a2], "back", tree), [a, a1]);
  assert.deepEqual(stepNav([a, a1], "back", tree), [a]);
  assert.deepEqual(stepNav([a, a2], "up", tree), [a, a1]);
  assert.deepEqual(stepNav([a, a1], "up", tree), [a]);
});

test("navAfter answers the next element in document order from a level, or null at the end", () => {
  const { a, a1, a1x, a2, b, b2, b2x, c, tree } = directionalTree();
  assert.deepEqual(navAfter([a, a1, a1x], tree), [a, a2]);
  assert.deepEqual(navAfter([a, a2], tree), [b]);
  assert.deepEqual(navAfter([b, b2, b2x], tree), [c]);
  assert.equal(navAfter([c], tree), null);
  assert.equal(navAfter([], tree), null);
});

test("navRectBeside finds the nearest sibling box on one side in the same row", () => {
  const box = (left, top, width, height) => ({ left, top, right: left + width, bottom: top + height });
  // A row of three cards.
  const row = [box(0, 0, 100, 80), box(110, 0, 100, 80), box(220, 0, 100, 80)];
  assert.equal(navRectBeside(row, 0, "right"), 1, "the nearest one, not the farthest");
  assert.equal(navRectBeside(row, 1, "right"), 2);
  assert.equal(navRectBeside(row, 2, "right"), -1, "nothing right of the last card");
  assert.equal(navRectBeside(row, 2, "left"), 1, "the nearest one, not the farthest");
  assert.equal(navRectBeside(row, 1, "left"), 0);
  assert.equal(navRectBeside(row, 0, "left"), -1, "nothing left of the first card");
  // Stacked blocks of different kinds are never beside each other.
  const stack = [box(0, 0, 600, 40), box(0, 50, 600, 200), box(0, 260, 600, 30)];
  for (const side of ["left", "right"]) {
    assert.equal(navRectBeside(stack, 0, side), -1);
    assert.equal(navRectBeside(stack, 1, side), -1);
    assert.equal(navRectBeside(stack, 2, side), -1);
  }
  // A wrapped grid: the first card of the next row is not beside the last one above.
  const grid = [box(0, 0, 100, 80), box(110, 0, 100, 80), box(0, 90, 100, 80)];
  assert.equal(navRectBeside(grid, 1, "right"), -1);
  assert.equal(navRectBeside(grid, 2, "left"), -1);
  // A short sidebar beside a tall main column is the same row.
  const columns = [box(0, 0, 600, 900), box(620, 0, 250, 300)];
  assert.equal(navRectBeside(columns, 0, "right"), 1);
  assert.equal(navRectBeside(columns, 1, "left"), 0);
  assert.equal(navRectBeside(columns, 1, "right"), -1);
  // A reversed row: the box on the right comes first in document order.
  const reversed = [box(220, 0, 100, 80), box(110, 0, 100, 80), box(0, 0, 100, 80)];
  assert.equal(navRectBeside(reversed, 2, "right"), 1);
  assert.equal(navRectBeside(reversed, 0, "right"), -1);
  assert.equal(navRectBeside(reversed, 0, "left"), 1);
  // Boxes that only touch a row by a sliver are not in it, and empty boxes are ignored.
  assert.equal(navRectBeside([box(0, 0, 100, 80), box(110, 70, 100, 80)], 0, "right"), -1);
  assert.equal(navRectBeside([box(0, 0, 100, 80), box(110, 0, 100, 0)], 0, "right"), -1);
  assert.equal(navRectBeside([box(0, 0, 100, 80)], 0, "right"), -1);
  assert.equal(navRectBeside(row, 7, "right"), -1);
});

test("navRectBeside finds the nearest sibling box above in the same column", () => {
  const box = (left, top, width, height) => ({ left, top, right: left + width, bottom: top + height });
  const stack = [box(0, 0, 600, 40), box(0, 50, 600, 200), box(0, 260, 600, 30)];
  assert.equal(navRectBeside(stack, 2, "above"), 1, "the nearest one, not the farthest");
  assert.equal(navRectBeside(stack, 1, "above"), 0);
  assert.equal(navRectBeside(stack, 0, "above"), -1, "nothing above the first block");
  // Nothing is above a card in a row.
  const row = [box(0, 0, 100, 80), box(110, 0, 100, 80), box(220, 0, 100, 80)];
  for (const index of [0, 1, 2]) assert.equal(navRectBeside(row, index, "above"), -1);
  // A wrapped grid: above is the card in the same column, not the previous one in the markup.
  const grid = [box(0, 0, 100, 80), box(110, 0, 100, 80), box(0, 90, 100, 80), box(110, 90, 100, 80)];
  assert.equal(navRectBeside(grid, 3, "above"), 1);
  assert.equal(navRectBeside(grid, 2, "above"), 0);
  // A narrow block under a full-width one is still the same column.
  assert.equal(navRectBeside([box(0, 0, 600, 40), box(0, 50, 120, 30)], 1, "above"), 0);
  // Boxes that only share a sliver of width are not in the column.
  assert.equal(navRectBeside([box(0, 0, 100, 80), box(90, 90, 100, 80)], 1, "above"), -1);
});

test("Space steps up a level like Escape while navigation is active", () => {
  assert.equal(navKeyAction(key(" "), { active: true, apple: true }), "escape");
  assert.equal(navKeyAction(key(" ", { shiftKey: true }), { active: true, apple: true }), null);
});

test("a plain Enter outside navigation is only a candidate for the entry double Enter", () => {
  assert.equal(navKeyAction(key("Enter"), { active: false, apple: true }), "entry-enter");
  assert.equal(navKeyAction(key("Enter"), { active: false, apple: false }), "entry-enter");
  assert.equal(navKeyAction(key("Enter", { shiftKey: true }), { active: false, apple: true }), null);
  assert.equal(navKeyAction(key("Enter", { metaKey: true }), { active: false, apple: true }), null);
  assert.equal(navKeyAction(key("Enter", { isComposing: true }), { active: false, apple: true }), null);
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
  assert.deepEqual(stepNav([a, a2], "ascend", tree), [a]);
  assert.deepEqual(stepNav([a], "ascend", tree), [], "Esc at the top level leaves navigation");
  assert.deepEqual(stepNav([], "top-next", { roots: () => [], children: () => [] }), []);
});

test("stepNav start enters at the entry index and never moves an active navigation", () => {
  const a = el("a", [el("a1")]);
  const b = el("b");
  const tree = { roots: () => [a, b], children: (node) => node.children, entryIndex: () => 1 };
  assert.deepEqual(stepNav([], "start", tree), [b]);
  assert.deepEqual(stepNav([a], "start", tree), [a]);
  assert.deepEqual(stepNav([a, a.children[0]], "start", tree), [a, a.children[0]]);
  assert.deepEqual(stepNav([], "start", { roots: () => [], children: () => [] }), []);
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
