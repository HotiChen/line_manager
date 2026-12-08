import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { templateList, systemTemplates } from '../../js/shared/flex_templates.js';
import { flexProblems } from '../../helper/flex_validate.js';

describe('Flex 樣板庫', () => {
  it('8 款、key 與名稱不重複', () => {
    assert.equal(templateList.length, 8);
    assert.equal(new Set(templateList.map(t => t.key)).size, 8);
    assert.equal(new Set(templateList.map(t => t.name)).size, 8);
  });
  it('每款都是 bubble，過 LINE 規格檢查（無 error、無 warning）', () => {
    for (const t of templateList) {
      assert.equal(t.bubble.type, 'bubble', t.key);
      const r = flexProblems(t.bubble);
      assert.deepEqual(r.errors, [], t.key);
      assert.deepEqual(r.warnings, [], t.key);
    }
  });
  it('圖片、連結都是 https（或 tel:），按鈕都有動作', () => {
    const walk = (n, f) => { if (n && typeof n === 'object') { f(n); Object.values(n).forEach(v => Array.isArray(v) ? v.forEach(x => walk(x, f)) : walk(v, f)); } };
    for (const t of templateList) {
      let buttons = 0;
      walk(t.bubble, n => {
        if (n.type === 'image') assert.match(n.url, /^https:\/\//, t.key);
        if (n.type === 'button') { buttons++; assert.match(n.action.uri, /^(https:\/\/|tel:)/, t.key); assert.ok(n.action.label, t.key); }
      });
      assert.ok(buttons >= 1, `${t.key} 至少一顆按鈕`);
    }
  });
  it('舊的 key 還在：hello（加 Bubble 用）、sampleTemplate', () => {
    assert.equal(systemTemplates.hello.type, 'bubble');
    assert.equal(systemTemplates.sampleTemplate.type, 'carousel');
  });
  it('選樣板視窗用 templateList，並顯示樣板名稱', () => {
    const src = readFileSync(new URL('../../js/flex_builder.js', import.meta.url), 'utf8');
    assert.match(src, /templateList\.forEach\(\(\{ name, bubble \}\)/);
    assert.match(src, /dataset\.templateName/);
  });
});
