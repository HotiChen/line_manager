/**
 * 批次換選單：綁在舊選單 A 的所有人一次改綁到 B，A 不刪（POST /richmenu/batch-replace）
 * LINE：POST /v2/bot/richmenu/batch { operations: [{ type: 'link', from, to }] }（非同步，202）
 * 分眾規則裡指 A 的也一起改指 B，不然那些人之後又會被規則綁回 A。
 */
import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';

import { createMockKV } from '../helpers/mock_kv.mjs';
import { BotKeys, UserKeys, V1Keys } from '../../worker_src/lib/kv_schema.js';
import { handleBatchReplace, handleBatchProgress } from '../../worker_src/handler/richmenu_batch.js';

const OWNER = 'Uowner0000000000000000000000000001';
const MEMBER = 'Umember000000000000000000000000002';
const BOT = 'Ubot000000000000000000000000000001';

const post = (body) => new Request('https://lm.test/richmenu/batch-replace', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
});

describe('handleBatchReplace', () => {
    let env, calls, line;
    const realFetch = globalThis.fetch;

    beforeEach(async () => {
        env = { KV_LINE_STORAGE: createMockKV() };
        const kv = env.KV_LINE_STORAGE;
        await kv.put(UserKeys.bots(OWNER), JSON.stringify({ currentBotId: BOT }));
        await kv.put(UserKeys.bots(MEMBER), JSON.stringify({ currentBotId: BOT }));
        await kv.put(BotKeys.permissions(BOT), JSON.stringify({ users: [{ userId: OWNER, role: 'owner' }, { userId: MEMBER, role: 'member' }] }));
        await kv.put(V1Keys.currentToken(OWNER), 'p');
        await kv.put(V1Keys.accessTokens(OWNER), JSON.stringify({ p: { token: 'tok', destination: BOT } }));
        calls = [];
        line = { menus: ['richmenu-a', 'richmenu-b'], defaultId: 'richmenu-a', batchStatus: 202 };
        globalThis.fetch = async (url, init = {}) => {
            const u = String(url);
            const method = init.method || 'GET';
            calls.push({ method, url: u, body: init.body ? JSON.parse(init.body) : undefined });
            if (u.endsWith('/richmenu/list')) return new Response(JSON.stringify({ richmenus: line.menus.map(richMenuId => ({ richMenuId })) }), { status: 200 });
            if (u.endsWith('/user/all/richmenu')) return new Response(JSON.stringify({ richMenuId: line.defaultId }), { status: 200 });
            if (u.endsWith('/richmenu/batch') && method === 'POST') {
                return new Response(line.batchStatus === 202 ? '{}' : '{"message":"bad"}', { status: line.batchStatus, headers: { 'x-line-request-id': 'req-1' } });
            }
            if (u.includes('/richmenu/progress/batch')) return new Response(JSON.stringify({ phase: 'succeeded' }), { status: 200 });
            return new Response('{}', { status: 500 });
        };
    });
    afterEach(() => { globalThis.fetch = realFetch; });

    it('送出 LINE 批次 link from→to，回 requestId，A 不刪', async () => {
        const res = await handleBatchReplace(post({ from: 'richmenu-a', to: 'richmenu-b' }), env, OWNER);
        assert.equal(res.status, 200);
        const body = await res.json();
        assert.equal(body.requestId, 'req-1');
        const batch = calls.find(c => c.url.endsWith('/richmenu/batch'));
        assert.deepEqual(batch.body, { operations: [{ type: 'link', from: 'richmenu-a', to: 'richmenu-b' }] });
        assert.ok(!calls.some(c => c.method === 'DELETE'));
        assert.equal(body.fromIsDefault, true);
    });

    it('分眾規則裡指 A 的改指 B，其他規則不動', async () => {
        await env.KV_LINE_STORAGE.put(BotKeys.segmentedRichMenuRules(BOT), JSON.stringify([
            { match: { tag: 'VIP' }, priority: 1, richMenuId: 'richmenu-a' },
            { match: { tag: 'X' }, priority: 2, richMenuId: 'richmenu-c' },
        ]));
        const body = await (await handleBatchReplace(post({ from: 'richmenu-a', to: 'richmenu-b' }), env, OWNER)).json();
        assert.equal(body.rulesRepointed, 1);
        const rules = JSON.parse(await env.KV_LINE_STORAGE.get(BotKeys.segmentedRichMenuRules(BOT)));
        assert.deepEqual(rules.map(r => r.richMenuId), ['richmenu-b', 'richmenu-c']);
    });

    it('LINE 拒絕：502，規則不動', async () => {
        line.batchStatus = 400;
        const rules = [{ match: { tag: 'VIP' }, priority: 1, richMenuId: 'richmenu-a' }];
        await env.KV_LINE_STORAGE.put(BotKeys.segmentedRichMenuRules(BOT), JSON.stringify(rules));
        const res = await handleBatchReplace(post({ from: 'richmenu-a', to: 'richmenu-b' }), env, OWNER);
        assert.equal(res.status, 502);
        assert.deepEqual(JSON.parse(await env.KV_LINE_STORAGE.get(BotKeys.segmentedRichMenuRules(BOT))), rules);
    });

    it('選單不在這個帳號、或 from 等於 to：400，不送批次', async () => {
        for (const body of [{ from: 'richmenu-a', to: 'richmenu-zzz' }, { from: 'richmenu-zzz', to: 'richmenu-b' }, { from: 'richmenu-a', to: 'richmenu-a' }, {}]) {
            const res = await handleBatchReplace(post(body), env, OWNER);
            assert.equal(res.status, 400, JSON.stringify(body));
        }
        assert.ok(!calls.some(c => c.url.endsWith('/richmenu/batch')));
    });

    it('只有 owner 能用（會換掉所有人的選單）', async () => {
        const res = await handleBatchReplace(post({ from: 'richmenu-a', to: 'richmenu-b' }), env, MEMBER);
        assert.equal(res.status, 403);
        assert.equal(calls.length, 0);
    });

    it('目前 token 不屬於這個帳號：409', async () => {
        await env.KV_LINE_STORAGE.put(V1Keys.accessTokens(OWNER), JSON.stringify({ p: { token: 'tok', destination: 'Uother' } }));
        const res = await handleBatchReplace(post({ from: 'richmenu-a', to: 'richmenu-b' }), env, OWNER);
        assert.equal(res.status, 409);
        assert.equal(calls.length, 0);
    });

    it('查進度', async () => {
        const res = await handleBatchProgress(new Request('https://lm.test/richmenu/batch-progress?requestId=req-1'), env, OWNER);
        assert.equal(res.status, 200);
        assert.equal((await res.json()).phase, 'succeeded');
        assert.ok(calls.some(c => c.url.endsWith('/richmenu/progress/batch?requestId=req-1')));
    });
});
