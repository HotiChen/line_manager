/**
 * 刪節點時要連帶刪的「下游」：只刪「只屬於這個節點」的。
 * - 還被別的節點接著的（共用節點）→ 留下
 * - Richmenu 是獨立的選單 → 不連帶刪
 * 反覆收斂：共用節點的所有上游都在刪除範圍內時，也算只屬於它。
 */
export function collectOwnedDescendants(nodes, edges, rootId) {
  const typeOf = new Map((nodes || []).map(n => [n.id, n.type]));
  const out = new Map();
  for (const e of edges || []) {
    if (!out.has(e.source)) out.set(e.source, []);
    out.get(e.source).push(e.target);
  }
  // 可能被刪的候選：從 root 往下走得到、且不是 Richmenu
  const cand = new Set();
  const stack = [rootId];
  while (stack.length) {
    const cur = stack.pop();
    for (const t of out.get(cur) || []) {
      if (t === rootId || cand.has(t) || typeOf.get(t) === 'richmenu' || !typeOf.has(t)) continue;
      cand.add(t);
      stack.push(t);
    }
  }
  // 收斂：有任何上游在「刪除範圍」之外就剔除
  let changed = true;
  while (changed) {
    changed = false;
    for (const id of [...cand]) {
      const outside = (edges || []).some(e => e.target === id && e.source !== rootId && !cand.has(e.source));
      if (outside) { cand.delete(id); changed = true; }
    }
  }
  return [...cand];
}
