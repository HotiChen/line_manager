import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { highlightSets } from '../../helper/flow_highlight.js';

const E = (id, source, target) => ({ id, source, target });
describe('highlightSets', () => {
  const edges = [E('e1', 'a', 'b'), E('e2', 'b', 'c'), E('e3', 'x', 'y')];
  it('選一個：它的線都亮，另一頭的節點是鄰居', () => {
    const r = highlightSets(['b'], edges);
    assert.deepEqual([...r.edges].sort(), ['e1', 'e2']);
    assert.deepEqual([...r.neighbors].sort(), ['a', 'c']);
    assert.deepEqual([...r.selected], ['b']);
  });
  it('選多個：兩個都選到的，彼此不算鄰居', () => {
    const r = highlightSets(['a', 'b'], edges);
    assert.deepEqual([...r.neighbors], ['c']);
    assert.deepEqual([...r.edges].sort(), ['e1', 'e2']);
  });
  it('沒選或選到沒線的：什麼都不亮', () => {
    assert.equal(highlightSets([], edges).edges.size, 0);
    assert.equal(highlightSets([null], edges).selected.size, 0);
    assert.equal(highlightSets(['z'], edges).edges.size, 0);
  });
});
describe('接線', () => {
  const fd = readFileSync(new URL('../../js/flow_designer.js', import.meta.url), 'utf8');
  const page = readFileSync(new URL('../../pages/flow_designer_full.html', import.meta.url), 'utf8');
  it('選取、取消、框選、畫線都會刷新發光', () => {
    assert.match(fd, /import \{ highlightSets \} from '\.\.\/helper\/flow_highlight\.js'/);
    assert.match(fd, /selectNode\(nodeId\) \{[\s\S]*?this\.selectedNode = nodeId;\s*this\.refreshHighlight\(\)/);
    assert.ok((fd.match(/this\.refreshHighlight\(\)/g) || []).length >= 6);
  });
  it('樣式：節點、鄰居、線', () => {
    assert.match(page, /\.flow-node\.fd-glow/);
    assert.match(page, /\.flow-node\.fd-glow-neighbor/);
    assert.match(page, /\.edge-path\.fd-edge-glow/);
  });
});
