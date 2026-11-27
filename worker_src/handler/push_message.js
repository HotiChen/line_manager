import { jsonResponse } from "../lib/utils.js";
import { getAccessToken, pushMessage } from "../lib/line_api.js";
import { incrementMessageCount } from "../lib/message_stats.js";
import { openBotStore } from "../lib/bot_store.js";

export async function handleSendPushMessage(request, env, userId) {
    try {
        const { to, messages } = await request.json();

        if (!to || !messages || !Array.isArray(messages)) {
            return jsonResponse({ success: false, error: "Missing 'to' or 'messages' (array)" }, 400);
        }

        const token = await getAccessToken(env, userId);
        if (!token) {
            return jsonResponse({ success: false, error: "No active LINE token found" }, 401);
        }

        const store = await openBotStore(env, userId);

        // 🔹 變數替換邏輯 (Variable Replacement)
        // 取得會員資料
        const profile = await store.get('member', to);
        const memberName = profile ? (profile.name || profile.lineName || "朋友") : "朋友";

        // 台灣時間 (UTC+8)，與 lib/event_handler.js 一致，避免 Cloudflare Workers 預設 UTC 差 8 小時
        const twTime = new Date(Date.now() + 8 * 60 * 60 * 1000);
        const dateStr = `${twTime.getUTCFullYear()}/${twTime.getUTCMonth() + 1}/${twTime.getUTCDate()}`;
        const timeStr = `${String(twTime.getUTCHours()).padStart(2, '0')}:${String(twTime.getUTCMinutes()).padStart(2, '0')}`;
        const days = ['日', '一', '二', '三', '四', '五', '六'];
        const dayStr = days[twTime.getUTCDay()];

        // 處理每一則訊息
        const processedMessages = messages.map(msg => {
            const newMsg = { ...msg };

            // 替換函數
            const replaceVars = (str) => {
                if (typeof str !== 'string') return str;
                return str
                    .replace(/\(@name\)/g, memberName)
                    .replace(/\(@date\)/g, dateStr)
                    .replace(/\(@time\)/g, timeStr)
                    .replace(/\(@day\)/g, dayStr);
            };

            // 文字訊息
            if (newMsg.type === 'text') {
                newMsg.text = replaceVars(newMsg.text);
            }
            // Flex / Imagemap / 其他類型的 altText
            if (newMsg.altText) {
                newMsg.altText = replaceVars(newMsg.altText);
            }

            return newMsg;
        });

        const result = await pushMessage(token, to, processedMessages);

        // Track the message cost by actual message count
        await incrementMessageCount(store, 'push', processedMessages.length);

        return jsonResponse({ success: true, result });
    } catch (error) {
        console.error("[PushHandler] Error:", error && error.message);
        return jsonResponse({ success: false, error: "發送訊息失敗，請稍後再試" }, 500);
    }
}

export function route(request, env, userId, pathname) {
    if (pathname === "/api/send-message" && request.method === "POST") {
        return handleSendPushMessage(request, env, userId);
    }
    return jsonResponse({ success: false, error: "Not Found" }, 404);
}
