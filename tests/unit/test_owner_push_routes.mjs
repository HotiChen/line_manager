/**
 * 後台「接收通知的 LINE」路由（LM-5D：handler/owner_push.js）
 *   - 只有 owner：member 角色、非成員、不是 bot:{botId}:owner 的 owner 角色 → 403
 *   - 回應不含任何 LINE userId
 */
import { describe, it, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { createMockKV } from '../helpers/mock_kv.mjs';
import { BotKeys } from '../../worker_src/lib/kv_schema.js';
import { route } from '../../worker_src/handler/owner_push.js';
import { tryClaimOwnerPush } from '../../worker_src/lib/owner_push.js';
import { requiresAuthentication } from '../../worker_src/middleware/auth_routes.js';

const BOT = 'Ubot00000000000000000000000000001';
const OWNER = 'Uowner0000000000000000000000001';
const COOWNER = 'Ucoowner00000000000000000000001';   // 團隊裡的 owner 角色，但不是 bot 的擁有者
const MEMBER = 'Umember0000000000000000000000001';
const PUSH = 'Upush00000000000000000000000001';

let env, kv;
beforeEach(async () => {
    kv = createMockKV();
    env = { KV_LINE_STORAGE: kv };
    await kv.put(BotKeys.owner(BOT), OWNER);
    await kv.put(BotKeys.permissions(BOT), JSON.stringify({ users: [
        { userId: OWNER, role: 'owner' }, { userId: COOWNER, role: 'owner' }, { userId: MEMBER, role: 'member' },
    ] }));
});

const call = async (method, path, userId) => {
    const res = await route(new Request(`https://x${path}`, { method, headers: { 'X-Bot-Id': BOT } }), env, userId, path);
    return { status: res.status, body: await res.json() };
};

describe('/team/owner-notify', () => {
    it('需要登入（在保護清單內）', () => {
        assert.equal(requiresAuthentication('/team/owner-notify'), true);
        assert.equal(requiresAuthentication('/team/owner-notify/code'), true);
    });
    it('owner：產生碼 → 狀態顯示等待中 → 認領後顯示已設定 → 取消', async () => {
        assert.deepEqual((await call('GET', '/team/owner-notify', OWNER)).body, { configured: false, set_at: null, pending_until: null });
        const issued = await call('POST', '/team/owner-notify/code', OWNER);
        assert.equal(issued.status, 200);
        assert.match(issued.body.code, /^LMN-/);
        const pending = await call('GET', '/team/owner-notify', OWNER);
        assert.equal(pending.body.configured, false);
        assert.equal(pending.body.pending_until, issued.body.expires_at);
        await tryClaimOwnerPush(env, { botId: BOT, lineUserId: PUSH, text: issued.body.code });
        const done = await call('GET', '/team/owner-notify', OWNER);
        assert.equal(done.body.configured, true);
        assert.ok(done.body.set_at);
        assert.ok(!JSON.stringify(done.body).includes(PUSH));
        const cleared = await call('DELETE', '/team/owner-notify', OWNER);
        assert.equal(cleared.status, 200);
        assert.equal((await call('GET', '/team/owner-notify', OWNER)).body.configured, false);
    });
    it('member 角色、非成員 → 403，什麼都不寫', async () => {
        for (const who of [MEMBER, 'Ustranger00000000000000000000001']) {
            for (const [m, p] of [['GET', '/team/owner-notify'], ['POST', '/team/owner-notify/code'], ['DELETE', '/team/owner-notify']]) {
                assert.equal((await call(m, p, who)).status, 403, `${who} ${m} ${p}`);
            }
        }
        assert.equal(await kv.get(BotKeys.ownerPushCode(BOT)), null);
    });
    it('團隊裡的 owner 角色但不是 bot 的擁有者 → 不能產生碼', async () => {
        assert.equal((await call('POST', '/team/owner-notify/code', COOWNER)).status, 403);
        assert.equal(await kv.get(BotKeys.ownerPushCode(BOT)), null);
    });
    it('未知路徑 → 404', async () => {
        assert.equal((await call('PUT', '/team/owner-notify', OWNER)).status, 404);
    });
});
