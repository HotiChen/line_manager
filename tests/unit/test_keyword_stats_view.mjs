/**
 * 關鍵字統計回應的解析（helper/keyword_stats.js）。
 *
 * 2026-11-29 的實際狀況：KV 裡 `222` 已經 4 次，頁面卻顯示 0。
 * 後端回 `{ success, stats }`，前端讀 `json.data`，欄位名對不上就整排歸零。
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import { pickKeywordStats, EMPTY_KEYWORD_STATS } from '../../helper/keyword_stats.js';

describe('pickKeywordStats', () => {
    it('讀得到後端真正回的 stats 欄位', () => {
        assert.deepEqual(
            pickKeywordStats({ success: true, stats: { total: 4, thisMonth: 4, lastMonth: 0 } }),
            { total: 4, thisMonth: 4, lastMonth: 0 },
        );
    });

    it('舊的 data 包法也接受', () => {
        assert.deepEqual(
            pickKeywordStats({ success: true, data: { total: 7, thisMonth: 2, lastMonth: 5 } }),
            { total: 7, thisMonth: 2, lastMonth: 5 },
        );
    });

    it('stats 優先於 data', () => {
        assert.equal(pickKeywordStats({ stats: { total: 1 }, data: { total: 99 } }).total, 1);
    });

    it('缺欄位補 0，不會變成 undefined 或 NaN', () => {
        assert.deepEqual(pickKeywordStats({ stats: {} }), { total: 0, thisMonth: 0, lastMonth: 0 });
        assert.deepEqual(pickKeywordStats({ stats: { total: '4' } }), { total: 0, thisMonth: 0, lastMonth: 0 });
        assert.deepEqual(pickKeywordStats({ stats: { total: -3 } }), { total: 0, thisMonth: 0, lastMonth: 0 });
    });

    it('壞的或空的回應一律回安全值', () => {
        for (const bad of [null, undefined, 'x', 42, {}, { success: false }]) {
            assert.deepEqual(pickKeywordStats(bad), EMPTY_KEYWORD_STATS, JSON.stringify(bad));
        }
    });

    it('回的是新物件，改它不會污染 EMPTY_KEYWORD_STATS', () => {
        const got = pickKeywordStats(null);
        got.total = 99;
        assert.equal(EMPTY_KEYWORD_STATS.total, 0);
    });
});
