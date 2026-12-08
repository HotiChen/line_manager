/**
 * Flow Designer：在 Rich Menu 圖上畫新框，每個框接一個新節點（Tim 2026-12-08，做法 A：畫框時就選類型）
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
    MAX_RICHMENU_AREAS,
    MIN_AREA_SIZE,
    NEW_AREA_TARGETS,
    NEW_BLANK,
    buttonKeywordName,
    toMenuRect,
    newAreaProblem,
    newAreaTargetProblem,
    validateNewAreas,
} from '../../helper/richmenu_area_draw.js';
import { planRichMenuWriteBack, richMenuButtonsDiffer } from '../../helper/flow_bridge.js';

const SIZE = { width: 2500, height: 1686 };
const old = [{ bounds: { x: 0, y: 0, width: 1250, height: 843 }, action: { type: 'postback', data: 'a' } }];

describe('toMenuRect：畫面上的拖拉 → 選單座標', () => {
    it('依縮放換算、取整數、起點終點反過來也一樣', () => {
        const r = toMenuRect({ x: 200, y: 100 }, { x: 100, y: 50 }, 0.2, SIZE);
        assert.deepEqual(r, { x: 500, y: 250, width: 500, height: 250 });
    });
    it('拖出圖片外 → 夾在圖片範圍內', () => {
        const r = toMenuRect({ x: -10, y: -10 }, { x: 9999, y: 9999 }, 0.2, SIZE);
        assert.deepEqual(r, { x: 0, y: 0, width: 2500, height: 1686 });
    });
    it('縮放不是正數 → null', () => {
        assert.equal(toMenuRect({ x: 0, y: 0 }, { x: 1, y: 1 }, 0, SIZE), null);
    });
});

describe('newAreaProblem：一個新框能不能放', () => {
    it('放在空的地方 → 沒問題', () => {
        assert.equal(newAreaProblem({ x: 1250, y: 0, width: 1250, height: 843 }, [old[0].bounds], SIZE), null);
    });
    it('只是邊貼邊 → 不算重疊', () => {
        assert.equal(newAreaProblem({ x: 1250, y: 843, width: 100, height: 100 }, [old[0].bounds], SIZE), null);
    });
    it('和舊框重疊 → 擋', () => {
        assert.match(newAreaProblem({ x: 1249, y: 0, width: 100, height: 100 }, [old[0].bounds], SIZE), /重疊/);
    });
    it('太小 → 擋', () => {
        assert.match(newAreaProblem({ x: 1300, y: 0, width: MIN_AREA_SIZE - 1, height: 200 }, [], SIZE), /太小/);
        assert.equal(newAreaProblem({ x: 1300, y: 0, width: MIN_AREA_SIZE, height: MIN_AREA_SIZE }, [], SIZE), null);
    });
    it('超出圖片 → 擋', () => {
        assert.match(newAreaProblem({ x: 2400, y: 0, width: 101, height: 100 }, [], SIZE), /超出/);
        assert.match(newAreaProblem({ x: 0, y: 1600, width: 100, height: 87 }, [], SIZE), /超出/);
    });
});

describe('newAreaTargetProblem：新框接的東西', () => {
    it('只能接關鍵字、Flex、網址、另一個選單', () => {
        assert.deepEqual(NEW_AREA_TARGETS.map(t => t.type), ['message_text', 'message_imagemap', 'message_flex', 'keyword', 'url', 'richmenu']);
        assert.match(newAreaTargetProblem({ type: 'message_image', value: 'hi' }), /不能/);
    });
    it('關鍵字要填；網址要 https', () => {
        assert.match(newAreaTargetProblem({ type: 'keyword', value: '  ' }), /關鍵字/);
        assert.equal(newAreaTargetProblem({ type: 'keyword', value: '價目表' }), null);
        assert.match(newAreaTargetProblem({ type: 'url', value: 'http://a.tw' }), /https/);
        assert.equal(newAreaTargetProblem({ type: 'url', value: 'https://a.tw' }), null);
    });
    it('Flex、選單要選一個', () => {
        assert.match(newAreaTargetProblem({ type: 'message_flex', value: '' }), /選/);
        assert.equal(newAreaTargetProblem({ type: 'richmenu', value: 'richmenu-x' }), null);
    });
});

describe('新的 Flex／選單：先建空白節點，再到編輯器做', () => {
    it('Flex、選單可以選「新建」', () => {
        assert.equal(newAreaTargetProblem({ type: 'message_flex', value: NEW_BLANK }), null);
        assert.equal(newAreaTargetProblem({ type: 'richmenu', value: NEW_BLANK }), null);
    });
    it('關鍵字、網址不吃「新建」這個值（它們直接打字）', () => {
        assert.match(newAreaTargetProblem({ type: 'url', value: NEW_BLANK }), /https/);
    });
    it('只有 Flex、選單有「新建」選項', () => {
        assert.deepEqual(NEW_AREA_TARGETS.filter(t => t.canCreate).map(t => t.type), ['message_imagemap', 'message_flex', 'richmenu']);
    });
    it('空白的新節點寫回時會被擋（要先在編輯器做好、選好）', async () => {
        const nodes = [{ id: 'rm', type: 'richmenu', data: {} }, { id: 'f', type: 'message_flex', data: {} }];
        const fresh = { id: 'button_1', isNew: true, bounds: { x: 1250, y: 0, width: 100, height: 100 }, action: null };
        const plan = planRichMenuWriteBack({ menuNodeId: 'rm', buttons: [...old, fresh], nodes, edges: [{ source: 'rm', sourceHandle: 'button_1', target: 'f' }] });
        assert.match(plan.errors[0].message, /還沒選擇 Flex/);
    });
    it('Flow Designer：選「新建」時不載入現有的，建好後打開該節點的屬性（有「到編輯器新建」）', () => {
        const src = readFileSync(new URL('../../js/flow_designer.js', import.meta.url), 'utf8');
        assert.match(src, /if \(value !== NEW_BLANK\) await this\.selectFlex\(target\.id, value\);/);
        assert.match(src, /if \(value !== NEW_BLANK\) await this\.selectRichmenu\(target\.id, value\);/);
        assert.match(src, /if \(firstBlank\) this\.selectNode\(firstBlank\);/);
    });
    it('畫框視窗選「＋ 新建」→ 當場開編輯器，存好就自動選它（沒存就留著「新建」，建空白節點）', () => {
        const src = readFileSync(new URL('../../js/flow_designer.js', import.meta.url), 'utf8');
        assert.match(src, /if \(valueEl\.value === NEW_BLANK\) \{\s*const pick = await this\.openBuilder\(NEW_AREA_BUILDER\[spec\.type\], \{ nodeId: null \}\);\s*if \(pick\) area\.target\.value = pick;\s*renderList\(\);/);
    });
});

describe('新框接文字／Imagemap：中間自動夾一個「只限按鈕」的關鍵字', () => {
    it('文字、Imagemap 標成 viaKeyword；Flex、網址、選單不用', () => {
        assert.deepEqual(NEW_AREA_TARGETS.filter(t => t.viaKeyword).map(t => t.type), ['message_text', 'message_imagemap']);
    });
    it('文字要填、最多 5000 字', () => {
        assert.match(newAreaTargetProblem({ type: 'message_text', value: ' ' }), /文字/);
        assert.match(newAreaTargetProblem({ type: 'message_text', value: 'x'.repeat(5001) }), /5000/);
        assert.equal(newAreaTargetProblem({ type: 'message_text', value: 'x'.repeat(5000) }), null);
    });
    it('Imagemap 要選一張或新建', () => {
        assert.match(newAreaTargetProblem({ type: 'message_imagemap', value: '' }), /選/);
        assert.equal(newAreaTargetProblem({ type: 'message_imagemap', value: NEW_BLANK }), null);
    });
    it('關鍵字名稱：「按鈕-」開頭、不和現有的重複、放得進按鈕（編碼後 ≤ 64）', () => {
        let n = 0;
        const rand = () => ['aaaaaa', 'aaaaaa', 'bbbbbb'][n++];
        assert.equal(buttonKeywordName(['按鈕-aaaaaa'], rand), '按鈕-bbbbbb');
        const name = buttonKeywordName([]);
        assert.match(name, /^按鈕-[0-9a-z]{6}$/);
        assert.ok(encodeURIComponent(name).length <= 64);
    });
});

describe('validateNewAreas：整批', () => {
    const area = (x, target = { type: 'keyword', value: 'k' }) => ({ bounds: { x, y: 900, width: 200, height: 200 }, target });
    it('全部沒問題 → 空陣列', () => {
        assert.deepEqual(validateNewAreas([area(0), area(300)], old, SIZE), []);
    });
    it('新框之間互相重疊也擋', () => {
        const errs = validateNewAreas([area(0), area(100)], old, SIZE);
        assert.equal(errs.length, 1);
        assert.equal(errs[0].index, 1);
        assert.match(errs[0].message, /重疊/);
    });
    it('舊框＋新框超過 20 個 → 擋', () => {
        const many = Array.from({ length: MAX_RICHMENU_AREAS }, (_, i) => area(i * 120));
        const errs = validateNewAreas(many.map((a, i) => ({ ...a, bounds: { x: (i % 10) * 250, y: 900 + Math.floor(i / 10) * 300, width: 200, height: 200 } })), old, SIZE);
        assert.ok(errs.some(e => e.index === -1 && /20/.test(e.message)));
    });
    it('沒選好接什麼 → 擋，並指出第幾個', () => {
        const errs = validateNewAreas([area(0, { type: 'url', value: '' })], old, SIZE);
        assert.equal(errs[0].index, 0);
        assert.match(errs[0].message, /新框 1/);
    });
});

describe('寫回：新框', () => {
    const nodes = [
        { id: 'rm', type: 'richmenu', data: { richmenuId: 'richmenu-main' } },
        { id: 'kw', type: 'keyword', data: { keyword: '價目表' } },
        { id: 'txt', type: 'message_text', data: { text: 'hi' } },
    ];
    const fresh = { id: 'button_1', isNew: true, bounds: { x: 1250, y: 0, width: 1250, height: 843 }, action: null };

    it('新框接關鍵字 → 寫回時多一格，原本的格不動', () => {
        const plan = planRichMenuWriteBack({ menuNodeId: 'rm', buttons: [...old, fresh], nodes, edges: [{ source: 'rm', sourceHandle: 'button_1', target: 'kw' }] });
        assert.deepEqual(plan.errors, []);
        assert.equal(plan.areas.length, 2);
        assert.deepEqual(plan.areas[0].action, old[0].action);
        assert.equal(plan.areas[1].action.data, `lm:reply?key=${encodeURIComponent('價目表')}`);
        assert.deepEqual(plan.changes, [{ index: 1, before: null, after: plan.areas[1].action }]);
    });
    it('新框沒接線 → 擋（LINE 不收沒有動作的格）', () => {
        const plan = planRichMenuWriteBack({ menuNodeId: 'rm', buttons: [...old, fresh], nodes, edges: [] });
        assert.equal(plan.errors.length, 1);
        assert.match(plan.errors[0].message, /新框/);
    });
    it('新框接到不能當按鈕的節點 → 擋', () => {
        const plan = planRichMenuWriteBack({ menuNodeId: 'rm', buttons: [...old, fresh], nodes, edges: [{ source: 'rm', sourceHandle: 'button_1', target: 'txt' }] });
        assert.equal(plan.errors.length, 1);
        assert.equal(plan.changes.length, 0);
    });
    it('檢查「LINE 上有沒有被改過」時，不把還沒寫回的新框算進去', () => {
        const areas = old.map(b => ({ bounds: b.bounds, action: b.action }));
        assert.equal(richMenuButtonsDiffer([...old, fresh], areas).changed, false);
        assert.equal(richMenuButtonsDiffer(old, [...areas, areas[0]]).changed, true);
    });
});

describe('Flow Designer 接上畫框視窗', () => {
    const src = readFileSync(new URL('../../js/flow_designer.js', import.meta.url), 'utf8');
    it('右鍵點在 Rich Menu 節點上有「畫新框框」，屬性面板也有按鈕', () => {
        assert.match(src, /showContextMenu\(e\.clientX, e\.clientY, nodeEl \? nodeEl\.id : null\)/);
        assert.match(src, /'畫新框框（接新節點）'/);
        assert.match(src, /data-fd-click="drawRichmenuAreas"/);
        assert.match(src, /'drawRichmenuAreas'/);
    });
    it('新框從自己的紅點接到新節點（button_N），標成 isNew', () => {
        assert.match(src, /isNew: true/);
        assert.match(src, /this\.createEdge\(node\.id, `button_\$\{index\}`, target\.id, 'input'\)/);
    });
});

describe('Flow Designer：新框接文字／Imagemap', () => {
    const src = readFileSync(new URL('../../js/flow_designer.js', import.meta.url), 'utf8');
    const body = src.slice(src.indexOf('    async _addRichmenuAreas('), src.indexOf('    /**', src.indexOf('    async _addRichmenuAreas(')));
    it('建「只限按鈕」的關鍵字節點，新框接關鍵字、關鍵字接訊息', () => {
        assert.match(body, /if \(spec\.viaKeyword\) \{/);
        assert.match(body, /const name = buttonKeywordName\(takenKeywords\);/);
        assert.match(body, /kw\.data\.buttonOnly = true;/);
        assert.match(body, /this\.createEdge\(kw\.id, 'output', msg\.id, 'input'\);/);
        assert.match(body, /this\.createEdge\(node\.id, `button_\$\{index\}`, kw\.id, 'input'\);/);
    });
    it('文字用多行輸入框；預設類型是文字訊息', () => {
        assert.match(src, /spec\.input === 'textarea' \? 'textarea' : 'input'/);
        assert.match(src, /drawn\.push\(\{ bounds: r, target: \{ type: 'message_text', value: '' \} \}\);/);
    });
});
