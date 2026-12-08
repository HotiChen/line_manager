/**
 * Flex 編輯器第 3 步（Tim 2026-12-08）：存檔、同步前檢查會被 LINE 退回的地方。
 *
 * errors：LINE 一定會拒收（必填沒填、值不合法、按鈕沒動作、bubble 超過 12 張…）→ 擋住存檔與同步。
 * warnings：可能有問題但不一定（JSON 太大、未知的元件）→ 只提醒。
 * 每一筆帶 path，畫面上點了就選到那個元件。
 */
import { listNodes, nodeLabel } from './flex_path.js';
import { propsFor, checkProp, readProp, actionProblem, ACTION_TYPES } from './flex_schema.js';
import { MAX_BUBBLES, childTypesOf } from './flex_ops.js';

const KNOWN = new Set(['bubble', 'carousel', 'box', 'text', 'span', 'image', 'button', 'icon', 'separator', 'filler', 'spacer', 'video']);

/** LINE 文件寫的 JSON 大小上限（以 UTF-8 計）；超過只提醒，實際以 LINE 回應為準 */
export const SIZE_WARN_BYTES = 30 * 1024;

function bytesOf(obj) {
    return new TextEncoder().encode(JSON.stringify(obj)).length;
}

export function flexProblems(root) {
    const errors = [];
    const warnings = [];
    const add = (list, path, node, message) => list.push({ path, label: node ? nodeLabel(node, path) : '', message });

    if (!root || typeof root !== 'object' || (root.type !== 'bubble' && root.type !== 'carousel')) {
        add(errors, [], null, '最外層要是 bubble 或 carousel');
        return { errors, warnings };
    }
    if (root.type === 'carousel') {
        const n = Array.isArray(root.contents) ? root.contents.length : 0;
        if (n === 0) add(errors, [], null, 'carousel 裡至少要有一張 bubble');
        if (n > MAX_BUBBLES) add(errors, [], null, `carousel 最多 ${MAX_BUBBLES} 張 bubble（現在 ${n} 張）`);
        (root.contents || []).forEach((b, i) => {
            if (!b || b.type !== 'bubble') add(errors, ['contents', i], b, 'carousel 裡只能放 bubble');
        });
    }

    for (const { path, node } of listNodes(root)) {
        if (node.type === 'carousel') continue;
        if (!KNOWN.has(node.type)) {
            add(warnings, path, node, `不認得的元件「${node.type}」，LINE 可能不收`);
            continue;
        }
        for (const prop of propsFor(node.type)) {
            const value = readProp(node, prop.key);
            // 有 span 的 text：LINE 不看 text 本身，可以空
            if (prop.key === 'text' && node.type === 'text' && Array.isArray(node.contents) && node.contents.length) continue;
            const r = checkProp(prop, value === undefined ? null : value);
            if (!r.ok) add(errors, path, node, `${prop.label}：${r.error}`);
        }
        if (ACTION_TYPES.includes(node.type)) {
            const p = actionProblem(node.type, node.action || null);
            if (p) add(errors, path, node, p);
        }
        // 子元件放錯地方（例如 vertical box 裡放 icon）
        const allowed = childTypesOf(node);
        if (allowed.length && Array.isArray(node.contents)) {
            node.contents.forEach((c, i) => {
                if (c && typeof c === 'object' && KNOWN.has(c.type) && !allowed.includes(c.type)) {
                    add(errors, [...path, 'contents', i], c, `${node.type === 'text' ? '文字' : `${node.layout || 'vertical'} box`}裡不能放 ${c.type}`);
                }
            });
        }
    }

    if (bytesOf(root) > SIZE_WARN_BYTES) {
        add(warnings, [], null, `JSON 有 ${(bytesOf(root) / 1024).toFixed(1)} KB，可能超過 LINE 的大小上限`);
    }
    return { errors, warnings };
}
