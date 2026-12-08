/**
 * Flex 編輯器第 2 步（Tim 2026-12-08）：新增、刪除、上下移、複製、加 section、復原／重做。
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
    newComponent, newBubble, childTypesOf, insertionTarget, insertComponent, removeAt, moveAt, duplicateAt,
    missingSections, addSection, createHistory, MAX_BUBBLES, NEW_TYPES, insertableTypes,
} from '../../helper/flex_ops.js';
import { getAt } from '../../helper/flex_path.js';

const texts = (...t) => t.map(x => ({ type: 'text', text: x }));
const bubble = (contents) => ({ type: 'bubble', body: { type: 'box', layout: 'vertical', contents } });

describe('childTypesOf：照 LINE 規格能放什麼', () => {
    it('vertical／horizontal box 不能放 icon；baseline 只能放 text/icon/filler；text 只能放 span', () => {
        assert.ok(!childTypesOf({ type: 'box', layout: 'vertical' }).includes('icon'));
        assert.ok(childTypesOf({ type: 'box', layout: 'horizontal' }).includes('button'));
        assert.deepEqual(childTypesOf({ type: 'box', layout: 'baseline' }), ['text', 'icon', 'filler']);
        assert.deepEqual(childTypesOf({ type: 'text' }), ['span']);
        assert.deepEqual(childTypesOf({ type: 'image' }), []);
        assert.deepEqual(childTypesOf({ type: 'box' }), childTypesOf({ type: 'box', layout: 'vertical' }));
        assert.deepEqual(childTypesOf(null), []);
    });

    it('每種可新增的元件都有預設內容；按鈕有動作和文字', () => {
        for (const t of NEW_TYPES) assert.equal(newComponent(t).type, t);
        assert.equal(newComponent('nope'), null);
        assert.equal(newComponent('button').action.label, '按鈕');
        assert.deepEqual(newComponent('box'), { type: 'box', layout: 'vertical', contents: [] });
        assert.notEqual(newComponent('box').contents, newComponent('box').contents, '每次都是新的物件');
        assert.equal(newBubble().type, 'bubble');
    });
});

describe('insertionTarget／insertComponent', () => {
    it('選到 box → 放進最後面', () => {
        const f = bubble(texts('a', 'b'));
        assert.deepEqual(insertionTarget(f, ['body']).index, 2);
        assert.equal(insertionTarget(f, ['body'], 'icon'), null);
        assert.deepEqual(insertComponent(f, ['body'], 'button'), { path: ['body', 'contents', 2] });
        assert.equal(f.body.contents[2].type, 'button');
    });

    it('選到文字 → 放在它後面（同一層）', () => {
        const f = bubble(texts('a', 'b'));
        assert.deepEqual(insertComponent(f, ['body', 'contents', 0], 'image'), { path: ['body', 'contents', 1] });
        assert.deepEqual(f.body.contents.map(c => c.type), ['text', 'image', 'text']);
    });

    it('選到文字、要放 span → 放進文字裡（text 可以放 span）', () => {
        const f = bubble(texts('a'));
        assert.deepEqual(insertComponent(f, ['body', 'contents', 0], 'span'), { path: ['body', 'contents', 0, 'contents', 0] });
        assert.equal(f.body.contents[0].contents[0].type, 'span');
    });

    it('選到 baseline box 裡的文字要放 button：兩邊都不能放 → 拒絕，JSON 不動', () => {
        const f = bubble([{ type: 'box', layout: 'baseline', contents: texts('a') }]);
        const before = JSON.stringify(f);
        assert.match(insertComponent(f, ['body', 'contents', 0, 'contents', 0], 'button').error, /不能放/);
        assert.equal(JSON.stringify(f), before);
    });

    it('新增選單：文字可放 span（進去）＋父層能放的（後面）；baseline 裡的文字沒有 button', () => {
        const f = bubble([...texts('a'), { type: 'box', layout: 'baseline', contents: texts('b') }]);
        assert.deepEqual(insertableTypes(f, ['body', 'contents', 0]), ['text', 'box', 'image', 'button', 'separator', 'filler', 'span']);
        assert.deepEqual(insertableTypes(f, ['body', 'contents', 1, 'contents', 0]), ['text', 'icon', 'filler', 'span']);
        assert.deepEqual(insertableTypes(f, []), []);
    });

    it('vertical box 裡放 icon → 拒絕；baseline 可以', () => {
        const f = bubble([{ type: 'box', layout: 'baseline', contents: [] }]);
        assert.ok(insertComponent(f, ['body'], 'icon').error);
        assert.deepEqual(insertComponent(f, ['body', 'contents', 0], 'icon'), { path: ['body', 'contents', 0, 'contents', 0] });
    });

    it('選到圖片（在 box 裡）→ 放在它後面；hero 圖片、bubble → 不能新增', () => {
        const f = { type: 'bubble', hero: { type: 'image', url: 'https://x' }, body: { type: 'box', layout: 'vertical', contents: [{ type: 'image', url: 'https://y' }] } };
        assert.deepEqual(insertionTarget(f, ['body', 'contents', 0]).index, 1);
        assert.equal(insertionTarget(f, ['hero']), null);
        assert.equal(insertionTarget(f, []), null);
        assert.match(insertComponent(f, ['hero'], 'text').error, /不能新增/);
        assert.equal(insertionTarget(f, ['nope']), null);
    });

    it('box 沒有 contents 陣列也能放', () => {
        const f = { type: 'bubble', body: { type: 'box', layout: 'vertical' } };
        assert.deepEqual(insertComponent(f, ['body'], 'text'), { path: ['body', 'contents', 0] });
    });
});

describe('removeAt', () => {
    it('刪中間的 → 選前一個；刪第一個 → 選新的第一個；刪光 → 選父層', () => {
        const f = bubble(texts('a', 'b', 'c'));
        assert.deepEqual(removeAt(f, ['body', 'contents', 1]), { path: ['body', 'contents', 0] });
        assert.deepEqual(f.body.contents.map(c => c.text), ['a', 'c']);
        assert.deepEqual(removeAt(f, ['body', 'contents', 0]), { path: ['body', 'contents', 0] });
        assert.deepEqual(removeAt(f, ['body', 'contents', 0]), { path: ['body'] });
        assert.deepEqual(f.body.contents, []);
    });

    it('刪 section：連同它的背景色設定一起刪', () => {
        const f = { type: 'bubble', header: { type: 'box', layout: 'vertical', contents: [] }, body: { type: 'box', layout: 'vertical', contents: [] }, styles: { header: { backgroundColor: '#000000' } } };
        assert.deepEqual(removeAt(f, ['header']), { path: [] });
        assert.equal('header' in f, false);
        assert.equal('styles' in f, false);
        const g = { type: 'bubble', footer: { type: 'box', layout: 'vertical', contents: [] }, styles: { footer: { backgroundColor: '#000000' }, body: { backgroundColor: '#111111' } } };
        removeAt(g, ['footer']);
        assert.deepEqual(g.styles, { body: { backgroundColor: '#111111' } });
        assert.ok(removeAt(g, ['hero']).error);
    });

    it('carousel 至少留一張；不能刪整份；路徑不對回錯誤', () => {
        const f = { type: 'carousel', contents: [bubble([]), bubble([])] };
        assert.deepEqual(removeAt(f, ['contents', 1]), { path: ['contents', 0] });
        assert.match(removeAt(f, ['contents', 0]).error, /至少/);
        assert.ok(removeAt(f, []).error);
        assert.ok(removeAt(f, ['contents', 5]).error);
        assert.ok(removeAt(bubble([]), ['body', 'x']).error);
    });
});

describe('moveAt／duplicateAt', () => {
    it('上下移，到頭了拒絕', () => {
        const f = bubble(texts('a', 'b', 'c'));
        assert.deepEqual(moveAt(f, ['body', 'contents', 0], 1), { path: ['body', 'contents', 1] });
        assert.deepEqual(f.body.contents.map(c => c.text), ['b', 'a', 'c']);
        assert.deepEqual(moveAt(f, ['body', 'contents', 1], -1), { path: ['body', 'contents', 0] });
        assert.deepEqual(f.body.contents.map(c => c.text), ['a', 'b', 'c']);
        assert.match(moveAt(f, ['body', 'contents', 0], -1).error, /最前面/);
        assert.match(moveAt(f, ['body', 'contents', 2], 1).error, /最後面/);
        assert.ok(moveAt(f, ['body'], 1).error);
        assert.ok(moveAt(f, ['body', 'contents', 'x'], 1).error, '路徑最後不是數字 → 不是陣列裡的元件');
    });

    it('複製放在後面，是獨立的一份', () => {
        const f = bubble([{ type: 'box', layout: 'vertical', contents: texts('x') }]);
        assert.deepEqual(duplicateAt(f, ['body', 'contents', 0]), { path: ['body', 'contents', 1] });
        f.body.contents[1].contents[0].text = 'y';
        assert.equal(f.body.contents[0].contents[0].text, 'x');
        assert.ok(duplicateAt(f, ['body']).error);
        assert.ok(duplicateAt(f, ['body', 'contents', 9]).error);
    });

    it('carousel 複製 bubble 最多 12 張', () => {
        const f = { type: 'carousel', contents: Array.from({ length: MAX_BUBBLES - 1 }, () => bubble([])) };
        assert.deepEqual(duplicateAt(f, ['contents', 0]), { path: ['contents', 1] });
        assert.equal(f.contents.length, MAX_BUBBLES);
        assert.match(duplicateAt(f, ['contents', 0]).error, /12/);
    });
});

describe('addSection', () => {
    it('列出缺的 section；hero 是圖片，其他是空 box；JSON key 照顯示順序', () => {
        const f = { type: 'carousel', contents: [{ type: 'bubble', size: 'kilo', footer: { type: 'box', layout: 'vertical', contents: [] } }] };
        assert.deepEqual(missingSections(f.contents[0]), ['header', 'hero', 'body']);
        assert.deepEqual(addSection(f, ['contents', 0], 'hero'), { path: ['contents', 0, 'hero'] });
        assert.equal(getAt(f, ['contents', 0, 'hero']).type, 'image');
        addSection(f, ['contents', 0], 'header');
        assert.equal(getAt(f, ['contents', 0, 'header']).type, 'box');
        assert.deepEqual(Object.keys(f.contents[0]), ['type', 'size', 'header', 'hero', 'footer']);
        assert.match(addSection(f, ['contents', 0], 'header').error, /已經有/);
        assert.ok(addSection(f, ['contents', 0], 'side').error);
        assert.ok(addSection(f, [], 'body').error);
        assert.deepEqual(missingSections({ type: 'box' }), []);
    });
});

describe('createHistory', () => {
    it('復原、重做；新的變更會丟掉重做', () => {
        const h = createHistory();
        h.reset('A');
        assert.equal(h.canUndo(), false);
        h.record('B', null, 0);
        h.record('C', null, 10);
        assert.equal(h.undo(), 'B');
        assert.equal(h.undo(), 'A');
        assert.equal(h.undo(), null);
        assert.equal(h.redo(), 'B');
        h.record('D', null, 20);
        assert.equal(h.canRedo(), false);
        assert.equal(h.redo(), null);
        assert.equal(h.undo(), 'B');
        assert.equal(h.current(), 'B');
    });

    it('同一欄位連續打字合成一步；超過時間或換欄位就分開', () => {
        const h = createHistory({ mergeMs: 1000 });
        h.reset('0');
        h.record('1', 'text@a', 0);
        h.record('12', 'text@a', 500);
        h.record('123', 'text@a', 900);
        h.record('123x', 'text@a', 2000);
        h.record('color', 'color@a', 2100);
        assert.equal(h.undo(), '123x');
        assert.equal(h.undo(), '123');
        assert.equal(h.undo(), '0');
    });

    it('第一步不會被合併掉；沒變不記；超過上限丟最舊的', () => {
        const h = createHistory({ limit: 3 });
        h.reset('A');
        h.record('B', 'g', 0);
        h.record('B', 'g', 10);
        assert.equal(h.undo(), 'A', '第一筆編輯要能復原回原本的');
        h.redo();
        assert.equal(h.record('B', null, 20), false);
        h.record('C', null, 30);
        h.record('D', null, 40);
        assert.equal(h.undo(), 'C');
        assert.equal(h.undo(), 'B');
        assert.equal(h.undo(), null);
    });

    it('復原、重做後再改同一欄位，都是新的一步（不會蓋掉回到的那一步）', () => {
        const h = createHistory();
        h.reset('A');
        h.record('B', 'g', 0);
        assert.equal(h.undo(), 'A');
        h.record('B2', 'g', 10);
        assert.equal(h.undo(), 'A', '原本的內容還在');
        const k = createHistory();
        k.reset('A');
        k.record('B', 'g', 0);
        k.record('C', 'g', 5000);
        k.undo();
        assert.equal(k.redo(), 'C');
        k.record('C2', 'g', 5010);
        assert.equal(k.undo(), 'C');
    });

    it('復原後再改同一欄位，不會蓋掉復原到的那一步', () => {
        const h = createHistory();
        h.reset('A');
        h.record('B', 'g', 0);
        h.record('C', null, 5);
        assert.equal(h.undo(), 'B');
        h.record('B2', 'g', 10);
        assert.equal(h.undo(), 'B');
    });
});

describe('Flex 編輯頁接上結構工具（來源檢查；畫面行為用 Playwright 驗過）', async () => {
    const { readFileSync } = await import('node:fs');
    const read = (p) => readFileSync(new URL(`../../${p}`, import.meta.url), 'utf8');
    const fb = read('js/flex_builder.js');
    const panel = read('js/flex_editor_panel.js');

    it('每次重畫記一步復原；面板連續改同一欄位合成一步', () => {
        assert.match(fb, /editHistory\.record\(JSON\.stringify\(flexJson\), pendingGroup\);/);
        assert.match(fb, /pendingGroup = group \? `\$\{\(selectedPath \|\| \[\]\)\.join\('\.'\)\}@\$\{group\}` : null;/);
        assert.match(panel, /writeProp\(node, prop\.key, r\.value\);\s*commit\(prop\.key\);/);
    });

    it('換一份 Flex 時復原重來（載入、新建、刪除、初始）', () => {
        assert.equal((fb.match(/resetHistory\(\);/g) || []).length, 4);
    });

    it('快捷鍵：打字中不攔；離開這頁後自己拿掉', () => {
        assert.match(fb, /if \(t && \(t\.isContentEditable \|\| \/\^\(INPUT\|TEXTAREA\|SELECT\)\$\/\.test\(t\.tagName\)\)\) return;/);
        assert.match(fb, /if \(!bindMark\.isConnected\) \{ document\.removeEventListener\('keydown', onKey\); return; \}/);
    });

    it('不合規則的操作只提示、不改 JSON', () => {
        assert.match(fb, /if \(result\.error\) \{\s*showNotification\(result\.error, 'warning'\);/);
    });

    it('面板一打開就標出必填、不合法的值', () => {
        assert.match(panel, /const initial = checkProp\(prop, current === undefined \? null : current\);/);
    });
});
