/**
 * 設定匯出／匯入（OA1 → OA2）
 *
 * Tim 2026-12-08：
 *   1. Bridge 相關（px: postback、LIFF 連結、聯絡攝影師）保留原設定，標成「待處理」
 *   2. 一律新增、不覆蓋：目標帳號已有的東西一筆都不動
 */
import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';

import { createMockKV } from '../helpers/mock_kv.mjs';
import { BotKeys, UserKeys, V1Keys } from '../../worker_src/lib/kv_schema.js';
import {
    mergeSettings,
    findPending,
    remapStrings,
    importAliasFor,
} from '../../worker_src/lib/settings_transfer.js';
import { handleExport, handleImport, handleLastReport } from '../../worker_src/handler/settings_transfer.js';

const OWNER = 'Uowner0000000000000000000000000001';
const MEMBER = 'Umember000000000000000000000000002';
const SRC_BOT = 'Usrcbot00000000000000000000000001';
const DST_BOT = 'Udstbot00000000000000000000000002';

// ── 純函式 ──

describe('mergeSettings — 一律新增、不覆蓋', () => {
    it('同 id 的項目跳過，目標原本那筆一字不改', () => {
        const target = { flexList: [{ id: 'f1', name: '原本的', contents: { a: 1 } }] };
        const incoming = { flexList: [{ id: 'f1', name: '匯入的', contents: { a: 2 } }, { id: 'f2', name: '新的' }] };
        const { next, report } = mergeSettings(target, incoming);
        assert.deepEqual(next.flexList[0], { id: 'f1', name: '原本的', contents: { a: 1 } });
        assert.deepEqual(next.flexList.map(f => f.id), ['f1', 'f2']);
        assert.equal(report.added.flexList, 1);
        assert.ok(report.skipped.some(s => s.type === 'flexList' && s.name === '匯入的'));
    });

    it('不同 id 但同名：新增，名字加「（匯入）」', () => {
        const target = { quickReplies: [{ id: 'q1', name: '主選單' }] };
        const incoming = { quickReplies: [{ id: 'q9', name: '主選單', items: [] }] };
        const { next, report } = mergeSettings(target, incoming);
        assert.equal(next.quickReplies.length, 2);
        assert.equal(next.quickReplies[1].name, '主選單（匯入）');
        assert.equal(next.quickReplies[0].name, '主選單');
        assert.deepEqual(report.renamed, [{ type: 'quickReplies', from: '主選單', to: '主選單（匯入）' }]);
    });

    it('關鍵字已存在就跳過（觸發詞相同等於覆蓋）', () => {
        const target = { keywords: [{ keyword: '價格', replies: [{ type: 'text', text: 'A' }] }] };
        const incoming = { keywords: [{ keyword: '價格', replies: [{ type: 'text', text: 'B' }] }, { keyword: '地址', replies: [] }] };
        const { next, report } = mergeSettings(target, incoming);
        assert.deepEqual(next.keywords.map(k => k.keyword), ['價格', '地址']);
        assert.equal(next.keywords[0].replies[0].text, 'A');
        assert.equal(report.added.keywords, 1);
    });

    it('歡迎訊息與等級設定：目標已有就保留目標的', () => {
        const target = { welcome: { enabled: true, replies: [{ text: '原本' }] }, tierConfig: null };
        const incoming = { welcome: { enabled: true, replies: [{ text: '匯入' }] }, tierConfig: { tiers: [1] } };
        const { next, report } = mergeSettings(target, incoming);
        assert.equal(next.welcome.replies[0].text, '原本');
        assert.deepEqual(next.tierConfig, { tiers: [1] });
        assert.ok(report.skipped.some(s => s.type === 'welcome'));
    });

    it('標籤取聯集，並補上匯入關鍵字用到的標籤', () => {
        const target = { tags: ['VIP'] };
        const incoming = { tags: ['VIP', '廠商'], keywords: [{ keyword: '報名', replies: [], addTags: ['學員'] }] };
        const { next } = mergeSettings(target, incoming);
        assert.deepEqual(next.tags, ['VIP', '廠商', '學員']);
    });

    it('分眾規則：附加在後面，完全相同的不重複加', () => {
        const rule = { match: { tag: 'VIP' }, priority: 1, richMenuId: 'richmenu-new' };
        const target = { segmentedRichMenuRules: [rule] };
        const incoming = { segmentedRichMenuRules: [{ ...rule }, { match: { tag: '廠商' }, priority: 2, richMenuId: 'richmenu-x' }] };
        const { next } = mergeSettings(target, incoming);
        assert.equal(next.segmentedRichMenuRules.length, 2);
    });

    it('目標沒有的資源（沒動到）不出現在 changed', () => {
        const { changed } = mergeSettings({ flexList: [{ id: 'a' }] }, { flexList: [{ id: 'a' }] });
        assert.deepEqual(changed, []);
    });
});

describe('findPending — Bridge 相關的標成待處理，內容不動', () => {
    it('px: postback、LIFF 連結、聯絡攝影師都被列出', () => {
        const settings = {
            flexList: [{ id: 'f1', name: '我的相片卡', contents: { action: { type: 'postback', data: 'px:ip:myphotos' } } }],
            keywords: [{ keyword: '綁定', replies: [{ type: 'text', text: '點這裡', uri: 'https://liff.line.me/123-abc' }] }],
            quickReplies: [{ id: 'q1', name: '聯絡', items: [{ action: { type: 'postback', data: 'lm:contact' } }] }],
            imagemaps: [{ id: 'm1', name: '一般', actions: [{ type: 'message', text: 'hi' }] }],
        };
        const pending = findPending(settings);
        const kinds = pending.map(p => [p.type, p.name, p.reason]);
        assert.equal(kinds.length, 3);
        assert.ok(kinds.some(k => k[2] === 'bridge' && k[1] === '我的相片卡'));
        assert.ok(kinds.some(k => k[2] === 'liff' && k[1] === '綁定'));
        assert.ok(kinds.some(k => k[2] === 'contact' && k[1] === '聯絡'));
        assert.ok(!kinds.some(k => k[1] === '一般'));
    });

    it('一般 tag= postback 不算待處理', () => {
        const pending = findPending({ flexList: [{ id: 'f', name: 'n', a: { type: 'postback', data: 'tag=VIP' } }] });
        assert.deepEqual(pending, []);
    });

    it('同一筆有兩個 px: 只列一次', () => {
        const pending = findPending({ flexList: [{ id: 'f', name: 'n', a: { data: 'px:ip:a' }, b: { data: 'px:ip:b' } }] });
        assert.equal(pending.length, 1);
    });
});

describe('remapStrings', () => {
    it('只換完全相同的字串，深層也換', () => {
        const map = new Map([['richmenu-old', 'richmenu-new']]);
        const out = remapStrings({ a: 'richmenu-old', b: ['x', { c: 'richmenu-old' }], d: 'richmenu-old-2' }, map);
        assert.deepEqual(out, { a: 'richmenu-new', b: ['x', { c: 'richmenu-new' }], d: 'richmenu-old-2' });
    });
});

describe('importAliasFor', () => {
    it('沒被用過就用原名，被用過就加 _imp、_imp2…', () => {
        const taken = new Set(['main', 'main_imp']);
        assert.equal(importAliasFor('free', taken), 'free');
        assert.equal(importAliasFor('main', taken), 'main_imp2');
    });
    it('結果不超過 32 字', () => {
        const long = 'a'.repeat(32);
        const out = importAliasFor(long, new Set([long]));
        assert.ok(out.length <= 32);
        assert.match(out, /_imp$/);
    });
});

// ── handler ──

function fakeLine(state) {
    // state: { menus: [...], aliases: [...], defaultId, calls: [] }
    return async (url, init = {}) => {
        const u = String(url);
        const method = (init.method || 'GET').toUpperCase();
        state.calls.push({ method, url: u, body: init.body });
        const json = (obj, status = 200) => new Response(JSON.stringify(obj), { status, headers: { 'content-type': 'application/json' } });

        if (u.endsWith('/richmenu/list') && method === 'GET') return json({ richmenus: state.menus });
        if (u.endsWith('/richmenu/alias/list') && method === 'GET') return json({ aliases: state.aliases });
        if (u.endsWith('/user/all/richmenu') && method === 'GET') {
            return state.defaultId ? json({ richMenuId: state.defaultId }) : json({ message: 'no default' }, 404);
        }
        if (u.endsWith('/user/all/richmenu') && method === 'POST') return json({});
        let m = u.match(/\/richmenu\/([^/]+)\/content$/);
        if (m && method === 'GET') {
            return new Response(new Uint8Array([1, 2, 3]), { status: 200, headers: { 'content-type': 'image/png' } });
        }
        if (m && method === 'POST') {
            if (state.failUpload && state.failUpload(m[1])) return json({ message: 'bad image' }, 400);
            return json({});
        }
        if (u.endsWith('/richmenu') && method === 'POST') {
            const body = JSON.parse(init.body);
            state.seq = (state.seq || 0) + 1;
            const id = `richmenu-new-${state.seq}`;
            state.menus.push({ richMenuId: id, ...body });
            return json({ richMenuId: id });
        }
        if (u.endsWith('/richmenu/alias') && method === 'POST') {
            const body = JSON.parse(init.body);
            state.aliases.push(body);
            return json({});
        }
        m = u.match(/\/richmenu\/([^/]+)$/);
        if (m && method === 'DELETE') {
            state.menus = state.menus.filter(x => x.richMenuId !== m[1]);
            state.deleted = (state.deleted || []).concat(m[1]);
            return json({});
        }
        return json({ message: `unexpected ${method} ${u}` }, 500);
    };
}

async function seedBot(env, userId, botId, { role = 'owner', withToken = true } = {}) {
    const kv = env.KV_LINE_STORAGE;
    await kv.put(UserKeys.bots(userId), JSON.stringify({ currentBotId: botId, bots: [botId] }));
    const perm = JSON.parse((await kv.get(BotKeys.permissions(botId))) || '{"users":[]}');
    perm.users.push({ userId, role });
    await kv.put(BotKeys.permissions(botId), JSON.stringify(perm));
    if (withToken) {
        await kv.put(V1Keys.currentToken(userId), 'proj-' + botId);
        const map = JSON.parse((await kv.get(V1Keys.accessTokens(userId))) || '{}');
        map['proj-' + botId] = { token: 'tok-' + botId, destination: botId, displayName: 'OA ' + botId.slice(-1) };
        await kv.put(V1Keys.accessTokens(userId), JSON.stringify(map));
    }
}

const req = (method, path, body, headers = {}) => new Request(`https://lm.test${path}`, {
    method,
    headers: { 'Content-Type': 'application/json', ...headers },
    body: body === undefined ? undefined : JSON.stringify(body),
});

describe('handleExport / handleImport', () => {
    let env;
    let line;
    const realFetch = globalThis.fetch;

    beforeEach(() => {
        env = { KV_LINE_STORAGE: createMockKV() };
        line = { menus: [], aliases: [], defaultId: null, calls: [] };
        globalThis.fetch = fakeLine(line);
    });
    afterEach(() => { globalThis.fetch = realFetch; });

    it('匯出：設定、flow、Rich Menu（含圖、別名、哪個是預設）', async () => {
        await seedBot(env, OWNER, SRC_BOT);
        const kv = env.KV_LINE_STORAGE;
        await kv.put(BotKeys.flexList(SRC_BOT), JSON.stringify([{ id: 'f1', name: '卡片' }]));
        await kv.put(BotKeys.flowList(SRC_BOT), JSON.stringify(['flow1']));
        await kv.put(BotKeys.flow(SRC_BOT, 'flow1'), JSON.stringify({ id: 'flow1', name: '主流程', nodes: [], edges: [] }));
        line.menus = [{ richMenuId: 'richmenu-a', name: '主頁', size: { width: 2500, height: 1686 }, selected: true, chatBarText: '選單', areas: [] }];
        line.aliases = [{ richMenuAliasId: 'home', richMenuId: 'richmenu-a' }];
        line.defaultId = 'richmenu-a';

        const res = await handleExport(req('GET', '/transfer/export'), env, OWNER);
        assert.equal(res.status, 200);
        const bundle = await res.json();
        assert.equal(bundle.format, 'lm-settings');
        assert.equal(bundle.v, 1);
        assert.equal(bundle.source.botId, SRC_BOT);
        assert.deepEqual(bundle.settings.flexList, [{ id: 'f1', name: '卡片' }]);
        assert.deepEqual(bundle.flows.map(f => f.name), ['主流程']);
        assert.equal(bundle.richmenus.length, 1);
        const rm = bundle.richmenus[0];
        assert.equal(rm.alias, 'home');
        assert.equal(rm.isDefault, true);
        assert.equal(rm.image.type, 'image/png');
        assert.equal(rm.image.base64, Buffer.from([1, 2, 3]).toString('base64'));
        // token 不能出現在檔案裡
        assert.ok(!JSON.stringify(bundle).includes('tok-'));
    });

    it('匯出／匯入只給 owner', async () => {
        await seedBot(env, OWNER, SRC_BOT);
        await seedBot(env, MEMBER, SRC_BOT, { role: 'member', withToken: false });
        assert.equal((await handleExport(req('GET', '/transfer/export'), env, MEMBER)).status, 403);
        assert.equal((await handleImport(req('POST', '/transfer/import', {}), env, MEMBER)).status, 403);
    });

    it('X-Bot-Id 指的帳號和目前 token 的帳號不同：拒絕，不讀也不寫', async () => {
        await seedBot(env, OWNER, SRC_BOT);
        await seedBot(env, OWNER, DST_BOT, { withToken: false });
        // currentBotId 現在是 DST_BOT，但 current_token 還指向 SRC_BOT 的 project
        const res = await handleExport(req('GET', '/transfer/export', undefined, { 'X-Bot-Id': DST_BOT }), env, OWNER);
        assert.equal(res.status, 409);
        assert.equal(line.calls.length, 0);
    });

    it('格式不對的檔案拒絕', async () => {
        await seedBot(env, OWNER, DST_BOT);
        const res = await handleImport(req('POST', '/transfer/import', { format: 'other', v: 1 }), env, OWNER);
        assert.equal(res.status, 400);
        assert.equal(line.calls.length, 0);
    });

    it('匯回同一個帳號拒絕（避免選單重複一份）', async () => {
        await seedBot(env, OWNER, DST_BOT);
        const bundle = { format: 'lm-settings', v: 1, source: { botId: DST_BOT }, settings: {}, flows: [], richmenus: [] };
        const res = await handleImport(req('POST', '/transfer/import', bundle), env, OWNER);
        assert.equal(res.status, 400);
        assert.equal((await res.json()).error, 'same_bot');
    });

    it('匯入：新增不覆蓋、選單重建、別名撞名改名並重指切換、分眾與 flow 改指新選單、不設預設、列出待處理', async () => {
        await seedBot(env, OWNER, DST_BOT);
        const kv = env.KV_LINE_STORAGE;
        await kv.put(BotKeys.flexList(DST_BOT), JSON.stringify([{ id: 'f1', name: '目標原有' }]));
        await kv.put(BotKeys.welcome(DST_BOT), JSON.stringify({ enabled: true, replies: [{ text: '目標的歡迎' }] }));
        line.aliases = [{ richMenuAliasId: 'home', richMenuId: 'richmenu-existing' }];
        line.menus = [{ richMenuId: 'richmenu-existing', name: '目標原有選單' }];

        const bundle = {
            format: 'lm-settings', v: 1, source: { botId: SRC_BOT, displayName: 'OA1' },
            settings: {
                flexList: [{ id: 'f1', name: '來源同 id' }, { id: 'f2', name: '交件卡', contents: { action: { type: 'postback', data: 'px:ip:delivery' } } }],
                welcome: { enabled: true, replies: [{ text: '來源的歡迎' }] },
                segmentedRichMenuRules: [{ match: { tag: 'VIP' }, priority: 1, richMenuId: 'richmenu-src-vip' }],
            },
            flows: [{ id: 'flowA', name: '流程', nodes: [{ id: 'n1', data: { richMenuId: 'richmenu-src-home' } }], edges: [], botId: SRC_BOT }],
            richmenus: [
                {
                    richMenuId: 'richmenu-src-home', name: '主頁', size: { width: 2500, height: 1686 }, selected: true, chatBarText: '選單',
                    areas: [{ bounds: { x: 0, y: 0, width: 100, height: 100 }, action: { type: 'richmenuswitch', richMenuAliasId: 'vip', data: 'switch=vip' } }],
                    alias: 'home', isDefault: true, image: { type: 'image/png', base64: Buffer.from([9]).toString('base64') },
                },
                {
                    richMenuId: 'richmenu-src-vip', name: 'VIP', size: { width: 2500, height: 843 }, selected: false, chatBarText: 'VIP',
                    areas: [{ bounds: { x: 0, y: 0, width: 100, height: 100 }, action: { type: 'richmenuswitch', richMenuAliasId: 'home', data: 'switch=home' } }],
                    alias: 'vip', isDefault: false, image: { type: 'image/png', base64: Buffer.from([8]).toString('base64') },
                },
            ],
        };

        const res = await handleImport(req('POST', '/transfer/import', bundle), env, OWNER);
        assert.equal(res.status, 200);
        const { report } = await res.json();

        // 設定：f1 不動、f2 新增；歡迎訊息保留目標的
        const flex = JSON.parse(await kv.get(BotKeys.flexList(DST_BOT)));
        assert.deepEqual(flex.map(f => [f.id, f.name]), [['f1', '目標原有'], ['f2', '交件卡']]);
        assert.equal(JSON.parse(await kv.get(BotKeys.welcome(DST_BOT))).replies[0].text, '目標的歡迎');

        // 選單：兩個都建立；home 已被占用 → home_imp；切換按鈕跟著改
        const created = line.menus.filter(m => m.richMenuId.startsWith('richmenu-new'));
        assert.equal(created.length, 2);
        const home = created.find(m => m.name === '主頁');
        const vip = created.find(m => m.name === 'VIP');
        assert.equal(vip.areas[0].action.richMenuAliasId, 'home_imp');
        assert.equal(home.areas[0].action.richMenuAliasId, 'vip');
        assert.ok(line.aliases.some(a => a.richMenuAliasId === 'home_imp' && a.richMenuId === home.richMenuId));
        assert.ok(line.aliases.some(a => a.richMenuAliasId === 'vip' && a.richMenuId === vip.richMenuId));
        assert.ok(line.aliases.some(a => a.richMenuAliasId === 'home' && a.richMenuId === 'richmenu-existing'), '目標原有的別名不動');

        // 從不設預設選單
        assert.ok(!line.calls.some(c => c.method === 'POST' && c.url.endsWith('/user/all/richmenu')));
        assert.equal(report.richmenus.sourceDefault, '主頁');

        // 分眾規則與 flow 改指新的選單 id
        const rules = JSON.parse(await kv.get(BotKeys.segmentedRichMenuRules(DST_BOT)));
        assert.deepEqual(rules, [{ match: { tag: 'VIP' }, priority: 1, richMenuId: vip.richMenuId }]);
        const flow = JSON.parse(await kv.get(BotKeys.flow(DST_BOT, 'flowA')));
        assert.equal(flow.nodes[0].data.richMenuId, home.richMenuId);
        assert.equal(flow.botId, DST_BOT);
        assert.deepEqual(JSON.parse(await kv.get(BotKeys.flowList(DST_BOT))), ['flowA']);

        // 報告：別名改名、待處理（px:）、跳過的
        assert.deepEqual(report.richmenus.aliasRenamed, [{ from: 'home', to: 'home_imp' }]);
        assert.ok(report.pending.some(p => p.name === '交件卡' && p.reason === 'bridge'));
        assert.ok(report.skipped.some(s => s.type === 'welcome'));

        // 報告存起來，之後可以再看
        const last = await handleLastReport(req('GET', '/transfer/report'), env, OWNER);
        assert.deepEqual((await last.json()).report.pending, report.pending);
    });

    it('某個選單建立失敗：刪掉半成品、其他照做、指向它的分眾規則不匯入並列入待處理', async () => {
        await seedBot(env, OWNER, DST_BOT);
        line.failUpload = (id) => id === 'richmenu-new-1';
        const bundle = {
            format: 'lm-settings', v: 1, source: { botId: SRC_BOT },
            settings: { segmentedRichMenuRules: [{ match: { tag: 'A' }, priority: 1, richMenuId: 'richmenu-src-1' }] },
            flows: [],
            richmenus: [
                { richMenuId: 'richmenu-src-1', name: '壞的', size: { width: 2500, height: 843 }, chatBarText: 'x', areas: [], alias: '', image: { type: 'image/png', base64: 'AQ==' } },
                { richMenuId: 'richmenu-src-2', name: '好的', size: { width: 2500, height: 843 }, chatBarText: 'y', areas: [], alias: '', image: { type: 'image/png', base64: 'AQ==' } },
            ],
        };
        const res = await handleImport(req('POST', '/transfer/import', bundle), env, OWNER);
        assert.equal(res.status, 200);
        const { report } = await res.json();
        assert.deepEqual(line.deleted, ['richmenu-new-1']);
        assert.deepEqual(report.richmenus.created.map(c => c.name), ['好的']);
        assert.deepEqual(report.richmenus.errors.map(e => e.name), ['壞的']);
        assert.equal(await env.KV_LINE_STORAGE.get(BotKeys.segmentedRichMenuRules(DST_BOT)), null);
        assert.ok(report.pending.some(p => p.type === 'segmentedRichMenuRules' && p.reason === 'richmenu_missing'));
    });

    it('沒有圖的選單不建立（LINE 上沒圖的選單不能用）', async () => {
        await seedBot(env, OWNER, DST_BOT);
        const bundle = {
            format: 'lm-settings', v: 1, source: { botId: SRC_BOT }, settings: {}, flows: [],
            richmenus: [{ richMenuId: 'richmenu-src-1', name: '沒圖', size: { width: 2500, height: 843 }, chatBarText: 'x', areas: [], image: null }],
        };
        const { report } = await (await handleImport(req('POST', '/transfer/import', bundle), env, OWNER)).json();
        assert.deepEqual(report.richmenus.errors.map(e => e.name), ['沒圖']);
        assert.ok(!line.calls.some(c => c.method === 'POST' && c.url.endsWith('/richmenu')));
    });
});
