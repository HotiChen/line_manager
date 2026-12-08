/**
 * Flow 設計器：刪節點的確認框不能疊在別的視窗上，也不能把灰幕留在整頁上（Tim 2026-12-09）。
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const src = readFileSync(new URL('../../js/flow_designer.js', import.meta.url), 'utf8');

describe('flow_designer 視窗守則', () => {
    it('有視窗開著時按 Delete 不刪節點', () => {
        assert.match(src, /if \(e\.key === 'Delete' && this\.selectedNode\) \{[\s\S]{0,400}?if \(document\.querySelector\('\.modal\.show'\)\) return;/);
    });
    it('確認框用同一個 Modal 實例', () => {
        assert.match(src, /const bsModal = bootstrap\.Modal\.getOrCreateInstance\(modal\);\s*modal\.addEventListener\('hidden\.bs\.modal', clearStaleBackdrop/);
    });
    it('關掉後沒視窗卻有灰幕就清掉', () => {
        assert.match(src, /function clearStaleBackdrop\(\) \{[\s\S]*?if \(document\.querySelector\('\.modal\.show'\)\) return;[\s\S]*?\.modal-backdrop[\s\S]*?remove\([^;]*;[\s\S]*?modal-open/);
    });
});

describe('flow_designer 開頁載入中', () => {
    it('pageInit 一開始顯示載入中，不論成敗都收掉', () => {
        assert.match(src, /export async function pageInit\(\) \{[\s\S]*?showLoader\('流程設計器載入中\.\.\.'\);\s*try \{/);
        assert.match(src, /初始化失敗:', error\);\s*window\._flowDesignerInitialized = false;\s*\} finally \{\s*hideLoader\(\);\s*\}\s*\}/);
    });
});
