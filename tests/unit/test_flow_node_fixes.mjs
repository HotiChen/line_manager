/**
 * Flow 設計器（Tim 2026-12-09）：右鍵選單關得掉、節點先寫類型、換 Rich Menu 清舊按鈕、Flex 按鈕清單。
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const fd = readFileSync(new URL('../../js/flow_designer.js', import.meta.url), 'utf8');
const ad = readFileSync(new URL('../../js/flow_node_adapter.js', import.meta.url), 'utf8');

describe('右鍵選單', () => {
    it('點選單外面、右鍵、Esc、滾輪都關（capture，不被節點擋住）', () => {
        assert.match(fd, /const events = \['pointerdown', 'contextmenu', 'keydown', 'wheel'\];/);
        assert.match(fd, /addEventListener\(t, close, true\)/);
        assert.match(fd, /menu\.contains\(e\.target\)\) return;/);
        assert.match(fd, /e\.key !== 'Escape'\) return;/);
    });
});

describe('節點標題', () => {
    it('標題是類型，主要內容在下一行（Richmenu、Flex 本來就有名稱行，不重複）', () => {
        assert.match(fd, /<span style="font-weight: bold;">\$\{node\.config\.label\}<\/span>/);
        assert.match(fd, /node\.type !== NodeTypes\.RICHMENU && node\.type !== NodeTypes\.MESSAGE_FLEX\) \{\s*innerHTML \+= `<div class="flow-node-main"/);
    });
});

describe('換 Rich Menu', () => {
    it('雙擊換選單：舊按鈕節點清掉（含後面還有接東西的）、重新展開', () => {
        assert.match(fd, /oldRichmenuId && node\.data\.richmenuId !== oldRichmenuId/);
        assert.match(fd, /_clearRichmenuExpansion\(node, \{ dropConnected: true \}\)/);
        assert.match(fd, /node\.data\.isExpanded = false;[\s\S]{0,200}expandRichmenuButtons\(node\)/);
        assert.match(fd, /if \(dropConnected\) return true;/);
    });
    it('重設回目前設定也走同一個清理', () => {
        assert.match(fd, /this\.pushHistory\(\);\s*this\._clearRichmenuExpansion\(node\);/);
    });
    it('選單選擇器把尺寸和別名也帶進來', () => {
        assert.match(ad, /node\.data\.alias = details\.alias \|\| '';[\s\S]{0,200}node\.data\.size = details\.size;/);
    });
});

describe('Flex 節點的按鈕清單', () => {
    it('從關鍵字帶出來、選擇器選的、舊存檔都補 buttons', () => {
        assert.match(fd, /replyNode\.data\.buttons = this\.extractFlexButtons\(flexMessage\.contents\);/);
        assert.match(ad, /node\.data\.buttons = details\.buttons \|\| \[\];/);
        assert.match(fd, /renderFlexProperties\(node\) \{[\s\S]{0,300}node\.data\.buttons = this\.extractFlexButtons\(node\.data\.contents\);/);
    });
});

describe('線從 Rich Menu／Imagemap 圖上那一格出發', () => {
    it('起點找得到格子的連接點就用它，找不到才退回節點右邊', () => {
        assert.match(fd, /edgeEndpoints\(sourceNode, targetNode, sourceElement, targetElement, sourceHandle\) \{\s*const dot = this\.outputDotPoint\(sourceNode, sourceElement, sourceHandle\);/);
        assert.match(fd, /startX: dot \? dot\.x : /);
        assert.match(fd, /\^\(button\|btn\|action\)_\\d\+\$/);
        assert.match(fd, /replace\(\/\^btn_\/, 'button_'\)/);
        assert.ok(fd.includes('querySelector(`[data-output="${handle}"]`)'));
    });
    it('三個算線的地方都帶 sourceHandle', () => {
        assert.equal((fd.match(/edgeEndpoints\(sourceNode, targetNode, sourceElement, targetElement, edge\.sourceHandle\)/g) || []).length, 3);
    });
    it('連接點畫好之後重畫連到它的線', () => {
        assert.equal((fd.match(/this\.updateConnectedEdges\(nodeId\); \/\/ 連接點出現了/g) || []).length, 2);
    });
});

describe('Flex 節點：連接點放在每顆按鈕上', () => {
    it('畫面按鈕數對得上資料才放點，點帶 button_N 並可拖線', () => {
        assert.match(fd, /els\.length !== buttons\.length\) return;/);
        assert.match(fd, /dot\.dataset\.output = `button_\$\{i\}`;/);
        assert.match(fd, /startConnectionDrag\(node\.id, 'output', e, `button_\$\{i\}`\)/);
        assert.match(fd, /\[data-flex-type="button"\]/);
    });
    it('Carousel 點上標第幾張卡片', () => {
        assert.match(fd, /dot\.textContent = multi \? String\(buttons\[i\]\.bubble \+ 1\) : '';/);
    });
    it('橫向捲動：捲動時重畫線，捲出去的點線貼容器邊緣', () => {
        assert.match(fd, /container\.addEventListener\('scroll'/);
        assert.match(fd, /dot\.closest\('\.flex-preview-wrapper'\)/);
        assert.match(fd, /cx = Math\.min\(Math\.max\(cx, w\.left\), w\.right\);/);
    });
    it('按鈕清單只有一份實作', () => {
        assert.match(fd, /extractFlexButtons\(contents\) \{\s*return extractFlexButtons\(contents\);/);
    });
});

describe('拖過的節點不蓋住連線', () => {
    it('拖完把 z-index 清掉（留 1 會蓋住連線層，Tim 2026-12-09：線被蓋住）', () => {
        assert.match(fd, /isMultiDragging = false;\s*multiDragData = \[\];[\s\S]{0,300}element\.style\.zIndex = '';/);
        assert.doesNotMatch(fd, /element\.style\.zIndex = 1;/);
    });
});

describe('整理版面', () => {
    it('按鈕、右鍵選單都能開；整理前記一筆歷史（Ctrl+Z 一次還原）', () => {
        const page = readFileSync(new URL('../../pages/flow_designer_full.html', import.meta.url), 'utf8');
        assert.match(page, /onclick="flowDesigner\.autoLayout\(\)"/);
        assert.match(fd, /_contextMenuItem\('bi-diagram-3', '#2980b9', '整理版面'\);\s*layoutItem\.onclick = \(\) => \{ menu\.remove\(\); this\.autoLayout\(\); \};/);
        assert.match(fd, /autoLayout\(\) \{[\s\S]*?this\.pushHistory\(\);\s*for \(const n of this\.nodes\)/);
    });
    it('起點高度用紅點（outputDotPoint），尺寸除掉畫布縮放', () => {
        assert.match(fd, /this\.outputDotPoint\(src, el, e\.sourceHandle\)/);
        assert.match(fd, /w: r\.width \/ zoom, h: r\.height \/ zoom/);
    });
});

describe('Flex Carousel 長條型節點', () => {
    it('卡片攤開不捲動：節點寬度跟內容、容器不設 overflow-x', () => {
        assert.match(fd, /maxWidth = 'none';/);
        assert.match(fd, /\$\{maxWidth === 'none' \? 'width: max-content;' : ''\}/);
        assert.match(fd, /flex-preview-wrapper\$\{node\.data\.contents\.type === 'carousel' \? ' flex-wide' : ''\}/);
        const css = readFileSync(new URL('../../css/flex-reusable.css', import.meta.url), 'utf8');
        assert.match(css, /\.flex-preview-wrapper\.flex-wide \.chatbox \{\s*width: max-content;/);
        assert.match(css, /\.flex-wide \.LySlider \{\s*overflow: visible;/);
    });
});

describe('整理後放在畫布正中央', () => {
    it('排好的整批平移到畫布中心，畫面也置中；提示怎麼框選一批節點', () => {
        assert.match(fd, /const half = \(parseFloat\(this\.canvasContent\.style\.width\) \|\| 5000\) \/ 2;/);
        assert.match(fd, /centerOn\(layoutFlow\([^\n]*\), sizes, half, half\)/);
        assert.match(fd, /this\.fitScreen\(\);\s*toast\.success\('已整理版面/);
        assert.doesNotMatch(fd, /topLeft/);
        assert.match(fd, /按住 Alt（Mac 是 Option）/);
    });
});

describe('Flex 的按鈕節點排在自己的 bubble 底下', () => {
    it('展開 Flex 與整理版面都用 placeUnderBubbles／flexBubbleInfo', () => {
        assert.match(fd, /import \{ layoutFlow, centerOn, placeUnderBubbles, [^}]*\} from '\.\.\/helper\/flow_layout\.js'/);
        const exp = fd.slice(fd.indexOf('async expandFlexButtons'), fd.indexOf('async expandImagemapButtons'));
        assert.match(exp, /placeUnderBubbles\(/);
        assert.match(exp, /flexBubbleInfo\(flexNode, flexEl,/);
        const lay = fd.slice(fd.indexOf('    autoLayout() {'));
        assert.match(lay.slice(0, 1500), /flexBubbleInfo\(src, el, e\.sourceHandle\)/);
    });
});

describe('Richmenu 的節點分三群（上／側／下）', () => {
    it('展開與整理版面都用 placeAroundMenu／menuButtonInfo', () => {
        assert.match(fd, /placeAroundMenu, menuGroupOf \} from '\.\.\/helper\/flow_layout\.js'/);
        const exp = fd.slice(fd.indexOf('async expandRichmenuButtons'), fd.indexOf('async expandFlexButtons'));
        assert.match(exp, /placeAroundMenu\(/);
        assert.match(exp, /menuPlaced\[String\(i\)\]/);
        assert.match(fd, /this\.menuButtonInfo\(src, e\.sourceHandle\)/);
    });
});
