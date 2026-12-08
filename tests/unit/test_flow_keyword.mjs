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
    assert.match(fd, /import \{ uniqueKeyword, [^}]*\} from '\.\.\/helper\/flow_keyword\.js'/);
    assert.match(fd, /pasteNodes\(\) \{[\s\S]*?uniqueKeyword\(/);
  });
});

import { findKeywordByText, keywordFromPostback } from '../../helper/flow_keyword.js';
describe('findKeywordByText / keywordFromPostback', () => {
  const list = [{ keyword: '價目,價錢' }, { keyword: '按鈕-ab12', buttonOnly: true }, { keyword: '營業', matchType: 'contains' }];
  it('沒有 matchType 當 exact，逗號多關鍵字都算', () => {
    assert.equal(findKeywordByText('價錢', list).keyword, '價目,價錢');
    assert.equal(findKeywordByText('價', list), null);
  });
  it('contains / 找不到', () => {
    assert.equal(findKeywordByText('今天營業嗎', list).keyword, '營業');
    assert.equal(findKeywordByText('', list), null);
  });
  it('lm:reply?key= 找回關鍵字（含中文編碼、壞編碼不丟錯）', () => {
    assert.equal(keywordFromPostback(`lm:reply?key=${encodeURIComponent('價目')}`, list).keyword, '價目,價錢');
    assert.equal(keywordFromPostback('lm:reply?key=按鈕-ab12', list).keyword, '按鈕-ab12');
    assert.equal(keywordFromPostback('lm:reply?key=%E0%A4%A', list), null);
    assert.equal(keywordFromPostback('px:ip:plans', list), null);
  });
});
