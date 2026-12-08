/**
 * Flex／圖文訊息一筆一筆存（Tim 2026-12-08，訊息頁重整第 1 步）。
 *
 * 以前整份清單覆寫：兩個人同時開編輯器，後存的人把先存的人整份蓋掉。
 * 現在每筆帶 rev；存的時候帶「我開始改時的 rev」，跟 KV 裡的不一樣就 409，
 * 不會蓋掉別人。刪除前先查被誰用到（關鍵字、歡迎訊息、快速回覆、Flow）。
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { saveOne, removeOne, carryRevs } from '../../worker_src/lib/item_store.js';
import { route as flexRoute } from '../../worker_src/handler/flex.js';
import { route as imagemapRoute } from '../../worker_src/handler/imagemap.js';
import { findUsages } from '../../worker_src/lib/content_usage.js';
import { createMockKV } from '../helpers/mock_kv.mjs';
import { UserKeys, BotKeys } from '../../worker_src/lib/kv_schema.js';

const OWNER = 'Uowner_item_1';
const BOT = 'Ubot_item_1';
const byId = (i) => i.id;

async function makeEnv() {
    const env = { KV_LINE_STORAGE: createMockKV() };
    await env.KV_LINE_STORAGE.put(UserKeys.bots(OWNER), JSON.stringify({ currentBotId: BOT, bots: [{ botId: BOT, role: 'owner' }] }));
    return env;
}
const post = (path, body) => new Request(`https://imhoti.tw/lm${path}`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
});
const get = (path) => new Request(`https://imhoti.tw/lm${path}`, { method: 'GET' });
const bubble = (t = 'a') => ({ type: 'bubble', body: { type: 'box', layout: 'vertical', contents: [{ type: 'text', text: t }] } });
const flexItem = (extra = {}) => ({ name: '卡片', title: '卡片', altText: '卡片', contents: bubble(), ...extra });
const imagemap = (url = 'https://imhoti.tw/lm/media/f/a', extra = {}) => ({
    type: 'imagemap', baseUrl: url, altText: '圖', baseSize: { width: 1040, height: 1040 },
    actions: [{ area: { x: 0, y: 0, width: 1040, height: 1040 }, type: 'message', text: 'hi' }], ...extra,
});
const readList = async (env, key) => JSON.parse(await env.KV_LINE_STORAGE.get(key));

describe('saveOne / removeOne / carryRevs（純函式）', () => {
    it('新的：沒帶 baseRev → 加在最後、rev 1；已存在的 key 卻當新的存 → conflict', () => {
        const r = saveOne([{ id: 'a', rev: 3 }], { id: 'b' }, null, byId);
        assert.equal(r.status, 'ok');
        assert.deepEqual(r.list.map(i => [i.id, i.rev]), [['a', 3], ['b', 1]]);
        const dup = saveOne([{ id: 'a', rev: 3 }], { id: 'a' }, null, byId);
        assert.equal(dup.status, 'conflict');
        assert.deepEqual(dup.current, { id: 'a', rev: 3 });
    });

    it('改舊的：baseRev 對得上 → 原位置換掉、rev+1；對不上 → conflict，清單不動', () => {
        const list = [{ id: 'a', rev: 1, v: 0 }, { id: 'b', rev: 2, v: 0 }, { id: 'c', rev: 1 }];
        const r = saveOne(list, { id: 'b', v: 9, rev: 99 }, 2, byId);
        assert.equal(r.status, 'ok');
        assert.deepEqual(r.list.map(i => i.id), ['a', 'b', 'c']);
        assert.deepEqual(r.item, { id: 'b', v: 9, rev: 3 });
        assert.equal(list[1].v, 0, '不改傳進來的清單');
        const stale = saveOne(list, { id: 'b', v: 9 }, 1, byId);
        assert.equal(stale.status, 'conflict');
        assert.equal(stale.current.rev, 2);
    });

    it('舊資料沒有 rev 當成 0；別人已經刪了 → gone', () => {
        assert.equal(saveOne([{ id: 'a' }], { id: 'a' }, 0, byId).item.rev, 1);
        assert.equal(saveOne([{ id: 'a' }], { id: 'a' }, 1, byId).status, 'conflict');
        assert.equal(saveOne([], { id: 'a' }, 1, byId).status, 'gone');
    });

    it('removeOne：rev 對得上才刪；已經不在 → gone；rev 不對 → conflict', () => {
        const list = [{ id: 'a', rev: 1 }, { id: 'b', rev: 4 }];
        assert.deepEqual(removeOne(list, 'b', 4, byId).list, [{ id: 'a', rev: 1 }]);
        assert.equal(removeOne(list, 'b', 3, byId).status, 'conflict');
        assert.equal(removeOne(list, 'z', 1, byId).status, 'gone');
        assert.equal(removeOne([{ id: 'a' }], 'a', 0, byId).status, 'ok');
    });

    it('carryRevs（整份覆寫的舊端點）：內容有變的 rev+1，沒變的沿用，新的 1；送進來的 rev 不算數', () => {
        const before = [{ id: 'a', rev: 5, v: 1 }, { id: 'b', rev: 2, v: 1 }];
        const next = [{ id: 'a', v: 1, rev: 0 }, { id: 'b', v: 2, rev: 99 }, { id: 'c', v: 1 }];
        assert.deepEqual(carryRevs(before, next, byId).map(i => [i.id, i.rev]), [['a', 5], ['b', 3], ['c', 1]]);
        assert.deepEqual(carryRevs([{ id: 'a', v: 1 }], [{ id: 'a', v: 1 }], byId)[0].rev, 0);
    });
});

describe('/flex/save、/flex/delete、/flex/usage', () => {
    it('新增：後端給 id 與 rev，前端的 local_ 暫時 id 不留', async () => {
        const env = await makeEnv();
        const res = await flexRoute(post('/flex/save', { item: flexItem({ id: 'local_123 ' }), baseRev: null }), env, OWNER, '/flex/save');
        assert.equal(res.status, 200);
        const { item } = await res.json();
        assert.match(item.id, /^flex_\d+_[a-z0-9]+$/);
        assert.equal(item.rev, 1);
        assert.equal(item.id.includes(OWNER), false, 'id 不含 LINE userId');
        const list = await readList(env, BotKeys.flexList(BOT));
        assert.deepEqual(list.map(i => i.id), [item.id]);
    });

    it('兩個人改同一筆：後存的拿到 409 與目前內容，第一個人的修改留著', async () => {
        const env = await makeEnv();
        const { item } = await (await flexRoute(post('/flex/save', { item: flexItem(), baseRev: null }), env, OWNER, '/flex/save')).json();
        const a = await flexRoute(post('/flex/save', { item: { ...item, name: 'A 改的' }, baseRev: 1 }), env, OWNER, '/flex/save');
        assert.equal(a.status, 200);
        const b = await flexRoute(post('/flex/save', { item: { ...item, name: 'B 改的' }, baseRev: 1 }), env, OWNER, '/flex/save');
        assert.equal(b.status, 409);
        const body = await b.json();
        assert.equal(body.error, 'conflict');
        assert.equal(body.current.name, 'A 改的');
        assert.equal((await readList(env, BotKeys.flexList(BOT)))[0].name, 'A 改的');
    });

    it('只存這一筆：別人同時新增的另一筆不會被蓋掉', async () => {
        const env = await makeEnv();
        const one = (await (await flexRoute(post('/flex/save', { item: flexItem({ name: '一' }), baseRev: null }), env, OWNER, '/flex/save')).json()).item;
        await flexRoute(post('/flex/save', { item: flexItem({ name: '二' }), baseRev: null }), env, OWNER, '/flex/save');
        await flexRoute(post('/flex/save', { item: { ...one, name: '一改' }, baseRev: 1 }), env, OWNER, '/flex/save');
        assert.deepEqual((await readList(env, BotKeys.flexList(BOT))).map(i => i.name), ['一改', '二']);
    });

    it('格式不對擋 400：沒 contents、contents 不是 bubble／carousel', async () => {
        const env = await makeEnv();
        for (const item of [{ name: 'x' }, flexItem({ contents: { type: 'box' } }), null]) {
            const res = await flexRoute(post('/flex/save', { item, baseRev: null }), env, OWNER, '/flex/save');
            assert.equal(res.status, 400, JSON.stringify(item));
        }
        assert.equal(await env.KV_LINE_STORAGE.get(BotKeys.flexList(BOT)), null);
    });

    it('別人已經刪掉的再存 → 409 gone', async () => {
        const env = await makeEnv();
        const res = await flexRoute(post('/flex/save', { item: flexItem({ id: 'flex_1_x' }), baseRev: 2 }), env, OWNER, '/flex/save');
        assert.equal(res.status, 409);
        assert.equal((await res.json()).error, 'gone');
    });

    it('刪除：有關鍵字在用 → 409 in_use 列出來；force 才刪；已經不在算成功', async () => {
        const env = await makeEnv();
        const { item } = await (await flexRoute(post('/flex/save', { item: flexItem(), baseRev: null }), env, OWNER, '/flex/save')).json();
        await env.KV_LINE_STORAGE.put(BotKeys.keywords(BOT), JSON.stringify([
            { keyword: '價目', replies: [{ type: 'flex', id: item.id }] },
            { keyword: '其他', replies: [{ type: 'text', text: 'x' }] },
        ]));
        const usage = await (await flexRoute(get(`/flex/usage?id=${encodeURIComponent(item.id)}`), env, OWNER, '/flex/usage')).json();
        assert.deepEqual(usage.usedBy, [{ kind: 'keyword', label: '價目' }]);

        const blocked = await flexRoute(post('/flex/delete', { id: item.id, baseRev: 1 }), env, OWNER, '/flex/delete');
        assert.equal(blocked.status, 409);
        assert.deepEqual((await blocked.json()).usedBy, [{ kind: 'keyword', label: '價目' }]);
        assert.equal((await readList(env, BotKeys.flexList(BOT))).length, 1);

        const stale = await flexRoute(post('/flex/delete', { id: item.id, baseRev: 0, force: true }), env, OWNER, '/flex/delete');
        assert.equal(stale.status, 409);
        assert.equal((await stale.json()).error, 'conflict');

        const ok = await flexRoute(post('/flex/delete', { id: item.id, baseRev: 1, force: true }), env, OWNER, '/flex/delete');
        assert.equal(ok.status, 200);
        assert.deepEqual(await readList(env, BotKeys.flexList(BOT)), []);
        const again = await flexRoute(post('/flex/delete', { id: item.id, baseRev: 1 }), env, OWNER, '/flex/delete');
        assert.equal(again.status, 200);
    });

    it('舊的 /flex/sync 還能用，而且改過的那筆 rev 會往上（per-item 編輯器才知道被改了）', async () => {
        const env = await makeEnv();
        const { item } = await (await flexRoute(post('/flex/save', { item: flexItem(), baseRev: null }), env, OWNER, '/flex/save')).json();
        await flexRoute(post('/flex/sync', { flexs: [{ ...item, name: '整份改', rev: 1 }] }), env, OWNER, '/flex/sync');
        const list = await readList(env, BotKeys.flexList(BOT));
        assert.equal(list[0].rev, 2);
        const res = await flexRoute(post('/flex/save', { item: { ...item, name: '舊畫面' }, baseRev: 1 }), env, OWNER, '/flex/save');
        assert.equal(res.status, 409);
    });
});

describe('/imagemap/save-one、/imagemap/delete、/imagemap/usage（以 baseUrl 認）', () => {
    it('新增、改、衝突', async () => {
        const env = await makeEnv();
        const r1 = await imagemapRoute(post('/imagemap/save-one', { item: imagemap(), baseRev: null }), env, OWNER, '/imagemap/save-one');
        assert.equal(r1.status, 200);
        assert.equal((await r1.json()).item.rev, 1);
        const r2 = await imagemapRoute(post('/imagemap/save-one', { item: imagemap(undefined, { altText: '新' }), baseRev: 1 }), env, OWNER, '/imagemap/save-one');
        assert.equal(r2.status, 200);
        const r3 = await imagemapRoute(post('/imagemap/save-one', { item: imagemap(undefined, { altText: '舊畫面' }), baseRev: 1 }), env, OWNER, '/imagemap/save-one');
        assert.equal(r3.status, 409);
        const list = await readList(env, BotKeys.imagemaps(BOT));
        assert.deepEqual(list.map(i => [i.altText, i.rev]), [['新', 2]]);
    });

    it('沒有 baseUrl 或還是 data: 圖片 → 400（要先上傳）', async () => {
        const env = await makeEnv();
        for (const url of ['', 'data:image/png;base64,AAA']) {
            const res = await imagemapRoute(post('/imagemap/save-one', { item: imagemap(url), baseRev: null }), env, OWNER, '/imagemap/save-one');
            assert.equal(res.status, 400, url);
        }
    });

    it('Flow 的整份寫回（/imagemap/save）會讓 rev 往上，開著的編輯器再存會 409', async () => {
        const env = await makeEnv();
        await imagemapRoute(post('/imagemap/save-one', { item: imagemap(), baseRev: null }), env, OWNER, '/imagemap/save-one');
        const saved = await readList(env, BotKeys.imagemaps(BOT));
        const changed = [{ ...saved[0], actions: [{ ...saved[0].actions[0], text: 'flow 改' }] }];
        await imagemapRoute(post('/imagemap/save', { imagemaps: changed }), env, OWNER, '/imagemap/save');
        assert.equal((await readList(env, BotKeys.imagemaps(BOT)))[0].rev, 2);
        const res = await imagemapRoute(post('/imagemap/save-one', { item: imagemap(), baseRev: 1 }), env, OWNER, '/imagemap/save-one');
        assert.equal(res.status, 409);
    });

    it('刪除前查用途：關鍵字、歡迎訊息', async () => {
        const env = await makeEnv();
        const url = 'https://imhoti.tw/lm/media/f/a';
        await imagemapRoute(post('/imagemap/save-one', { item: imagemap(url), baseRev: null }), env, OWNER, '/imagemap/save-one');
        await env.KV_LINE_STORAGE.put(BotKeys.welcome(BOT), JSON.stringify({ enabled: true, replies: [imagemap(url)] }));
        const blocked = await imagemapRoute(post('/imagemap/delete', { baseUrl: url, baseRev: 1 }), env, OWNER, '/imagemap/delete');
        assert.equal(blocked.status, 409);
        assert.deepEqual((await blocked.json()).usedBy, [{ kind: 'welcome', label: '歡迎訊息' }]);
        const usage = await (await imagemapRoute(get(`/imagemap/usage?baseUrl=${encodeURIComponent(url)}`), env, OWNER, '/imagemap/usage')).json();
        assert.equal(usage.usedBy.length, 1);
        const ok = await imagemapRoute(post('/imagemap/delete', { baseUrl: url, baseRev: 1, force: true }), env, OWNER, '/imagemap/delete');
        assert.equal(ok.status, 200);
        assert.deepEqual(await readList(env, BotKeys.imagemaps(BOT)), []);
    });
});

describe('findUsages：在哪裡被用到', () => {
    async function seed() {
        const env = await makeEnv();
        const kv = env.KV_LINE_STORAGE;
        await kv.put(BotKeys.keywords(BOT), JSON.stringify([
            { keyword: 'A', replies: [{ type: 'flex', id: 'flex_1_abc' }] },
            { keyword: 'B', replies: [{ type: 'flex', flexId: 'flex_1_abc' }] },
            { keyword: 'C', replies: [{ type: 'flex', contents: {}, id: 'flex_1_other' }] },
            { keyword: 'D', replies: [{ type: 'text', text: '找 flex_1_abc' }] },
            { keyword: 'D2', replies: [{ type: 'text', id: 'flex_1_abc', text: '不是 flex 的 id 一樣也不算' }] },
            { keyword: 'E', replies: [{ type: 'imagemap', baseUrl: 'https://x/a', actions: [] }] },
        ]));
        await kv.put(BotKeys.quickReplies(BOT), JSON.stringify([
            { id: 'q1', name: '選單', items: [{ action: { type: 'postback', data: 'lm:flex?id=1_abc' } }] },
            { id: 'q2', name: '別的', items: [{ action: { type: 'postback', data: 'lm:flex?id=1_abcd' } }] },
            { id: 'q3', name: '後段沒對齊底線', items: [{ action: { type: 'postback', data: 'lm:flex?id=bc' } }] },
        ]));
        await kv.put(BotKeys.welcome(BOT), JSON.stringify({ enabled: true, replies: [{ type: 'flex', id: 'flex_1_abc' }] }));
        await kv.put(BotKeys.flowList(BOT), JSON.stringify(['f1', 'f2']));
        await kv.put(BotKeys.flow(BOT, 'f1'), JSON.stringify({ id: 'f1', name: '預約流程', nodes: [{ id: 'n', data: { flexId: 'flex_1_abc' } }] }));
        await kv.put(BotKeys.flow(BOT, 'f2'), JSON.stringify({ id: 'f2', name: '圖文流程', nodes: [{ id: 'n', data: { baseUrl: 'https://x/a' } }] }));
        return env;
    }

    it('flex：id、flexId、lm:flex 後段都算；只出現在文字裡、id 前綴相同的不算', async () => {
        const env = await seed();
        const used = await findUsages(env, OWNER, { kind: 'flex', id: 'flex_1_abc' });
        assert.deepEqual(used, [
            { kind: 'keyword', label: 'A' },
            { kind: 'keyword', label: 'B' },
            { kind: 'welcome', label: '歡迎訊息' },
            { kind: 'quickReply', label: '選單' },
            { kind: 'flow', label: '預約流程' },
        ]);
    });

    it('imagemap：baseUrl 一樣才算', async () => {
        const env = await seed();
        assert.deepEqual(await findUsages(env, OWNER, { kind: 'imagemap', id: 'https://x/a' }), [
            { kind: 'keyword', label: 'E' },
            { kind: 'flow', label: '圖文流程' },
        ]);
        assert.deepEqual(await findUsages(env, OWNER, { kind: 'imagemap', id: 'https://x/b' }), []);
    });

    it('壞掉的 flow 資料不讓整個查詢失敗', async () => {
        const env = await seed();
        await env.KV_LINE_STORAGE.put(BotKeys.flow(BOT, 'f1'), '{壞');
        await env.KV_LINE_STORAGE.put(BotKeys.flowList(BOT), JSON.stringify(['f1', 'f3']));
        await env.KV_LINE_STORAGE.put(BotKeys.flow(BOT, 'f3'), JSON.stringify({ id: 'f3', name: '後面那份', nodes: [{ data: { flexId: 'flex_1_abc' } }] }));
        const used = await findUsages(env, OWNER, { kind: 'flex', id: 'flex_1_abc' });
        assert.deepEqual(used.filter(u => u.kind === 'flow'), [{ kind: 'flow', label: '後面那份' }]);
        assert.equal(used.length, 5);
    });
});
