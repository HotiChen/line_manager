/**
 * 各編輯器提供的動作／訊息類型（helper/message_types.js）。
 *
 * 圖文訊息（imagemap）是重點：LINE 只接受 uri / message / clipboard。
 * 放 postback，或是「再連到另一個 imagemap」，LINE 會拒收整則訊息 —— 後台就不該提供那些選項。
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import { messageTypeActionSupport, supportMap, getSupportedMsgTypes } from '../../helper/message_types.js';

describe('imagemap 只提供 LINE 接受的動作', () => {
    it('區塊的動作清單沒有 postback', () => {
        assert.ok(!getSupportedMsgTypes('imagemap').includes('postback'));
        assert.ok(!messageTypeActionSupport.imagemap.includes('postback'));
    });

    it('區塊不能再連到另一個 imagemap（LINE 沒有這種 action）', () => {
        assert.ok(!getSupportedMsgTypes('imagemap').includes('imagemap'));
    });

    it('剩下的就是 LINE 接受的：開啟網址與文字（keyword 會轉成 message）', () => {
        assert.deepEqual(getSupportedMsgTypes('imagemap'), ['uri', 'message', 'keyword']);
        assert.deepEqual(messageTypeActionSupport.imagemap, ['uri', 'message', 'keyword']);
    });

    it('文字訊息要留著 —— 編輯器把既有的文字區塊都當成 message 載入', () => {
        assert.ok(getSupportedMsgTypes('imagemap').includes('message'));
    });
});

describe('其他編輯器維持原本的能力', () => {
    it('Rich Menu 有 postback 與產品功能', () => {
        for (const t of ['postback', 'product', 'richmenuswitch']) {
            assert.ok(getSupportedMsgTypes('richmenu').includes(t), t);
        }
    });

    it('Quick Reply 與 Flex 的動作清單含 postback（它們放得了）', () => {
        assert.ok(messageTypeActionSupport.quickReply.includes('postback'));
        assert.ok(messageTypeActionSupport.flex.includes('postback'));
    });

    it('不認得的 builder 回空陣列，不是 undefined', () => {
        assert.deepEqual(getSupportedMsgTypes('nope'), []);
        assert.deepEqual(getSupportedMsgTypes(undefined), []);
    });

    it('supportMap 的每個清單都沒有重複項', () => {
        for (const [builder, list] of Object.entries(supportMap)) {
            assert.equal(new Set(list).size, list.length, `${builder} 有重複`);
        }
    });
});
