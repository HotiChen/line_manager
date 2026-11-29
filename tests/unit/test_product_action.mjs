/**
 * 「產品功能」動作在各編輯器的共用邏輯（helper/product_action.js）。
 *
 * 重點是「哪個編輯器能用哪種動作」：LINE 的 imagemap 只接受 uri / message / clipboard，
 * 不接受 postback，所以 px: 類的產品動作不能出現在 imagemap 的選單裡。
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import { parseRichMenuCatalog } from '../../helper/richmenu_catalog.js';
import {
    productItemsFor,
    productActionFrom,
    findProductItem,
    surfaceAllowsProduct,
} from '../../helper/product_action.js';

const CATALOG = parseRichMenuCatalog({
    identity_verified: true,
    products: [{
        link_id: 'lnk_1',
        product_id: 'prd_1',
        product_key: 'ip',
        product_name: 'Image Picker 選片系統',
        items: [
            {
                id: 'plans', kind: 'postback', label: '工作室方案', available: true,
                action: 'plans', line_action: { type: 'postback', data: 'px:ip:plans', label: '工作室方案' },
            },
            {
                id: 'status', kind: 'postback', label: '查詢進度', available: true,
                action: 'status', line_action: { type: 'postback', data: 'px:ip:status', label: '查詢進度' },
            },
            {
                id: 'my_photos', kind: 'identity', label: '我的相片', available: true,
                line_action: { type: 'uri', uri: 'https://liff.line.me/1661215693-0Y7057vq?p=ip', label: '我的相片' },
            },
            {
                id: 'broken', kind: 'postback', label: '壞掉的', available: false,
                line_action: { type: 'postback', data: 'px:ip:broken', label: '壞掉的' },
            },
        ],
    }],
});

const labelsOf = (items) => items.map((i) => i.label);

describe('productItemsFor — 每個編輯器只拿得到 LINE 允許的動作', () => {
    it('Quick Reply：postback 與 uri 都可以', () => {
        assert.deepEqual(labelsOf(productItemsFor(CATALOG, 'quickReply')), ['工作室方案', '查詢進度', '我的相片']);
    });

    it('Flex：postback 與 uri 都可以', () => {
        assert.deepEqual(labelsOf(productItemsFor(CATALOG, 'flex')), ['工作室方案', '查詢進度', '我的相片']);
    });

    it('Imagemap：只剩 uri —— LINE 的 imagemap 不接受 postback', () => {
        assert.deepEqual(labelsOf(productItemsFor(CATALOG, 'imagemap')), ['我的相片']);
    });

    it('不認得的編輯器拿到空清單，不會誤放行', () => {
        assert.deepEqual(productItemsFor(CATALOG, 'nope'), []);
    });

    it('目錄是空的或壞的，一律空清單', () => {
        assert.deepEqual(productItemsFor(null, 'quickReply'), []);
        assert.deepEqual(productItemsFor({ products: 'x' }, 'quickReply'), []);
    });

    it('尚未啟用的項目不列出（available: false）', () => {
        assert.ok(!labelsOf(productItemsFor(CATALOG, 'quickReply')).includes('壞掉的'));
    });
});

describe('surfaceAllowsProduct', () => {
    it('有可用項目時才說 yes', () => {
        assert.equal(surfaceAllowsProduct(CATALOG, 'quickReply'), true);
        assert.equal(surfaceAllowsProduct(CATALOG, 'imagemap'), true);
        assert.equal(surfaceAllowsProduct({ products: [] }, 'quickReply'), false);
    });
});

describe('productActionFrom — 轉成真正的 LINE action', () => {
    const plans = productItemsFor(CATALOG, 'quickReply')[0];
    const mine = productItemsFor(CATALOG, 'imagemap')[0];

    it('postback：帶出 data，label 用目錄的中文', () => {
        assert.deepEqual(productActionFrom(plans), { type: 'postback', data: 'px:ip:plans', label: '工作室方案' });
    });

    it('uri：帶出網址', () => {
        assert.deepEqual(productActionFrom(mine), {
            type: 'uri', uri: 'https://liff.line.me/1661215693-0Y7057vq?p=ip', label: '我的相片',
        });
    });

    it('自訂 label 會蓋掉目錄的，前後空白不算', () => {
        assert.equal(productActionFrom(plans, '  看方案  ').label, '看方案');
    });

    it('自訂 label 超過 20 字截斷（LINE 會以 400 拒絕整個選單）', () => {
        const long = 'あ'.repeat(30);
        assert.equal([...productActionFrom(plans, long).label].length, 20);
    });

    it('空白的自訂 label 退回目錄的 label', () => {
        assert.equal(productActionFrom(plans, '   ').label, '工作室方案');
    });

    it('沒有項目或項目沒有 lineAction 時回 null，不生出半成品', () => {
        assert.equal(productActionFrom(null), null);
        assert.equal(productActionFrom({ label: 'x', lineAction: null }), null);
    });
});

describe('findProductItem — 重開編輯器時認出這顆是產品功能', () => {
    it('認得 postback 的 data', () => {
        const found = findProductItem({ type: 'postback', data: 'px:ip:status', label: '隨便改過的字' }, CATALOG, 'quickReply');
        assert.equal(found && found.label, '查詢進度');
    });

    it('認得 uri', () => {
        const found = findProductItem(
            { type: 'uri', uri: 'https://liff.line.me/1661215693-0Y7057vq?p=ip' }, CATALOG, 'quickReply');
        assert.equal(found && found.label, '我的相片');
    });

    it('同一個 postback 在 imagemap 不算產品功能（那裡根本放不了）', () => {
        assert.equal(findProductItem({ type: 'postback', data: 'px:ip:plans' }, CATALOG, 'imagemap'), null);
    });

    it('不是目錄裡的動作就回 null', () => {
        assert.equal(findProductItem({ type: 'postback', data: 'lm:reply?id=1' }, CATALOG, 'quickReply'), null);
        assert.equal(findProductItem(null, CATALOG, 'quickReply'), null);
    });
});
