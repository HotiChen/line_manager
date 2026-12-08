/**
 * POST /member/richmenu/unlink  { memberId }
 *
 * 解除某位好友的「個人選單」，讓他回到預設選單。
 *
 * 為什麼需要：LINE 上綁給個人的選單優先於預設選單。好友按過一次「Rich Menu 切換」
 * 按鈕、或被分眾規則套過，之後預設怎麼換他都看不到。
 *
 * 這個帳號有分眾規則且這位好友符合時，照樣解除，但回 willRelink:true ——
 * 他下次互動或標籤變動時會被規則綁回去，畫面要講清楚。
 */
import { jsonResponse } from '../lib/utils.js';
import { openBotStore } from '../lib/bot_store.js';
import { V1Keys } from '../lib/kv_schema.js';
import { getCurrentAccessToken } from '../lib/token_store.js';
import { resolveRichMenuId } from '../lib/segmented_richmenu_logic.js';
import { withPermission } from '../middleware/permission.js';

const LINE_USER_ID = /^U[0-9a-f]{32}$/;

async function unlinkHandler(request, env, userId, botId) {
    let body;
    try { body = await request.json(); } catch { body = null; }
    const memberId = body && typeof body.memberId === 'string' ? body.memberId : '';
    if (!LINE_USER_ID.test(memberId)) {
        return jsonResponse({ success: false, error: 'bad_member', message: '這不是 LINE 好友（測試會員沒有選單可解除）' }, 400);
    }

    const store = await openBotStore(env, userId);
    if (!store.botId || store.botId !== botId) {
        return jsonResponse({ success: false, error: 'bot_mismatch', message: '目前選的帳號和 token 不一致，請重新選一次帳號' }, 409);
    }
    // 自己有 token 的人：目前 token 必須屬於這個帳號（團隊成員沒有自己的 token，走共用路徑）
    const project = await env.KV_LINE_STORAGE.get(V1Keys.currentToken(userId));
    const map = (await env.KV_LINE_STORAGE.get(V1Keys.accessTokens(userId), { type: 'json' })) || {};
    const info = project ? map[project] : null;
    if (info && typeof info === 'object' && info.destination && info.destination !== botId) {
        return jsonResponse({ success: false, error: 'bot_mismatch', message: '目前選的帳號和 token 不一致，請重新選一次帳號' }, 409);
    }

    const profile = await store.get('member', memberId);
    if (!profile) return jsonResponse({ success: false, error: 'not_found', message: '這個帳號沒有這位好友' }, 404);

    const token = await getCurrentAccessToken(env, userId);
    if (!token) return jsonResponse({ success: false, error: 'no_token', message: '目前的帳號沒有 token' }, 409);

    const res = await fetch(`https://api.line.me/v2/bot/user/${memberId}/richmenu`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${token}` },
    });
    if (!res.ok) {
        let detail = '';
        try { detail = (await res.text()).slice(0, 300); } catch { /* ignore */ }
        console.error(`[member_richmenu] unlink failed ${res.status}`);
        return jsonResponse({ success: false, error: 'line_error', message: `LINE 拒絕（${res.status}）${detail}` }, 502);
    }

    const rules = await store.getOr('segmentedRichMenuRules', []);
    const segments = Array.isArray(profile.productSegments) ? profile.productSegments : [];
    const willRelink = Array.isArray(rules) && rules.length > 0
        && resolveRichMenuId(rules, { tags: profile.tags || [], segments }) !== null;

    return jsonResponse({ success: true, willRelink });
}

export const handleUnlinkMemberRichMenu = withPermission(unlinkHandler);
