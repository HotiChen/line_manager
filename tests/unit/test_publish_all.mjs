/**
 * Flow Designer「全部發佈到 LINE」（Tim 2026-12-08）：一個按鈕照順序做完
 * 關鍵字 → Imagemap → Rich Menu → 存 Flow。這裡測「要發哪些、哪些會擋」的計畫。
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { planPublishAll, PUBLISH_ORDER } from '../../helper/publish_all.js';

const menuNode = (buttons, extra = {}) => ({ id: 'rm', type: 'richmenu', data: { richmenuId: 'richmenu-main', name: '主選單', buttons, ...extra } });
const oldBtn = { bounds: { x: 0, y: 0, width: 100, height: 100 }, action: { type: 'postback', data: 'a' } };
const newBtn = { id: 'button_1', isNew: true, bounds: { x: 100, y: 0, width: 100, height: 100 }, action: null };

describe('planPublishAll', () => {
    it('順序固定：先內容（關鍵字、Imagemap），再選單，最後存 Flow', () => {
        assert.deepEqual(PUBLISH_ORDER, ['keywords', 'imagemaps', 'richmenus', 'flow']);
    });

    it('新框接「只限按鈕」關鍵字＋文字：關鍵字和選單都在計畫裡，沒有擋', () => {
        const nodes = [
            menuNode([oldBtn, newBtn]),
            { id: 'kw', type: 'keyword', data: { keyword: '按鈕-ab12cd', buttonOnly: true } },
            { id: 't', type: 'message_text', data: { text: '價目表' } },
        ];
        const edges = [{ source: 'rm', sourceHandle: 'button_1', target: 'kw' }, { source: 'kw', sourceHandle: 'output', target: 't' }];
        const plan = planPublishAll({ nodes, edges, aliases: [], publishedKeywords: [] });
        assert.deepEqual(plan.blockers, []);
        assert.deepEqual(plan.rules.map(r => r.keyword), ['按鈕-ab12cd']);
        assert.equal(plan.menus.length, 1);
        assert.equal(plan.menus[0].nodeId, 'rm');
        assert.equal(plan.menus[0].plan.changes.length, 1);
        assert.equal(plan.empty, false);
    });

    it('選單按鈕要回的關鍵字：這次沒發（沒接回覆）、後台也沒有 → 擋', () => {
        const nodes = [menuNode([oldBtn, newBtn]), { id: 'kw', type: 'keyword', data: { keyword: '按鈕-zz' } }];
        const edges = [{ source: 'rm', sourceHandle: 'button_1', target: 'kw' }];
        const plan = planPublishAll({ nodes, edges, aliases: [], publishedKeywords: [] });
        assert.equal(plan.blockers.length, 1);
        assert.match(plan.blockers[0], /按鈕-zz/);
    });

    it('關鍵字後台已經有（之前發佈過）→ 不擋；比對不分大小寫、認逗號別名', () => {
        const nodes = [menuNode([oldBtn, newBtn]), { id: 'kw', type: 'keyword', data: { keyword: 'Hours' } }];
        const edges = [{ source: 'rm', sourceHandle: 'button_1', target: 'kw' }];
        const plan = planPublishAll({ nodes, edges, aliases: [], publishedKeywords: [{ keyword: '營業時間,HOURS' }] });
        assert.deepEqual(plan.blockers, []);
    });

    it('選單的錯（新框沒接線）→ 擋，訊息帶選單名稱', () => {
        const plan = planPublishAll({ nodes: [menuNode([oldBtn, newBtn])], edges: [], aliases: [], publishedKeywords: [] });
        assert.equal(plan.blockers.length, 1);
        assert.match(plan.blockers[0], /主選單/);
    });

    it('選單沒改 → 不在計畫裡；什麼都沒有 → empty', () => {
        const plan = planPublishAll({ nodes: [menuNode([oldBtn])], edges: [], aliases: [], publishedKeywords: [] });
        assert.deepEqual(plan.menus, []);
        assert.equal(plan.empty, true);
    });

    it('還沒載入按鈕的選單節點（沒有 richmenuId）略過', () => {
        const plan = planPublishAll({ nodes: [{ id: 'x', type: 'richmenu', data: { buttons: [oldBtn, newBtn] } }], edges: [], aliases: [], publishedKeywords: [] });
        assert.deepEqual(plan.menus, []);
        assert.deepEqual(plan.blockers, []);
    });

    it('Imagemap 區域改接 → 在計畫裡', () => {
        const nodes = [
            { id: 'im', type: 'message_imagemap', data: { baseUrl: 'https://x/im', actions: [{ type: 'uri', linkUri: 'https://a.tw', area: { x: 0, y: 0, width: 10, height: 10 } }] } },
            { id: 'u', type: 'url', data: { url: 'https://b.tw' } },
        ];
        const edges = [{ source: 'im', sourceHandle: 'action_0', target: 'u' }];
        const plan = planPublishAll({ nodes, edges, aliases: [], publishedKeywords: [] });
        assert.equal(plan.imagemaps.length, 1);
        assert.equal(plan.imagemaps[0].nodeId, 'im');
        assert.equal(plan.empty, false);
    });
});

describe('Flow Designer 接上', () => {
    const fd = readFileSync(new URL('../../js/flow_designer.js', import.meta.url), 'utf8');
    const page = readFileSync(new URL('../../pages/flow_designer_full.html', import.meta.url), 'utf8');
    it('工具列有「全部發佈到 LINE」', () => {
        assert.match(page, /onclick="flowDesigner\.publishAll\(\)"[^>]*>\s*<i class="bi bi-cloud-upload"><\/i> 全部發佈到 LINE/);
    });
    it('執行時照順序、失敗就停（後面的標成沒做）', () => {
        const body = fd.slice(fd.indexOf('    async publishAll() {'), fd.indexOf('    async _runPublishSteps('));
        assert.match(body, /planPublishAll\(/);
        const run = fd.slice(fd.indexOf('    async _runPublishSteps('), fd.indexOf('    }\n', fd.indexOf('    async _runPublishSteps(')) + 6);
        assert.match(run, /if \(!ok\) \{\s*failed = true;/);
        assert.match(run, /if \(failed\) \{ mark\(step, '⏸', '沒做（前面失敗）'\); continue; \}/);
    });
    it('選單、Imagemap 在別處改過 → 擋（先重設）', () => {
        const body = fd.slice(fd.indexOf('    async publishAll() {'), fd.indexOf('    async _runPublishSteps('));
        assert.match(body, /richMenuButtonsDiffer\(/);
        assert.match(body, /imagemapAreasDiffer\(/);
    });
    it('存 Flow 回報成功與否', () => {
        assert.match(fd, /async saveFlow\(\) \{\s*if \(this\.isSaving\) return false;/);
    });
});
