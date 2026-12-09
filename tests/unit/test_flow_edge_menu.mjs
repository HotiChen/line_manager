/**
 * Flow 設計器：連線右鍵選單（連接到新節點／中斷連線保留線頭／刪除）與「中斷的線」（Tim 2026-12-09）。
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { highlightSets } from '../../helper/flow_highlight.js';

const fd = readFileSync(new URL('../../js/flow_designer.js', import.meta.url), 'utf8');

describe('中斷的線不會弄壞發光計算', () => {
    it('target 為 null 時不把 null 當鄰居', () => {
        const r = highlightSets(['a'], [{ id: 'e1', source: 'a', target: null }]);
        assert.ok(r.edges.has('e1'));
        assert.equal(r.neighbors.size, 0);
    });
    it('選到線頭另一端不存在時，來源仍是鄰居', () => {
        const r = highlightSets(['b'], [{ id: 'e1', source: 'a', target: 'b' }, { id: 'e2', source: 'a', target: null }]);
        assert.deepEqual([...r.neighbors], ['a']);
    });
});

describe('連線右鍵選單接線', () => {
    it('畫布右鍵點到連線 → 連線選單，不是畫布選單', () => {
        assert.match(fd, /closest\('path\.edge-path'\)/);
        assert.match(fd, /this\.showEdgeContextMenu\(e\.clientX, e\.clientY, edgeEl\.id\)/);
    });
    it('選單三個動作：連接到新節點、中斷、刪除；中斷只在有目標時出現', () => {
        assert.match(fd, /'連接到新節點'/);
        assert.match(fd, /'中斷連線（保留線頭）'/);
        assert.match(fd, /'刪除連線'/);
        assert.match(fd, /if \(edge\.target\) \{\s*const cut/);
    });
    it('連到新節點 = 建節點後 retargetEdge', () => {
        assert.match(fd, /this\.addNode\(type, this\._contextMenuPosition\(canvasX, canvasY\)\);\s*if \(node && !this\.retargetEdge\(edge\.id, node\.id\)\)/);
    });
});

describe('中斷的線', () => {
    it('中斷：target 清成 null、留 hang 偏移，重畫', () => {
        assert.match(fd, /disconnectEdge\(edgeId\) \{[\s\S]*?edge\.target = null;[\s\S]*?edge\.hang = /);
    });
    it('renderEdge 遇到沒有 target 的線改畫虛線＋把手', () => {
        assert.match(fd, /if \(!edge\.target\) \{ this\.renderDanglingEdge\(edge\); return; \}/);
        assert.match(fd, /data-edge-retarget', edge\.id/);
    });
    it('端點／路徑／移動節點都支援沒有 target 的線', () => {
        assert.match(fd, /edgeEndpointsById\(edge\) \{\s*if \(!edge\.target\)/);
        assert.match(fd, /calculateEdgePath\(edge\) \{\s*if \(!edge\.target\)/);
    });
    it('拖到節點上 → 重接並清掉 hang；拖到空白處 → 只換位置', () => {
        assert.match(fd, /edge\.target = newTargetId;\s*delete edge\.bend;\s*delete edge\.hang;/);
        assert.match(fd, /else if \(!edge\.target\) \{[\s\S]*?edge\.hang = \{ dx:/);
    });
});
