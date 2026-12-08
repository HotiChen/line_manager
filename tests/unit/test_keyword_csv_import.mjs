/**
 * CSV 匯入關鍵字（Tim 2026-12-08）：從官方 App 抄出來的自動回應，貼成 CSV 一次建好。
 * 格式：關鍵字,回覆文字[,標籤（用 ; 分隔）]；第一列可以是標題列。
 * 同一個關鍵字出現多列 → 一則關鍵字、多則回覆（LINE 一次最多 5 則）。
 * 一律新增、不覆蓋：目前帳號已有的關鍵字跳過。
 */
import { describe, it, beforeEach } from 'node:test';
import assert from 'node:assert/strict';

import { parseCsv, buildKeywordImport } from '../../helper/keyword_csv.js';
import { createMockKV } from '../helpers/mock_kv.mjs';
import { BotKeys, UserKeys } from '../../worker_src/lib/kv_schema.js';
import { handleImportKeywords } from '../../worker_src/handler/keyword_reply.js';

describe('parseCsv', () => {
    it('引號、逗號、換行、雙引號跳脫、BOM、CRLF', () => {
        const text = '﻿關鍵字,回覆\r\n價格,"方案 A, 方案 B"\r\n地址,"台北市\n信義區"\r\n說明,"他說""好"""\r\n';
        assert.deepEqual(parseCsv(text), [
            ['關鍵字', '回覆'],
            ['價格', '方案 A, 方案 B'],
            ['地址', '台北市\n信義區'],
            ['說明', '他說"好"'],
        ]);
    });
    it('空白列略過', () => {
        assert.deepEqual(parseCsv('a,b\n\n\nc,d'), [['a', 'b'], ['c', 'd']]);
    });
});

describe('buildKeywordImport', () => {
    it('有標題列就略過；同關鍵字多列合成多則回覆；標籤用 ; 或 、 分隔', () => {
        const rows = [['關鍵字', '回覆', '標籤'], ['價格', '第一則', 'VIP;詢價'], ['價格', '第二則', '詢價、新客'], ['地址', '台北']];
        const { items, errors } = buildKeywordImport(rows);
        assert.deepEqual(errors, []);
        assert.deepEqual(items, [
            { keyword: '價格', replies: [{ type: 'text', text: '第一則' }, { type: 'text', text: '第二則' }], addTags: ['VIP', '詢價', '新客'] },
            { keyword: '地址', replies: [{ type: 'text', text: '台北' }], addTags: [] },
        ]);
    });

    it('沒有標題列也可以', () => {
        assert.equal(buildKeywordImport([['你好', '哈囉']]).items.length, 1);
    });

    it('缺關鍵字或回覆、超過 5 則、回覆超過 5000 字：列出第幾列的錯，不匯入那列', () => {
        const rows = [['', 'x'], ['a', ''], ['b', 'x'.repeat(5001)],
            ['c', '1'], ['c', '2'], ['c', '3'], ['c', '4'], ['c', '5'], ['c', '6']];
        const { items, errors } = buildKeywordImport(rows);
        assert.deepEqual(errors.map(e => e.line), [1, 2, 3, 9]);
        assert.deepEqual(items.map(i => [i.keyword, i.replies.length]), [['c', 5]]);
    });
});

describe('handleImportKeywords（POST /keyword/import）', () => {
    const USER = 'Uowner0000000000000000000000000001';
    const BOT = 'Ubot000000000000000000000000000001';
    let env;
    const req = (body) => new Request('https://lm.test/keyword/import', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });

    beforeEach(async () => {
        env = { KV_LINE_STORAGE: createMockKV() };
        await env.KV_LINE_STORAGE.put(UserKeys.bots(USER), JSON.stringify({ currentBotId: BOT }));
        await env.KV_LINE_STORAGE.put(BotKeys.keywords(BOT), JSON.stringify([{ keyword: '價格', replies: [{ type: 'text', text: '原本' }] }]));
        await env.KV_LINE_STORAGE.put(BotKeys.tags(BOT), JSON.stringify(['VIP']));
    });

    it('新增不覆蓋：已有的關鍵字跳過，新的加進去，標籤補進標籤清單', async () => {
        const res = await handleImportKeywords(req({ items: [
            { keyword: '價格', replies: [{ type: 'text', text: '新的' }], addTags: [] },
            { keyword: '地址', replies: [{ type: 'text', text: '台北' }], addTags: ['VIP', '詢價'] },
        ] }), env, USER);
        assert.equal(res.status, 200);
        const body = await res.json();
        assert.deepEqual(body.added, ['地址']);
        assert.deepEqual(body.skipped, ['價格']);
        const list = JSON.parse(await env.KV_LINE_STORAGE.get(BotKeys.keywords(BOT)));
        assert.deepEqual(list.map(k => [k.keyword, k.replies[0].text]), [['價格', '原本'], ['地址', '台北']]);
        assert.deepEqual(list[1].addTags, ['VIP', '詢價']);
        assert.deepEqual(list[1].removeTags, []);
        assert.deepEqual(JSON.parse(await env.KV_LINE_STORAGE.get(BotKeys.tags(BOT))), ['VIP', '詢價']);
    });

    it('同一次裡重複的關鍵字只加第一個', async () => {
        const body = await (await handleImportKeywords(req({ items: [
            { keyword: 'a', replies: [{ type: 'text', text: '1' }] },
            { keyword: 'a', replies: [{ type: 'text', text: '2' }] },
        ] }), env, USER)).json();
        assert.deepEqual(body.added, ['a']);
        assert.deepEqual(body.skipped, ['a']);
    });

    it('後端照樣檢查：只收文字回覆、1–5 則、5000 字內、最多 500 筆', async () => {
        for (const bad of [
            { keyword: 'x', replies: [{ type: 'flex', contents: {} }] },
            { keyword: 'x', replies: [{ type: 'flex', text: 'a' }] },
            { keyword: 'x', replies: [] },
            { keyword: 'x', replies: Array.from({ length: 6 }, () => ({ type: 'text', text: 'a' })) },
            { keyword: 'x', replies: [{ type: 'text', text: 'a'.repeat(5001) }] },
            { keyword: '', replies: [{ type: 'text', text: 'a' }] },
        ]) {
            const res = await handleImportKeywords(req({ items: [bad] }), env, USER);
            assert.equal(res.status, 400, JSON.stringify(bad).slice(0, 80));
        }
        const many = Array.from({ length: 501 }, (_, i) => ({ keyword: `k${i}`, replies: [{ type: 'text', text: 'a' }] }));
        assert.equal((await handleImportKeywords(req({ items: many }), env, USER)).status, 400);
        // 都沒寫進去
        assert.equal(JSON.parse(await env.KV_LINE_STORAGE.get(BotKeys.keywords(BOT))).length, 1);
    });
});
