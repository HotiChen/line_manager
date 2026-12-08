import { jsonResponse } from "../lib/utils.js";
import { BotKeys } from "../lib/kv_schema.js";
import { resolveBotId } from "../lib/bot_context.js";

const usableBotId = (v) => typeof v === "string" && v !== "" && v !== "default" && !v.includes(":");

// Legacy KV Key helpers（向後相容舊流程，確保不遺失資料）
function legacyFlowKey(userId, botId, flowId) {
    return `flow_${userId}_${botId}_${flowId}`;
}
function legacyListKey(userId, botId) {
    return `flow_list_${userId}_${botId}`;
}

export function flowKeyFor(userId, botId, flowId) {
    return usableBotId(botId) ? BotKeys.flow(botId, flowId) : legacyFlowKey(userId, botId, flowId);
}
export function listKeyFor(userId, botId) {
    return usableBotId(botId) ? BotKeys.flowList(botId) : legacyListKey(userId, botId);
}
function versionPrefixFor(userId, botId, flowId) {
    return usableBotId(botId) ? `bot:${botId}:flow_version:${flowId}:` : `flow_version_${userId}_${botId}_${flowId}_`;
}
function versionKeyFor(userId, botId, flowId, ts) {
    return usableBotId(botId) ? BotKeys.flowVersion(botId, flowId, String(ts)) : `flow_version_${userId}_${botId}_${flowId}_${ts}`;
}

// 取得目前操作的 botId：優先 X-Bot-Id，其次透過 bot_context.resolveBotId 解析（支援多 OA 與團隊協作）
async function getActiveBotId(request, env, userId) {
    const headerBot = request.headers.get("X-Bot-Id");
    if (headerBot) {
        try { return decodeURIComponent(headerBot); } catch { return headerBot; }
    }
    const resolved = await resolveBotId(env, userId);
    if (resolved) return resolved;
    return "default";
}

export async function readFlowRaw(env, userId, botId, flowId) {
    const primary = await env.KV_LINE_STORAGE.get(flowKeyFor(userId, botId, flowId));
    if (primary !== null) return primary;
    if (usableBotId(botId)) {
        const legacy = await env.KV_LINE_STORAGE.get(legacyFlowKey(userId, botId, flowId));
        if (legacy !== null) return legacy;
        return env.KV_LINE_STORAGE.get(legacyFlowKey(userId, "default", flowId));
    }
    return null;
}

export async function readFlowIdList(env, userId, botId) {
    const primaryRaw = await env.KV_LINE_STORAGE.get(listKeyFor(userId, botId));
    const ids = new Set(primaryRaw ? JSON.parse(primaryRaw) : []);
    if (usableBotId(botId)) {
        for (const key of [legacyListKey(userId, botId), legacyListKey(userId, "default")]) {
            const raw = await env.KV_LINE_STORAGE.get(key);
            if (raw) {
                for (const id of JSON.parse(raw)) ids.add(id);
            }
        }
    }
    return Array.from(ids);
}

/**
 * POST /flow/save
 * Body: { id?, name, nodes, edges }
 * Creates or updates a flow in KV.
 */
export async function handleSaveFlow(request, env, userId) {
    let body;
    try {
        body = await request.json();
    } catch {
        return jsonResponse({ error: "Invalid JSON body" }, 400);
    }

    const { name, nodes, edges } = body;
    const botId = await getActiveBotId(request, env, userId);

    // Generate a new ID if none provided
    const flowId =
        body.id ||
        `flow_${userId}_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`;

    const now = new Date().toISOString();
    const flowData = {
        id: flowId,
        name: (name || "未命名流程").replace(/<[^>]*>/g, ''),
        botId,
        nodes: nodes || [],
        edges: edges || [],
        updatedAt: now,
        createdAt: body.createdAt || now,
    };

    // 加入基本驗證 (防負載攻擊)
    if (JSON.stringify(body).length > 1024 * 512) {
        return jsonResponse({ error: "Flow data too large (max 512KB)" }, 400);
    }
    if ((nodes || []).length > 200) {
        return jsonResponse({ error: "Too many nodes (max 200)" }, 400);
    }

    // Save the flow data (bot-scoped so team members share the same flows)
    await env.KV_LINE_STORAGE.put(
        flowKeyFor(userId, botId, flowId),
        JSON.stringify(flowData)
    );

    // ✅ 保存版本歷史 (保留 30 天)
    const versionKey = versionKeyFor(userId, botId, flowId, Date.now());
    await env.KV_LINE_STORAGE.put(versionKey, JSON.stringify(flowData), {
        expirationTtl: 60 * 60 * 24 * 30
    });

    // Update the list index
    const listKey = listKeyFor(userId, botId);
    const listRaw = await env.KV_LINE_STORAGE.get(listKey);
    const list = listRaw ? JSON.parse(listRaw) : [];
    if (!list.includes(flowId)) {
        list.push(flowId);
        await env.KV_LINE_STORAGE.put(listKey, JSON.stringify(list));
    }

    return jsonResponse({ success: true, flowId, updatedAt: now });
}

/**
 * GET /flow/list
 * Returns all flows (id + name + updatedAt) for the active bot.
 */
export async function handleListFlows(request, env, userId) {
    const botId = await getActiveBotId(request, env, userId);
    const ids = await readFlowIdList(env, userId, botId);

    // Fetch summary metadata for each flow
    const flows = await Promise.all(
        ids.map(async (id) => {
            const raw = await readFlowRaw(env, userId, botId, id);
            if (!raw) return null;
            const { id: fid, name, updatedAt, createdAt, nodes, edges } =
                JSON.parse(raw);
            return {
                id: fid,
                name,
                updatedAt,
                createdAt,
                nodeCount: (nodes || []).length,
                edgeCount: (edges || []).length,
            };
        })
    );

    const validFlows = flows.filter(Boolean);

    // 自動清理孤兒 ID：若有 flowId 在 index 但 KV 已不存在，順帶更新 index
    const listKey = listKeyFor(userId, botId);
    const primaryRaw = await env.KV_LINE_STORAGE.get(listKey);
    const primaryIds = primaryRaw ? JSON.parse(primaryRaw) : [];
    if (validFlows.length !== primaryIds.length && validFlows.length > 0) {
        const validIds = validFlows.map(f => f.id);
        await env.KV_LINE_STORAGE.put(listKey, JSON.stringify(validIds));
    }

    return jsonResponse({
        success: true,
        flows: validFlows,
    });
}

/**
 * GET /flow/get/:flowId
 * Returns full flow data (nodes + edges).
 */
export async function handleGetFlow(request, env, userId, flowId) {
    const botId = await getActiveBotId(request, env, userId);
    const raw = await readFlowRaw(env, userId, botId, flowId);

    if (!raw) {
        return jsonResponse({ error: "Flow not found" }, 404);
    }

    return jsonResponse({ success: true, flow: JSON.parse(raw) });
}

/**
 * DELETE /flow/delete/:flowId
 * Removes the flow and its entry from the list index.
 */
export async function handleDeleteFlow(request, env, userId, flowId) {
    const botId = await getActiveBotId(request, env, userId);

    await env.KV_LINE_STORAGE.delete(flowKeyFor(userId, botId, flowId));
    if (usableBotId(botId)) {
        await env.KV_LINE_STORAGE.delete(legacyFlowKey(userId, botId, flowId));
        await env.KV_LINE_STORAGE.delete(legacyFlowKey(userId, "default", flowId));
    }

    // Remove from list index
    const listKeys = usableBotId(botId)
        ? [listKeyFor(userId, botId), legacyListKey(userId, botId), legacyListKey(userId, "default")]
        : [listKeyFor(userId, botId)];
    for (const lk of listKeys) {
        const listRaw = await env.KV_LINE_STORAGE.get(lk);
        if (listRaw) {
            const list = JSON.parse(listRaw).filter((id) => id !== flowId);
            await env.KV_LINE_STORAGE.put(lk, JSON.stringify(list));
        }
    }

    return jsonResponse({ success: true, flowId });
}

/**
 * GET /flow/versions/:flowId
 * Returns version history for a flow (sorted newest first)
 */
export async function handleListVersions(request, env, userId, flowId) {
    const botId = await getActiveBotId(request, env, userId);
    const prefix = versionPrefixFor(userId, botId, flowId);
    const list = await env.KV_LINE_STORAGE.list({ prefix });

    const versions = await Promise.all(
        list.keys.map(async (key) => {
            const raw = await env.KV_LINE_STORAGE.get(key.name);
            if (!raw) return null;
            const data = JSON.parse(raw);
            return {
                timestamp: key.name.replace(prefix, ''),
                name: data.name,
                nodeCount: (data.nodes || []).length,
                edgeCount: (data.edges || []).length,
                updatedAt: data.updatedAt
            };
        })
    );

    const sorted = versions
        .filter(Boolean)
        .sort((a, b) => Number(b.timestamp) - Number(a.timestamp));

    return jsonResponse({ success: true, versions: sorted });
}

/**
 * GET /flow/version/:flowId/:timestamp
 * Returns full snapshot of a specific version for restore
 */
export async function handleGetVersion(request, env, userId, flowId, timestamp) {
    if (!/^\d+$/.test(timestamp)) {
        return jsonResponse({ error: "Invalid version timestamp" }, 400);
    }
    const botId = await getActiveBotId(request, env, userId);
    const raw = await env.KV_LINE_STORAGE.get(versionKeyFor(userId, botId, flowId, timestamp));
    if (!raw) {
        return jsonResponse({ error: "Version not found" }, 404);
    }
    return jsonResponse({ success: true, flow: JSON.parse(raw) });
}

/**
 * Router
 */
export function route(request, env, userId, pathname) {
    // GET /flow/list
    if (pathname === "/flow/list" && request.method === "GET") {
        return handleListFlows(request, env, userId);
    }

    // POST /flow/save
    if (pathname === "/flow/save" && request.method === "POST") {
        return handleSaveFlow(request, env, userId);
    }

    // GET /flow/get/:id
    const getMatch = pathname.match(/^\/flow\/get\/(.+)$/);
    if (getMatch && request.method === "GET") {
        return handleGetFlow(request, env, userId, getMatch[1]);
    }

    // DELETE /flow/delete/:id
    const deleteMatch = pathname.match(/^\/flow\/delete\/(.+)$/);
    if (deleteMatch && request.method === "DELETE") {
        return handleDeleteFlow(request, env, userId, deleteMatch[1]);
    }

    // GET /flow/versions/:id
    const versionsMatch = pathname.match(/^\/flow\/versions\/(.+)$/);
    if (versionsMatch && request.method === "GET") {
        return handleListVersions(request, env, userId, versionsMatch[1]);
    }

    // GET /flow/version/:id/:timestamp
    const versionGetMatch = pathname.match(/^\/flow\/version\/([^/]+)\/(\d+)$/);
    if (versionGetMatch && request.method === "GET") {
        return handleGetVersion(request, env, userId, versionGetMatch[1], versionGetMatch[2]);
    }

    return jsonResponse({ error: "Invalid flow route" }, 404);
}
