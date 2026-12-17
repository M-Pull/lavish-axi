// Keyboard navigation over the annotatable elements of an artifact.
//
// Every helper here is serialized wholesale into the artifact SDK bundle by `createSdkJs`, so
// each one may reference only its own arguments, browser globals, or its sibling exports.

// Cmd+Arrow on Apple platforms, Ctrl+Arrow elsewhere. The other platform's modifier is not a
// match, so Ctrl+Arrow on macOS (Spaces) and Meta+Arrow off macOS (window snapping) stay native.
export function isNavEntryKeyEvent(event, apple) {
  if (!event || event.shiftKey || event.altKey || event.isComposing) return false;
  if (!/^Arrow(Up|Down|Left|Right)$/.test(String(event.key || ""))) return false;
  return apple ? !!event.metaKey && !event.ctrlKey : !!event.ctrlKey && !event.metaKey;
}

// The action a keydown asks for. While navigation is active the plain arrows, or i/j/k/l as the
// same cluster under the right hand, each have their own move: Up is "up", Down is "next", Left
// is "back", and Right is "forward" (see `stepNav`). Enter steps in, Escape or Space steps out,
// and Cmd+Enter or Ctrl+Enter is "send". Outside navigation the only plain key with a meaning is
// Enter, and only as "entry-enter": a candidate the caller pairs into the entry double Enter,
// never swallowing the first one.
export function navKeyAction(event, { active, apple }) {
  if (isNavEntryKeyEvent(event, apple)) {
    return event.key === "ArrowUp" || event.key === "ArrowLeft" ? "top-prev" : "top-next";
  }
  if (!event || event.altKey || event.shiftKey || event.isComposing) return null;
  // Either modifier, matching the annotation card's own send shortcut.
  if (event.metaKey || event.ctrlKey) return active && event.key === "Enter" ? "send" : null;
  if (!active) return event.key === "Enter" ? "entry-enter" : null;
  // Lowercased so Caps Lock does not disable the letter keys.
  const key = String(event.key || "").length === 1 ? String(event.key).toLowerCase() : String(event.key || "");
  if (key === "ArrowUp" || key === "i") return "up";
  if (key === "ArrowDown" || key === "k") return "next";
  if (key === "ArrowLeft" || key === "j") return "back";
  if (key === "ArrowRight" || key === "l") return "forward";
  if (key === "Enter") return "enter";
  if (key === "Escape" || key === " ") return "escape";
  return null;
}

export function navHasOwnText(node) {
  for (const child of Array.from(node?.childNodes || [])) {
    if (child.nodeType === 3 && String(child.nodeValue || "").trim()) return true;
  }
  return false;
}

// The annotatable children of `node`. `classify(el)` answers "target", "leaf" (a target with no
// navigable children, such as an SVG), "transparent" (not a target, but its children are, such as
// `display: contents`), or "skip". A target wrapping exactly one target and no text of its own is
// the same group to a reader, so it collapses into that child.
export function navChildren(node, classify) {
  if (classify(node) === "leaf") return [];
  const out = [];
  for (const child of Array.from(node?.children || [])) {
    const kind = classify(child);
    if (kind === "transparent") out.push(...navChildren(child, classify));
    else if (kind === "leaf") out.push(child);
    else if (kind === "target") out.push(navCollapse(child, classify));
  }
  return out;
}

export function navCollapse(node, classify) {
  let current = node;
  for (;;) {
    if (navHasOwnText(current)) return current;
    const kids = navChildren(current, classify);
    if (kids.length !== 1) return current;
    current = kids[0];
  }
}

// The top-level groups. A single page-wide group is not a choice, so descend through it.
export function navRoots(body, classify) {
  let roots = navChildren(body, classify);
  while (roots.length === 1) {
    const kids = navChildren(roots[0], classify);
    if (!kids.length) break;
    roots = kids;
  }
  return roots;
}

// Which sibling box sits beside `rects[index]` on `side`: "left" or "right" in the same row, or
// "above" in the same column. It is the nearest one that lies wholly past the middle of the
// focused box along the direction of travel and shares at least half of the smaller box's extent
// across it. Answers its index, or -1. Markup cannot tell a row of cards from a stack of blocks;
// rendered boxes can.
export function navRectBeside(rects, index, side) {
  const from = rects[index];
  if (!from) return -1;
  const vertical = side === "above";
  const forward = side === "right";
  // [start, end] along the direction of travel, then [low, high] across it.
  const span = (rect) =>
    vertical ? [rect.top, rect.bottom, rect.left, rect.right] : [rect.left, rect.right, rect.top, rect.bottom];
  const [fromStart, fromEnd, fromLow, fromHigh] = span(from);
  const middle = (fromStart + fromEnd) / 2;
  let best = -1;
  let bestEdge = 0;
  for (let i = 0; i < rects.length; i += 1) {
    if (i === index || !rects[i]) continue;
    const [start, end, low, high] = span(rects[i]);
    const smaller = Math.min(fromHigh - fromLow, high - low);
    const shared = Math.min(fromHigh, high) - Math.max(fromLow, low);
    if (smaller <= 0 || shared < smaller / 2) continue;
    if (forward ? start < middle : end > middle) continue;
    const edge = forward ? start : end;
    if (best < 0 || (forward ? edge < bestEdge : edge > bestEdge)) {
      best = i;
      bestEdge = edge;
    }
  }
  return best;
}

// The index of the leftmost box in the row `kids[0]` sits in, or -1 when nothing is beside it: a
// stack, or an only child. `beside` is `tree.beside`.
export function navRowStart(kids, beside) {
  if (kids.length < 2) return -1;
  let start = 0;
  for (let steps = 0; steps < kids.length; steps += 1) {
    const left = beside(kids, start, "left");
    if (!kids[left]) break;
    start = left;
  }
  return start > 0 || kids[beside(kids, 0, "right")] ? start : -1;
}

// The element that follows `path`'s last one in document order without stepping into it: its next
// sibling, or the next sibling of the nearest ancestor that has one. Null at the end of the page.
export function navAfter(path, tree) {
  for (let depth = path.length; depth >= 1; depth -= 1) {
    const siblings = depth > 1 ? tree.children(path[depth - 2]) : tree.roots();
    const index = siblings.indexOf(path[depth - 1]);
    if (index >= 0 && index + 1 < siblings.length) return [...path.slice(0, depth - 1), siblings[index + 1]];
  }
  return null;
}

// `path` runs from a top-level group down to the focused element; an empty path is "not
// navigating". `tree` supplies `roots()`, `children(node)`, and optionally `entryIndex(roots)`
// and `beside(siblings, index, side)`, the index of the sibling rendered on that side or -1.
//
// The directional moves, none of which ever leaves navigation, and only "forward" ever steps in:
// - "up" moves to the box above; with nothing there it climbs to the parent.
// - "next" follows document order, continuing past a last sibling through `navAfter`.
// - "forward" moves to the box on the right; with nothing there it steps into the focused element
//   when its children are a row, stays put at the right end of a row, and from a stack climbs and
//   takes the element after the parent.
// - "back" moves to the box on the left; with nothing there it climbs to the parent.
export function stepNav(path, action, tree) {
  const roots = tree.roots();
  if (!roots.length) return [];
  if (action === "start" || action === "top-prev" || action === "top-next") {
    if (!path.length) {
      const entry = tree.entryIndex ? tree.entryIndex(roots) : 0;
      return [roots[Math.min(Math.max(entry, 0), roots.length - 1)]];
    }
    // "start" only ever enters, so a late one never moves a navigation already under way.
    if (action === "start") return path;
    const index = roots.indexOf(path[0]);
    if (index < 0) return [roots[0]];
    const next = Math.min(Math.max(index + (action === "top-next" ? 1 : -1), 0), roots.length - 1);
    return [roots[next]];
  }
  if (!path.length) return [];
  const focused = path[path.length - 1];
  if (action === "ascend") return path.slice(0, -1);
  if (action === "descend") {
    const kids = tree.children(focused);
    return kids.length ? [...path, kids[0]] : path;
  }
  if (action === "next" || action === "forward" || action === "back" || action === "up") {
    const siblings = path.length > 1 ? tree.children(path[path.length - 2]) : roots;
    if (!siblings.length) return path.slice(0, -1);
    const index = siblings.indexOf(focused);
    if (index < 0) return [...path.slice(0, -1), siblings[0]];
    if (action === "next") return navAfter(path, tree) || path;
    // Without geometry the neighbour in document order stands in for the box on that side.
    const side = action === "forward" ? "right" : action === "back" ? "left" : "above";
    const beside = tree.beside ? tree.beside(siblings, index, side) : index + (side === "right" ? 1 : -1);
    if (siblings[beside]) return [...path.slice(0, -1), siblings[beside]];
    // Right on a row with nothing beside it means "walk this row", so it steps in.
    if (side === "right" && tree.beside) {
      const kids = tree.children(focused);
      const start = navRowStart(kids, tree.beside);
      if (start >= 0) return [...path, kids[start]];
      // The right end of a row is a wall: Right stays there and never jumps to another group.
      if (siblings[tree.beside(siblings, index, "left")]) return path;
    }
    if (path.length < 2) return path;
    const parent = path.slice(0, -1);
    return side === "right" ? navAfter(parent, tree) || path : parent;
  }
  return path;
}

export function isDoubleEnter(previousAt, now, windowMs) {
  return previousAt > 0 && now - previousAt <= windowMs;
}
