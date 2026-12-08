/**
 * Flex 編輯器的預覽（Tim 2026-12-08）：沿用 flex2html 畫每個元件的樣子，但自己走 JSON，
 * 每個畫出來的元件都帶 data-flex-path（它在 JSON 裡的路徑），點哪個就改哪個。
 *
 * 和 flex2html 的差別：
 * - 空的 box／section 也畫出來（虛線框），才選得到、之後才能往裡面加東西；
 * - 多張 bubble 平排橫向捲動（不用旋轉的 coverflow），寬度照 LINE 的 bubble size。
 */
import {
    box_object as boxObject, convert_object as convertObject, hero_box_video as heroBoxVideo,
    bubble_struc as bubbleStruc, header_struc as headerStruc, hero_struc as heroStruc,
    body_struc as bodyStruc, footer_struc as footerStruc,
} from './flex2html.js';
import { setInnerHTML } from '../helper/security.js';
import { SECTIONS, pathToString } from '../helper/flex_path.js';

export const BUBBLE_WIDTH = Object.freeze({ nano: 120, micro: 160, deca: 220, hecto: 241, kilo: 260, mega: 300, giga: 500 });

const SECTION_STRUC = { header: headerStruc, hero: heroStruc, body: bodyStruc, footer: footerStruc };

function htmlToElement(html) {
    const w = document.createElement('div');
    setInnerHTML(w, html);
    return w.firstElementChild;
}

function mark(el, path) {
    el.dataset.flexPath = pathToString(path);
    el.classList.add('fe-node');
    return el;
}

function placeholder(text) {
    const ph = document.createElement('div');
    ph.className = 'fe-placeholder';
    ph.textContent = text;
    return ph;
}

function renderComponent(node, path, parentLayout) {
    if (!node || typeof node !== 'object') return null;
    let el = null;
    try {
        if (node.type === 'box') {
            el = boxObject(node);
            const kids = Array.isArray(node.contents) ? node.contents : [];
            kids.forEach((child, i) => {
                const c = renderComponent(child, [...path, 'contents', i], node.layout);
                if (c) el.appendChild(c);
            });
            if (kids.length === 0) {
                el.classList.add('fe-empty');
                el.appendChild(placeholder('空的 box'));
            }
        } else if (node.type === 'video') {
            el = htmlToElement(heroBoxVideo(node));
        } else if (node.type === 'text' && Array.isArray(node.contents) && node.contents.length > 0) {
            // 有 span 時 LINE 不顯示 text 本身
            el = convertObject(parentLayout, { ...node, text: '' });
            const line = el.querySelector('p') || el; // span 要和文字同一行（LINE 的樣子）
            node.contents.forEach((span, i) => {
                const s = renderComponent(span, [...path, 'contents', i], parentLayout);
                if (s) line.appendChild(s);
            });
        } else {
            el = convertObject(parentLayout, node);
        }
    } catch (err) {
        console.warn('Flex 元件畫不出來', pathToString(path), err);
        el = null;
    }
    if (!el) {
        el = document.createElement('div');
        el.className = 'fe-unknown';
        el.textContent = `（畫不出來的元件：${node.type ?? '沒有 type'}）`;
    }
    return mark(el, path);
}

export function renderBubble(bubble, path) {
    const el = htmlToElement(bubbleStruc(bubble));
    el.removeAttribute('style');
    el.style.width = `${BUBBLE_WIDTH[bubble.size] || BUBBLE_WIDTH.mega}px`;
    const t1 = el.querySelector('.T1');
    let any = false;
    for (const s of SECTIONS) {
        const part = bubble[s];
        if (!part || typeof part !== 'object') continue;
        any = true;
        const sectionEl = htmlToElement(SECTION_STRUC[s](bubble));
        sectionEl.appendChild(renderComponent(part, [...path, s], 'vertical'));
        t1.appendChild(sectionEl);
    }
    if (!any) t1.appendChild(placeholder('空的 bubble'));
    return mark(el, path);
}

/**
 * 畫整份 Flex（bubble 或 carousel）。回傳最外層元素；selectedPath 會加上 fe-selected。
 */
export function renderFlexEditable(root, { selectedPath = null } = {}) {
    const canvas = document.createElement('div');
    canvas.className = 'flex-preview-wrapper fe-canvas';
    const slider = document.createElement('div');
    slider.className = 'LySlider';
    const inner = document.createElement('div');
    inner.className = 'lyInner';
    slider.appendChild(inner);
    canvas.appendChild(slider);

    if (root && root.type === 'carousel') {
        (Array.isArray(root.contents) ? root.contents : []).forEach((b, i) => {
            if (b && typeof b === 'object') inner.appendChild(renderBubble(b, ['contents', i]));
        });
        if (!inner.children.length) inner.appendChild(placeholder('還沒有 bubble，按「新增 Bubble」開始'));
    } else if (root && root.type === 'bubble') {
        inner.appendChild(renderBubble(root, []));
    } else {
        inner.appendChild(placeholder('還沒有內容，從左邊選一個 Flex 或按「新增 Flex」'));
    }

    if (selectedPath) markSelected(canvas, selectedPath);
    return canvas;
}

export function markSelected(canvas, path) {
    canvas.querySelectorAll('.fe-selected').forEach(e => e.classList.remove('fe-selected'));
    if (!path) return null;
    const key = pathToString(path);
    const el = Array.from(canvas.querySelectorAll('[data-flex-path]')).find(e => e.dataset.flexPath === key) || null;
    if (el) el.classList.add('fe-selected');
    return el;
}
