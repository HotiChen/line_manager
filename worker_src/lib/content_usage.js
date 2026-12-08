/**
 * 刪除 Flex／圖文訊息之前：查有哪些地方還在用（Tim 2026-12-08）。
 *
 * 查的地方：關鍵字、歡迎訊息、快速回覆、Flow 草稿。Rich Menu 在 LINE 那邊，
 * 這裡查不到（lm:flex 找不到時 webhook 只記一筆，不會壞）。
 * 用「深度掃描」而不是寫死欄位位置：回覆、按鈕動作、Flow 節點的形狀各不相同，
 * 寫死很容易漏一種。
 */
import { openBotStore } from './bot_store.js';
import { resolveBotId } from './bot_context.js';
import { readFlowIdList, readFlowRaw } from '../handler/flow.js';

function flexRefMatches(id, ref) {
    return typeof ref === 'string' && ref !== '' && (ref === id || id.endsWith(`_${ref}`));
}

/** obj 裡有沒有引用到 target（{kind:'flex'|'imagemap', id}） */
function references(obj, target, depth = 0) {
    if (!obj || typeof obj !== 'object' || depth > 40) return false;
    if (Array.isArray(obj)) return obj.some(v => references(v, target, depth + 1));
    if (target.kind === 'flex') {
        if (obj.flexId === target.id) return true;
        if (obj.type === 'flex' && obj.id === target.id) return true;
        if (typeof obj.data === 'string' && obj.data.startsWith('lm:flex?')) {
            const ref = new URLSearchParams(obj.data.slice('lm:flex?'.length)).get('id');
            if (flexRefMatches(target.id, ref)) return true;
        }
    } else if (target.kind === 'imagemap') {
        if (obj.baseUrl === target.id || obj.imagemapId === target.id) return true;
    }
    return Object.values(obj).some(v => references(v, target, depth + 1));
}

export async function findUsages(env, userId, target) {
    const used = [];
    const store = await openBotStore(env, userId);

    const keywords = await store.getOr('keywords', []);
    for (const k of Array.isArray(keywords) ? keywords : []) {
        if (references(k && k.replies, target)) used.push({ kind: 'keyword', label: String(k.keyword || '') });
    }
    const welcome = await store.getOr('welcome', null);
    if (welcome && references(welcome.replies, target)) used.push({ kind: 'welcome', label: '歡迎訊息' });

    const quickReplies = await store.getOr('quickReplies', []);
    for (const q of Array.isArray(quickReplies) ? quickReplies : []) {
        if (references(q && q.items, target)) used.push({ kind: 'quickReply', label: String(q.name || q.id || '') });
    }

    try {
        const botId = (await resolveBotId(env, userId)) || 'default';
        for (const flowId of await readFlowIdList(env, userId, botId)) {
            try {
                const raw = await readFlowRaw(env, userId, botId, flowId);
                const flow = raw ? JSON.parse(raw) : null;
                if (flow && references(flow.nodes, target)) used.push({ kind: 'flow', label: String(flow.name || flowId) });
            } catch { /* 一份壞掉的 flow 不影響其他的 */ }
        }
    } catch { /* 查不到 flow 清單就只回其他地方 */ }

    return used;
}
