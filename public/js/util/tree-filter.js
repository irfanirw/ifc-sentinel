// Spatial-hierarchy search. Pure (no DOM) so it is unit-testable.
//
// A query is split on whitespace; every token must appear (case-insensitive) in an
// element's type, name, long name or GUID. The result keeps each match plus all of its
// ancestors, so the tree can be rendered pruned to just the paths that lead to a hit.

export const tokens = (q) => String(q || '').toLowerCase().split(/\s+/).filter(Boolean);

export const haystack = (el) => `${el.type || ''} ${el.name || ''} ${el.longName || ''} ${el.guid || ''}`.toLowerCase();

export function matches(el, toks) {
  if (!toks.length) return false;
  const s = haystack(el);
  return toks.every((t) => s.includes(t));
}

/**
 * @param {Array<{id:number,parent?:number|null,type:string,name?:string,longName?:string,guid?:string}>} elements
 * @param {string} query
 * @returns {null | { hits: Set<number>, keep: Set<number> }} null when the query is empty
 */
export function filterTree(elements, query) {
  const toks = tokens(query);
  if (!toks.length) return null;
  const byId = new Map(elements.map((e) => [e.id, e]));
  const hits = new Set();
  const keep = new Set();
  for (const el of elements) {
    if (!matches(el, toks)) continue;
    hits.add(el.id);
    // Walk up; stop early once we reach a branch already kept (its ancestors are in too).
    for (let cur = el; cur && !keep.has(cur.id); cur = cur.parent == null ? null : byId.get(cur.parent)) keep.add(cur.id);
  }
  return { hits, keep };
}
