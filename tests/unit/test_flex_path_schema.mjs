/**
 * Flex 編輯器第 1 步（Tim 2026-12-08）：元件用 JSON 路徑對應、右側屬性面板照規格長出來。
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
    pathToString, parsePath, getAt, bubbleOf, childrenOf, listNodes, ancestry, nodeLabel,
} from '../../helper/flex_path.js';
import {
    propsFor, checkProp, writeProp, readProp, buildAction, actionProblem, COMPONENT_PROPS,
} from '../../helper/flex_schema.js';

const bubble = (bodyContents, extra = {}) => ({ type: 'bubble', body: { type: 'box', layout: 'vertical', contents: bodyContents }, ...extra });

describe('flex_path', () => {
    it('路徑字串來回：數字轉回數字，根是空字串', () => {
        assert.equal(pathToString(['contents', 1, 'body', 'contents', 2]), 'contents.1.body.contents.2');
        assert.deepEqual(parsePath('contents.1.body.contents.2'), ['contents', 1, 'body', 'contents', 2]);
        assert.deepEqual(parsePath(''), []);
        assert.equal(pathToString([]), '');
    });

    it('getAt 照路徑取值，走不下去回 undefined', () => {
        const f = bubble([{ type: 'text', text: 'a' }]);
        assert.equal(getAt(f, ['body', 'contents', 0]).text, 'a');
        assert.equal(getAt(f, []), f);
        assert.equal(getAt(f, ['hero', 'contents', 0]), undefined);
        assert.equal(getAt(f, ['body', 'contents', 0, 'text', 'x']), undefined);
        assert.equal(getAt(f, ['body', 'contents', 0, 'text', 0]), undefined, '字串不是元件，不往下取字元');
    });

    it('同類元件之間有空 box 也不會指錯（舊做法的 bug）', () => {
        const f = bubble([
            { type: 'box', layout: 'vertical', contents: [] },
            { type: 'text', text: '第一個' },
            { type: 'box', layout: 'vertical', contents: [{ type: 'text', text: '第二個' }] },
        ]);
        const texts = listNodes(f).filter(n => n.node.type === 'text');
        assert.deepEqual(texts.map(t => pathToString(t.path)), ['body.contents.1', 'body.contents.2.contents.0']);
        assert.equal(getAt(f, texts[1].path).text, '第二個');
    });

    it('顯示順序 header → hero → body → footer（和 JSON key 順序無關）', () => {
        const f = { type: 'bubble', footer: { type: 'box', layout: 'vertical', contents: [] }, body: { type: 'box', layout: 'vertical', contents: [] }, hero: { type: 'image', url: 'https://x' }, header: { type: 'box', layout: 'vertical', contents: [] } };
        assert.deepEqual(childrenOf(f).map(c => c.section), ['header', 'hero', 'body', 'footer']);
    });

    it('carousel：子節點是每張 bubble；bubbleOf 找出是第幾張', () => {
        const f = { type: 'carousel', contents: [bubble([]), bubble([{ type: 'text', text: 'x' }])] };
        assert.deepEqual(childrenOf(f).map(c => c.path), [['contents', 0], ['contents', 1]]);
        assert.deepEqual(bubbleOf(f, ['contents', 1, 'body', 'contents', 0]), { index: 1, path: ['contents', 1] });
        assert.deepEqual(bubbleOf(f, []), { index: -1, path: null });
        assert.deepEqual(bubbleOf(f, ['contents', 'x']), { index: -1, path: null });
        assert.deepEqual(bubbleOf(bubble([]), ['body']), { index: 0, path: [] });
    });

    it('text 裡的 span 也是子節點；listNodes 帶深度', () => {
        const f = bubble([{ type: 'text', text: '', contents: [{ type: 'span', text: 'a' }, { type: 'span', text: 'b' }] }]);
        const nodes = listNodes(f);
        assert.deepEqual(nodes.map(n => n.node.type), ['bubble', 'box', 'text', 'span', 'span']);
        assert.deepEqual(nodes.map(n => n.depth), [0, 1, 2, 3, 3]);
        assert.equal(nodes[1].section, 'body');
    });

    it('ancestry：麵包屑每一層都是元件（略過 contents 這種中間 key）', () => {
        const f = { type: 'carousel', contents: [bubble([{ type: 'box', layout: 'horizontal', contents: [{ type: 'text', text: 'x' }] }])] };
        const crumbs = ancestry(f, ['contents', 0, 'body', 'contents', 0, 'contents', 0]);
        assert.deepEqual(crumbs.map(c => c.node.type), ['carousel', 'bubble', 'box', 'box', 'text']);
        assert.deepEqual(crumbs[4].path, ['contents', 0, 'body', 'contents', 0, 'contents', 0]);
    });

    it('nodeLabel：看得出是哪一個', () => {
        assert.equal(nodeLabel(bubble([]), ['contents', 2]), 'Bubble 3');
        assert.equal(nodeLabel(bubble([]), []), 'Bubble');
        assert.equal(nodeLabel({ type: 'box', layout: 'vertical' }, ['body']), 'body box（vertical）');
        assert.equal(nodeLabel({ type: 'text', text: '一二三四五六七八九十十一十二十三' }, ['contents', 0]), 'text「一二三四五六七八九十十一…」');
        assert.equal(nodeLabel({ type: 'button', action: { label: '預約' } }, []), 'button「預約」');
        assert.equal(nodeLabel({ type: 'text', text: '一二三四五六七八九十甲乙' }, []), 'text「一二三四五六七八九十甲乙」', '剛好 12 字不截');
        assert.equal(nodeLabel({ type: 'text', text: '一二三四五六七八九十甲乙丙' }, []), 'text「一二三四五六七八九十甲乙…」');
    });
});

describe('flex_schema', () => {
    it('每種元件都有屬性；box 的 layout、text 的文字、image 的網址必填', () => {
        for (const t of ['bubble', 'box', 'text', 'span', 'image', 'button', 'icon', 'separator', 'filler', 'spacer', 'video']) {
            assert.ok(propsFor(t).length > 0, t);
        }
        assert.deepEqual(propsFor('nope'), []);
        const req = (t) => propsFor(t).filter(x => x.required).map(x => x.key);
        assert.deepEqual(req('box'), ['layout']);
        assert.deepEqual(req('text'), ['text']);
        assert.deepEqual(req('image'), ['url']);
    });

    it('按鈕顏色是 button.color（不是 action.color）', () => {
        assert.ok(propsFor('button').some(x => x.key === 'color'));
    });

    it('checkProp：空值＝用預設（刪掉），必填不行', () => {
        const color = COMPONENT_PROPS.text.find(x => x.key === 'color');
        assert.deepEqual(checkProp(color, ''), { ok: true, value: undefined });
        assert.deepEqual(checkProp(color, '  '), { ok: true, value: undefined });
        const text = COMPONENT_PROPS.text.find(x => x.key === 'text');
        assert.equal(checkProp(text, '').ok, false);
        assert.deepEqual(checkProp(text, ' 保留空白 '), { ok: true, value: ' 保留空白 ' });
    });

    it('checkProp：enum / 尺寸 / 顏色 / 整數 / 布林 / 網址 / 比例', () => {
        const get = (t, k) => COMPONENT_PROPS[t].find(x => x.key === k);
        assert.equal(checkProp(get('text', 'weight'), 'bold').ok, true);
        assert.equal(checkProp(get('text', 'weight'), 'heavy').ok, false);
        assert.equal(checkProp(get('text', 'size'), 'xl').ok, true);
        assert.deepEqual(checkProp(get('text', 'size'), ' 18px '), { ok: true, value: '18px' });
        assert.equal(checkProp(get('text', 'size'), '18').ok, false);
        assert.equal(checkProp(get('text', 'size'), '50%').ok, false, 'text size 不吃 %');
        assert.equal(checkProp(get('box', 'paddingAll'), '5%').ok, true);
        assert.equal(checkProp(get('box', 'width'), '120px').ok, true);
        assert.equal(checkProp(get('box', 'width'), 'md').ok, false);
        assert.equal(checkProp(get('box', 'backgroundColor'), '#FF000080').ok, true);
        assert.equal(checkProp(get('box', 'backgroundColor'), '#F00').ok, false);
        assert.equal(checkProp(get('box', 'backgroundColor'), 'red').ok, false);
        assert.deepEqual(checkProp(get('text', 'maxLines'), '3'), { ok: true, value: 3 });
        assert.equal(checkProp(get('text', 'maxLines'), '-1').ok, false);
        assert.equal(checkProp(get('text', 'maxLines'), '1.5').ok, false);
        assert.deepEqual(checkProp(get('text', 'maxLines'), '0'), { ok: true, value: 0 });
        assert.deepEqual(checkProp(get('text', 'wrap'), true), { ok: true, value: true });
        assert.deepEqual(checkProp(get('text', 'wrap'), 'false'), { ok: true, value: false });
        assert.equal(checkProp(get('text', 'wrap'), 'yes').ok, false);
        assert.equal(checkProp(get('image', 'url'), 'https://a.tw/x.png').ok, true);
        assert.equal(checkProp(get('image', 'url'), 'http://a.tw/x.png').ok, false);
        assert.equal(checkProp(get('image', 'aspectRatio'), '20:13').ok, true);
        assert.equal(checkProp(get('image', 'aspectRatio'), '20x13').ok, false);
        assert.equal(checkProp(get('image', 'aspectRatio'), '0:13').ok, false);
    });

    it('writeProp：寫入、刪除、巢狀 styles 刪空就清掉', () => {
        const b = bubble([]);
        writeProp(b, 'styles.body.backgroundColor', '#FFFFFF');
        assert.deepEqual(b.styles, { body: { backgroundColor: '#FFFFFF' } });
        assert.equal(readProp(b, 'styles.body.backgroundColor'), '#FFFFFF');
        writeProp(b, 'styles.hero.backgroundColor', '#000000');
        writeProp(b, 'styles.body.backgroundColor', undefined);
        assert.deepEqual(b.styles, { hero: { backgroundColor: '#000000' } });
        writeProp(b, 'styles.hero.backgroundColor', undefined);
        assert.equal('styles' in b, false);
        const t = { type: 'text', text: 'a', color: '#111111' };
        writeProp(t, 'color', undefined);
        assert.deepEqual(t, { type: 'text', text: 'a' });
        writeProp(t, 'styles.x.y', undefined);
        assert.deepEqual(t, { type: 'text', text: 'a' });
        writeProp(t, 'styles.x.text', undefined);
        assert.deepEqual(t, { type: 'text', text: 'a' }, '中間層不存在時不能刪到別的屬性');
        assert.equal(readProp(t, 'styles.x.y'), undefined);
    });

    it('buildAction：message／postback 沒填值時用 label（和舊編輯器一樣）', () => {
        assert.deepEqual(buildAction('uri', { label: '官網', value: 'https://a.tw' }), { type: 'uri', label: '官網', uri: 'https://a.tw' });
        assert.deepEqual(buildAction('message', { label: '價目', value: '' }), { type: 'message', label: '價目', text: '價目' });
        assert.deepEqual(buildAction('postback', { label: 'x', value: 'a=1' }), { type: 'postback', label: 'x', data: 'a=1' });
        assert.equal(buildAction('none'), null);
    });

    it('actionProblem：按鈕一定要有動作和文字；網址、文字、資料要合法', () => {
        assert.match(actionProblem('button', null), /一定要有/);
        assert.equal(actionProblem('text', null), null);
        assert.match(actionProblem('button', { type: 'uri', label: ' ', uri: 'https://a.tw' }), /文字不能空白/);
        assert.equal(actionProblem('button', { type: 'uri', label: '官網', uri: 'https://a.tw' }), null);
        assert.equal(actionProblem('text', { type: 'uri', label: '', uri: 'tel:0912' }), null);
        assert.match(actionProblem('text', { type: 'uri', label: '', uri: 'javascript:alert(1)' }), /網址/);
        assert.match(actionProblem('text', { type: 'message', label: '', text: '' }), /不能空白/);
        assert.match(actionProblem('text', { type: 'message', label: '', text: 'x'.repeat(301) }), /300/);
        assert.equal(actionProblem('text', { type: 'message', label: '', text: 'x'.repeat(300) }), null);
        assert.match(actionProblem('text', { type: 'postback', label: '', data: '' }), /不能空白/);
        assert.match(actionProblem('text', { type: 'postback', label: '', data: 'x'.repeat(301) }), /300/);
    });
});

describe('Flex 編輯頁接上（來源檢查；畫面行為用 Playwright 驗過）', async () => {
    const { readFileSync } = await import('node:fs');
    const read = (p) => readFileSync(new URL(`../../${p}`, import.meta.url), 'utf8');
    const fb = read('js/flex_builder.js');
    const page = read('pages/flex_builder.html');
    const render = read('js/flex_editor_render.js');

    it('不再用「第幾個同類元件」找 JSON（舊做法會改錯）', () => {
        assert.doesNotMatch(fb, /sameTypeNodes|currentEditingNodeIndex|collected\[/);
        assert.match(render, /el\.dataset\.flexPath = pathToString\(path\);/);
        assert.match(fb, /selectPath\(parsePath\(hit\.dataset\.flexPath\)\)/);
    });

    it('舊的編輯視窗拿掉，右側屬性面板接上', () => {
        assert.doesNotMatch(page, /id="editModal"/);
        assert.match(page, /id="fe-preview"/);
        assert.match(page, /id="fe-panel"/);
        assert.match(fb, /renderPropertyPanel\(panel, \{/);
    });

    it('換一份 Flex 或結構變了，面板重畫（不會改到舊那份）', () => {
        assert.match(fb, /if \(panelRoot !== flexJson \|\| \(selectedPath && getAt\(flexJson, selectedPath\) !== panelNode\)\)/);
    });

    it('再次進頁面要重綁事件（舊的 window 旗標讓第二次進來按鈕沒反應）', () => {
        assert.doesNotMatch(fb, /window\._flexEventListenersSetup/);
        assert.match(fb, /bindMark\.dataset\.bound = '1';/);
    });

    it('目前是哪一張 bubble 看選到的元件，不看 swiper', () => {
        assert.doesNotMatch(fb, /mainSwiper\.activeIndex/);
        assert.equal((fb.match(/const activeIndex = activeBubbleIndex\(\);/g) || []).length, 2);
    });

    it('編輯器 CSS 掛在 index.html（頁面 head 裡的 style 會被消毒掉）', () => {
        assert.match(read('index.html'), /<link rel="stylesheet" href="css\/flex_editor\.css">/);
    });
});
