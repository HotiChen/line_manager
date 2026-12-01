/**
 * owner_push — 「通知攝影師」要推給誰（LM-5D）
 *
 * 為什麼不能直接用 owner 的 id：owner 的 id（bot:{botId}:owner）是 LM 後台 LINE Login 給的，
 * 它屬於 LM 登入 channel 的 Provider；官方帳號收到的 userId 屬於 OA 自己的 Provider。
 * LINE 的 userId 依 Provider 而不同，兩者不會相等，拿登入 id 去推 OA 一定送不到（2026-12-01 實測）。
 *
 * 做法（和客人綁定同一個思路：由 OA 收到的訊息認人）：
 *   1. owner 在後台按「設定接收通知的 LINE」→ issueOwnerPushCode：產生一次性碼，KV 只存雜湊，15 分鐘，每個 bot 一組
 *   2. owner 用手機 LINE 把碼傳給這個 OA → webhook 的 tryClaimOwnerPush：比對成功就記下「這個 OA 給的 userId」
 *   3. 5B（notify-owner）與 5C（lm:contact）都經 readOwnerPushTarget 取收件人
 *
 * 收件人只在「認領時的 owner 仍是這個 bot 的 owner」時有效；owner 換人 → 失效，要新 owner 重新認領。
 * 碼只在送到「產生它的那個 OA」才算數（以 webhook 的 destination 查碼，沒有跨 bot 的查詢）。
 * LINE userId 與碼不進 log、不進任何回應。
 */
import { BotKeys } from './kv_schema.js';
import { resolveOwner } from './bot_context.js';
import { sha256Hex, timingSafeEqual } from './crypto_util.js';

export const OWNER_PUSH_CODE_TTL_MS = 15 * 60 * 1000;
/** Crockford base32（去掉 I、L、O、U） */
const ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
const CH = '[0-9A-HJKMNP-TV-Z]';
/** LMN-XXXX-XXXX-XXXX（12 字 = 60 bit）；與客人的綁定碼（LM-…）不會互相吃到 */
export const OWNER_PUSH_CODE_RE = new RegExp(`^LMN-?(?:${CH}{4}-?${CH}{4}-?${CH}{4})$`, 'i');

export const OWNER_PUSH_CLAIMED_TEXT = '已設定完成：之後客人的通知（選片完成、聯絡攝影師等）會傳到這個 LINE。';
export const OWNER_PUSH_INVALID_TEXT = '這組碼無效或已過期，請回到後台重新產生。';

const usable = (v) => typeof v === 'string' && v !== '' && v.length <= 128 && !v.includes(':');

/** 文字是不是一組通知碼；是 → 正規化成 LMN-XXXXXXXXXXXX（大寫、去掉連字號），不是 → null */
export function normalizeOwnerPushCode(text) {
    if (typeof text !== 'string' || text.length > 64) return null;
    const t = text.trim();
    if (!OWNER_PUSH_CODE_RE.test(t)) return null;
    return 'LMN-' + t.toUpperCase().replace(/^LMN-?/, '').replace(/-/g, '');
}

function randomCodeBody() {
    const bytes = crypto.getRandomValues(new Uint8Array(12));
    return Array.from(bytes, (b) => ALPHABET[b & 31]).join('');
}

const hexBytes = (hex) => new TextEncoder().encode(hex);

/**
 * 產生一組新的通知碼（取代這個 bot 先前未用的碼）。只給 bot 的 owner 本人。
 * @returns {Promise<{code: string, expiresAt: number}|null>} 不是 owner → null
 */
export async function issueOwnerPushCode(env, botId, userId, now = Date.now()) {
    if (!usable(botId) || !usable(userId)) return null;
    const owner = await resolveOwner(env, botId);
    if (!owner || owner !== userId) return null;
    const body = randomCodeBody();
    const code = `LMN-${body.slice(0, 4)}-${body.slice(4, 8)}-${body.slice(8)}`;
    const expiresAt = now + OWNER_PUSH_CODE_TTL_MS;
    await env.KV_LINE_STORAGE.put(
        BotKeys.ownerPushCode(botId),
        JSON.stringify({ hash: await sha256Hex(`LMN-${body}`), ownerId: owner, expiresAt }),
        { expirationTtl: Math.ceil(OWNER_PUSH_CODE_TTL_MS / 1000) + 60 },
    );
    return { code, expiresAt };
}

/**
 * webhook：1 對 1 聊天室傳來的文字若是一組通知碼，就處理它。
 * 不像通知碼 → { handled: false }（零 KV 讀取，照原流程走關鍵字）。
 * 像通知碼 → 一定 handled（不再跑關鍵字），replyText 說成功或失敗。任何例外 → 失敗的回覆，不丟錯。
 */
export async function tryClaimOwnerPush(env, { botId, lineUserId, text, now = Date.now() } = {}) {
    const code = normalizeOwnerPushCode(text);
    if (code === null) return { handled: false };
    const fail = { handled: true, claimed: false, replyText: OWNER_PUSH_INVALID_TEXT };
    try {
        if (!usable(botId) || !usable(lineUserId) || !env || !env.KV_LINE_STORAGE) return fail;
        const kv = env.KV_LINE_STORAGE;
        const pending = await kv.get(BotKeys.ownerPushCode(botId), { type: 'json' });
        if (!pending || typeof pending.hash !== 'string' || !(pending.expiresAt > now)) return fail;
        if (!timingSafeEqual(hexBytes(await sha256Hex(code)), hexBytes(pending.hash))) return fail;
        // 產生碼之後 owner 換人 → 這組碼作廢
        const owner = await resolveOwner(env, botId);
        if (!owner || owner !== pending.ownerId) {
            await kv.delete(BotKeys.ownerPushCode(botId));
            return fail;
        }
        await kv.put(BotKeys.ownerPush(botId), JSON.stringify({ lineUserId, ownerId: owner, setAt: now }));
        await kv.delete(BotKeys.ownerPushCode(botId));
        return { handled: true, claimed: true, replyText: OWNER_PUSH_CLAIMED_TEXT };
    } catch (err) {
        console.error('[owner_push] claim failed:', err && err.message);
        return fail;
    }
}

/**
 * 通知攝影師的收件人（這個 OA 的 webhook 給的 userId）。沒有認領、owner 已換人、KV 壞掉 → null。
 * 回傳值只在呼叫端 handler 內使用，不可進回應、稽核或 log。
 */
export async function readOwnerPushTarget(env, botId) {
    try {
        if (!usable(botId) || !env || !env.KV_LINE_STORAGE) return null;
        const rec = await env.KV_LINE_STORAGE.get(BotKeys.ownerPush(botId), { type: 'json' });
        if (!rec || !usable(rec.lineUserId) || !usable(rec.ownerId)) return null;
        const owner = await resolveOwner(env, botId);
        return owner && owner === rec.ownerId ? rec.lineUserId : null;
    } catch (err) {
        console.error('[owner_push] read failed:', err && err.message);
        return null;
    }
}

/** 後台顯示用：{ configured, setAt, pendingUntil }（不含任何 LINE userId） */
export async function ownerPushStatus(env, botId, now = Date.now()) {
    const kv = env.KV_LINE_STORAGE;
    const [target, pending] = await Promise.all([
        readOwnerPushTarget(env, botId),
        kv.get(BotKeys.ownerPushCode(botId), { type: 'json' }),
    ]);
    const rec = target ? await kv.get(BotKeys.ownerPush(botId), { type: 'json' }) : null;
    return {
        configured: Boolean(target),
        setAt: rec && Number.isFinite(rec.setAt) ? rec.setAt : null,
        pendingUntil: pending && pending.expiresAt > now ? pending.expiresAt : null,
    };
}

/** 取消：清掉收件人與等待中的碼 */
export async function clearOwnerPush(env, botId) {
    const kv = env.KV_LINE_STORAGE;
    await kv.delete(BotKeys.ownerPush(botId));
    await kv.delete(BotKeys.ownerPushCode(botId));
}
