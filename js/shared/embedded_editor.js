/**
 * 在目前頁面上開大視窗，裡面嵌主後台的另一個編輯頁（?embed=1，見 helper/embed.js）。
 * 那邊存檔成功會通知，收到就關掉視窗；回傳有沒有存檔。
 * 關鍵字、歡迎訊息的「＋ 新建 Flex／圖文訊息／Quick Reply」用（Tim 2026-12-08：不換頁）。
 */
import { readEmbedSaved } from '../../helper/embed.js';

const PAGES = { flex: 'flex_builder', imagemap: 'imagemap_builder', quickreply: 'quick_reply_builder' };
const LABELS = { flex: 'Flex 編輯器', imagemap: '圖文訊息編輯器', quickreply: 'Quick Reply 編輯器' };

export function embeddedEditorUrl(kind, href = window.location.href) {
    if (!PAGES[kind]) return null;
    const url = new URL('index.html', href);
    url.searchParams.set('embed', '1');
    url.hash = PAGES[kind];
    return url.toString();
}

/** @returns {Promise<boolean>} 有沒有存檔 */
export function openEmbeddedEditor(kind) {
    const url = embeddedEditorUrl(kind);
    if (!url) return Promise.resolve(false);
    return new Promise((resolve) => {
        const host = document.querySelector('.modal.show') || document.body;
        const overlay = document.createElement('div');
        overlay.className = 'lm-embedded-editor';
        const panel = document.createElement('div');
        panel.className = 'lm-embedded-editor-panel';
        const bar = document.createElement('div');
        bar.className = 'lm-embedded-editor-bar';
        const label = document.createElement('strong');
        label.textContent = LABELS[kind];
        const hint = document.createElement('span');
        hint.className = 'text-muted small';
        hint.textContent = '存檔後會自動回來';
        const close = document.createElement('button');
        close.type = 'button';
        close.className = 'btn btn-sm btn-outline-secondary ms-auto';
        close.textContent = '關閉';
        bar.append(label, hint, close);
        const frame = document.createElement('iframe');
        frame.src = url;
        frame.title = LABELS[kind];
        panel.append(bar, frame);
        overlay.appendChild(panel);

        let saved = false;
        const finish = () => {
            window.removeEventListener('message', onMessage);
            overlay.remove();
            resolve(saved);
        };
        const onMessage = (event) => {
            if (!readEmbedSaved(event, { origin: window.location.origin, source: frame.contentWindow })) return;
            saved = true;
            finish();
        };
        window.addEventListener('message', onMessage);
        close.onclick = () => {
            if (!saved && !window.confirm('還沒存檔的內容會不見，確定關閉？')) return;
            finish();
        };
        host.appendChild(overlay);
    });
}
