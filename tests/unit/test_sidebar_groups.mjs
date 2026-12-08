/**
 * 側邊欄依「要做什麼」分組（Tim 2026-12-08，訊息頁重整第 3 步）。
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const html = readFileSync(new URL('../../index.html', import.meta.url), 'utf8');
const nav = html.slice(html.indexOf('<ul class="nav flex-column sidebar-nav">'), html.indexOf('</ul>', html.indexOf('sidebar-nav')));

/** 依出現順序列出：分組標題與各頁 */
function outline() {
    const out = [];
    const re = /fw-semibold small">([^<]+)<|data-page="([a-z_]+)"/g;
    let m;
    while ((m = re.exec(nav))) out.push(m[1] ? `# ${m[1].trim()}` : m[2]);
    return out;
}

describe('側邊欄分組', () => {
    it('順序：素材庫 → 客人做了什麼就回什麼 → 主動發送 → 流程設計 → 客戶 → 系統設定', () => {
        assert.deepEqual(outline(), [
            'dashboard',
            '# 素材庫', 'flex_builder', 'imagemap_builder', 'quick_reply_builder',
            '# 客人做了什麼就回什麼', 'keyword_reply_builder', 'welcome_msg_builder', 'richmenu', 'richmenu_segmented',
            '# 主動發送', 'message_push',
            '# 流程設計',
            '# 客戶', 'member_builder', 'tier_settings', 'tag',
            '# 系統設定', 'profile', 'team_management', 'system_management',
        ]);
    });
    it('改名：圖文選單（Rich Menu）、圖文訊息（Imagemap）；舊名不留', () => {
        assert.match(nav, /data-page="richmenu">\s*<i[^>]*><\/i>圖文選單（Rich Menu）/);
        assert.match(nav, /data-page="imagemap_builder">\s*<i[^>]*><\/i>圖文訊息（Imagemap）/);
        assert.doesNotMatch(html, /Richmenu 管理|Flex Message 管理/);
    });
    it('流程設計照舊開新分頁', () => {
        assert.match(nav, /href="\.\/pages\/flow_designer_full\.html" target="_blank"/);
    });
});
