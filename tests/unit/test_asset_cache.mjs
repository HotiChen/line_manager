/**
 * 靜態資源的快取標頭（worker_src/lib/asset_cache.js）。
 *
 * 動機：部署完常常看不到新版，要手動硬重新整理。後端原本完全不設 Cache-Control，
 * 而 APP_VERSION 只管 pages/*.html —— helper/*.js 與 js/*.js 是靜態 import，沒有版本號。
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import { cacheControlFor, withAssetCacheHeaders } from '../../worker_src/lib/asset_cache.js';

describe('cacheControlFor', () => {
    it('程式與頁面每次都要向伺服器確認', () => {
        for (const p of [
            '/js/main.js', '/helper/message.helper.js', '/css/a.css',
            '/index.html', '/pages/flex_builder.html', '/env/config.js',
        ]) {
            assert.equal(cacheControlFor(p), 'no-cache', p);
        }
    });

    it('圖片與字型快取一週', () => {
        for (const p of ['/img/logo.png', '/a/b.JPG', '/fonts/x.woff2', '/favicon.ico', '/i/c.svg']) {
            assert.match(cacheControlFor(p), /max-age=604800/, p);
        }
    });

    it('沒有副檔名的路徑（SPA 路由）當成頁面', () => {
        assert.equal(cacheControlFor('/'), 'no-cache');
        assert.equal(cacheControlFor('/settings'), 'no-cache');
        assert.equal(cacheControlFor('/a/b/'), 'no-cache');
    });

    it('看最後一段的副檔名，不被路徑裡的點騙到', () => {
        assert.equal(cacheControlFor('/v1.2.3/app.js'), 'no-cache');
        assert.match(cacheControlFor('/v1.2.3/logo.png'), /max-age=604800/);
    });

    it('不是字串時走保守值', () => {
        assert.equal(cacheControlFor(undefined), 'no-cache');
        assert.equal(cacheControlFor(null), 'no-cache');
    });
});

describe('withAssetCacheHeaders', () => {
    it('補上標頭，狀態與其他標頭保留', () => {
        const res = new Response('x', { status: 200, headers: { 'Content-Type': 'application/javascript' } });
        const out = withAssetCacheHeaders(res, '/js/main.js');
        assert.equal(out.status, 200);
        assert.equal(out.headers.get('Content-Type'), 'application/javascript');
        assert.equal(out.headers.get('Cache-Control'), 'no-cache');
    });

    it('已經有 Cache-Control 就不覆蓋（呼叫端說了算）', () => {
        const res = new Response('x', { headers: { 'Cache-Control': 'public, max-age=31536000, immutable' } });
        const out = withAssetCacheHeaders(res, '/js/main.js');
        assert.equal(out.headers.get('Cache-Control'), 'public, max-age=31536000, immutable');
    });

    it('內容原封不動', async () => {
        const out = withAssetCacheHeaders(new Response('hello'), '/index.html');
        assert.equal(await out.text(), 'hello');
    });
});
