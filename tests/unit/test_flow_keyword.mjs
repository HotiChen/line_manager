import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { uniqueKeyword } from '../../helper/flow_keyword.js';

describe('uniqueKeyword', () => {
  it('沒重複就原樣', () => assert.equal(uniqueKeyword('價目', ['營業時間']), '價目'));
  it('重複就加 -2、-3', () => {
    assert.equal(uniqueKeyword('價目', ['價目']), '價目-2');
    assert.equal(uniqueKeyword('價目', ['價目', '價目-2']), '價目-3');
  });
  it('空的不動', () => assert.equal(uniqueKeyword('', ['a']), ''));
});
describe('貼上節點', () => {
  it('貼上的關鍵字節點會換成不重複的關鍵字', () => {
    const fd = readFileSync(new URL('../../js/flow_designer.js', import.meta.url), 'utf8');
    assert.match(fd, /import \{ uniqueKeyword \} from '\.\.\/helper\/flow_keyword\.js'/);
    assert.match(fd, /pasteNodes\(\) \{[\s\S]*?uniqueKeyword\(/);
  });
});
