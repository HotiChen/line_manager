/**
 * 選到節點時要發光的東西：選到的節點、跟它們直接相連的線、線另一頭的節點（淡一點）。
 * 純計算，不碰 DOM。
 * @returns {{selected:Set<string>, neighbors:Set<string>, edges:Set<string>}}
 */
export function highlightSets(selectedIds, edges) {
    const selected = new Set((selectedIds || []).filter(Boolean));
    const neighbors = new Set();
    const edgeIds = new Set();
    for (const e of edges || []) {
        const s = selected.has(e.source), t = selected.has(e.target);
        if (!s && !t) continue;
        edgeIds.add(e.id);
        if (!s && e.source) neighbors.add(e.source);
        if (!t && e.target) neighbors.add(e.target);
    }
    for (const id of selected) neighbors.delete(id);
    return { selected, neighbors, edges: edgeIds };
}
