/**
 * Rich Menu 切換的目標清單。
 *
 * LINE 的 richmenuswitch 動作靠目標選單的別名（richMenuAliasId）切換，所以沒有別名的選單不能當目標。
 * 以前這種選單直接被濾掉，清單空了就只顯示「沒有其他可切換的選單」，使用者看不出要先填別名。
 * 現在照樣列出、設為不能選，並寫出原因。
 *
 * 「自己」用物件本身或 richMenuId 認，不用名稱（兩個同名選單會被一起排除）。
 *
 * @param {Array<{name?:string, alias?:string, richMenuId?:string}>} richmenus
 * @param {object|null} current 正在編輯的選單
 * @param {string} [selectedAlias] 這個區域原本設定的目標別名
 * @returns {{options: Array<{value:string, name:string, text:string, disabled:boolean}>, selectable:number, emptyText:string}}
 */
export function richmenuSwitchTargets(richmenus, current, selectedAlias = '') {
    const list = Array.isArray(richmenus) ? richmenus : [];
    const isSelf = (m) => !!current && (m === current || (!!current.richMenuId && m.richMenuId === current.richMenuId));

    const options = [];
    for (const m of list) {
        if (!m || isSelf(m)) continue;
        const name = m.name || m.richMenuId || '（未命名）';
        const alias = typeof m.alias === 'string' ? m.alias.trim() : '';
        if (alias) {
            options.push({ value: alias, name, text: name, disabled: false });
        } else {
            options.push({ value: '', name, text: `${name}（沒有別名：先替這個選單填別名並儲存）`, disabled: true });
        }
    }

    if (selectedAlias && !options.some(o => !o.disabled && o.value === selectedAlias)) {
        options.unshift({ value: selectedAlias, name: selectedAlias, text: `${selectedAlias}（找不到這個選單，請重新選）`, disabled: false });
    }

    const selectable = options.filter(o => !o.disabled).length;
    const emptyText = options.length === 0
        ? '沒有其他選單可切換，請先新增一個選單'
        : '請選擇要切換的選單';
    return { options, selectable, emptyText };
}
