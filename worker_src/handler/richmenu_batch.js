/**
 * 批次換選單（owner 限定）
 *
 *   POST /richmenu/batch-replace  { from, to }
 *     綁在選單 from 的每一位好友，一次改綁到 to（LINE richmenu batch control，非同步）。
 *     from 不刪。分眾規則裡指 from 的一起改指 to —— 不然那些人下次互動又被規則綁回 from。
 *     只動「個人綁定」：看預設選單的人不受影響，預設要另外設（fromIsDefault 提醒）。
 *   GET  /richmenu/batch-progress?requestId=...   查 LINE 的處理進度
 */
import { jsonResponse } from '../lib/utils.js';
import { openBotStore } from '../lib/bot_store.js';
import { V1Keys } from '../lib/kv_schema.js';
import { getAccessTokenForProject } from '../lib/token_store.js';
import { withPermission } from '../middleware/permission.js';
import { getDefaultRichMenuId, lineError } from './richmenu.js';

const LINE_API = 'https://api.line.me/v2/bot';
const RICH_MENU_ID = /^richmenu-[0-9a-zA-Z]{1,64}$/;

async function resolveTarget(env, userId, botId) {
    const store = await openBotStore(env, userId);
    if (!store.botId || store.botId !== botId) return { error: 'bot_mismatch' };
    const project = await env.KV_LINE_STORAGE.get(V1Keys.currentToken(userId));
    const map = (await env.KV_LINE_STORAGE.get(V1Keys.accessTokens(userId), { type: 'json' })) || {};
    const info = project ? map[project] : null;
    if (!info || typeof info !== 'object' || info.destination !== botId) return { error: 'bot_mismatch' };
    const token = await getAccessTokenForProject(env, userId, project);
    if (!token) return { error: 'no_token' };
    return { store, token };
}

const mismatch = (error) => jsonResponse({
    success: false, error,
    message: error === 'no_token' ? '目前的帳號沒有 token' : '目前選的帳號和 token 不一致，請重新選一次帳號',
}, 409);

async function replaceHandler(request, env, userId, botId) {
    let body;
    try { body = await request.json(); } catch { body = {}; }
    const from = body && typeof body.from === 'string' ? body.from : '';
    const to = body && typeof body.to === 'string' ? body.to : '';
    if (!RICH_MENU_ID.test(from) || !RICH_MENU_ID.test(to) || from === to) {
        return jsonResponse({ success: false, error: 'bad_request', message: '請選兩個不同的選單' }, 400);
    }

    const target = await resolveTarget(env, userId, botId);
    if (target.error) return mismatch(target.error);
    const { store, token } = target;

    const listRes = await fetch(`${LINE_API}/richmenu/list`, { headers: { Authorization: `Bearer ${token}` } });
    if (!listRes.ok) {
        return jsonResponse({ success: false, error: 'line_error', message: (await lineError(listRes, '讀取選單列表失敗')).message }, 502);
    }
    const { richmenus = [] } = await listRes.json();
    const ids = new Set(richmenus.map(m => m.richMenuId));
    if (!ids.has(from) || !ids.has(to)) {
        return jsonResponse({ success: false, error: 'not_found', message: '選單不在目前這個帳號' }, 400);
    }

    const batchRes = await fetch(`${LINE_API}/richmenu/batch`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ operations: [{ type: 'link', from, to }] }),
    });
    if (!batchRes.ok) {
        return jsonResponse({ success: false, error: 'line_error', message: (await lineError(batchRes, '批次換選單失敗')).message }, 502);
    }
    const requestId = batchRes.headers.get('x-line-request-id') || '';

    // LINE 已接受，才改規則
    let rulesRepointed = 0;
    let rulesError = null;
    try {
        const rules = await store.getOr('segmentedRichMenuRules', []);
        if (Array.isArray(rules)) {
            const next = rules.map(r => {
                if (r && r.richMenuId === from) { rulesRepointed++; return { ...r, richMenuId: to }; }
                return r;
            });
            if (rulesRepointed > 0) await store.put('segmentedRichMenuRules', next);
        }
    } catch (err) {
        rulesError = `好友已在換，但分眾規則沒改成功：${err.message}`;
    }

    const defaultId = await getDefaultRichMenuId(token);
    return jsonResponse({ success: true, requestId, rulesRepointed, rulesError, fromIsDefault: defaultId === from });
}

async function progressHandler(request, env, userId, botId) {
    const requestId = new URL(request.url).searchParams.get('requestId') || '';
    if (!/^[0-9a-zA-Z-]{1,64}$/.test(requestId)) {
        return jsonResponse({ success: false, error: 'bad_request' }, 400);
    }
    const target = await resolveTarget(env, userId, botId);
    if (target.error) return mismatch(target.error);
    const res = await fetch(`${LINE_API}/richmenu/progress/batch?requestId=${encodeURIComponent(requestId)}`, {
        headers: { Authorization: `Bearer ${target.token}` },
    });
    if (!res.ok) {
        return jsonResponse({ success: false, error: 'line_error', message: (await lineError(res, '查詢進度失敗')).message }, 502);
    }
    const data = await res.json();
    return jsonResponse({ success: true, phase: data.phase, acceptedTime: data.acceptedTime, completedTime: data.completedTime });
}

export const handleBatchReplace = withPermission(replaceHandler, 'owner');
export const handleBatchProgress = withPermission(progressHandler, 'owner');
