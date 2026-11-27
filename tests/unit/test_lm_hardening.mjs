/**
 * Unit Tests — LM 效能、Bug 修復、安全強化與多人協作基礎驗證
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createMockKV } from '../helpers/mock_kv.mjs';
import { authenticate } from '../../worker_src/middleware/auth.js';
import { incrementMessageCount, getMessageStats } from '../../worker_src/lib/message_stats.js';
import { openBotStore } from '../../worker_src/lib/bot_store.js';
import { route as segmentedRoute } from '../../worker_src/handler/segmented_richmenu.js';
import { handleDeleteMember } from '../../worker_src/handler/member.js';
import { addTagsToEntity, getAllTagsWithStats } from '../../worker_src/lib/tag_system.js';
import { handleWebhookRequest } from '../../worker_src/handler/webhook.js';
import { handleGenerateInvite } from '../../worker_src/handler/team.js';
import { getCurrentAccessToken, saveAccessToken } from '../../worker_src/lib/token_store.js';
import { BotKeys, UserKeys } from '../../worker_src/lib/kv_schema.js';

const originalFetch = globalThis.fetch;

describe('LIFF Token KV 短效快取 (middleware/auth.js)', () => {
    it('相同 token 第二次驗證命中 KV 快取，不再呼叫 LINE API，且 KV 不含明文 token', async () => {
        const kv = createMockKV();
        const env = { AUTH_MODE: 'liff', LIFF_CHANNEL_ID: '1653928585', KV_LINE_STORAGE: kv };
        const token = 'secret_liff_access_token_cache_test_123';
        let fetchCalls = 0;

        globalThis.fetch = async (url) => {
            fetchCalls++;
            const u = String(url);
            if (u.includes('oauth2/v2.1/verify')) {
                return new Response(JSON.stringify({ client_id: '1653928585', expires_in: 600 }), { status: 200 });
            }
            if (u.includes('v2/profile')) {
                return new Response(JSON.stringify({ userId: 'Ucached001' }), { status: 200 });
            }
            return new Response('nf', { status: 404 });
        };

        try {
            const req1 = new Request('https://imhoti.tw/lm/member/list', {
                headers: { Authorization: `Bearer ${token}` },
            });
            const r1 = await authenticate(req1, env);
            assert.equal(r1.authenticated, true);
            assert.equal(r1.userId, 'Ucached001');
            assert.equal(fetchCalls, 2);

            // 第二次應命中快取，fetchCalls 不增加
            const req2 = new Request('https://imhoti.tw/lm/tag/list', {
                headers: { Authorization: `Bearer ${token}` },
            });
            const r2 = await authenticate(req2, env);
            assert.equal(r2.authenticated, true);
            assert.equal(r2.userId, 'Ucached001');
            assert.equal(fetchCalls, 2);

            // 確認 KV key 與 value 都不含 token 明文
            const listed = await kv.list({ prefix: 'auth_cache:' });
            assert.equal(listed.keys.length, 1);
            assert.ok(!listed.keys[0].name.includes(token));
            const rawVal = await kv.get(listed.keys[0].name);
            assert.ok(!rawVal.includes(token));
        } finally {
            globalThis.fetch = originalFetch;
        }
    });

    it('驗證失敗的 token 絕不寫入快取', async () => {
        const kv = createMockKV();
        const env = { AUTH_MODE: 'liff', LIFF_CHANNEL_ID: '1653928585', KV_LINE_STORAGE: kv };
        globalThis.fetch = async () => new Response(JSON.stringify({ error: 'invalid' }), { status: 400 });
        try {
            const req = new Request('https://imhoti.tw/lm/member/list', {
                headers: { Authorization: 'Bearer bad_tok' },
            });
            const res = await authenticate(req, env);
            assert.equal(res.authenticated, false);
            const listed = await kv.list({ prefix: 'auth_cache:' });
            assert.equal(listed.keys.length, 0);
        } finally {
            globalThis.fetch = originalFetch;
        }
    });
});

describe('多則訊息統計與分眾選單 404 邊界', () => {
    it('incrementMessageCount 支援傳入實際發送則數 count', async () => {
        const kv = createMockKV();
        const env = { KV_LINE_STORAGE: kv };
        const store = await openBotStore(env, 'Uowner1');
        await incrementMessageCount(store, 'push', 3);
        const stats = await getMessageStats(store);
        assert.equal(stats.total, 3);
        assert.equal(stats.push, 3);
    });

    it('segmented_richmenu 未命中路由回 404 Response（非 null）', async () => {
        const res = await segmentedRoute(
            new Request('https://imhoti.tw/lm/richmenu/segmented/unknown', { method: 'GET' }),
            { KV_LINE_STORAGE: createMockKV() },
            'Uowner1',
            '/richmenu/segmented/unknown'
        );
        assert.ok(res instanceof Response);
        assert.equal(res.status, 404);
    });
});

describe('刪除會員同步清除標籤反向索引', () => {
    it('handleDeleteMember 會從標籤反向索引移除已刪會員', async () => {
        const kv = createMockKV();
        const env = { KV_LINE_STORAGE: kv };
        const ownerId = 'Uowner_del';
        const memberId = 'Umember_del_1';
        const store = await openBotStore(env, ownerId);

        await store.put('member', { memberId, name: 'Test', tags: ['VIP'] }, memberId);
        await store.put('members', [memberId]);
        await addTagsToEntity(store, 'member', memberId, ['VIP']);

        const before = await getAllTagsWithStats(store);
        assert.equal(before.find((t) => t.name === 'VIP')?.total, 1);

        const req = new Request('https://imhoti.tw/lm/member/delete', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ memberId }),
        });
        const res = await handleDeleteMember(req, env, ownerId);
        assert.equal(res.status, 200);

        const after = await getAllTagsWithStats(store);
        assert.equal(after.find((t) => t.name === 'VIP')?.total, 0);
    });
});

describe('Webhook 入口防禦與團隊邀請輸入驗證', () => {
    it('Webhook 缺簽章 401、超過 256KB 回 413、壞 JSON 回 400', async () => {
        const env = { KV_LINE_STORAGE: createMockKV(), LINE_CHANNEL_SECRET: 'a'.repeat(32) };

        const noSig = await handleWebhookRequest(
            new Request('https://imhoti.tw/lm/api/webhook', { method: 'POST', body: '{}' }),
            env,
            { waitUntil() {} }
        );
        assert.equal(noSig.status, 401);

        const tooBig = await handleWebhookRequest(
            new Request('https://imhoti.tw/lm/api/webhook', {
                method: 'POST',
                headers: { 'x-line-signature': 'abc' },
                body: 'x'.repeat(260 * 1024),
            }),
            env,
            { waitUntil() {} }
        );
        assert.equal(tooBig.status, 413);

        const badJson = await handleWebhookRequest(
            new Request('https://imhoti.tw/lm/api/webhook', {
                method: 'POST',
                headers: { 'x-line-signature': 'abc' },
                body: '{not-json',
            }),
            env,
            { waitUntil() {} }
        );
        assert.equal(badJson.status, 400);
    });

    it('handleGenerateInvite 拒絕非法 inviteRole 與超界 expiresInHours', async () => {
        const kv = createMockKV();
        const env = { KV_LINE_STORAGE: kv };

        const badRole = await handleGenerateInvite(
            new Request('https://imhoti.tw/lm/team/invite/generate', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ inviteRole: 'superadmin', expiresInHours: 24 }),
            }),
            env,
            'Uowner',
            'Ubot1',
            'owner'
        );
        assert.equal(badRole.status, 400);

        const badHours = await handleGenerateInvite(
            new Request('https://imhoti.tw/lm/team/invite/generate', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ inviteRole: 'member', expiresInHours: 0 }),
            }),
            env,
            'Uowner',
            'Ubot1',
            'owner'
        );
        assert.equal(badHours.status, 400);
    });
});

describe('多人協作：已授權團隊成員共用 OA 加密 Token (token_store.js)', () => {
    it('受邀成員在 permissions 名單內時可解密取得所屬 OA 擁有者的 Token；非成員回 null', async () => {
        const kv = createMockKV();
        const key = Buffer.alloc(32, 9).toString('base64');
        const env = { KV_LINE_STORAGE: kv, TOKEN_ENCRYPTION_KEY: key };
        const ownerId = 'Uowner_shared';
        const memberId = 'Umember_shared';
        const strangerId = 'Ustranger_shared';
        const botId = 'Ubot_shared_01';

        await saveAccessToken(env, ownerId, '工作室', {
            token: 'line_shared_secret_token_xyz',
            destination: botId,
            displayName: '工作室 OA',
        });
        await kv.put(BotKeys.owner(botId), ownerId);
        await kv.put(BotKeys.permissions(botId), JSON.stringify({
            users: [
                { userId: ownerId, role: 'owner' },
                { userId: memberId, role: 'member' },
            ],
        }));
        await kv.put(UserKeys.bots(memberId), JSON.stringify({ currentBotId: botId, bots: [{ botId, role: 'member' }] }));
        await kv.put(UserKeys.bots(strangerId), JSON.stringify({ currentBotId: botId, bots: [{ botId, role: 'member' }] }));

        assert.equal(await getCurrentAccessToken(env, memberId), 'line_shared_secret_token_xyz');
        assert.equal(await getCurrentAccessToken(env, strangerId), null);
    });
});
