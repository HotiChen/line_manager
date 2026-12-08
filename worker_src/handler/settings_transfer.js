/**
 * 設定匯出／匯入
 *
 *   GET  /transfer/export   目前帳號的設定 → 一個 JSON 檔
 *   POST /transfer/import   把檔案加進目前帳號（一律新增、不覆蓋）
 *   GET  /transfer/report   最近一次匯入的報告
 *
 * 規則見 lib/settings_transfer.js。只有 owner 能用：匯入會在 LINE 上建選單，
 * 匯出會帶走全部設定。
 *
 * 帳號一致性：權限檢查用的 botId（X-Bot-Id 或 currentBotId）、bot_store 的 botId、
 * 目前 token 所屬的帳號，三者必須是同一個。任一不同就拒絕 —— 否則可能把 A 帳號的
 * 選單建到 B 帳號、或把設定寫進另一個帳號的命名空間。
 */
import { jsonResponse } from '../lib/utils.js';
import { openBotStore } from '../lib/bot_store.js';
import { BotKeys, V1Keys } from '../lib/kv_schema.js';
import { getAccessTokenForProject } from '../lib/token_store.js';
import { withPermission } from '../middleware/permission.js';
import { readFlowIdList, readFlowRaw, flowKeyFor, listKeyFor } from './flow.js';
import {
    BUNDLE_FORMAT,
    BUNDLE_VERSION,
    SETTING_RESOURCES,
    mergeSettings,
    findPending,
    remapStrings,
    exportRichMenus,
    importRichMenus,
} from '../lib/settings_transfer.js';

/** 匯入檔上限（選單圖是 base64，一張最多 1MB） */
const MAX_IMPORT_BYTES = 30 * 1024 * 1024;

const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

async function resolveTarget(env, userId, botId) {
    const store = await openBotStore(env, userId);
    if (!store.botId || store.botId !== botId) return { error: 'bot_mismatch' };

    const project = await env.KV_LINE_STORAGE.get(V1Keys.currentToken(userId));
    const map = (await env.KV_LINE_STORAGE.get(V1Keys.accessTokens(userId), { type: 'json' })) || {};
    const info = project ? map[project] : null;
    if (!isObj(info) || info.destination !== botId) return { error: 'bot_mismatch' };

    const token = await getAccessTokenForProject(env, userId, project);
    if (!token) return { error: 'no_token' };
    return { store, token, displayName: info.displayName || project };
}

function targetError(error) {
    const message = error === 'no_token'
        ? '目前的帳號沒有 token，請先到個人設定加入官方帳號'
        : '目前選的帳號和 token 不一致，請重新選一次帳號再試';
    return jsonResponse({ error, message }, 409);
}

async function readSettings(store) {
    const out = {};
    for (const r of SETTING_RESOURCES) {
        const fallback = r === 'welcome' || r === 'tierConfig' ? null : [];
        out[r] = await store.getOr(r, fallback);
    }
    return out;
}

async function readFlows(env, userId, botId) {
    const flows = [];
    for (const id of await readFlowIdList(env, userId, botId)) {
        const raw = await readFlowRaw(env, userId, botId, id);
        if (!raw) continue;
        try { flows.push(JSON.parse(raw)); } catch { /* 壞掉的 flow 不匯出 */ }
    }
    return flows;
}

async function exportHandler(request, env, userId, botId) {
    const target = await resolveTarget(env, userId, botId);
    if (target.error) return targetError(target.error);

    let richmenus;
    try {
        richmenus = await exportRichMenus(target.token);
    } catch (err) {
        console.error('[transfer] export richmenus failed:', err.message);
        return jsonResponse({ error: 'line_error', message: `讀取 Rich Menu 失敗：${err.message}` }, 502);
    }

    return jsonResponse({
        format: BUNDLE_FORMAT,
        v: BUNDLE_VERSION,
        exportedAt: new Date().toISOString(),
        source: { botId, displayName: target.displayName },
        settings: await readSettings(target.store),
        flows: await readFlows(env, userId, botId),
        richmenus,
    });
}

function badBundle(message) {
    return jsonResponse({ error: 'bad_bundle', message }, 400);
}

async function importFlows(env, userId, botId, flows, idMap) {
    const result = { added: 0, skipped: [], renamed: [] };
    const ids = await readFlowIdList(env, userId, botId);
    const existing = new Set(ids);
    const names = new Set();
    for (const id of ids) {
        const raw = await readFlowRaw(env, userId, botId, id);
        try { const f = raw && JSON.parse(raw); if (f && f.name) names.add(f.name); } catch { /* ignore */ }
    }

    const list = JSON.parse((await env.KV_LINE_STORAGE.get(listKeyFor(userId, botId))) || '[]');
    for (const flow of flows) {
        if (!isObj(flow) || typeof flow.id !== 'string' || flow.id === '' || flow.id.includes(':')) continue;
        if (existing.has(flow.id)) { result.skipped.push({ type: 'flows', name: flow.name || flow.id, reason: 'same_id' }); continue; }
        const copy = remapStrings({ ...flow }, idMap);
        copy.botId = botId;
        copy.updatedAt = new Date().toISOString();
        if (copy.name && names.has(copy.name)) {
            const to = `${copy.name}（匯入）`;
            result.renamed.push({ type: 'flows', from: copy.name, to });
            copy.name = to;
        }
        await env.KV_LINE_STORAGE.put(flowKeyFor(userId, botId, copy.id), JSON.stringify(copy));
        if (!list.includes(copy.id)) list.push(copy.id);
        existing.add(copy.id);
        if (copy.name) names.add(copy.name);
        result.added++;
    }
    if (result.added > 0) await env.KV_LINE_STORAGE.put(listKeyFor(userId, botId), JSON.stringify(list));
    return result;
}

async function importHandler(request, env, userId, botId) {
    const text = await request.text();
    if (text.length > MAX_IMPORT_BYTES) return badBundle('檔案太大');
    let bundle;
    try { bundle = JSON.parse(text); } catch { return badBundle('不是 JSON 檔'); }
    if (!isObj(bundle) || bundle.format !== BUNDLE_FORMAT) return badBundle('不是 LM 匯出的設定檔');
    if (bundle.v !== BUNDLE_VERSION) return badBundle(`不支援的版本：${bundle.v}`);
    if (isObj(bundle.source) && bundle.source.botId === botId) {
        return jsonResponse({ error: 'same_bot', message: '這個檔案就是從目前這個帳號匯出的' }, 400);
    }

    const target = await resolveTarget(env, userId, botId);
    if (target.error) return targetError(target.error);
    const { store, token } = target;

    const settings = isObj(bundle.settings) ? bundle.settings : {};
    const flows = Array.isArray(bundle.flows) ? bundle.flows : [];
    const menus = (Array.isArray(bundle.richmenus) ? bundle.richmenus : []).filter(isObj);

    let rm;
    try {
        rm = await importRichMenus(menus, token);
    } catch (err) {
        console.error('[transfer] import richmenus failed:', err.message);
        return jsonResponse({ error: 'line_error', message: `讀取目前帳號的選單別名失敗：${err.message}` }, 502);
    }

    const pending = [];

    // 分眾規則：選單 id 換成新的；指向沒建成的選單的規則不匯入
    const incoming = { ...settings };
    const rules = [];
    for (const rule of Array.isArray(settings.segmentedRichMenuRules) ? settings.segmentedRichMenuRules : []) {
        if (!isObj(rule)) continue;
        if (rm.idMap.has(rule.richMenuId)) {
            rules.push({ ...rule, richMenuId: rm.idMap.get(rule.richMenuId) });
        } else {
            const m = isObj(rule.match) ? rule.match : {};
            pending.push({
                type: 'segmentedRichMenuRules',
                name: m.tag !== undefined ? `標籤 ${m.tag}` : `分眾 ${m.segment ?? ''}`,
                reason: 'richmenu_missing',
            });
        }
    }
    incoming.segmentedRichMenuRules = rules;
    const remapped = remapStrings(incoming, rm.idMap);

    const current = await readSettings(store);
    const { next, changed, report } = mergeSettings(current, remapped);
    for (const r of changed) await store.put(r, next[r]);

    const flowResult = await importFlows(env, userId, botId, flows, rm.idMap);

    // 待處理：只列真的加進來的
    const skippedKey = new Set([...report.skipped, ...flowResult.skipped].map(s => `${s.type}\u0000${s.name}`));
    const renamedTo = new Map([...report.renamed, ...flowResult.renamed].map(r => [`${r.type}\u0000${r.from}`, r.to]));
    const candidates = findPending({ ...remapped, flows })
        .filter(p => !skippedKey.has(`${p.type}\u0000${p.name}`))
        .map(p => ({ ...p, name: renamedTo.get(`${p.type}\u0000${p.name}`) || p.name }));
    const createdSrc = menus.filter(m => rm.idMap.has(m.richMenuId)).map(({ image, ...rest }) => rest);
    pending.push(...candidates, ...findPending({ richmenus: createdSrc }));
    for (const b of rm.brokenSwitches) pending.push({ type: 'richmenus', name: b.name, reason: 'switch_missing' });

    const fullReport = {
        importedAt: new Date().toISOString(),
        source: isObj(bundle.source) ? { displayName: bundle.source.displayName || '' } : {},
        added: { ...report.added, flows: flowResult.added },
        skipped: [...report.skipped, ...flowResult.skipped],
        renamed: [...report.renamed, ...flowResult.renamed],
        pending,
        richmenus: {
            created: rm.created,
            errors: rm.errors,
            aliasRenamed: rm.aliasRenamed,
            sourceDefault: rm.sourceDefault,
        },
    };
    await env.KV_LINE_STORAGE.put(BotKeys.importReport(botId), JSON.stringify(fullReport));
    return jsonResponse({ success: true, report: fullReport });
}

async function reportHandler(request, env, userId, botId) {
    const raw = await env.KV_LINE_STORAGE.get(BotKeys.importReport(botId));
    let report;
    try { report = raw ? JSON.parse(raw) : null; } catch { report = null; }
    return jsonResponse({ success: true, report });
}

export const handleExport = withPermission(exportHandler, 'owner');
export const handleImport = withPermission(importHandler, 'owner');
export const handleLastReport = withPermission(reportHandler, 'owner');

export function route(request, env, userId, pathname) {
    if (pathname === '/transfer/export' && request.method === 'GET') return handleExport(request, env, userId);
    if (pathname === '/transfer/import' && request.method === 'POST') return handleImport(request, env, userId);
    if (pathname === '/transfer/report' && request.method === 'GET') return handleLastReport(request, env, userId);
    return jsonResponse({ success: false, error: 'Not Found' }, 404);
}
