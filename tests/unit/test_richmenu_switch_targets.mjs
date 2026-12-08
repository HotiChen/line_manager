/**
 * Rich Menu 切換的目標清單（helper/richmenu_switch.js 的 richmenuSwitchTargets）。
 *
 * 2026-12-08：新帳號只有 main、main 2 兩個選單，main 沒有別名，main 2 的「Rich Menu 切換」
 * 下拉只顯示「沒有其他可切換的選單」。沒別名的選單被整個濾掉，使用者看不出原因；
 * 而且「自己」是用名稱判斷，兩個同名選單會被一起排除。
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import { richmenuSwitchTargets } from '../../helper/richmenu_switch.js';

const menu = (name, alias, richMenuId = '') => ({ name, alias, richMenuId });

describe('richmenuSwitchTargets', () => {
    it('沒有別名的選單照樣列出，但不能選，並說明要先填別名', () => {
        const main = menu('main', '', 'richmenu-1');
        const main2 = menu('main 2', 'alias-2');
        const { options } = richmenuSwitchTargets([main, main2], main2);
        assert.equal(options.length, 1);
        assert.equal(options[0].name, 'main');
        assert.equal(options[0].disabled, true);
        assert.match(options[0].text, /別名/);
    });

    it('有別名的其他選單可以選，值是別名、名稱是選單名', () => {
        const a = menu('主頁面', 'alias-0', 'richmenu-a');
        const b = menu('會員內頁', 'alias-1', 'richmenu-b');
        const { options } = richmenuSwitchTargets([a, b], a);
        assert.deepEqual(options.map(o => [o.value, o.name, o.disabled]), [['alias-1', '會員內頁', false]]);
    });

    it('同名的兩個選單：只排除自己，另一個還在', () => {
        const a = menu('main', 'alias-a', 'richmenu-a');
        const b = menu('main', 'alias-b', 'richmenu-b');
        const { options } = richmenuSwitchTargets([a, b], a);
        assert.deepEqual(options.map(o => o.value), ['alias-b']);
    });

    it('清單重新載入成新物件時，用 richMenuId 認出自己', () => {
        const a = menu('main', 'alias-a', 'richmenu-a');
        const b = menu('other', 'alias-b', 'richmenu-b');
        const { options } = richmenuSwitchTargets([a, b], { ...a });
        assert.deepEqual(options.map(o => o.value), ['alias-b']);
    });

    it('還沒同步的新選單（沒有 richMenuId）用物件本身認出自己', () => {
        const a = menu('new', 'alias-new');
        const b = menu('new', 'alias-b');
        const { options } = richmenuSwitchTargets([a, b], a);
        assert.deepEqual(options.map(o => o.value), ['alias-b']);
    });

    it('一個可選的都沒有時給提示，不是空清單', () => {
        const only = menu('only', 'alias-o', 'richmenu-o');
        const r1 = richmenuSwitchTargets([only], only);
        assert.equal(r1.options.length, 0);
        assert.match(r1.emptyText, /新增/);
        const r2 = richmenuSwitchTargets([menu('a', '', 'x'), only], only);
        assert.equal(r2.selectable, 0);
    });

    it('原本設定的目標找不到時保留它，不要默默換成別的選單', () => {
        const a = menu('a', 'alias-a', 'richmenu-a');
        const b = menu('b', 'alias-b', 'richmenu-b');
        const { options } = richmenuSwitchTargets([a, b], a, 'alias-gone');
        const kept = options.find(o => o.value === 'alias-gone');
        assert.ok(kept, 'the missing target is kept as an option');
        assert.equal(kept.disabled, false);
        assert.match(kept.text, /找不到/);
    });

    it('沒有清單時不炸', () => {
        assert.deepEqual(richmenuSwitchTargets(undefined, null).options, []);
    });
});
