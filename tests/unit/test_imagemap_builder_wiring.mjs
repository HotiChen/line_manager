/**
 * 圖文訊息編輯器（js/imagemap_builder.js）接線檢查：一筆一筆存、刪除先查使用處、存檔前檢查擋錯。
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const src = readFileSync(new URL('../../js/imagemap_builder.js', import.meta.url), 'utf8');
const page = readFileSync(new URL('../../pages/imagemap_builder.html', import.meta.url), 'utf8');

describe('js/imagemap_builder.js 接線', () => {
    it('存檔走 /imagemap/save-one，新的一筆 baseRev 是 null', () => {
        assert.match(src, /endpoint: '\/imagemap\/save-one'/);
        assert.match(src, /baseRev: current \? revOf\(current\) : null/);
    });
    it('刪除走 /imagemap/delete，帶 baseUrl 與 baseRev（後端會回 in_use）', () => {
        assert.match(src, /endpoint: '\/imagemap\/delete',\s*body: \{ baseUrl: target\.baseUrl, baseRev: revOf\(target\) \}/);
    });
    it('有 LINE 會退回的錯就不送出', () => {
        assert.match(src, /const \{ errors \} = imagemapProblems\(draft\);\s*if \(errors\.length\) \{[\s\S]{0,300}?return;\s*\}/);
    });
    it('存檔前把動作正規化', () => {
        assert.match(src, /actions: draft\.actions\.map\(normalizeAction\)/);
    });
    it('不用裸 innerHTML', () => {
        assert.doesNotMatch(src, /\.innerHTML\s*=/);
    });
    it('已存的不能換圖：上傳只在新的一筆', () => {
        assert.match(src, /if \(!file \|\| !draft \|\| current\) return;/);
    });
    it('頁面有三欄需要的元素', () => {
        for (const id of ['im-list', 'im-stage', 'im-areas', 'im-check', 'im-side', 'im-area-panel', 'im-save-btn', 'im-delete-btn', 'im-upload']) {
            assert.match(page, new RegExp(`id="${id}"`), id);
        }
    });
});
