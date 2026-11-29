/**
 * 前端不可寫行內事件屬性（onclick="…" 之類）。
 *
 * 專案的所有動態 HTML 都經過 `helper/security.js` 的 setInnerHTML，而它會丟給 DOMPurify 消毒；
 * DOMPurify 預設把事件屬性整個拿掉。結果是**按鈕畫得出來、按了完全沒反應**，而且不會有任何錯誤訊息
 * —— 2026-11-29 關鍵字編輯視窗刪不掉已加入的回覆，以及邀請列表的複製 Token，都是這個原因。
 *
 * 要互動就用 data- 屬性 + addEventListener（委派）。
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, dirname, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');

// 第三方的壓縮檔不在我們手上，而且它不經過 setInnerHTML
const SKIP = new Set(['flex2html.min.js']);

/** 行內事件屬性：onclick=、onchange=、onerror= … */
const INLINE_HANDLER = /\son[a-z]+\s*=\s*["'`]/i;

function jsFilesUnder(dir) {
    const out = [];
    for (const name of readdirSync(dir)) {
        const full = join(dir, name);
        if (statSync(full).isDirectory()) {
            out.push(...jsFilesUnder(full));
        } else if (name.endsWith('.js') && !SKIP.has(name)) {
            out.push(full);
        }
    }
    return out;
}

describe('前端不可用 `export … from` 轉出去（本檔案會用不到那個名字）', () => {
    it('js/ 與 helper/ 底下沒有 re-export', () => {
        // `export { x } from "./y.js"` 只把 x 轉給別人，**不會**把 x 帶進本檔案的作用域。
        // 2026-11-29 就是這樣讓 message.helper.js 自己呼叫 getSupportedMsgTypes 時
        // 丟 ReferenceError，所有編輯器的「修改」視窗都卡在「載入中…」。
        // 要兩件事都做就寫成 import 一行、export 一行。
        const offenders = [];
        for (const dir of ['js', 'helper']) {
            for (const file of jsFilesUnder(join(root, dir))) {
                readFileSync(file, 'utf8').split('\n').forEach((line, i) => {
                    if (/^\s*export\s+(\{[^}]*\}|\*)\s+from\s+/.test(line)) {
                        offenders.push(`${relative(root, file)}:${i + 1} ${line.trim().slice(0, 100)}`);
                    }
                });
            }
        }
        assert.deepEqual(offenders, [], `改成 import 一行、export 一行：\n${offenders.join('\n')}`);
    });
});

describe('前端不可寫行內事件屬性（會被 DOMPurify 消毒掉）', () => {
    it('js/ 與 helper/ 底下沒有 onclick="…" 這種寫法', () => {
        const offenders = [];
        for (const dir of ['js', 'helper']) {
            for (const file of jsFilesUnder(join(root, dir))) {
                const text = readFileSync(file, 'utf8');
                text.split('\n').forEach((line, i) => {
                    const trimmed = line.trim();
                    // 註解裡提到 onclick="…"（例如說明為什麼不能這樣寫）不算
                    if (trimmed.startsWith('//') || trimmed.startsWith('*') || trimmed.startsWith('/*')) return;
                    if (INLINE_HANDLER.test(line)) {
                        offenders.push(`${relative(root, file)}:${i + 1} ${line.trim().slice(0, 100)}`);
                    }
                });
            }
        }
        assert.deepEqual(offenders, [], `行內事件會被消毒掉，改用 data- 屬性 + addEventListener：\n${offenders.join('\n')}`);
    });
});
