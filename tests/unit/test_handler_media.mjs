/**
 * 圖片儲存（FEAT-012）：上傳要認證、讀取公開、imagemap 的尺寸尾碼在同一支處理。
 *
 * 重點在「不要信任前端」：檔名、MIME、大小都由伺服器決定或檢查，否則這個端點
 * 會變成另一個 SEC-008（誰都能往儲存空間丟東西）。
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import { route, MEDIA_MAX_BYTES } from '../../worker_src/handler/media.js';
import { createMockR2 } from '../helpers/mock_r2.mjs';

const BOT_ID = 'U1234567890abcdef1234567890abcd';
const USER_ID = 'Uowner00000000000000000000000001';

// 真的 JPEG／PNG 開頭（伺服器靠它認型別，不看前端說什麼）
const JPEG_BYTES = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46]);
const PNG_BYTES = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const GIF_BYTES = new Uint8Array([0x47, 0x49, 0x46, 0x38, 0x39, 0x61, 0x00, 0x00]);

const toBase64 = (bytes) => Buffer.from(bytes).toString('base64');

const envWith = (bucket) => ({ MEDIA_BUCKET: bucket, MOUNT_PATH: '/lm' });

const uploadRequest = (body, { botId = BOT_ID } = {}) => new Request('https://imhoti.tw/lm/media/upload', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Bot-Id': botId },
    body: JSON.stringify(body),
});

const getRequest = (path) => new Request(`https://imhoti.tw/lm${path}`, { method: 'GET' });

describe('POST /media/upload', () => {
    it('存進 bucket，回傳絕對網址，而且網址底下真的讀得到', async () => {
        const bucket = createMockR2();
        const env = envWith(bucket);
        const res = await route(uploadRequest({ base64: toBase64(JPEG_BYTES), filename: 'photo.jpg' }), env, USER_ID, '/media/upload');
        assert.equal(res.status, 200);
        const { url } = await res.json();

        assert.ok(url.startsWith('https://imhoti.tw/lm/media/f/'), `網址不對：${url}`);
        assert.equal(bucket._store.size, 1);

        const path = new URL(url).pathname.replace('/lm', '');
        const read = await route(getRequest(path), env, null, path);
        assert.equal(read.status, 200);
        assert.equal(read.headers.get('Content-Type'), 'image/jpeg');
    });

    it('檔名由伺服器產生：前端給的名字不會變成 key', async () => {
        const bucket = createMockR2();
        const res = await route(
            uploadRequest({ base64: toBase64(PNG_BYTES), filename: '../../etc/passwd.png' }),
            envWith(bucket), USER_ID, '/media/upload');
        assert.equal(res.status, 200);
        const key = [...bucket._store.keys()][0];
        assert.ok(!key.includes('passwd'), `key 不該帶前端檔名：${key}`);
        assert.ok(!key.includes('..'), `key 不該有 ..：${key}`);
        assert.ok(key.startsWith(`${BOT_ID}/`), `key 要以 botId 分組：${key}`);
        assert.ok(key.endsWith('.png'), `副檔名要照真實型別：${key}`);
    });

    it('型別看檔頭不看前端：副檔名寫 .jpg 的 PNG 會存成 png', async () => {
        const bucket = createMockR2();
        await route(uploadRequest({ base64: toBase64(PNG_BYTES), filename: 'lie.jpg' }), envWith(bucket), USER_ID, '/media/upload');
        const key = [...bucket._store.keys()][0];
        assert.ok(key.endsWith('.png'));
        assert.equal(bucket._store.get(key).httpMetadata.contentType, 'image/png');
    });

    it('不是 JPEG／PNG 一律擋掉（GIF 也不行）', async () => {
        const bucket = createMockR2();
        const res = await route(uploadRequest({ base64: toBase64(GIF_BYTES), filename: 'a.gif' }), envWith(bucket), USER_ID, '/media/upload');
        assert.equal(res.status, 415);
        assert.equal(bucket._store.size, 0);
    });

    it('超過上限擋掉，而且不寫進 bucket', async () => {
        const bucket = createMockR2();
        const big = new Uint8Array(MEDIA_MAX_BYTES + 1);
        big.set(JPEG_BYTES);
        const res = await route(uploadRequest({ base64: toBase64(big), filename: 'big.jpg' }), envWith(bucket), USER_ID, '/media/upload');
        assert.equal(res.status, 413);
        assert.equal(bucket._store.size, 0);
    });

    it('base64 不合法或缺欄位回 400', async () => {
        const bucket = createMockR2();
        for (const body of [{}, { base64: '' }, { base64: '不是 base64 !!!' }]) {
            const res = await route(uploadRequest(body), envWith(bucket), USER_ID, '/media/upload');
            assert.equal(res.status, 400, JSON.stringify(body));
        }
        assert.equal(bucket._store.size, 0);
    });

    it('沒有 X-Bot-Id 回 400（不猜、也不丟進共用的 key）', async () => {
        const bucket = createMockR2();
        const req = new Request('https://imhoti.tw/lm/media/upload', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ base64: toBase64(JPEG_BYTES), filename: 'a.jpg' }),
        });
        const res = await route(req, envWith(bucket), USER_ID, '/media/upload');
        assert.equal(res.status, 400);
        assert.equal(bucket._store.size, 0);
    });

    it('沒有綁 R2 時回 503，不是 500', async () => {
        const res = await route(uploadRequest({ base64: toBase64(JPEG_BYTES), filename: 'a.jpg' }), { MOUNT_PATH: '/lm' }, USER_ID, '/media/upload');
        assert.equal(res.status, 503);
    });

    it('GET 打上傳端點回 405', async () => {
        const res = await route(getRequest('/media/upload'), envWith(createMockR2()), USER_ID, '/media/upload');
        assert.equal(res.status, 405);
    });
});

describe('GET /media/f/<key> — 公開讀取', () => {
    const key = `${BOT_ID}/abcdef0123456789abcdef0123456789.jpg`;
    const bucketWithImage = () => createMockR2({
        [key]: { body: JPEG_BYTES, httpMetadata: { contentType: 'image/jpeg' } },
    });

    it('回圖片本體、正確的 Content-Type 與長快取', async () => {
        const res = await route(getRequest(`/media/f/${key}`), envWith(bucketWithImage()), null, `/media/f/${key}`);
        assert.equal(res.status, 200);
        assert.equal(res.headers.get('Content-Type'), 'image/jpeg');
        assert.match(res.headers.get('Cache-Control'), /max-age=\d{6,}/);
        assert.deepEqual(new Uint8Array(await res.arrayBuffer()), JPEG_BYTES);
    });

    it('imagemap 的尺寸尾碼拿到同一張圖（LINE 會去抓 baseUrl/1040）', async () => {
        const env = envWith(bucketWithImage());
        for (const size of ['240', '300', '460', '700', '1040']) {
            const path = `/media/f/${key}/${size}`;
            const res = await route(getRequest(path), env, null, path);
            assert.equal(res.status, 200, `尺寸 ${size}`);
            assert.equal(res.headers.get('Content-Type'), 'image/jpeg');
        }
    });

    it('亂七八糟的尾碼不當成尺寸，回 404', async () => {
        const path = `/media/f/${key}/../../secret`;
        const res = await route(getRequest(path), envWith(bucketWithImage()), null, path);
        assert.equal(res.status, 404);
    });

    it('找不到回 404', async () => {
        const path = '/media/f/nope/nothing.jpg';
        const res = await route(getRequest(path), envWith(bucketWithImage()), null, path);
        assert.equal(res.status, 404);
    });

    it('只收 GET 與 HEAD，POST 回 405', async () => {
        const path = `/media/f/${key}`;
        const req = new Request(`https://imhoti.tw/lm${path}`, { method: 'POST' });
        const res = await route(req, envWith(bucketWithImage()), null, path);
        assert.equal(res.status, 405);
    });

    it('不認得的 /media 路徑回 404', async () => {
        const res = await route(getRequest('/media/whatever'), envWith(bucketWithImage()), USER_ID, '/media/whatever');
        assert.equal(res.status, 404);
    });
});
