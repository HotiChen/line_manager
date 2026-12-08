/**
 * Unit Tests — Flow Designer 路線 A 串接（規則發佈編譯、產品目錄辨識、分眾入口整理、bot-scoped 共享與版本還原）
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
    extractKeywordRulesFromFlow,
    formatFlowActionLabel,
    summarizeSegmentedEntryRules,
} from '../../helper/flow_bridge.js';
import { parseRichMenuCatalog } from '../../helper/richmenu_catalog.js';
import { createMockKV } from '../helpers/mock_kv.mjs';
import { route as flowRoute } from '../../worker_src/handler/flow.js';
import { UserKeys } from '../../worker_src/lib/kv_schema.js';

describe('helper/flow_bridge.js', () => {
    it('extractKeywordRulesFromFlow 能將關鍵字節點＋回覆節點編譯成 /keyword/save 規則（最多 5 則）', () => {
        const nodes = [
            { id: 'k1', type: 'keyword', data: { keyword: '方案', addTags: ['詢問方案'], quickReplyId: 'qr_1' } },
            { id: 't1', type: 'message_text', data: { text: '歡迎查看方案！' } },
            { id: 'f1', type: 'message_flex', data: { flexId: 'flex_99', title: '方案卡' } },
            { id: 'im1', type: 'message_imagemap', data: { baseUrl: 'https://example.com/map', altText: '方案圖' } },
            { id: 'k_empty', type: 'keyword', data: { keyword: '無回覆' } },
            { id: 'k_dup', type: 'keyword', data: { keyword: '方案' } },
        ];
        const edges = [
            { source: 'k1', target: 't1' },
            { source: 'k1', target: 'f1' },
            { source: 'k1', target: 'im1' },
            { source: 'k_dup', target: 't1' },
        ];

        const { rules, skipped } = extractKeywordRulesFromFlow(nodes, edges);
        assert.equal(rules.length, 1);
        assert.equal(rules[0].keyword, '方案');
        assert.deepEqual(rules[0].addTags, ['詢問方案']);
        assert.equal(rules[0].quickReplyId, 'qr_1');
        assert.equal(rules[0].replies.length, 3);
        assert.deepEqual(rules[0].replies[0], { type: 'text', text: '歡迎查看方案！' });
        assert.equal(rules[0].replies[1].type, 'flex');
        assert.equal(rules[0].replies[1].id, 'flex_99');
        assert.equal(rules[0].replies[2].type, 'imagemap');
        assert.equal(skipped.length, 2);
    });

    it('formatFlowActionLabel 命中 LM-4M 產品目錄時顯示 🧩 產品名稱：功能名稱', () => {
        const catalog = parseRichMenuCatalog({
            identity_verified: true,
            products: [
                {
                    link_id: 'lnk_1',
                    product_id: 'prd_1',
                    product_key: 'ip',
                    product_name: 'Image Picker',
                    items: [
                        {
                            id: 'plans',
                            kind: 'postback',
                            label: '工作室方案',
                            available: true,
                            action: 'plans',
                            line_action: { type: 'postback', data: 'px:ip:plans', label: '工作室方案' },
                        },
                        {
                            id: 'my_photos',
                            kind: 'identity',
                            label: '我的相片',
                            available: true,
                            line_action: { type: 'uri', uri: 'https://liff.line.me/1661215693-0Y7057vq?p=ip', label: '我的相片' },
                        },
                    ],
                    segments: [],
                },
            ],
        });

        assert.equal(
            formatFlowActionLabel({ type: 'postback', data: 'px:ip:plans', label: '工作室方案' }, catalog),
            '🧩 Image Picker：工作室方案'
        );
        assert.equal(
            formatFlowActionLabel({ type: 'uri', uri: 'https://liff.line.me/1661215693-0Y7057vq?p=ip', label: '我的相片' }, catalog),
            '🧩 Image Picker：我的相片'
        );
        assert.equal(
            formatFlowActionLabel({ type: 'message', text: '營業時間' }, catalog),
            '💬 營業時間'
        );
    });

    it('summarizeSegmentedEntryRules 依 priority 排序並對照選單名稱', () => {
        const summary = summarizeSegmentedEntryRules(
            [
                { match: { tag: 'VIP' }, priority: 3, richMenuId: 'rm_2' },
                { match: { segment: 'ip:vip' }, priority: 1, richMenuId: 'rm_1' },
            ],
            [
                { richMenuId: 'rm_1', name: 'VIP 專屬選單' },
                { richMenuId: 'rm_2', name: '熟客選單' },
            ]
        );
        assert.equal(summary.length, 2);
        assert.deepEqual(summary[0], {
            priority: 1,
            kind: 'segment',
            conditionText: 'ip:vip',
            richMenuId: 'rm_1',
            richMenuName: 'VIP 專屬選單',
        });
        assert.equal(summary[1].richMenuName, '熟客選單');
    });
});

describe('worker_src/handler/flow.js — bot-scoped 共享與版本還原', () => {
    it('不同成員操作同一個 botId 時可共享同一份流程，並可列出與還原版本快照', async () => {
        const kv = createMockKV();
        const env = { KV_LINE_STORAGE: kv };
        const owner = 'Uowner_flow_1';
        const member = 'Umember_flow_2';
        const botId = 'Ubot_flow_shared';

        await kv.put(UserKeys.bots(owner), JSON.stringify({ currentBotId: botId, bots: [{ botId, role: 'owner' }] }));
        await kv.put(UserKeys.bots(member), JSON.stringify({ currentBotId: botId, bots: [{ botId, role: 'member' }] }));

        // Owner 儲存流程
        const saveRes = await flowRoute(
            new Request('https://imhoti.tw/lm/flow/save', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    name: '客服主流程',
                    nodes: [{ id: 'n1', type: 'keyword', data: { keyword: '你好' } }],
                    edges: [],
                }),
            }),
            env,
            owner,
            '/flow/save'
        );
        assert.equal(saveRes.status, 200);
        const saved = await saveRes.json();
        assert.ok(saved.flowId);

        // Team member 列出流程應看得到同一份
        const listRes = await flowRoute(
            new Request('https://imhoti.tw/lm/flow/list', { method: 'GET' }),
            env,
            member,
            '/flow/list'
        );
        const listData = await listRes.json();
        assert.equal(listData.flows.length, 1);
        assert.equal(listData.flows[0].id, saved.flowId);

        // 列出版本歷史並讀取單一版本快照
        const verRes = await flowRoute(
            new Request(`https://imhoti.tw/lm/flow/versions/${saved.flowId}`, { method: 'GET' }),
            env,
            member,
            `/flow/versions/${saved.flowId}`
        );
        const verData = await verRes.json();
        assert.equal(verData.versions.length, 1);
        const ts = verData.versions[0].timestamp;

        const snapRes = await flowRoute(
            new Request(`https://imhoti.tw/lm/flow/version/${saved.flowId}/${ts}`, { method: 'GET' }),
            env,
            member,
            `/flow/version/${saved.flowId}/${ts}`
        );
        assert.equal(snapRes.status, 200);
        const snapData = await snapRes.json();
        assert.equal(snapData.flow.name, '客服主流程');
        assert.equal(snapData.flow.nodes.length, 1);
    });
});

describe('helper/flow_bridge.js — postbackDisplayName（流程圖上 postback 節點的中文名稱）', () => {
    it('對得到產品目錄 → 目錄名稱；lm:reply → 回覆：key；有自訂 label → label；都沒有 → 原始 data', async () => {
        const { postbackDisplayName } = await import('../../helper/flow_bridge.js');
        const catalog = parseRichMenuCatalog({
            identity_verified: true,
            products: [{
                link_id: 'lnk_1', product_id: 'prd_1', product_key: 'ip', product_name: 'Image Picker',
                items: [
                    { id: 'plans', kind: 'postback', label: '工作室方案', available: true, action: 'plans', line_action: { type: 'postback', data: 'px:ip:plans', label: '工作室方案' } },
                    { id: 'status', kind: 'postback', label: '查詢進度', available: true, action: 'status', line_action: { type: 'postback', data: 'px:ip:status', label: '查詢進度' } },
                ],
                segments: [],
            }],
        });
        // label 被填成 data 本身（Tim 的實際情況）
        assert.equal(postbackDisplayName({ type: 'postback', data: 'px:ip:plans', label: 'px:ip:plans' }, catalog), '工作室方案');
        assert.equal(postbackDisplayName({ type: 'postback', data: 'px:ip:status' }, catalog), '查詢進度');
        assert.equal(postbackDisplayName({ type: 'postback', data: 'lm:reply?key=hours', label: 'lm:reply?key=hours' }, catalog), '回覆：hours');
        assert.equal(postbackDisplayName({ type: 'postback', data: 'tag=VIP', label: '加入 VIP' }, catalog), '加入 VIP');
        assert.equal(postbackDisplayName({ type: 'postback', data: 'px:ip:other', label: 'px:ip:other' }, catalog), 'px:ip:other');
        assert.equal(postbackDisplayName({ type: 'postback', data: 'px:ip:plans' }, null), 'px:ip:plans');
    });

    it('lm:contact → 聯絡攝影師（即使 label 被填成 data 本身，也不用目錄）', async () => {
        const { postbackDisplayName } = await import('../../helper/flow_bridge.js');
        assert.equal(postbackDisplayName({ type: 'postback', data: 'lm:contact' }, null), '聯絡攝影師');
        assert.equal(postbackDisplayName({ type: 'postback', data: 'lm:contact', label: 'lm:contact' }, null), '聯絡攝影師');
    });
});

describe('helper/flow_bridge.js — uriDisplayName（流程圖上 URI 節點的名稱）', () => {
    it('目錄（含多帶參數）→ 目錄名稱；自訂 label → label；LIFF → LIFF：ID 後段；一般網址 → 網域/路徑', async () => {
        const { uriDisplayName } = await import('../../helper/flow_bridge.js');
        const catalog = parseRichMenuCatalog({
            identity_verified: true,
            products: [{
                link_id: 'lnk_1', product_id: 'prd_1', product_key: 'ip', product_name: 'Image Picker',
                items: [{ id: 'my_photos', kind: 'identity', label: '我的相片', available: true, line_action: { type: 'uri', uri: 'https://liff.line.me/1661215693-0Y7057vq?p=ip', label: '我的相片' } }],
                segments: [],
            }],
        });
        // 實際網址多帶 &to=/photos，label 被 LINE 20 字截斷成網址開頭
        assert.equal(uriDisplayName({ type: 'uri', uri: 'https://liff.line.me/1661215693-0Y7057vq?p=ip&to=/photos', label: 'https://liff.line.me' }, catalog), '我的相片');
        // 參數值不同 → 不算同一項
        assert.equal(uriDisplayName({ type: 'uri', uri: 'https://liff.line.me/1661215693-0Y7057vq?p=xx' }, catalog), 'LIFF：0Y7057vq');
        assert.equal(uriDisplayName({ type: 'uri', uri: 'https://liff.line.me/1660936758-eKRVkPL8', label: 'URI' }, catalog), 'LIFF：eKRVkPL8');
        assert.equal(uriDisplayName({ type: 'uri', uri: 'https://liff.line.me/1660936758-eKRVkPL8', label: '預約表單' }, catalog), '預約表單');
        assert.equal(uriDisplayName({ type: 'uri', uri: 'https://www.imhoti.tw/studio/' }, null), 'imhoti.tw/studio');
        assert.equal(uriDisplayName({ type: 'uri', linkUri: 'https://imhoti.tw/' }, null), 'imhoti.tw');
        assert.equal(uriDisplayName(null), 'URL');
    });
});

describe('helper/flow_bridge.js — 寫回 Rich Menu（planRichMenuWriteBack）', () => {
    const btns = [
        { bounds: { x: 0, y: 0, width: 10, height: 10 }, action: { type: 'postback', data: 'px:ip:plans', label: 'px:ip:plans' } },
        { bounds: { x: 10, y: 0, width: 10, height: 10 }, action: { type: 'uri', uri: 'https://liff.line.me/1660936758-eKRVkPL8', label: 'URI' } },
        { bounds: { x: 20, y: 0, width: 10, height: 10 }, action: { type: 'richmenuswitch', richMenuAliasId: 'member', data: 'switch' } },
        { bounds: { x: 30, y: 0, width: 10, height: 10 }, action: { type: 'message', text: '營業時間' } },
    ];
    const FLEX_ID = 'flex_Uabcdef0123456789abcdef0123456789_1764400000000_abc123xyz';
    const base = () => ({
        nodes: [
            { id: 'rm', type: 'richmenu', data: { richmenuId: 'richmenu-main', name: '主頁面' } },
            { id: 'n0', type: 'postback', data: { data: 'px:ip:plans', label: '🔘 1 - 工作室方案' } },
            { id: 'n1', type: 'url', data: { url: 'https://liff.line.me/1660936758-eKRVkPL8', label: '🔘 2 - LIFF：eKRVkPL8' } },
            { id: 'n2', type: 'postback', data: { isMenuSwitch: true, targetRichmenuId: 'member', data: 'switch_to_member' } },
            { id: 'flex', type: 'message_flex', data: { flexId: FLEX_ID, title: '熟茶介紹' } },
            { id: 'kw', type: 'keyword', data: { keyword: '營業時間,hours' } },
            { id: 'txt', type: 'message_text', data: { text: 'hi' } },
            { id: 'rm2', type: 'richmenu', data: { richmenuId: 'richmenu-vip', name: '會員內頁' } },
        ],
        edges: [
            { source: 'rm', sourceHandle: 'button_0', target: 'n0' },
            { source: 'rm', sourceHandle: 'button_1', target: 'n1' },
            { source: 'rm', sourceHandle: 'button_2', target: 'n2' },
        ],
    });

    it('lm:reply?key= 的按鈕展開成關鍵字節點：沒改接、不產生變更', async () => {
        const { planRichMenuWriteBack } = await import('../../helper/flow_bridge.js');
        const b = [{ bounds: { x: 0, y: 0, width: 10, height: 10 }, action: { type: 'postback', data: `lm:reply?key=${encodeURIComponent('價錢')}`, label: '價錢' } }];
        const nodes = [{ id: 'rm', type: 'richmenu', data: { richmenuId: 'r', name: 'm' } }, { id: 'k', type: 'keyword', data: { keyword: '價目,價錢' } }];
        const plan = planRichMenuWriteBack({ menuNodeId: 'rm', buttons: b, nodes, edges: [{ source: 'rm', sourceHandle: 'button_0', target: 'k' }] });
        assert.equal(plan.changes.length, 0);
    });

    it('三種展開（Richmenu／Flex／Imagemap）對 message、lm:reply 的處理一致：都會對到關鍵字節點', async () => {
        const { readFileSync } = await import('node:fs');
        const src = readFileSync(new URL('../../js/flow_designer.js', import.meta.url), 'utf8');
        assert.equal((src.match(/await this\.matchKeywordPostback\(action\.data\)/g) || []).length, 3);
        assert.equal((src.match(/_keywordNodeForButton\(/g) || []).length >= 5, true);
        const flex = src.slice(src.indexOf('async expandFlexButtons'), src.indexOf('async expandImagemapButtons'));
        assert.match(flex, /await this\.matchKeyword\(action\.text\)/);
        assert.match(flex, /expandedFrom = flexNode\.id/);
    });

    it('切換按鈕直接連到目標 Richmenu 節點（展開後的樣子）：沒改接、不產生變更', async () => {
        const { planRichMenuWriteBack } = await import('../../helper/flow_bridge.js');
        const { nodes } = base();
        nodes.push({ id: 'rmMember', type: 'richmenu', data: { richmenuId: 'richmenu-member', alias: 'member', name: '會員' } });
        const edges = [{ source: 'rm', sourceHandle: 'button_2', target: 'rmMember' }];
        const plan = planRichMenuWriteBack({ menuNodeId: 'rm', buttons: btns, nodes, edges, aliases: [{ richMenuAliasId: 'member', richMenuId: 'richmenu-member' }] });
        assert.equal(plan.changes.length, 0);
        assert.equal(plan.errors.length, 0);
        assert.equal(plan.areas[2].action.richMenuAliasId, 'member');
    });

    it('展開 Richmenu 的切換按鈕：直接連目標選單，不再夾 Menu Switch 中間節點（只有解析不到時才退回）', async () => {
        const { readFileSync } = await import('node:fs');
        const src = readFileSync(new URL('../../js/flow_designer.js', import.meta.url), 'utf8');
        const i = src.indexOf("case 'richmenuswitch': {");
        const body = src.slice(i, src.indexOf('default:', i));
        assert.match(body, /newNode = targetNode;/);
        assert.match(body, /keepOwnership = true/);
        // Menu Switch 節點只出現在「解析不到」的退路裡
        assert.equal((body.match(/isMenuSwitch = true/g) || []).length, 1);
        assert.ok(body.indexOf('isMenuSwitch = true') > body.indexOf('} else {'));
        assert.doesNotMatch(body, /createEdge\(switchNode/);
    });

    it('從選單圖上的紅點手拉的線（舊存檔是 btn_N）也算數', async () => {
        const { planRichMenuWriteBack } = await import('../../helper/flow_bridge.js');
        const { nodes } = base();
        const edges = [{ source: 'rm', sourceHandle: 'btn_3', target: 'kw' }];
        const plan = planRichMenuWriteBack({ menuNodeId: 'rm', buttons: btns, nodes, edges });
        assert.equal(plan.changes.length, 1);
        assert.equal(plan.changes[0].index, 3);
        assert.equal(plan.areas[3].action.data, `lm:reply?key=${encodeURIComponent('營業時間')}`);
    });

    it('選單圖上的紅點拉線時用 button_N（和展開按鈕、寫回同一個代號）', async () => {
        const { readFileSync } = await import('node:fs');
        const src = readFileSync(new URL('../../js/flow_designer.js', import.meta.url), 'utf8');
        const draw = src.slice(src.indexOf('drawRichmenuButtons(nodeId, imageContainerId) {'));
        const body = draw.slice(0, draw.indexOf('\n    }\n'));
        assert.match(body, /const handleId = `button_\$\{index\}`;/);
        assert.match(body, /connectionPoint\.dataset\.output = handleId;/);
        assert.match(body, /this\.startConnectionDrag\(nodeId, 'output', e, handleId\)/);
    });

    it('沒改接 → 原動作原封不動、沒有變更', async () => {
        const { planRichMenuWriteBack } = await import('../../helper/flow_bridge.js');
        const { nodes, edges } = base();
        const plan = planRichMenuWriteBack({ menuNodeId: 'rm', buttons: btns, nodes, edges });
        assert.deepEqual(plan.changes, []);
        assert.deepEqual(plan.errors, []);
        assert.deepEqual(plan.areas.map(a => a.action), btns.map(b => b.action));
        assert.deepEqual(plan.areas[0].bounds, btns[0].bounds);
    });

    it('改接到 Flex → lm:flex（不含建立者 userId）；改接到關鍵字 → lm:reply；改接到選單 → 用別名切換', async () => {
        const { planRichMenuWriteBack } = await import('../../helper/flow_bridge.js');
        const { nodes, edges } = base();
        edges[1].target = 'flex';
        edges.push({ source: 'rm', sourceHandle: 'button_3', target: 'kw' });
        edges[2].target = 'rm2';
        const plan = planRichMenuWriteBack({ menuNodeId: 'rm', buttons: btns, nodes, edges, aliases: [{ richMenuAliasId: 'vip', richMenuId: 'richmenu-vip' }] });
        assert.deepEqual(plan.errors, []);
        assert.deepEqual(plan.changes.map(c => c.index), [1, 2, 3]);
        assert.deepEqual(plan.areas[1].action, { type: 'postback', data: 'lm:flex?id=1764400000000_abc123xyz', label: '熟茶介紹' });
        assert.ok(!plan.areas[1].action.data.includes('Uabcdef'));
        assert.equal(plan.areas[2].action.type, 'richmenuswitch');
        assert.equal(plan.areas[2].action.richMenuAliasId, 'vip');
        assert.ok(!plan.areas[2].action.data.startsWith('lm:'), '切換選單的 data 不可觸發 lm:menu');
        assert.equal(plan.areas[3].action.data, 'lm:reply?key=%E7%87%9F%E6%A5%AD%E6%99%82%E9%96%93');
        assert.deepEqual(plan.areas[0].action, btns[0].action);
    });

    it('接到不能當按鈕的節點、或一個按鈕兩條線 → 列為錯誤，該格維持原樣', async () => {
        const { planRichMenuWriteBack } = await import('../../helper/flow_bridge.js');
        const { nodes, edges } = base();
        edges[0].target = 'txt';
        edges.push({ source: 'rm', sourceHandle: 'button_1', target: 'flex' });
        edges[2].target = 'rm2';
        const plan = planRichMenuWriteBack({ menuNodeId: 'rm', buttons: btns, nodes, edges, aliases: [] });
        assert.deepEqual(plan.errors.map(e => e.index), [0, 1, 2]);
        assert.deepEqual(plan.changes, []);
        assert.deepEqual(plan.areas.map(a => a.action), btns.map(b => b.action));
    });

    it('formatFlowActionLabel：label 只是代碼時用目錄名稱', () => {
        const catalog = parseRichMenuCatalog({ identity_verified: true, products: [{ link_id: 'l', product_id: 'p', product_key: 'ip', product_name: 'Image Picker', items: [{ id: 'plans', kind: 'postback', label: '工作室方案', available: true, action: 'plans', line_action: { type: 'postback', data: 'px:ip:plans', label: '工作室方案' } }], segments: [] }] });
        assert.equal(formatFlowActionLabel({ type: 'postback', data: 'px:ip:plans', label: 'px:ip:plans' }, catalog), '🧩 Image Picker：工作室方案');
    });
});

describe('helper/flow_bridge.js — 選單在別處改過（findCurrentRichMenu / richMenuButtonsDiffer）', () => {
    const list = [
        { richMenuId: 'rm-new', name: '主頁面', areas: [] },
        { richMenuId: 'rm-vip', name: '會員內頁', areas: [] },
        { richMenuId: 'rm-x1', name: '重複', areas: [] },
        { richMenuId: 'rm-x2', name: '重複', areas: [] },
    ];
    const aliases = [{ richMenuAliasId: 'main', richMenuId: 'rm-new' }];

    it('原 ID 還在 → 用原 ID；換了 ID → 先用別名、再用唯一名稱；名稱重複或都找不到 → null', async () => {
        const { findCurrentRichMenu } = await import('../../helper/flow_bridge.js');
        assert.equal(findCurrentRichMenu({ richMenuId: 'rm-vip' }, list, aliases).via, 'id');
        assert.deepEqual(
            (({ richMenuId, via }) => ({ richMenuId, via }))(findCurrentRichMenu({ richMenuId: 'rm-old', alias: 'main', name: '別的名字' }, list, aliases)),
            { richMenuId: 'rm-new', via: 'alias' });
        assert.equal(findCurrentRichMenu({ richMenuId: 'rm-old', name: '主頁面' }, list, aliases).via, 'name');
        assert.equal(findCurrentRichMenu({ richMenuId: 'rm-old', name: '重複' }, list, aliases), null);
        assert.equal(findCurrentRichMenu({ richMenuId: 'rm-old', alias: 'gone', name: '沒有' }, list, aliases), null);
    });

    it('按鈕數或任一格的範圍／動作不同 → changed；label 以外的鍵順序不同不算', async () => {
        const { richMenuButtonsDiffer } = await import('../../helper/flow_bridge.js');
        const one = [{ bounds: { x: 0, y: 0, width: 10, height: 10 }, action: { type: 'uri', uri: 'https://a', label: 'A' } }];
        const reordered = [{ action: { label: 'A', uri: 'https://a', type: 'uri' }, bounds: { height: 10, width: 10, y: 0, x: 0 } }];
        assert.equal(richMenuButtonsDiffer(one, reordered).changed, false);
        const two = [...one, { bounds: { x: 10, y: 0, width: 10, height: 10 }, action: { type: 'message', text: 'hi' } }];
        assert.deepEqual(richMenuButtonsDiffer(one, two), { changed: true, before: 1, after: 2 });
        assert.equal(richMenuButtonsDiffer(one, [{ ...one[0], action: { type: 'uri', uri: 'https://b', label: 'A' } }]).changed, true);
    });
});

describe('helper/flow_bridge.js — 寫回 Imagemap（imagemapActionForFlowNode / planImagemapWriteBack）', () => {
    const areas = [
        { area: { x: 0, y: 0, width: 10, height: 10 }, type: 'uri', linkUri: 'https://imhoti.tw/studio/' },
        { area: { x: 10, y: 0, width: 10, height: 10 }, type: 'message', text: '營業時間' },
        { area: { x: 20, y: 0, width: 10, height: 10 }, type: 'postback', data: 'px:ip:plans' },
    ];
    const base = () => ({
        nodes: [
            { id: 'im', type: 'message_imagemap', data: { imagemapId: 'https://imhoti.tw/img/a', baseUrl: 'https://imhoti.tw/img/a', actions: areas } },
            { id: 'n0', type: 'url', data: { url: 'https://imhoti.tw/studio/', label: '🗺️ 1 - imhoti.tw/studio' } },
            { id: 'n1', type: 'message_text', data: { text: '營業時間' } },
            { id: 'n2', type: 'postback', data: { data: 'px:ip:plans', label: '🗺️ 3 - 工作室方案' } },
            { id: 'txt', type: 'message_text', data: { text: '歡迎光臨' } },
            { id: 'kw', type: 'keyword', data: { keyword: '預約,booking' } },
            { id: 'url2', type: 'url', data: { url: 'https://imhoti.tw/booking', label: '預約' } },
            { id: 'flex', type: 'message_flex', data: { flexId: 'flex_u_1764400000000_abc', title: '方案卡' } },
            { id: 'im2', type: 'message_imagemap', data: { baseUrl: 'https://imhoti.tw/img/b' } },
            { id: 'rm', type: 'richmenu', data: { richmenuId: 'rm-1', name: '主選單' } },
        ],
        edges: [
            { source: 'im', sourceHandle: 'action_0', target: 'n0' },
            { source: 'im', sourceHandle: 'action_1', target: 'n1' },
            { source: 'im', sourceHandle: 'action_2', target: 'n2' },
        ],
    });

    it('白名單以 messageTypeActionSupport.imagemap 為準：網址／文字／關鍵字可以，Flex／產品 postback／選單切換／另一則 imagemap 不行', async () => {
        const { imagemapActionForFlowNode } = await import('../../helper/flow_bridge.js');
        const { messageTypeActionSupport } = await import('../../helper/message_types.js');
        assert.deepEqual(messageTypeActionSupport.imagemap, ['uri', 'message', 'keyword']);

        const { nodes } = base();
        const byId = (id) => nodes.find(n => n.id === id);

        assert.deepEqual(imagemapActionForFlowNode(byId('url2')).action, { type: 'uri', linkUri: 'https://imhoti.tw/booking' });
        assert.deepEqual(imagemapActionForFlowNode(byId('txt')).action, { type: 'message', text: '歡迎光臨' });
        // keyword 會被 createAction／normalizeImagemapActions 轉成 message，這裡直接產生 message
        assert.deepEqual(imagemapActionForFlowNode(byId('kw')).action, { type: 'message', text: '預約' });

        for (const [id, kind] of [['flex', 'postback'], ['n2', 'postback'], ['rm', 'richmenuswitch'], ['im2', 'imagemap']]) {
            const r = imagemapActionForFlowNode(byId(id));
            assert.equal(r.action, undefined, `${id} 不該被接受`);
            assert.equal(r.actionType, kind);
            assert.ok(/LINE/.test(r.error), `錯誤訊息要說明 LINE 不接受：${r.error}`);
        }
        assert.ok(imagemapActionForFlowNode(null).error);
        assert.ok(imagemapActionForFlowNode({ id: 'x', type: 'url', data: { url: 'ftp://nope' } }).error);
    });

    it('沒改接 → 區域原封不動（含既有的 postback），沒有變更', async () => {
        const { planImagemapWriteBack } = await import('../../helper/flow_bridge.js');
        const { nodes, edges } = base();
        const plan = planImagemapWriteBack({ imagemapNodeId: 'im', actions: areas, nodes, edges });
        assert.deepEqual(plan.changes, []);
        assert.deepEqual(plan.errors, []);
        assert.deepEqual(plan.actions, areas);
    });

    it('既有資料是 LINE 不接受的型別 → 列進 invalid（不默默吃掉，也不自己改掉）', async () => {
        const { planImagemapWriteBack } = await import('../../helper/flow_bridge.js');
        const { nodes, edges } = base();
        const plan = planImagemapWriteBack({ imagemapNodeId: 'im', actions: areas, nodes, edges });
        assert.deepEqual(plan.invalid.map(v => v.index), [2]);
        assert.equal(plan.invalid[0].type, 'postback');
        assert.deepEqual(plan.actions[2], areas[2]);
    });

    it('改接到文字訊息／開啟網址 → 換成新動作但保留 area；label 不寫進 imagemap action', async () => {
        const { planImagemapWriteBack } = await import('../../helper/flow_bridge.js');
        const { nodes, edges } = base();
        edges[0].target = 'txt';
        edges[1].target = 'url2';
        const plan = planImagemapWriteBack({ imagemapNodeId: 'im', actions: areas, nodes, edges });
        assert.deepEqual(plan.errors, []);
        assert.deepEqual(plan.changes.map(c => c.index), [0, 1]);
        assert.deepEqual(plan.actions[0], { area: areas[0].area, type: 'message', text: '歡迎光臨' });
        assert.deepEqual(plan.actions[1], { area: areas[1].area, type: 'uri', linkUri: 'https://imhoti.tw/booking' });
        assert.ok(!('label' in plan.actions[1]));
        assert.deepEqual(plan.changes[0].before, { type: 'uri', linkUri: 'https://imhoti.tw/studio/' });
    });

    it('改接到會變成 postback 的節點、或一個區域兩條線 → 列為錯誤，該區域維持原樣', async () => {
        const { planImagemapWriteBack } = await import('../../helper/flow_bridge.js');
        const { nodes, edges } = base();
        edges[0].target = 'flex';
        edges.push({ source: 'im', sourceHandle: 'action_1', target: 'url2' });
        const plan = planImagemapWriteBack({ imagemapNodeId: 'im', actions: areas, nodes, edges });
        assert.deepEqual(plan.errors.map(e => e.index), [0, 1]);
        assert.ok(plan.errors[0].message.startsWith('區域 1：'));
        assert.ok(/兩|2 條線|只能接一條/.test(plan.errors[1].message));
        assert.deepEqual(plan.changes, []);
        assert.deepEqual(plan.actions, areas);
    });

    it('改接到「做的事一樣」的節點 → 不算變更', async () => {
        const { planImagemapWriteBack } = await import('../../helper/flow_bridge.js');
        const { nodes, edges } = base();
        nodes.push({ id: 'same', type: 'message_text', data: { text: '營業時間' } });
        edges[1].target = 'same';
        const plan = planImagemapWriteBack({ imagemapNodeId: 'im', actions: areas, nodes, edges });
        assert.deepEqual(plan.changes, []);
        assert.deepEqual(plan.actions[1], areas[1]);
    });

    it('imagemapAreasDiffer：區域數或任一格的範圍／動作不同才算改過（鍵順序不算）', async () => {
        const { imagemapAreasDiffer } = await import('../../helper/flow_bridge.js');
        const reordered = areas.map(a => ({ ...a }));
        reordered[0] = { linkUri: 'https://imhoti.tw/studio/', type: 'uri', area: { height: 10, width: 10, y: 0, x: 0 } };
        assert.equal(imagemapAreasDiffer(areas, reordered).changed, false);
        assert.deepEqual(imagemapAreasDiffer(areas, areas.slice(0, 2)), { changed: true, before: 3, after: 2 });
        const edited = areas.map(a => ({ ...a }));
        edited[1] = { ...edited[1], text: '公休日' };
        assert.equal(imagemapAreasDiffer(areas, edited).changed, true);
    });
});
