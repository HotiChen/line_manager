/**
 * Flow Designer「全部發佈到 LINE」的計畫（Tim 2026-12-08）。
 *
 * 一個按鈕照固定順序做完：關鍵字 → Imagemap → Rich Menu → 存 Flow。
 * 先寫內容、再寫選單：選單一指過去，客人按下就要有東西回。
 * LINE 沒有「全部成功或全部取消」，所以失敗就停，已成功的不會被弄壞，再按一次只補剩下的。
 *
 * 這裡只算「要發哪些、哪些會擋」；在別處改過（drift）要讀 LINE，在 js/flow_designer.js 的 publishAll 檢查。
 */
import { extractKeywordRulesFromFlow, planRichMenuWriteBack, planImagemapWriteBack } from './flow_bridge.js';

export const PUBLISH_ORDER = Object.freeze(['keywords', 'imagemaps', 'richmenus', 'flow']);

const keyNames = (keyword) => String(keyword || '').split(/[,，]/).map(s => s.trim().toLowerCase()).filter(Boolean);

function replyKeyOf(action) {
    if (!action || action.type !== 'postback' || typeof action.data !== 'string') return null;
    const m = /^lm:reply\?key=(.*)$/.exec(action.data);
    if (!m) return null;
    try { return decodeURIComponent(m[1]); } catch { return null; }
}

/**
 * @param {{nodes: object[], edges: object[], aliases: object[], publishedKeywords: Array<{keyword: string}>}} input
 * @returns {{rules, skipped, menus: Array<{nodeId, name, plan}>, imagemaps: Array<{nodeId, name, plan}>, blockers: string[], empty: boolean}}
 */
export function planPublishAll({ nodes = [], edges = [], aliases = [], publishedKeywords = [] } = {}) {
    const list = Array.isArray(nodes) ? nodes : [];
    const { rules, skipped } = extractKeywordRulesFromFlow(list, edges);
    const blockers = [];

    const menus = [];
    for (const n of list) {
        if (!n || n.type !== 'richmenu' || !n.data || !n.data.richmenuId || !Array.isArray(n.data.buttons)) continue;
        const plan = planRichMenuWriteBack({ menuNodeId: n.id, buttons: n.data.buttons, nodes: list, edges, aliases });
        if (plan.changes.length === 0 && plan.errors.length === 0) continue;
        const name = n.data.name || n.data.richmenuId;
        for (const e of plan.errors) blockers.push(`選單「${name}」：${e.message}`);
        menus.push({ nodeId: n.id, name, plan });
    }

    const imagemaps = [];
    for (const n of list) {
        if (!n || n.type !== 'message_imagemap' || !n.data || !n.data.baseUrl || !Array.isArray(n.data.actions)) continue;
        const plan = planImagemapWriteBack({ imagemapNodeId: n.id, actions: n.data.actions, nodes: list, edges });
        if (plan.changes.length === 0 && plan.errors.length === 0) continue;
        const name = n.data.altText || n.data.title || n.data.baseUrl;
        for (const e of plan.errors) blockers.push(`Imagemap「${name}」：${e.message}`);
        imagemaps.push({ nodeId: n.id, name, plan });
    }

    // 選單按鈕要回的關鍵字：這次會發佈，或後台已經有。都沒有 → 客人按了沒反應，擋下來
    const known = new Set([
        ...rules.flatMap(r => keyNames(r.keyword)),
        ...(Array.isArray(publishedKeywords) ? publishedKeywords : []).flatMap(k => keyNames(k && k.keyword)),
    ]);
    for (const m of menus) {
        for (const c of m.plan.changes) {
            const key = replyKeyOf(c.after);
            if (key !== null && !known.has(key.trim().toLowerCase())) {
                blockers.push(`選單「${m.name}」按鈕 ${c.index + 1} 要回關鍵字「${key}」，但它還沒接任何回覆（文字／Flex／Imagemap）`);
            }
        }
    }

    return { rules, skipped, menus, imagemaps, blockers, empty: rules.length === 0 && menus.length === 0 && imagemaps.length === 0 };
}
