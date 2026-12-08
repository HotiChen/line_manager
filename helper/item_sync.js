/**
 * Flex／圖文訊息一筆一筆存（Tim 2026-12-08）：前端的衝突、刪除前查用途。
 *
 * post(endpoint, body) → {status, body}（呼叫端用 api.post rawResponse 包）
 * confirm(opts) → Promise<boolean>（呼叫端給 showConfirm）
 * 這裡不碰 DOM，方便單元測試。
 */

const USAGE_LABELS = { keyword: '關鍵字', quickReply: '快速回覆', flow: 'Flow' };
const MAX_TRIES = 3;

export function describeUsage(usedBy) {
    return (usedBy || []).map(u => (u.kind === 'welcome' ? '歡迎訊息' : `${USAGE_LABELS[u.kind] || ''}「${u.label}」`));
}

const errorOf = (res) => ({ status: 'error', message: (res.body && res.body.error) || `HTTP ${res.status}` });
const revOf = (item) => (item && Number.isInteger(item.rev) ? item.rev : 0);

export async function saveItem({ post, confirm, endpoint, item, baseRev, label }) {
    let rev = baseRev;
    for (let i = 0; i < MAX_TRIES; i++) {
        const res = await post(endpoint, { item, baseRev: rev });
        if (res.status === 200 && res.body && res.body.success) return { status: 'saved', item: res.body.item };
        const err = res.status === 409 && res.body ? res.body.error : null;
        if (err === 'conflict') {
            const mine = await confirm({
                title: '別人改過這一則',
                message: `「${label}」在你開始改之後，已經被別人（或另一個分頁）存過。\n要用你現在的版本蓋掉，還是放棄你的修改、載入對方的版本？`,
                confirmText: '用我的蓋掉',
                cancelText: '載入對方的',
                type: 'warning',
            });
            if (!mine) return { status: 'reload', current: res.body.current };
            rev = revOf(res.body.current);
            continue;
        }
        if (err === 'gone') {
            const again = await confirm({
                title: '這一則已被刪除',
                message: `「${label}」已經被別人刪掉了。要把你的版本另存成一則新的嗎？`,
                confirmText: '另存新的',
                type: 'warning',
            });
            if (!again) return { status: 'gone' };
            rev = null;
            continue;
        }
        return errorOf(res);
    }
    return { status: 'error', message: '一直有人同時在改，請重新整理後再試' };
}

export async function deleteItem({ post, confirm, endpoint, body, label }) {
    let payload = { ...body };
    for (let i = 0; i < MAX_TRIES; i++) {
        const res = await post(endpoint, payload);
        if (res.status === 200 && res.body && res.body.success) return { status: 'deleted' };
        const err = res.status === 409 && res.body ? res.body.error : null;
        if (err === 'in_use') {
            const places = describeUsage(res.body.usedBy);
            const ok = await confirm({
                title: '還有地方在用',
                message: `「${label}」還被這些地方用到：\n${places.map(p => `• ${p}`).join('\n')}\n\n刪掉之後，這些地方會送不出這則訊息。確定要刪除嗎？`,
                confirmText: '仍要刪除',
                type: 'danger',
            });
            if (!ok) return { status: 'cancelled' };
            payload = { ...payload, force: true };
            continue;
        }
        if (err === 'conflict') {
            const ok = await confirm({
                title: '別人改過這一則',
                message: `「${label}」在你打開之後被別人改過。仍要刪除嗎？`,
                confirmText: '仍要刪除',
                type: 'danger',
            });
            if (!ok) return { status: 'reload', current: res.body.current };
            payload = { ...payload, baseRev: revOf(res.body.current) };
            continue;
        }
        return errorOf(res);
    }
    return { status: 'error', message: '一直有人同時在改，請重新整理後再試' };
}
