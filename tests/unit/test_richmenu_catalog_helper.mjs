/**
 * Unit Tests — helper/richmenu_catalog.js（純函式，不碰 DOM）
 *
 * 供 Rich Menu 編輯器、區域表格、系統整合「備用訊息」、分眾圖文選單四處共用。
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
    parseRichMenuCatalog,
    flattenCatalogItems,
    matchActionToCatalogItem,
    formatRichMenuAreaDisplay,
    listCatalogFallbackActions,
    listCatalogSegments,
} from '../../helper/richmenu_catalog.js';

const SAMPLE_API_RESPONSE = {
    identity_verified: true,
    products: [
        {
            link_id: 'lnk_0123456789abcdef',
            product_id: 'prd_cff6b79e5038',
            product_key: 'ip',
            product_name: 'Image Picker',
            items: [
                {
                    id: 'my_photos',
                    kind: 'identity',
                    label: '我的相片',
                    description: '驗證 LINE 身分後開啟客戶相簿',
                    available: true,
                    unavailable_reason: null,
                    action: null,
                    line_action: {
                        type: 'uri',
                        uri: 'https://liff.line.me/1661215693-0Y7057vq?p=ip&to=%2Fmine.html',
                        label: '我的相片',
                    },
                },
                {
                    id: 'plans',
                    kind: 'postback',
                    label: '工作室方案',
                    description: '即時回覆方案摘要',
                    available: true,
                    unavailable_reason: null,
                    action: 'plans',
                    line_action: {
                        type: 'postback',
                        data: 'px:ip:plans',
                        label: '工作室方案',
                    },
                },
                {
                    id: 'portfolio',
                    kind: 'uri',
                    label: '公開作品集',
                    description: null,
                    available: true,
                    unavailable_reason: null,
                    action: null,
                    line_action: {
                        type: 'uri',
                        uri: 'https://imhoti.tw/studio/tim',
                        label: '公開作品集',
                    },
                },
            ],
            segments: [
                { segment: 'vip', value: 'ip:vip', label: 'VIP 熟客' },
            ],
        },
    ],
};

describe('helper/richmenu_catalog.js', () => {
    it('parseRichMenuCatalog 容忍異常輸入，並正確展開 flattenCatalogItems', () => {
        assert.deepEqual(parseRichMenuCatalog(null), { identityVerified: false, products: [] });
        assert.deepEqual(parseRichMenuCatalog('bad'), { identityVerified: false, products: [] });

        const parsed = parseRichMenuCatalog(SAMPLE_API_RESPONSE);
        assert.equal(parsed.identityVerified, true);
        assert.equal(parsed.products.length, 1);

        const flat = flattenCatalogItems(parsed);
        assert.equal(flat.length, 3);
        assert.equal(flat[0].optionKey, 'lnk_0123456789abcdef:my_photos');
        assert.equal(flat[1].lineAction.data, 'px:ip:plans');
    });

    it('matchActionToCatalogItem 能將既有 Rich Menu 的 postback 與 LIFF／公開網址反查回註冊項目', () => {
        const catalog = parseRichMenuCatalog(SAMPLE_API_RESPONSE);

        const hitPostback = matchActionToCatalogItem({ type: 'postback', data: 'px:ip:plans', label: '方案' }, catalog);
        assert.equal(hitPostback?.id, 'plans');
        assert.equal(hitPostback?.productName, 'Image Picker');

        const hitIdentity = matchActionToCatalogItem({
            type: 'uri',
            uri: 'https://liff.line.me/1661215693-0Y7057vq?p=ip&to=%2Fmine.html',
            label: '我的相片',
        }, catalog);
        assert.equal(hitIdentity?.id, 'my_photos');

        const hitUri = matchActionToCatalogItem({ type: 'uri', uri: 'https://imhoti.tw/studio/tim' }, catalog);
        assert.equal(hitUri?.id, 'portfolio');

        assert.equal(matchActionToCatalogItem({ type: 'message', text: '營業時間' }, catalog), null);
        assert.equal(matchActionToCatalogItem({ type: 'postback', data: 'lm:reply?key=hours' }, catalog), null);
    });

    it('formatRichMenuAreaDisplay：命中產品功能顯示產品名與項目；一般 postback 不再顯示「不顯示」', () => {
        const catalog = parseRichMenuCatalog(SAMPLE_API_RESPONSE);

        const p1 = formatRichMenuAreaDisplay({ type: 'postback', data: 'px:ip:plans', label: '工作室方案' }, catalog);
        assert.equal(p1.isProductItem, true);
        assert.equal(p1.displayText, 'Image Picker：工作室方案');

        const p2 = formatRichMenuAreaDisplay({ type: 'postback', data: 'lm:reply?key=hours', label: '營業時間' }, catalog);
        assert.equal(p2.isProductItem, false);
        assert.equal(p2.displayText, '營業時間 (lm:reply?key=hours)');

        const p3 = formatRichMenuAreaDisplay({ type: 'postback', data: 'px:ip:custom' }, catalog);
        assert.equal(p3.displayText, 'px:ip:custom');
    });

    it('listCatalogFallbackActions 與 listCatalogSegments 提供備用訊息與分眾頁所需選項', () => {
        const catalog = parseRichMenuCatalog(SAMPLE_API_RESPONSE);

        const actions = listCatalogFallbackActions(catalog, 'ip');
        assert.deepEqual(actions, [
            { action: 'plans', label: '工作室方案', description: '即時回覆方案摘要' },
        ]);

        const segs = listCatalogSegments(catalog);
        assert.deepEqual(segs.productKeys, ['ip']);
        assert.deepEqual(segs.segments, [
            { value: 'ip:vip', segment: 'vip', label: 'VIP 熟客', productKey: 'ip', productName: 'Image Picker' },
        ]);
    });
});

// ── LM 內建動作（聯絡攝影師 lm:contact）也能用下拉選，不必手打 postback ──
import { withBuiltinActions, BUILTIN_GROUP_ID } from '../../helper/richmenu_catalog.js';
import { productItemsFor, surfaceAllowsProduct, productActionFrom } from '../../helper/product_action.js';

describe('withBuiltinActions（LM 內建：聯絡攝影師）', () => {
    it('空目錄也有「聯絡攝影師」，存進去是一般的 postback lm:contact', () => {
        const cat = withBuiltinActions({ identityVerified: false, products: [] });
        const items = flattenCatalogItems(cat);
        assert.equal(items.length, 1);
        assert.equal(items[0].label, '聯絡攝影師');
        assert.equal(items[0].available, true);
        assert.deepEqual(productActionFrom(items[0]), { type: 'postback', data: 'lm:contact', label: '聯絡攝影師' });
    });
    it('接在已連結產品後面；重複套用不會變兩組；壞輸入當空目錄', () => {
        const parsed = parseRichMenuCatalog(SAMPLE_API_RESPONSE);
        const once = withBuiltinActions(parsed);
        assert.equal(once.products.length, parsed.products.length + 1);
        assert.equal(once.products.at(-1).linkId, BUILTIN_GROUP_ID);
        assert.deepEqual(withBuiltinActions(once), once);
        assert.equal(withBuiltinActions(null).products.length, 1);
        assert.equal(parsed.products.some((p) => p.linkId === BUILTIN_GROUP_ID), false, '不改動原物件');
    });
    it('既有的 lm:contact 按鈕重開時認得回來', () => {
        const cat = withBuiltinActions(null);
        assert.equal(matchActionToCatalogItem({ type: 'postback', data: 'lm:contact', label: 'x' }, cat)?.label, '聯絡攝影師');
    });
    it('Rich Menu／Quick Reply／Flex 可以選；imagemap（不收 postback）不行', () => {
        const cat = withBuiltinActions(null);
        for (const s of ['richmenu', 'quickReply', 'flex']) assert.equal(surfaceAllowsProduct(cat, s), true, s);
        assert.equal(productItemsFor(cat, 'imagemap').length, 0);
    });
    it('不算產品：不出現在備用訊息動作與分眾清單', () => {
        const cat = withBuiltinActions(parseRichMenuCatalog(SAMPLE_API_RESPONSE));
        assert.deepEqual(listCatalogSegments(cat), listCatalogSegments(parseRichMenuCatalog(SAMPLE_API_RESPONSE)));
    });
});
