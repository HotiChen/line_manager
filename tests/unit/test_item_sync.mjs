/**
 * 前端：一筆一筆存的衝突處理（helper/item_sync.js），Flex 與圖文訊息共用。
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { saveItem, deleteItem, describeUsage } from '../../helper/item_sync.js';

/** 依序回應的假 post，記下送了什麼 */
function fakePost(responses) {
    const calls = [];
    const post = async (endpoint, body) => { calls.push({ endpoint, body }); return responses.shift(); };
    return { post, calls };
}
const fakeConfirm = (answers) => {
    const asked = [];
    return { asked, confirm: async (opts) => { asked.push(opts); return answers.shift(); } };
};

describe('saveItem', () => {
    it('200 → saved，回傳後端的那筆', async () => {
        const { post, calls } = fakePost([{ status: 200, body: { success: true, item: { id: 'a', rev: 2 } } }]);
        const r = await saveItem({ post, confirm: async () => assert.fail('不該問'), endpoint: '/flex/save', item: { id: 'a' }, baseRev: 1, label: 'A' });
        assert.deepEqual(r, { status: 'saved', item: { id: 'a', rev: 2 } });
        assert.deepEqual(calls, [{ endpoint: '/flex/save', body: { item: { id: 'a' }, baseRev: 1 } }]);
    });

    it('衝突：選「用我的覆蓋」→ 用對方的 rev 再送一次', async () => {
        const { post, calls } = fakePost([
            { status: 409, body: { error: 'conflict', current: { id: 'a', rev: 5, name: '別人' } } },
            { status: 200, body: { success: true, item: { id: 'a', rev: 6 } } },
        ]);
        const { confirm, asked } = fakeConfirm([true]);
        const r = await saveItem({ post, confirm, endpoint: '/flex/save', item: { id: 'a' }, baseRev: 1, label: 'A' });
        assert.equal(r.status, 'saved');
        assert.equal(calls[1].body.baseRev, 5);
        assert.match(asked[0].message, /「A」/);
    });

    it('衝突：選「載入對方的」→ reload 帶對方內容；舊資料沒 rev 當 0', async () => {
        const { post, calls } = fakePost([{ status: 409, body: { error: 'conflict', current: { id: 'a', name: '別人' } } }]);
        const r = await saveItem({ post, confirm: async () => false, endpoint: '/x', item: {}, baseRev: 1, label: 'A' });
        assert.deepEqual(r, { status: 'reload', current: { id: 'a', name: '別人' } });
        assert.equal(calls.length, 1);
        const again = fakePost([
            { status: 409, body: { error: 'conflict', current: { id: 'a' } } },
            { status: 200, body: { success: true, item: {} } },
        ]);
        await saveItem({ post: again.post, confirm: async () => true, endpoint: '/x', item: {}, baseRev: 1, label: 'A' });
        assert.equal(again.calls[1].body.baseRev, 0);
    });

    it('別人刪了：選另存 → baseRev null；不存 → gone', async () => {
        const a = fakePost([{ status: 409, body: { error: 'gone' } }, { status: 200, body: { success: true, item: { id: 'n' } } }]);
        const r = await saveItem({ post: a.post, confirm: async () => true, endpoint: '/x', item: { id: 'a' }, baseRev: 3, label: 'A' });
        assert.equal(r.status, 'saved');
        assert.equal(a.calls[1].body.baseRev, null);
        const b = fakePost([{ status: 409, body: { error: 'gone' } }]);
        assert.deepEqual(await saveItem({ post: b.post, confirm: async () => false, endpoint: '/x', item: {}, baseRev: 3, label: 'A' }), { status: 'gone' });
    });

    it('一直衝突最多重試 3 次；其他錯誤回 error 帶原因', async () => {
        const conflict = { status: 409, body: { error: 'conflict', current: { rev: 9 } } };
        const a = fakePost([conflict, conflict, conflict, conflict, conflict]);
        const r = await saveItem({ post: a.post, confirm: async () => true, endpoint: '/x', item: {}, baseRev: 1, label: 'A' });
        assert.equal(r.status, 'error');
        assert.equal(a.calls.length, 3);
        const b = fakePost([{ status: 400, body: { error: 'contents 要是 bubble 或 carousel' } }]);
        assert.deepEqual(await saveItem({ post: b.post, confirm: async () => true, endpoint: '/x', item: {}, baseRev: null, label: 'A' }),
            { status: 'error', message: 'contents 要是 bubble 或 carousel' });
        const d = fakePost([{ status: 200, body: { success: false, error: '沒存到' } }]);
        assert.deepEqual(await saveItem({ post: d.post, confirm: async () => true, endpoint: '/x', item: {}, baseRev: null, label: 'A' }),
            { status: 'error', message: '沒存到' });
        const c = fakePost([{ status: 500, body: null }]);
        assert.deepEqual(await saveItem({ post: c.post, confirm: async () => true, endpoint: '/x', item: {}, baseRev: null, label: 'A' }),
            { status: 'error', message: 'HTTP 500' });
    });
});

describe('deleteItem', () => {
    it('沒人用 → deleted；已經不在也算 deleted', async () => {
        const a = fakePost([{ status: 200, body: { success: true } }]);
        assert.deepEqual(await deleteItem({ post: a.post, confirm: async () => assert.fail(), endpoint: '/flex/delete', body: { id: 'a', baseRev: 1 }, label: 'A' }), { status: 'deleted' });
        assert.deepEqual(a.calls[0].body, { id: 'a', baseRev: 1 });
    });

    it('有人在用 → 列出來問；確定才帶 force 再送', async () => {
        const usedBy = [{ kind: 'keyword', label: '價目' }, { kind: 'welcome', label: '歡迎訊息' }];
        const a = fakePost([{ status: 409, body: { error: 'in_use', usedBy } }, { status: 200, body: { success: true } }]);
        const { confirm, asked } = fakeConfirm([true]);
        const r = await deleteItem({ post: a.post, confirm, endpoint: '/x', body: { id: 'a', baseRev: 1 }, label: 'A' });
        assert.equal(r.status, 'deleted');
        assert.deepEqual(a.calls[1].body, { id: 'a', baseRev: 1, force: true });
        assert.match(asked[0].message, /關鍵字「價目」/);
        assert.match(asked[0].message, /歡迎訊息/);
        const b = fakePost([{ status: 409, body: { error: 'in_use', usedBy } }]);
        assert.deepEqual(await deleteItem({ post: b.post, confirm: async () => false, endpoint: '/x', body: { id: 'a', baseRev: 1 }, label: 'A' }), { status: 'cancelled' });
        assert.equal(b.calls.length, 1);
    });

    it('別人改過 → 問；確定用對方的 rev 再刪', async () => {
        const a = fakePost([{ status: 409, body: { error: 'conflict', current: { rev: 4 } } }, { status: 200, body: { success: true } }]);
        const r = await deleteItem({ post: a.post, confirm: async () => true, endpoint: '/x', body: { id: 'a', baseRev: 1 }, label: 'A' });
        assert.equal(r.status, 'deleted');
        assert.equal(a.calls[1].body.baseRev, 4);
        const b = fakePost([{ status: 409, body: { error: 'conflict', current: { rev: 4 } } }]);
        assert.deepEqual(await deleteItem({ post: b.post, confirm: async () => false, endpoint: '/x', body: { id: 'a', baseRev: 1 }, label: 'A' }), { status: 'reload', current: { rev: 4 } });
    });

    it('其他錯誤 → error', async () => {
        const a = fakePost([{ status: 500, body: { error: '壞了' } }]);
        assert.deepEqual(await deleteItem({ post: a.post, confirm: async () => true, endpoint: '/x', body: {}, label: 'A' }), { status: 'error', message: '壞了' });
    });
});

describe('describeUsage', () => {
    it('每種來源有中文名稱；歡迎訊息不重複名稱', () => {
        assert.deepEqual(describeUsage([
            { kind: 'keyword', label: 'A' }, { kind: 'welcome', label: '歡迎訊息' },
            { kind: 'quickReply', label: 'Q' }, { kind: 'flow', label: 'F' }, { kind: 'other', label: 'O' },
        ]), ['關鍵字「A」', '歡迎訊息', '快速回覆「Q」', 'Flow「F」', '「O」']);
    });
});

describe('Flow Designer 寫回圖文訊息：只存這一則、帶 rev（來源檢查）', async () => {
    const { readFileSync } = await import('node:fs');
    const fd = readFileSync(new URL('../../js/flow_designer.js', import.meta.url), 'utf8');
    it('走 /imagemap/save-one，409 告訴人重設回目前設定', () => {
        assert.match(fd, /api\.post\('\/imagemap\/save-one', \{ item, baseRev \}/);
        assert.doesNotMatch(fd, /api\.post\('\/imagemap\/save',/);
        assert.match(fd, /if \(res\.status === 409\) \{\n\s+toast\.error\('這則圖文訊息剛剛在別處被改過或刪除了/);
    });
});
