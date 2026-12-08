/**
 * Flow Designer 初始化順序（2026-11-29 實際故障）
 *
 * Flow Designer 是另開的分頁，API 的登入資訊（LIFF access token）要等 liff.init() 完成才拿得到。
 * 資料載入器原本在模組載入時（new FlowDataLoader() 的建構子）就自動 loadAllData()，
 * 比 pageInit 的 liff.init() 早，第一批請求沒帶 token → 401「登入已過期或無效」、「載入專案失敗」。
 * 這裡用原始碼檢查釘住：建構子不可自動載入；pageInit 在 LIFF 初始化之後才載入。
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (p) => readFileSync(new URL(`../../${p}`, import.meta.url), 'utf8');
const strip = (s) => s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');

describe('Flow Designer：先完成 LINE 登入初始化，再載入資料', () => {
    it('FlowDataLoader 的建構子不可自動呼叫 loadAllData()', () => {
        const src = strip(read('js/flow_designer_data_loader.js'));
        const ctor = src.slice(src.indexOf('constructor()'), src.indexOf('async loadRichmenus()'));
        assert.ok(ctor.length > 0, '找不到 constructor');
        assert.doesNotMatch(ctor, /loadAllData\s*\(/);
    });

    it('pageInit 在 liff.init 之後才呼叫 dataLoader.loadAllData()', () => {
        const src = strip(read('js/flow_designer.js'));
        const start = src.indexOf('export async function pageInit()');
        const body = src.slice(start, src.indexOf('async function initializeFlowSelectors()'));
        const initAt = body.indexOf('liff.init(');
        const loadAt = body.indexOf('dataLoader.loadAllData(');
        assert.ok(initAt > 0, 'pageInit 裡要有 liff.init');
        assert.ok(loadAt > 0, 'pageInit 裡要呼叫 dataLoader.loadAllData()');
        assert.ok(loadAt > initAt, 'loadAllData 必須在 liff.init 之後');
    });
});

describe('Flow Designer：經過 setInnerHTML 的 HTML 不可用行內事件（DOMPurify 會刪掉，按鈕會失效）', () => {
    for (const f of ['js/flow_designer.js', 'js/flow_designer_data_loader.js']) {
        it(`${f} 沒有 onclick／onchange／oninput／onload／onerror="…" 樣板`, () => {
            const src = read(f);
            assert.doesNotMatch(src, /\son[a-z]+="/);
        });
    }

    it('data-fd-* 用到的方法都在白名單內（不然按了沒反應）', () => {
        const src = read('js/flow_designer.js') + read('js/flow_designer_data_loader.js');
        const used = [...src.matchAll(/data-fd-(?:click|change|input|load|mousedown)="([A-Za-z]+)"/g)].map((m) => m[1]);
        assert.ok(used.length >= 20, `只找到 ${used.length} 個`);
        const allowBlock = read('js/flow_designer.js').match(/const FD_ALLOWED = new Set\(\[([\s\S]*?)\]\)/);
        assert.ok(allowBlock, '找不到 FD_ALLOWED');
        for (const m of new Set(used)) assert.match(allowBlock[1], new RegExp(`'${m}'`), `${m} 不在白名單`);
    });
});

describe('Flow Designer：打開時是空白畫布（Tim 2026-12-08）', () => {
    it('init() 不自動載入上次的草稿', () => {
        const src = strip(read('js/flow_designer.js'));
        const start = src.indexOf('    init() {');
        const body = src.slice(start, src.indexOf('initNodePalette() {', start));
        assert.ok(start > 0 && body.length > 0, '找不到 init()');
        assert.match(body, /createSvgLayer\s*\(/);
        assert.doesNotMatch(body, /loadFromLocalStorage\s*\(/);
    });
});
