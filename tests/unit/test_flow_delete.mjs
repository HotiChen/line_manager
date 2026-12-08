import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { collectOwnedDescendants } from '../../helper/flow_delete.js';

const N = (id, type = 'message_text') => ({ id, type });
const E = (source, target) => ({ source, target });

describe('collectOwnedDescendants：刪節點時只連帶刪「只屬於它」的下游', () => {
  it('單純一條鏈：下游全部一起刪', () => {
    const r = collectOwnedDescendants([N('a', 'keyword'), N('b'), N('c')], [E('a', 'b'), E('b', 'c')], 'a');
    assert.deepEqual(r.sort(), ['b', 'c']);
  });
  it('下游節點還被別的節點接著 → 留下', () => {
    const r = collectOwnedDescendants([N('a', 'keyword'), N('x', 'keyword'), N('b')], [E('a', 'b'), E('x', 'b')], 'a');
    assert.deepEqual(r, []);
  });
  it('目標是另一個 Richmenu → 不連帶刪（選單是獨立的）', () => {
    const r = collectOwnedDescendants([N('m1', 'richmenu'), N('m2', 'richmenu'), N('t')], [E('m1', 'm2'), E('m2', 't')], 'm1');
    assert.deepEqual(r, []);
  });
  it('Richmenu 展開出來的節點（只被它接）一起刪，但另一顆按鈕接到的共用節點留下', () => {
    const nodes = [N('m', 'richmenu'), N('u', 'url'), N('shared'), N('o', 'keyword')];
    const edges = [E('m', 'u'), E('m', 'shared'), E('o', 'shared')];
    assert.deepEqual(collectOwnedDescendants(nodes, edges, 'm'), ['u']);
  });
  it('共用節點的所有上游都在刪除範圍內 → 一起刪', () => {
    const nodes = [N('a', 'keyword'), N('b'), N('c'), N('d')];
    const edges = [E('a', 'b'), E('a', 'c'), E('b', 'd'), E('c', 'd')];
    assert.deepEqual(collectOwnedDescendants(nodes, edges, 'a').sort(), ['b', 'c', 'd']);
  });
  it('有循環也不會無限迴圈', () => {
    const r = collectOwnedDescendants([N('a', 'keyword'), N('b'), N('c')], [E('a', 'b'), E('b', 'c'), E('c', 'b')], 'a');
    assert.deepEqual(r.sort(), ['b', 'c']);
  });
});

import { readFileSync } from 'node:fs';
const fd = readFileSync(new URL('../../js/flow_designer.js', import.meta.url), 'utf8');

describe('flow_designer 接線', () => {
  it('刪節點用 collectOwnedDescendants（不是整串下游）', () => {
    assert.match(fd, /import \{ collectOwnedDescendants \} from '\.\.\/helper\/flow_delete\.js'/);
    assert.match(fd, /deleteNode\(nodeId\) \{[\s\S]*?collectOwnedDescendants\(this\.nodes, this\.edges, nodeId\)/);
    assert.doesNotMatch(fd, /collectChildNodes/);
  });
  it('同一顆按鈕再拉線＝改接，舊線換掉', () => {
    assert.match(fd, /\(button_\|btn_\|action_\)\\d\+\$/);
    assert.match(fd, /這顆按鈕只能接一個目標，已改接到新的/);
  });
  it('undo/redo：undo 只退一步，第一次 undo 補存「現在」讓 redo 回得去', () => {
    assert.match(fd, /undo\(\) \{\s*if \(this\.historyIndex < 0\)/);
    assert.match(fd, /_redoReady = true;[\s\S]*?_applyHistorySnapshot\(this\.history\[this\.historyIndex\]\);\s*this\.historyIndex--;/);
    assert.match(fd, /this\._applyHistorySnapshot\(this\.history\[this\.historyIndex \+ 1\]\)/);
  });
});
