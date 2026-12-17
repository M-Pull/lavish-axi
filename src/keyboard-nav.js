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

// The action a keydown asks for. Unmodified keys map to an action only while navigation is
// active, so entering always needs the modifier.
export function navKeyAction(event, { active, apple }) {
  if (isNavEntryKeyEvent(event, apple)) {
    return event.key === "ArrowUp" || event.key === "ArrowLeft" ? "top-prev" : "top-next";
  }
  if (!active || !event) return null;
  if (event.metaKey || event.ctrlKey || event.altKey || event.shiftKey || event.isComposing) return null;
  if (event.key === "ArrowDown" || event.key === "ArrowRight") return "next";
  if (event.key === "ArrowUp" || event.key === "ArrowLeft") return "prev";
  if (event.key === "Enter") return "enter";
  if (event.key === "Escape") return "escape";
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

// `path` runs from a top-level group down to the focused element; an empty path is "not
// navigating". `tree` supplies `roots()`, `children(node)`, and optionally `entryIndex(roots)`.
export function stepNav(path, action, tree) {
  const roots = tree.roots();
  if (!roots.length) return [];
  if (action === "top-prev" || action === "top-next") {
    if (!path.length) {
      const entry = tree.entryIndex ? tree.entryIndex(roots) : 0;
      return [roots[Math.min(Math.max(entry, 0), roots.length - 1)]];
    }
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
  if (action === "prev" || action === "next") {
    const siblings = path.length > 1 ? tree.children(path[path.length - 2]) : roots;
    if (!siblings.length) return path.slice(0, -1);
    const index = siblings.indexOf(focused);
    if (index < 0) return [...path.slice(0, -1), siblings[0]];
    const next = Math.min(Math.max(index + (action === "next" ? 1 : -1), 0), siblings.length - 1);
    return [...path.slice(0, -1), siblings[next]];
  }
  return path;
}

export function isDoubleEnter(previousAt, now, windowMs) {
  return previousAt > 0 && now - previousAt <= windowMs;
}
