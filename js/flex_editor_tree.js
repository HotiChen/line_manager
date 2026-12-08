/**
 * Flex 編輯器的元件樹＋結構工具列（Tim 2026-12-08，第 2 步）。
 *
 * 樹：整份 Flex 每個元件一行（照顯示順序、依層級縮排），點了就選它，和預覽、屬性面板同步。
 * 工具列：復原／重做、新增（只列這裡放得進去的元件）、上下移、複製、刪除，選到 bubble 時可加 section。
 * 真正改 JSON 的是 helper/flex_ops.js；這裡只畫畫面，按了呼叫 ctx.act(op, arg)。
 */
import { listNodes, nodeLabel, pathToString, getAt } from '../helper/flex_path.js';
import { insertableTypes, missingSections, TYPE_LABELS } from '../helper/flex_ops.js';

function btn(op, text, title, disabled) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'btn btn-sm btn-outline-secondary';
    b.dataset.op = op;
    b.textContent = text;
    b.title = title;
    b.setAttribute('aria-label', title);
    b.disabled = Boolean(disabled);
    return b;
}

function selectMenu(op, placeholder, options) {
    const s = document.createElement('select');
    s.className = 'form-select form-select-sm fe-tree-add';
    s.dataset.op = op;
    s.setAttribute('aria-label', placeholder);
    const first = document.createElement('option');
    first.value = '';
    first.textContent = placeholder;
    s.appendChild(first);
    for (const [v, t] of options) {
        const o = document.createElement('option');
        o.value = v;
        o.textContent = t;
        s.appendChild(o);
    }
    s.disabled = options.length === 0;
    return s;
}

/**
 * ctx: { root, selectedPath, canUndo, canRedo, select(path), act(op, arg) }
 * op：undo / redo / insert(type) / up / down / duplicate / remove / section(name)
 */
export function renderStructure(container, ctx) {
    const { root, selectedPath } = ctx;
    const prevScroll = container.querySelector('.fe-tree')?.scrollTop || 0; // 每次重畫，捲動位置留著
    container.replaceChildren();

    const sel = selectedPath ? getAt(root, selectedPath) : null;
    const hasSel = Boolean(sel && typeof sel === 'object');
    const inList = hasSel && selectedPath.length >= 2 && selectedPath[selectedPath.length - 2] === 'contents';
    const sections = ['header', 'hero', 'body', 'footer'];
    const isSection = hasSel && sections.includes(selectedPath[selectedPath.length - 1]);

    const bar = document.createElement('div');
    bar.className = 'fe-tree-bar d-flex flex-wrap gap-1 mb-2';
    bar.append(
        btn('undo', '↶', '復原（Ctrl+Z）', !ctx.canUndo),
        btn('redo', '↷', '重做（Ctrl+Shift+Z）', !ctx.canRedo),
        selectMenu('insert', '＋ 新增…', hasSel ? insertableTypes(root, selectedPath).map(t => [t, TYPE_LABELS[t]]) : []),
        btn('up', '↑', '往前移', !inList),
        btn('down', '↓', '往後移', !inList),
        btn('duplicate', '⧉', '複製', !inList),
        btn('remove', '🗑', '刪除（Delete）', !(inList || isSection)),
    );
    if (hasSel && sel.type === 'bubble') {
        bar.appendChild(selectMenu('section', '＋ 區塊…', missingSections(sel).map(s => [s, s])));
    }
    bar.addEventListener('click', (e) => {
        const b = e.target.closest('button[data-op]');
        if (b && !b.disabled) ctx.act(b.dataset.op);
    });
    bar.addEventListener('change', (e) => {
        const s = e.target.closest('select[data-op]');
        if (s && s.value) ctx.act(s.dataset.op, s.value);
    });
    container.appendChild(bar);

    const list = document.createElement('div');
    list.className = 'fe-tree list-group list-group-flush';
    list.setAttribute('role', 'tree');
    const key = selectedPath ? pathToString(selectedPath) : null;
    for (const n of listNodes(root)) {
        if (n.node.type === 'carousel') continue;
        const row = document.createElement('button');
        row.type = 'button';
        row.className = 'list-group-item list-group-item-action py-1 fe-tree-row';
        row.setAttribute('role', 'treeitem');
        const depth = root && root.type === 'carousel' ? n.depth - 1 : n.depth;
        row.style.paddingLeft = `${8 + depth * 14}px`;
        row.dataset.treePath = pathToString(n.path);
        row.textContent = nodeLabel(n.node, n.path);
        if (row.dataset.treePath === key) {
            row.classList.add('active');
            row.setAttribute('aria-selected', 'true');
        }
        row.addEventListener('click', () => ctx.select(n.path));
        list.appendChild(row);
    }
    if (!list.children.length) {
        const empty = document.createElement('div');
        empty.className = 'text-muted small p-2';
        empty.textContent = '還沒有內容';
        list.appendChild(empty);
    }
    container.appendChild(list);
    list.scrollTop = prevScroll;
    // 選到的那行不在看得到的範圍 → 只捲樹自己（不捲整頁）
    const active = list.querySelector('.active');
    if (active) {
        const top = active.offsetTop;
        if (top < list.scrollTop || top + active.offsetHeight > list.scrollTop + list.clientHeight) {
            list.scrollTop = Math.max(0, top - list.clientHeight / 2);
        }
    }
}
