/**
 * Unit Tests — /imagemap/save 與 /imagemap/list
 *
 * 為什麼要這一份：Flow Designer 的「寫回 Imagemap」走的就是這兩個既有端點，
 * 送的是「整份清單覆寫，只有目標那則的 actions 換掉」。這裡把那份 payload
 * 的形狀鎖起來，寫回失敗時才分得出是後端還是前端的問題。
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { route as imagemapRoute } from '../../worker_src/handler/imagemap.js';
import { createMockKV } from '../helpers/mock_kv.mjs';
import { UserKeys } from '../../worker_src/lib/kv_schema.js';

const OWNER = 'Uowner_imagemap_1';
const BOT = 'Ubot_imagemap_1';

function makeEnv() {
    return { KV_LINE_STORAGE: createMockKV() };
}

async function bindBot(env, userId = OWNER, botId = BOT) {
    await env.KV_LINE_STORAGE.put(
        UserKeys.bots(userId),
        JSON.stringify({ currentBotId: botId, bots: [{ botId, role: 'owner' }] })
    );
}

function saveRequest(imagemaps) {
    return new Request('https://imhoti.tw/lm/imagemap/save', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ imagemaps }),
    });
}

const listRequest = () => new Request('https://imhoti.tw/lm/imagemap/list', { method: 'GET' });

/** 一則跟正式資料同形狀的圖文訊息（含 LINE 不接受的既有區域） */
const imagemapFixture = () => ({
    type: 'imagemap',
    baseUrl: 'https://imhoti.tw/lm/media/f/abc123',
    altText: '服務項目',
    baseSize: { width: 1040, height: 1040 },
    actions: [
        { area: { x: 0, y: 0, width: 520, height: 520 }, type: 'message', text: 'QRtest' },
        { area: { x: 520, y: 0, width: 520, height: 520 }, type: 'uri', linkUri: 'https://imhoti.tw' },
        { area: { x: 0, y: 520, width: 520, height: 520 }, type: 'imagemap' },
        { area: { x: 520, y: 520, width: 520, height: 520 }, type: 'message', text: '1122' },
    ],
});

describe('worker_src/handler/imagemap.js — Flow Designer 寫回用的既有端點', () => {
    it('整份清單覆寫：只有目標那則的 actions 換掉，其他則與其他欄位原封不動', async () => {
        const env = makeEnv();
        await bindBot(env);

        const other = { ...imagemapFixture(), baseUrl: 'https://imhoti.tw/lm/media/f/other', altText: '另一則', deletehash: 'dh_1' };
        const target = imagemapFixture();
        const seedRes = await imagemapRoute(saveRequest([target, other]), env, OWNER, '/imagemap/save');
        assert.equal(seedRes.status, 200);
        assert.equal((await seedRes.json()).success, true);

        // 寫回：區域 1 從 message 改成 uri，其餘原樣（含不合法的區域 3）
        const nextActions = target.actions.map((a, i) => (
            i === 0 ? { area: a.area, type: 'uri', linkUri: 'https://imhoti.tw/booking' } : a
        ));
        const writeRes = await imagemapRoute(
            saveRequest([{ ...target, actions: nextActions }, other]),
            env, OWNER, '/imagemap/save'
        );
        assert.equal(writeRes.status, 200);
        const writeBody = await writeRes.json();
        assert.equal(writeBody.success, true, `寫回應回 success:true，實際：${JSON.stringify(writeBody)}`);

        const listBody = await (await imagemapRoute(listRequest(), env, OWNER, '/imagemap/list')).json();
        assert.equal(listBody.success, true);
        assert.equal(listBody.imagemaps.length, 2);
        const back = listBody.imagemaps[0];
        assert.deepEqual(back.actions, nextActions);
        assert.deepEqual(back.actions[0], { area: target.actions[0].area, type: 'uri', linkUri: 'https://imhoti.tw/booking' });
        // 不合法的既有區域原樣保留，不被後端吃掉（要讓前端標示出來）
        assert.deepEqual(back.actions[2], target.actions[2]);
        assert.equal(back.altText, '服務項目');
        assert.deepEqual(back.baseSize, target.baseSize);
        // 沒改的那則原封不動（rev 沿用：第一次存是 1，沒變就不往上）
        assert.deepEqual(listBody.imagemaps[1], { ...other, rev: 1 });
        assert.equal(back.rev, 2, '改過的那則 rev 往上');
    });

    it('同一個 bot 的另一位成員讀得到剛寫回的內容', async () => {
        const env = makeEnv();
        const member = 'Umember_imagemap_2';
        await bindBot(env);
        await bindBot(env, member, BOT);

        await imagemapRoute(saveRequest([imagemapFixture()]), env, OWNER, '/imagemap/save');
        const body = await (await imagemapRoute(listRequest(), env, member, '/imagemap/list')).json();
        assert.equal(body.imagemaps.length, 1);
        assert.equal(body.imagemaps[0].altText, '服務項目');
    });

    it('imagemaps 不是陣列 → 400，且不會動到已存的資料', async () => {
        const env = makeEnv();
        await bindBot(env);
        await imagemapRoute(saveRequest([imagemapFixture()]), env, OWNER, '/imagemap/save');

        const bad = await imagemapRoute(saveRequest({ nope: true }), env, OWNER, '/imagemap/save');
        assert.equal(bad.status, 400);

        const body = await (await imagemapRoute(listRequest(), env, OWNER, '/imagemap/list')).json();
        assert.equal(body.imagemaps.length, 1);
    });

    it('沒存過任何圖文訊息時，list 回空陣列而不是錯誤', async () => {
        const env = makeEnv();
        await bindBot(env);
        const res = await imagemapRoute(listRequest(), env, OWNER, '/imagemap/list');
        assert.equal(res.status, 200);
        assert.deepEqual((await res.json()).imagemaps, []);
    });
});
