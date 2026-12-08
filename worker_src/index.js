import { getAssetFromKV } from "@cloudflare/kv-asset-handler";
import manifestJSON from "__STATIC_CONTENT_MANIFEST";
const assetManifest = JSON.parse(manifestJSON);

import { jsonResponse, getCorsHeaders } from "./lib/utils.js";
import { authenticate } from "./middleware/auth.js";
import { requiresAuthentication } from "./middleware/auth_routes.js";
import { rateLimitMiddleware } from "./middleware/rate_limiter.js";
import * as KeywordReplyHandler from "./handler/keyword_reply.js";
import * as TagHandler from "./handler/tag.js";
import * as routeMember from "./handler/member.js";
import * as SettingsTransferHandler from "./handler/settings_transfer.js";
import * as imageHandler from "./handler/image_msg.js";
import * as QuickReplyHandler from "./handler/quick_reply.js";
import * as TeamHandler from "./handler/team.js";
import * as OwnerPushHandler from "./handler/owner_push.js";
import * as BotHandler from "./handler/bot.js";
import * as MigrationHandler from "./migration/migrate.js";
import { openBotStore } from "./lib/bot_store.js";
import { normalizeMount, stripMount } from "./lib/mount.js";
import { getMessageStats } from "./lib/message_stats.js";
import { withFrameProtection } from "./lib/frame_guard.js";
import { withAssetCacheHeaders } from "./lib/asset_cache.js";


import * as tokenHandlers from "./handler/token.js";
import * as richmenuHandlers from "./handler/richmenu.js";
import * as flexHandlers from "./handler/flex.js";
import * as imagemapHandlers from "./handler/imagemap.js";
import * as WelcomeHandler from "./handler/welcome.js";
import * as profileHandlers from "./handler/profile.js";
import * as pushMessageHandlers from "./handler/push_message.js";
import * as webhookHandlers from "./handler/webhook.js";
import * as segmentedRichMenuHandlers from "./handler/segmented_richmenu.js";
import { handleTagQueue } from "./queue/tag_consumer.js";
import * as TierHandler from "./handler/tier.js";
import * as mediaHandlers from "./handler/media.js";
import * as FlowHandler from "./handler/flow.js";
import { isBridgePath, isBridgeEnabled, handleBridge } from "./bridge/index.js";


export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);

    // 掛載前綴只在這裡處理一次，底下所有路由比對與靜態資源查找都看到
    // 切過的路徑。見 lib/mount.js 的註解。
    const mount = normalizeMount(env.MOUNT_PATH);
    const mounted = stripMount(url.pathname, mount);

    if (mounted.redirect) {
      // 301 而不是直接服務內容：相對路徑要有尾斜線才會解析到 /lm/ 底下
      return Response.redirect(`${url.origin}${mounted.redirect}${url.search}`, 301);
    }

    const pathname = mounted.pathname;

    // 靜態資源要用切過的路徑去查 site bucket（存的 key 是 `css/a.css`）
    const assetRequest = mount === "" || pathname === url.pathname
      ? request
      : new Request(`${url.origin}${pathname}${url.search}`, request);

    // 🔹 處理 CORS 預檢請求 (OPTIONS)
    if (request.method === "OPTIONS") {
      return new Response(null, {
        status: 204,
        headers: {
          ...getCorsHeaders(request, env),
          "Access-Control-Max-Age": "86400",
        },
      });
    }

    // 1️⃣ 靜態資源處理 (排除 API 路徑)
    const isApiRequest =
      pathname.startsWith("/token") ||
      pathname.startsWith("/richmenu") ||
      pathname.startsWith("/alias") ||
      pathname.startsWith("/flex") ||
      pathname.startsWith("/imagemap") ||
      pathname.startsWith("/profile") ||
      pathname.startsWith("/member") ||
      pathname.startsWith("/tag") ||
      pathname.startsWith("/keyword") ||
      pathname.startsWith("/welcome") ||
      pathname.startsWith("/image") ||
      pathname.startsWith("/media") ||
      pathname.startsWith("/team") ||
      pathname.startsWith("/user/bot") ||
      pathname.startsWith("/quickreply") ||
      pathname.startsWith("/quick_reply") ||
      pathname.startsWith("/admin") ||
      pathname.startsWith("/tier") ||
      pathname.startsWith("/flow") ||
      pathname.startsWith("/transfer") ||
      pathname.startsWith("/stats") ||
      pathname.startsWith("/debug") ||
      pathname.startsWith("/api") ||
      pathname === "/features" ||
      isBridgePath(pathname) ||
      pathname === "/debug-ping" ||
      pathname === "/admin/migrate";

    if (!isApiRequest) {
      try {
        return withFrameProtection(
          withAssetCacheHeaders(
            await getAssetFromKV(
              { request: assetRequest, waitUntil: ctx.waitUntil.bind(ctx) },
              { ASSET_NAMESPACE: env.__STATIC_CONTENT, ASSET_MANIFEST: assetManifest }
            ),
            pathname
          ),
          pathname
        );
      } catch (e) {
        // 如果找不到靜態資源，且不是 API，則回傳 index.html (SPA routing)
        try {
          return withAssetCacheHeaders(
            await getAssetFromKV(
              { request: new Request(`${url.origin}/index.html`), waitUntil: ctx.waitUntil.bind(ctx) },
              { ASSET_NAMESPACE: env.__STATIC_CONTENT, ASSET_MANIFEST: assetManifest }
            ),
            "/index.html"
          );
        } catch (e2) {
          return new Response("Not Found", { status: 404 });
        }
      }
    }

    // Bridge（bridge/index.js）：自己處理認證（service key 或 LIFF）、feature flag 與例外隔離，
    // 所以必須在下面的 LIFF 認證區塊之前分派。BRIDGE_ENABLED 未開時整段回 404。
    if (isBridgePath(pathname)) {
      return handleBridge(request, env, pathname, ctx);
    }

    // 2️⃣ API 請求處理 — 使用 auth middleware 驗證身份
    // 清單與例外（/team/invite/preview、/api/webhook）見 middleware/auth_routes.js，
    // 抽出去是為了讓這道安全邊界能被單元測試覆蓋。
    const requiresAuth = requiresAuthentication(pathname);

    let userId;

    if (requiresAuth) {
      const auth = await authenticate(request, env);
      if (!auth.authenticated) {
        return jsonResponse({ error: auth.error || "Unauthorized" }, 401, request, env);
      }
      userId = auth.userId;

      // Rate limiting（已驗證的用戶）
      const rateLimitResponse = await rateLimitMiddleware(env, userId);
      if (rateLimitResponse) return rateLimitResponse;
    } else {
      // 非認證 API（webhook、debug、admin）不信任任何自報的身分。
      // 先前從 X-User-Id / ?userId 取值，等於讓未認證的呼叫者自選身分，
      // 而下游 handler 會拿它去 KV 讀該使用者的資料與 token。
      userId = null;
    }

    // 🆕 等級系統 API (最優先處理)
    if (pathname.startsWith("/tier")) {
      if (request.method === "OPTIONS") return jsonResponse({}, 200);
      if (pathname === "/tier/config") {
        if (request.method === "GET") return TierHandler.handleGetTierConfig(request, env, userId);
        if (request.method === "POST") return TierHandler.handleUpdateTierConfig(request, env, userId);
      }
      if (pathname === "/tier/set") return TierHandler.handleSetMemberTier(request, env, userId);
      if (pathname === "/tier/stats") return TierHandler.handleGetTierStats(request, env, userId);
    }

    // 統計相關 API (Support legacy path and new path)
    if (pathname === "/stats" || pathname === "/stats/messages") {
      if (request.method === "OPTIONS") return jsonResponse({}, 200);
      const stats = await getMessageStats(await openBotStore(env, userId));
      return jsonResponse({ success: true, stats });
    }

    // 將路由導向對應的模組
    // FEAT-012：圖片。/media/upload 已經過上面的認證；/media/f/ 是公開讀取（LINE 自己來抓）
    if (pathname.startsWith("/media")) return mediaHandlers.route(request, env, userId, pathname);
    if (pathname.startsWith("/token")) return tokenHandlers.route(request, env, userId, pathname);
    if (pathname.startsWith("/richmenu/segmented")) return segmentedRichMenuHandlers.route(request, env, userId, pathname);
    if (pathname.startsWith("/richmenu")) return richmenuHandlers.route(request, env, userId, pathname);
    if (pathname.startsWith("/alias")) return richmenuHandlers.route(request, env, userId, pathname);
    if (pathname.startsWith("/flex")) return flexHandlers.route(request, env, userId, pathname);
    if (pathname.startsWith("/imagemap")) return imagemapHandlers.route(request, env, userId, pathname);
    if (pathname.startsWith("/profile")) return profileHandlers.route(request, env, userId, pathname);
    if (pathname.startsWith("/keyword")) return KeywordReplyHandler.route(request, env, userId, pathname);
    if (pathname.startsWith("/welcome")) return WelcomeHandler.route(request, env, userId, pathname);
    if (pathname.startsWith("/tag")) return TagHandler.route(request, env, userId, pathname);
    if (pathname.startsWith("/member")) return routeMember.route(request, env, userId, pathname, url);
    if (pathname.startsWith("/image")) return imageHandler.route(request, env, userId, pathname, url);
    if (pathname.startsWith("/team/owner-notify")) return OwnerPushHandler.route(request, env, userId, pathname);
    if (pathname.startsWith("/team")) return TeamHandler.route(request, env, userId, pathname);
    if (pathname.startsWith("/user/bot")) return BotHandler.route(request, env, userId, pathname);
    if (pathname.startsWith("/flow")) return FlowHandler.route(request, env, userId, pathname);
    if (pathname.startsWith("/transfer")) return SettingsTransferHandler.route(request, env, userId, pathname);
    if (pathname.startsWith("/quickreply")) return QuickReplyHandler.route(request, env, userId, pathname);
    if (pathname === "/api/webhook") return webhookHandlers.handleWebhookRequest(request, env, ctx);
    if (pathname === "/features" && request.method === "GET") {
      return jsonResponse({ bridge: isBridgeEnabled(env) }, 200, request, env);
    }
    if (pathname.startsWith("/api")) return pushMessageHandlers.route(request, env, userId, pathname);

    if (pathname === "/debug-ping" || pathname === "/tier/ping") {
      return jsonResponse({ success: true, version: "V6_DEPLOY_RETRY" });
    }

    // 資料遷移 API (Admin Only)
    if (pathname === "/admin/migrate") {
      return MigrationHandler.handleMigrate(request, env);
    }

    return jsonResponse({ error: "Not Found" }, 404);
  },

  // 🆕 Queue Consumer Handler
  async queue(batch, env) {
    return handleTagQueue(batch, env);
  }
};