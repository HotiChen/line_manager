/**
 * Flex 編輯器第 3 步（Tim 2026-12-08）：存檔、同步前檢查會被 LINE 退回的地方。
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { flexProblems, SIZE_WARN_BYTES } from '../../helper/flex_validate.js';
import { systemTemplates } from '../../js/shared/flex_templates.js';
import { buildFlexMessage } from '../../worker_src/bridge/content.js';

const bubble = (contents, extra = {}) => ({ type: 'bubble', body: { type: 'box', layout: 'vertical', contents }, ...extra });
const msgs = (r) => r.errors.map(e => `${e.path.join('.')}|${e.message}`);

describe('flexProblems', () => {
    it('正常的沒有問題：內建樣板、Bridge 產生的通知卡', () => {
        for (const [name, t] of Object.entries(systemTemplates)) {
            const r = flexProblems(t.type === 'flex' ? t.contents : t);
            assert.deepEqual(r.errors, [], name);
        }
        const m = buildFlexMessage({ title: '通知', body: '第一行\n第二行', action: { label: '查看', url: 'https://imhoti.tw/x' } });
        assert.deepEqual(flexProblems(m.contents), { errors: [], warnings: [] });
    });

    it('最外層不是 bubble／carousel；空 carousel；超過 12 張；carousel 裡放了不是 bubble 的', () => {
        assert.match(msgs(flexProblems({}))[0], /最外層/);
        assert.match(msgs(flexProblems(null))[0], /最外層/);
        assert.match(msgs(flexProblems({ type: 'carousel', contents: [] }))[0], /至少/);
        const many = { type: 'carousel', contents: Array.from({ length: 13 }, () => bubble([{ type: 'text', text: 'a' }])) };
        assert.ok(msgs(flexProblems(many)).some(m => /最多 12/.test(m)));
        const twelve = { type: 'carousel', contents: Array.from({ length: 12 }, () => bubble([{ type: 'text', text: 'a' }])) };
        assert.deepEqual(flexProblems(twelve).errors, []);
        const mixed = { type: 'carousel', contents: [bubble([]), { type: 'box', layout: 'vertical', contents: [] }] };
        assert.ok(msgs(flexProblems(mixed)).includes('contents.1|carousel 裡只能放 bubble'));
    });

    it('必填沒填、值不合法：帶路徑，點了能選到', () => {
        const f = bubble([{ type: 'text', text: '' }, { type: 'image', url: 'http://a.tw/x.png' }, { type: 'text', text: 'ok', color: 'red' }]);
        const m = msgs(flexProblems(f));
        assert.ok(m.includes('body.contents.0|文字：必填'));
        assert.ok(m.some(x => x.startsWith('body.contents.1|圖片網址：')));
        assert.ok(m.some(x => x.startsWith('body.contents.2|文字顏色：')));
        assert.equal(flexProblems(f).errors[0].label, 'text「」');
    });

    it('必填的屬性整個沒寫也算錯（圖片沒有 url、box 沒有 layout）', () => {
        const f = bubble([{ type: 'image' }, { type: 'box', contents: [] }]);
        const m = msgs(flexProblems(f));
        assert.ok(m.some(x => x.startsWith('body.contents.0|圖片網址：必填')), m.join('\n'));
        assert.ok(m.some(x => x.startsWith('body.contents.1|排列 layout：必填')), m.join('\n'));
    });

    it('大小提醒門檻是 30 KB', () => {
        assert.equal(SIZE_WARN_BYTES, 30 * 1024);
    });

    it('有 span 的文字可以不填 text', () => {
        const f = bubble([{ type: 'text', contents: [{ type: 'span', text: 'a' }] }]);
        assert.deepEqual(flexProblems(f).errors, []);
        const g = bubble([{ type: 'text', contents: [{ type: 'span', text: '' }] }]);
        assert.ok(msgs(flexProblems(g)).includes('body.contents.0.contents.0|文字：必填'));
    });

    it('按鈕沒動作、動作不合法', () => {
        const f = bubble([{ type: 'button' }, { type: 'text', text: 'x', action: { type: 'uri', label: '', uri: 'javascript:1' } }]);
        const m = msgs(flexProblems(f));
        assert.ok(m.some(x => x.startsWith('body.contents.0|按鈕一定要有')));
        assert.ok(m.some(x => x.startsWith('body.contents.1|網址')));
    });

    it('子元件放錯地方：vertical box 裡的 icon、text 裡的 button', () => {
        const f = bubble([
            { type: 'icon', url: 'https://a.tw/i.png' },
            { type: 'text', text: '', contents: [{ type: 'button', action: { type: 'message', label: 'a', text: 'a' } }] },
        ]);
        const m = msgs(flexProblems(f));
        assert.ok(m.includes('body.contents.0|vertical box裡不能放 icon'), m.join('\n'));
        assert.ok(m.includes('body.contents.1.contents.0|文字裡不能放 button'), m.join('\n'));
        const ok = bubble([{ type: 'box', layout: 'baseline', contents: [{ type: 'icon', url: 'https://a.tw/i.png' }, { type: 'text', text: 'a' }] }]);
        assert.deepEqual(flexProblems(ok).errors, []);
    });

    it('不認得的元件、JSON 太大：只提醒不擋', () => {
        const f = bubble([{ type: 'hologram' }]);
        const r = flexProblems(f);
        assert.deepEqual(r.errors, []);
        assert.match(r.warnings[0].message, /不認得/);
        const big = bubble([{ type: 'text', text: 'x'.repeat(SIZE_WARN_BYTES) }]);
        const rb = flexProblems(big);
        assert.deepEqual(rb.errors, []);
        assert.match(rb.warnings[0].message, /KB/);
        const justUnder = bubble([{ type: 'text', text: 'x'.repeat(SIZE_WARN_BYTES - 200) }]);
        assert.deepEqual(flexProblems(justUnder).warnings, []);
    });

    it('中文以 UTF-8 計算大小', () => {
        const big = bubble([{ type: 'text', text: '字'.repeat(Math.ceil(SIZE_WARN_BYTES / 3) + 10) }]);
        assert.equal(flexProblems(big).warnings.length, 1);
    });
});

describe('Flex 編輯頁接上檢查（來源檢查；畫面行為用 Playwright 驗過）', async () => {
    const { readFileSync } = await import('node:fs');
    const fb = readFileSync(new URL('../../js/flex_builder.js', import.meta.url), 'utf8');

    it('儲存前檢查，有錯就擋；一筆一筆存（不再整份同步）', () => {
        assert.match(fb, /if \(!passesCheck\(flexJson\)\) return;\n\n {6}await withButtonLoading\(updateListBtn/);
        assert.match(fb, /endpoint: '\/flex\/save'/);
        assert.match(fb, /endpoint: '\/flex\/delete'/);
        assert.doesNotMatch(fb, /\/flex\/sync|local_/);
    });
});
