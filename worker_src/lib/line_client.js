/**
 * LINE API Client 封裝
 */
import * as logger from '../utils/logger.js';
import { openBotStore } from './bot_store.js';

/**
 * 取得 LINE 使用者 Profile
 * 
 * Pre-conditions:
 * - lineUserId 與 accessToken 不可為空
 * Post-conditions:
 * - 成功回傳 profile 物件，失敗或無效參數回傳 null
 */
export async function getLineUserProfile(lineUserId, accessToken) {
    if (!lineUserId || !accessToken) {
        logger.warn('PROFILE', '缺少 lineUserId 或 accessToken，提早放棄請求');
        return null;
    }

    try {
        const res = await fetch(`https://api.line.me/v2/bot/profile/${lineUserId}`, {
            headers: { 'Authorization': `Bearer ${accessToken}` }
        });
        if (!res.ok) {
            logger.warn('PROFILE', `取得使用者資料失敗: ${res.status}`);
            return null;
        }
        const profile = await res.json();
        logger.info('PROFILE', `使用者: ${profile.displayName}`);
        return profile;
    } catch (err) {
        logger.error('PROFILE', '取得使用者資料失敗', err);
        return null;
    }
}

/**
 * 格式化回覆訊息 (將內部格式轉為 LINE 格式)
 * 
 * Pre-conditions:
 * - reply 必須包含 type 屬性
 * Post-conditions:
 * - 回傳符合 Messaging API 的格式，不支援類型回傳 null
 */
export async function formatReplyMessage(reply, env, userId) {
    if (!reply || typeof reply !== 'object' || !reply.type) {
        logger.warn('LINE_CLIENT', '無效的 reply 物件或缺少 type，格式化終止');
        return null;
    }

    switch (reply.type) {
        case 'text':
            return { type: 'text', text: reply.text };

        case 'image': {
            // 回覆編輯器的圖片（先上傳到 /media/f/，Tim 2026-12-08）；LINE 只收 https
            const url = typeof reply.url === 'string' ? reply.url : '';
            if (!url.startsWith('https://')) {
                logger.warn('LINE_CLIENT', '圖片回覆沒有 https 網址，略過');
                return null;
            }
            return { type: 'image', originalContentUrl: url, previewImageUrl: url };
        }

        case 'flex': {
            let contents = reply.contents;
            // 如果只有 id，嘗試從 KV 抓取
            if (!contents && reply.id) {
                // 原本讀的是 `bot:${userId}:flex_list` —— 把 userId 放進了 botId 的
                // 位置，所以這個 key 永遠對不到任何東西（真正的 key 是
                // `bot:${botId}:flex_list` 或舊的 `flex_list_${userId}`）。
                // 結果是：webhook 回覆裡用 id 指定的 Flex 訊息一律被當成內容缺失丟掉。
                const store = await openBotStore(env, userId);
                const flexList = await store.getOr('flexList', []);
                const found = Array.isArray(flexList) ? flexList.find(f => f.id === reply.id) : null;
                if (found) contents = found.contents;
            }
            if (!contents) {
                logger.warn('LINE_CLIENT', `Flex 訊息內容缺失: ${reply.id || '未知 ID'}`);
                return null;
            }
            return {
                type: 'flex',
                altText: reply.altText || '您收到了一則 Flex 訊息',
                contents: contents
            };
        }

        case 'imagemap': {
            // LINE 會去抓 `baseUrl/<尺寸>`（/1040、/700…）。
            // FEAT-012 之後我們自己的 /media/f/ 直接處理那些尾碼，不必再繞外部 worker；
            // 舊的（WordPress 上的）圖片網址給不了那種路徑，所以維持原本的重導向。
            const baseUrl = reply.baseUrl || '';

            // 區域與尺寸以儲存的那一份為準（跟上面 Flex 用 id 回查是同一個理由）：
            // 關鍵字規則裡的 imagemap 是「設定當下的快照」，之後在圖文訊息編輯器或
            // Flow Designer 改了區域，不回查的話客人點到的還是舊動作 —— 後台看起來
            // 存好了，手機上卻沒變。找不到（已刪除）或讀不到就沿用快照，不讓整則壞掉。
            let actions = reply.actions;
            let baseSize = reply.baseSize;
            if (baseUrl && env && userId) {
                try {
                    const store = await openBotStore(env, userId);
                    const list = await store.getOr('imagemaps', []);
                    const found = Array.isArray(list) ? list.find(i => i && i.baseUrl === baseUrl) : null;
                    if (found && Array.isArray(found.actions)) {
                        actions = found.actions;
                        if (found.baseSize) baseSize = found.baseSize;
                    }
                } catch (err) {
                    logger.warn('LINE_CLIENT', `回查圖文訊息失敗，沿用關鍵字裡的快照: ${err.message || err}`);
                }
            }

            const isOwnMedia = baseUrl.includes('/media/f/');
            const finalBaseUrl = (baseUrl.startsWith('http') && !isOwnMedia)
                ? "https://pinti-line-imagemap-url-redirect.hotichen.workers.dev/?uri=" + baseUrl.replace(/\.jpg$/, "")
                : baseUrl;

            return {
                type: 'imagemap',
                baseUrl: finalBaseUrl,
                altText: reply.altText || '您收到了一則圖卡訊息',
                baseSize,
                actions
            };
        }

        default:
            logger.warn('LINE_CLIENT', `不支援的訊息類型: ${reply.type}`);
            return null;
    }
}

// LINE 的 imagemap 只接受這三種 action；放別的進去，**整則訊息**會被 400 拒收，
// 客人什麼都看不到。參考 https://developers.line.biz/en/reference/messaging-api/#imagemap-message
const IMAGEMAP_ACTION_TYPES = ['uri', 'message', 'clipboard'];

/**
 * 正規化 Imagemap Actions：keyword 轉成 message，LINE 不接受的型別（例如 postback）直接丟掉。
 *
 * 丟掉而不是整則不送 —— 舊資料裡的一格 postback 不該讓整張圖文訊息發不出去。
 *
 * Pre-conditions:
 * - 無特別限制
 */
export function normalizeImagemapActions(msg) {
    if (!msg || typeof msg !== 'object' || msg.type !== 'imagemap' || !Array.isArray(msg.actions)) {
        return msg;
    }

    const normalizedMsg = { ...msg };
    const dropped = [];
    normalizedMsg.actions = msg.actions
        .map(action => {
            // 如果 type 是 keyword，轉為 message
            if (action && action.type === 'keyword') {
                return { ...action, type: 'message', text: action.text || action.keyword };
            }
            return action;
        })
        .filter(action => {
            const ok = action && IMAGEMAP_ACTION_TYPES.includes(action.type);
            if (!ok && action) dropped.push(action.type);
            return ok;
        });

    if (dropped.length > 0) {
        logger.warn('LINE_CLIENT', `Imagemap 有 ${dropped.length} 個 LINE 不支援的 action 被略過: ${dropped.join(', ')}`);
    }

    return normalizedMsg;
}

/**
 * 發送回覆 (具備重試機制)
 * 
 * Pre-conditions:
 * - replyToken, messages, accessToken 皆不可為空
 */
export async function replyWithRetry(replyToken, messages, accessToken, retryCount = 1) {
    if (!replyToken || !messages || !accessToken) {
        logger.error('LINE_API', '缺少發送回覆的必要參數 (replyToken / messages / accessToken)');
        throw new Error('LINE API 發送回覆缺少必要參數');
    }

    const url = 'https://api.line.me/v2/bot/message/reply';

    for (let i = 0; i <= retryCount; i++) {
        try {
            const res = await fetch(url, {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    'Authorization': `Bearer ${accessToken}`
                },
                body: JSON.stringify({ replyToken, messages })
            });

            if (res.ok) {
                logger.info('LINE_API', '回覆發送成功');
                return true;
            }

            const err = await res.text();
            logger.error('LINE_API', `回覆發送失敗 (嘗試 ${i + 1}): ${res.status} ${err}`);

            if (i < retryCount) {
                await new Promise(r => setTimeout(r, 500)); // 等待 500ms 重試
            }
        } catch (err) {
            logger.error('LINE_API', `網路錯誤 (嘗試 ${i + 1})`, err);
            if (i < retryCount) {
                await new Promise(r => setTimeout(r, 500));
            }
        }
    }

    throw new Error('LINE API 回覆失敗且重試耗盡');
}

/**
 * 將 Rich Menu 綁定給特定使用者
 * @param {string} lineUserId LINE 使用者 ID
 * @param {string} richMenuId Rich Menu ID
 * @param {string} accessToken LINE Access Token
 * 
 * Pre-conditions:
 * - lineUserId, richMenuId, accessToken 皆不可為空
 */
export async function linkRichMenuToUser(lineUserId, richMenuId, accessToken) {
    if (!lineUserId || !richMenuId || !accessToken) {
        logger.warn('LINE_API', '綁定選單缺少必要參數，提早中斷');
        return false;
    }

    const url = `https://api.line.me/v2/bot/user/${lineUserId}/richmenu/${richMenuId}`;
    try {
        const res = await fetch(url, {
            method: 'POST',
            headers: { 'Authorization': `Bearer ${accessToken}` }
        });

        if (res.ok) {
            logger.info('LINE_API', `Rich Menu 連結成功: ${lineUserId} -> ${richMenuId}`);
            return true;
        }

        const err = await res.text();
        logger.error('LINE_API', `Rich Menu 連結失敗: ${res.status} ${err}`);
        return false;
    } catch (err) {
        logger.error('LINE_API', 'Rich Menu 連結發生網路錯誤', err);
        return false;
    }
}

/**
 * 用 Rich Menu alias 查出 richMenuId。
 * @returns {Promise<string|null>} 找不到、失敗或參數不全時回 null
 */
export async function getRichMenuIdByAlias(aliasId, accessToken) {
    if (!aliasId || !accessToken) return null;
    try {
        const res = await fetch(`https://api.line.me/v2/bot/richmenu/alias/${encodeURIComponent(aliasId)}`, {
            headers: { 'Authorization': `Bearer ${accessToken}` }
        });
        if (!res.ok) {
            if (res.status !== 404) logger.error('LINE_API', `查詢 Rich Menu alias 失敗: ${res.status}`);
            return null;
        }
        const body = await res.json();
        return typeof body.richMenuId === 'string' && body.richMenuId ? body.richMenuId : null;
    } catch (err) {
        logger.error('LINE_API', `查詢 Rich Menu alias 發生網路錯誤: ${err && err.message}`);
        return null;
    }
}

/**
 * 取消使用者的特定 Rich Menu 綁定
 * @param {string} lineUserId LINE 使用者 ID
 * @param {string} accessToken LINE Access Token
 * 
 * Pre-conditions:
 * - lineUserId 與 accessToken 不可為空
 */
export async function unlinkRichMenuFromUser(lineUserId, accessToken) {
    if (!lineUserId || !accessToken) {
        logger.warn('LINE_API', '解除綁定選單缺少必要參數，提早中斷');
        return false;
    }

    const url = `https://api.line.me/v2/bot/user/${lineUserId}/richmenu`;
    try {
        const res = await fetch(url, {
            method: 'DELETE',
            headers: { 'Authorization': `Bearer ${accessToken}` }
        });

        if (res.ok) {
            logger.info('LINE_API', `Rich Menu 取消連結成功: ${lineUserId}`);
            return true;
        }

        const err = await res.text();
        logger.error('LINE_API', `Rich Menu 取消連結失敗: ${res.status} ${err}`);
        return false;
    } catch (err) {
        logger.error('LINE_API', 'Rich Menu 取消連結發生網路錯誤', err);
        return false;
    }
}
