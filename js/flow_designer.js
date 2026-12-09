// js/flow_designer.js
// LINE Bot 視覺化流程設計器

import { existingChoices, hasExistingSource, EXISTING_SOURCES, BUILDER_PAGES, builderKindFor, builderUrl } from './flow_add_menu.js';
import { readEmbedSaved, newlyAdded } from '../helper/embed.js';
import { planPublishAll } from '../helper/publish_all.js';
import { NEW_AREA_TARGETS, NEW_BLANK, buttonKeywordName, toMenuRect, newAreaProblem, validateNewAreas } from '../helper/richmenu_area_draw.js';
import { apiBase, liffId as configLiffId } from '../env/config.js';
import { getUserId, setUserId } from '../helper/state.js';
import { toast } from '../helper/toast.js';
import { showLoader, hideLoader } from './shared/loader.js';
import { extractFlexButtons } from '../helper/flex_buttons.js';
import { layoutFlow, centerOn, placeUnderBubbles, placeAroundMenu, menuGroupOf } from '../helper/flow_layout.js';
import { collectOwnedDescendants } from '../helper/flow_delete.js';
import { highlightSets } from '../helper/flow_highlight.js';
import { uniqueKeyword, findKeywordByText, keywordFromPostback } from '../helper/flow_keyword.js';
import { dataLoader } from './flow_designer_data_loader.js';
import FlowNodeAdapter from './flow_node_adapter.js';
import { ApiClient as api } from '../helper/api.client.js';
import { setInnerHTML } from '../helper/security.js';
import { extractKeywordRulesFromFlow, summarizeSegmentedEntryRules, postbackDisplayName, uriDisplayName, planRichMenuWriteBack, formatFlowActionLabel, findCurrentRichMenu, richMenuButtonsDiffer, planImagemapWriteBack, imagemapActionForFlowNode, imagemapAreasDiffer } from '../helper/flow_bridge.js';

function escapeHtml(str) {
    if (typeof str !== 'string') return str;
    const div = document.createElement('div');
    div.textContent = str;
    return div.innerHTML;
}


/**
 * 事件轉接器（2026-11-29）
 *
 * 節點與屬性面板的 HTML 都經過 setInnerHTML（DOMPurify），它會刪掉所有 onclick／onchange／oninput／onload，
 * 也會刪掉 blob: 圖片網址 —— 所以按鈕全部失效、Richmenu 圖片出不來。這裡不放寬過濾，改成：
 *   data-fd-click／data-fd-change／data-fd-input／data-fd-mousedown = 方法名稱（只允許下面白名單）
 *   data-fd-args = JSON 陣列；"$value" 代入元素的值，"$event" 代入事件，"$node:<id>" 代入節點物件
 *   data-fd-target="dataLoader" 呼叫 dataLoader（預設 flowDesigner）
 *   data-fd-stop = 點擊時不往上傳（避免觸發節點選取）
 * 圖片：data-fd-src 在過濾後才設定（只接受 blob: 與 https:），data-fd-load 在載入完成後呼叫。
 */
/** 畫新框時「＋ 新建」要開哪個編輯器 */
const NEW_AREA_BUILDER = { message_flex: 'flex', message_imagemap: 'imagemap', richmenu: 'richmenu' };

const FD_ALLOWED = new Set([
    'zoomNode', 'hideSearch', 'deleteNode', 'selectRichmenu', 'selectFlex', 'selectImagemap', 'selectKeyword',
    'expandRichmenuButtons', 'expandFlexButtons', 'expandImagemapButtons', 'updateNodeText', 'removeSequenceMessage',
    'updateMessageType', 'updateMessageContent', 'addSequenceMessage', 'updateSequenceDelay', 'updateNodeKeyword',
    'updateNodeMatchType', 'updateNodeDelay', 'updateNodeTagOperation', 'updateNodeTags', 'reloadData',
    'drawRichmenuButtons', 'drawImagemapAreas', 'startConnectionDrag', 'writeBackRichmenu', 'resetRichmenuFromLine', 'openRichmenuEditor', 'openBuilder',
    'writeBackImagemap', 'resetImagemapFromLine', 'drawRichmenuAreas',
    'updateNodeButtonOnly', 'updateNodeQuickReply', 'newQuickReply',
]);

function fdArgs(el, event) {
    let args = [];
    try { args = JSON.parse(el.dataset.fdArgs || '[]'); } catch { args = []; }
    if (!Array.isArray(args)) return [];
    return args.map((a) => {
        if (a === '$value') return el.value;
        if (a === '$checked') return !!el.checked;
        if (a === '$event') return event;
        if (typeof a === 'string' && a.startsWith('$node:')) {
            return window.flowDesigner ? window.flowDesigner.nodes.find((n) => n.id === a.slice(6)) : undefined;
        }
        return a;
    });
}

function fdInvoke(el, method, event) {
    if (!method || !FD_ALLOWED.has(method)) return;
    const target = el.dataset.fdTarget === 'dataLoader' ? window.dataLoader : window.flowDesigner;
    if (target && typeof target[method] === 'function') target[method](...fdArgs(el, event));
}

/** 沒有任何視窗開著卻留下灰幕時清掉，否則整頁點不了（看起來像 not active） */
function clearStaleBackdrop() {
    setTimeout(() => {
        if (document.querySelector('.modal.show')) return;
        document.querySelectorAll('.modal-backdrop').forEach(el => el.remove());
        document.body.classList.remove('modal-open');
        document.body.style.removeProperty('overflow');
        document.body.style.removeProperty('padding-right');
    }, 400);
}

export function installFlowEventBridge(doc = document) {
    if (doc.__fdBridgeInstalled) return;
    doc.__fdBridgeInstalled = true;
    // capture：data-fd-stop 要在節點自己的 onclick（選取節點）之前攔下
    doc.addEventListener('click', (e) => {
        const el = e.target.closest && e.target.closest('[data-fd-click]');
        if (!el) return;
        if (el.dataset.fdStop) e.stopPropagation();
        fdInvoke(el, el.dataset.fdClick, e);
    }, true);
    // 輸出點拉線：capture，要在節點的拖動（makeDraggable）之前攔下
    doc.addEventListener('mousedown', (e) => {
        const el = e.target.closest && e.target.closest('[data-fd-mousedown]');
        if (!el) return;
        if (el.dataset.fdStop) e.stopPropagation();
        fdInvoke(el, el.dataset.fdMousedown, e);
    }, true);
    doc.addEventListener('change', (e) => {
        const el = e.target.closest && e.target.closest('[data-fd-change]');
        if (el) fdInvoke(el, el.dataset.fdChange);
    });
    doc.addEventListener('input', (e) => {
        const el = e.target.closest && e.target.closest('[data-fd-input]');
        if (el) fdInvoke(el, el.dataset.fdInput);
    });
}

export function wireSanitizedImages(root) {
    root.querySelectorAll('img[data-fd-src]').forEach((img) => {
        const url = img.dataset.fdSrc || '';
        if (img.dataset.fdLoad) {
            img.addEventListener('load', () => fdInvoke(img, img.dataset.fdLoad), { once: true });
        }
        if (img.dataset.fdFallback) {
            img.addEventListener('error', () => {
                img.style.display = 'none';
                if (img.nextElementSibling) img.nextElementSibling.style.display = 'block';
            }, { once: true });
        }
        if (/^(blob:|https:)/.test(url)) img.src = url;
    });
}

/**
 * 節點類型定義
 */
export const NodeTypes = {
    // 觸發器
    RICHMENU: 'richmenu',
    KEYWORD: 'keyword',
    WEBHOOK: 'webhook',

    // 訊息節點
    MESSAGE_TEXT: 'message_text',
    MESSAGE_FLEX: 'message_flex',
    MESSAGE_IMAGEMAP: 'message_imagemap',
    MESSAGE_IMAGE: 'message_image',
    MESSAGE_SEQUENCE: 'message_sequence',  // 訊息序列

    // 動作節點
    ACTION_DELAY: 'action_delay',
    ACTION_CONDITION: 'action_condition',
    ACTION_API: 'action_api',
    ACTION_TAG: 'action_tag',
    URL: 'url',
    POSTBACK: 'postback',

    // 結束節點
    END: 'end'
};

/**
 * 節點類型配置
 */
export const NodeTypeConfig = {
    [NodeTypes.RICHMENU]: {
        label: 'Richmenu',
        icon: 'bi-menu-button',
        color: '#9b59b6',
        category: 'trigger',
        description: 'LINE Richmenu 選單',
        multipleOutputs: true  // 支援多輸出（每個按鈕一個）
    },
    [NodeTypes.KEYWORD]: {
        label: '關鍵字觸發',
        icon: 'bi-key',
        color: '#3498db',
        category: 'trigger',
        description: '當用戶輸入特定關鍵字時觸發'
    },
    [NodeTypes.MESSAGE_TEXT]: {
        label: '文字訊息',
        icon: 'bi-chat-text',
        color: '#3498db',
        category: 'message',
        description: '發送文字訊息給用戶'
    },
    [NodeTypes.MESSAGE_IMAGE]: {
        label: '圖片訊息',
        icon: 'bi-image-fill',
        color: '#3498db',
        category: 'message',
        description: '發送圖片給用戶'
    },
    [NodeTypes.MESSAGE_SEQUENCE]: {
        label: '訊息序列',
        icon: 'bi-chat-left-dots',
        color: '#16a085',
        category: 'message',
        description: '發送多個訊息（最多5個）'
    },
    [NodeTypes.MESSAGE_FLEX]: {
        label: 'Flex Message',
        icon: 'bi-phone',
        color: '#3498db',
        category: 'message',
        description: '發送 Flex 圖文訊息',
        multipleOutputs: true  // Flex 可能有多個按鈕
    },
    [NodeTypes.MESSAGE_IMAGEMAP]: {
        label: 'Imagemap',
        icon: 'bi-image',
        color: '#3498db',
        category: 'message',
        description: '發送 Imagemap 互動圖片'
    },
    [NodeTypes.ACTION_DELAY]: {
        label: '延遲',
        icon: 'bi-clock',
        color: '#f39c12',
        category: 'action',
        description: '等待指定時間後繼續'
    },
    [NodeTypes.ACTION_CONDITION]: {
        label: '條件判斷',
        icon: 'bi-code-square',
        color: '#f39c12',
        category: 'action',
        description: '根據條件分支流程',
        multipleOutputs: true  // 條件有多個分支
    },
    [NodeTypes.ACTION_TAG]: {
        label: '標籤操作',
        icon: 'bi-tag',
        color: '#f39c12',
        category: 'action',
        description: '為用戶新增或移除標籤'
    },
    [NodeTypes.URL]: {
        label: 'URL 連結',
        icon: 'bi-link-45deg',
        color: '#16a085',
        category: 'action',
        description: '開啟網址連結'
    },
    [NodeTypes.POSTBACK]: {
        label: 'Postback',
        icon: 'bi-arrow-return-left',
        color: '#d35400',
        category: 'action',
        description: 'Postback 回傳資料'
    },
    [NodeTypes.END]: {
        label: '結束',
        icon: 'bi-x-circle',
        color: '#e74c3c',
        category: 'end',
        description: '流程結束點'
    }
};

/**
 * 流程設計器類別
 */
export class FlowDesigner {
    /** 改接把手離箭頭尖端的距離（px） */
    static RETARGET_HANDLE_OFFSET = 16;

    constructor(containerId) {
        this.isDirty = false;
        this._autoSaveTimer = null;
        window.addEventListener('beforeunload', (e) => {
            if (this.isDirty) {
                e.preventDefault();
                e.returnValue = '';
            }
        });
        this.container = document.getElementById(containerId);
        this.nodes = [];
        this.edges = [];
        this.selectedNode = null;
        this.flowId = null;
        this.flowName = '未命名流程';

        // 連線狀態
        this.connectionStart = null;
        this.isDraggingConnection = false;
        this.tempConnection = null;
        this.retargeting = null; // 正在改接的連線 id

        // 從 Rich Menu 編輯器切回來時，比對選單有沒有在那邊改過
        document.addEventListener('visibilitychange', () => {
            if (document.visibilityState !== 'visible') return;
            const id = this.selectedNode || this._recheckRichmenuOnReturn;
            const node = id && this.nodes.find(n => n.id === id);
            if (node && node.type === NodeTypes.RICHMENU) this.checkRichmenuDrift(node);
        });

        // n8n 風格連接拖拉狀態
        this.connectionDragState = {
            isDragging: false,
            sourceNodeId: null,
            sourceType: null, // 'output'
            sourceHandle: 'default',
            tempLine: null,
            mouseX: 0,
            mouseY: 0
        };

        // 畫布縮放
        this.canvasZoom = 1.0;

        // 框選功能
        this.selectedNodes = [];

        // ✅ Keyword cache（自動匹配用）
        this.keywordList = null;
        this.keywordListLoadTime = null;

        // Undo / Redo history
        this.history = [];
        this.historyIndex = -1;
        this.maxHistory = 50;

        // Copy / Paste clipboard
        this.clipboard = null;

        // Search panel reference
        this.searchPanel = null;

        // Minimap references
        this.minimapEl = null;
        this.minimapCanvas = null;

        // 綁定事件處理函數
        this.boundUpdateConnectionDrag = this.updateConnectionDrag.bind(this);
        this.boundEndConnectionDrag = this.endConnectionDrag.bind(this);

        this.init();
    }

    /**
     * 初始化設計器
     */
    init() {
        this.createSvgLayer();
        this.setupEventListeners();
        // 打開時一律是空白畫布（Tim 2026-12-08）。存過的流程用「開啟」載入；
        // 上一次沒存的草稿不再自動帶出來 —— 它常常是別的帳號或早就不要的舊圖。
        localStorage.removeItem('flow_designer_draft');
        this.createMinimap();
        this.initNodePalette();
    }

    initNodePalette() {
        const palette = document.getElementById('node-palette');
        if (!palette) return;

        palette.querySelectorAll('.palette-item').forEach(item => {
            // Drag to canvas
            item.addEventListener('dragstart', (e) => {
                e.dataTransfer.setData('text/plain', item.dataset.type);
                e.dataTransfer.effectAllowed = 'copy';
            });

            // Click to add at canvas center
            item.addEventListener('click', () => {
                const cx = (this.container.scrollLeft + this.container.offsetWidth / 2) / this.canvasZoom;
                const cy = (this.container.scrollTop + this.container.offsetHeight / 2) / this.canvasZoom;
                this.addNode(item.dataset.type, { x: cx - 100, y: cy - 50 });
            });
        });

        this.container.addEventListener('dragover', (e) => {
            if (!e.dataTransfer.types.includes('text/plain')) return;
            e.preventDefault();
            e.dataTransfer.dropEffect = 'copy';
            this.container.classList.add('palette-drag-over');
        });

        this.container.addEventListener('dragleave', (e) => {
            if (!this.container.contains(e.relatedTarget)) {
                this.container.classList.remove('palette-drag-over');
            }
        });

        this.container.addEventListener('drop', (e) => {
            e.preventDefault();
            this.container.classList.remove('palette-drag-over');
            const type = e.dataTransfer.getData('text/plain');
            if (!type) return;
            const canvasRect = this.container.getBoundingClientRect();
            const canvasX = (e.clientX - canvasRect.left + this.container.scrollLeft) / this.canvasZoom;
            const canvasY = (e.clientY - canvasRect.top + this.container.scrollTop) / this.canvasZoom;
            this.addNode(type, { x: canvasX - 100, y: canvasY - 50 });
        });
    }

    /**
     * 創建 SVG 圖層用於繪製連線
     */
    createSvgLayer() {
        // 創建內容容器
        const content = document.createElement('div');
        content.id = 'canvas-content';
        content.style.position = 'relative';  // 讓 absolute 的選擇框相對於此定位
        this.container.appendChild(content);
        this.canvasContent = content;

        const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
        svg.id = 'connections-layer';
        svg.style.cssText = `
            position: absolute;
            top: 0;
            left: 0;
            width: 100%;
            height: 100%;
            pointer-events: none;
            z-index: 1;
        `;
        content.insertBefore(svg, content.firstChild);
        this.svgLayer = svg;

        // ✨ 添加箭頭標記定義
        const defs = document.createElementNS('http://www.w3.org/2000/svg', 'defs');
        const marker = document.createElementNS('http://www.w3.org/2000/svg', 'marker');
        marker.setAttribute('id', 'arrowhead');
        marker.setAttribute('markerWidth', '10');
        marker.setAttribute('markerHeight', '10');
        marker.setAttribute('refX', '9');
        marker.setAttribute('refY', '3');
        marker.setAttribute('orient', 'auto');
        marker.setAttribute('markerUnits', 'strokeWidth');

        const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
        path.setAttribute('d', 'M0,0 L0,6 L9,3 z');
        path.setAttribute('fill', '#94a3b8');  // 箭頭顏色（灰藍色）

        marker.appendChild(path);
        defs.appendChild(marker);
        svg.appendChild(defs);

        // 設置畫布平移
        this.setupCanvasPanning();

        // 設置框選功能
        this.setupBoxSelection();

        // 初始化畫布位置（置中）
        this.container.scrollLeft = (this.canvasContent.offsetWidth - this.container.offsetWidth) / 2;
        this.container.scrollTop = (this.canvasContent.offsetHeight - this.container.offsetHeight) / 2;
    }

    /**
     * 設置畫布平移（空白處拖曳）
     */
    setupCanvasPanning() {
        let isPanning = false;
        let startX, startY, scrollLeft, scrollTop;

        // 滑鼠按下
        this.container.addEventListener('mousedown', (e) => {
            // 只在點擊空白處且未按 Alt 時觸發（Alt 用於框選）
            if (!e.altKey && (e.target === this.container || e.target === this.canvasContent)) {
                isPanning = true;
                this.container.classList.add('panning');
                startX = e.clientX;
                startY = e.clientY;
                scrollLeft = this.container.scrollLeft;
                scrollTop = this.container.scrollTop;
                e.preventDefault();
            }
        });

        // 滑鼠移動
        document.addEventListener('mousemove', (e) => {
            if (!isPanning) return;

            const dx = e.clientX - startX;
            const dy = e.clientY - startY;

            this.container.scrollLeft = scrollLeft - dx;
            this.container.scrollTop = scrollTop - dy;
        });

        // 滑鼠放開
        document.addEventListener('mouseup', () => {
            if (isPanning) {
                isPanning = false;
                this.container.classList.remove('panning');
            }
        });

        // ✨ 滾輪縮放（Ctrl + 滾輪）
        this.container.addEventListener('wheel', (e) => {
            if (e.ctrlKey) {
                e.preventDefault();

                // 根據滾輪方向縮放
                const delta = e.deltaY > 0 ? -0.1 : 0.1;

                // 計算滑鼠位置（用於縮放中心點）
                const rect = this.container.getBoundingClientRect();
                const mouseX = e.clientX - rect.left;
                const mouseY = e.clientY - rect.top;

                this.zoomAtPoint(delta, mouseX, mouseY);
            }
        }, { passive: false });

        // ✨ 觸控板/觸控螢幕手勢支援
        this.setupTouchGestures();
    }

    /**
     * 設置框選功能 (Alt + 拖拉)
     */
    setupBoxSelection() {
        let isBoxSelecting = false;
        let startX, startY;
        let selectionBox = null;

        // 創建選擇框元素
        const createSelectionBox = () => {
            if (!selectionBox) {
                selectionBox = document.createElement('div');
                selectionBox.id = 'selection-box';
                selectionBox.style.cssText = `
                    position: absolute;
                    border: 3px dashed #3498db;
                    background: rgba(52, 152, 219, 0.2);
                    pointer-events: none;
                    z-index: 10000;
                    display: none;
                    box-shadow: 0 0 10px rgba(52, 152, 219, 0.5);
                `;
                this.canvasContent.appendChild(selectionBox);
            }
            return selectionBox;
        };

        // 更新選擇框位置和大小
        const updateSelectionBox = (currentX, currentY) => {
            const box = createSelectionBox();
            const left = Math.min(startX, currentX);
            const top = Math.min(startY, currentY);
            const width = Math.abs(currentX - startX);
            const height = Math.abs(currentY - startY);

            box.style.left = `${left}px`;
            box.style.top = `${top}px`;
            box.style.width = `${width}px`;
            box.style.height = `${height}px`;
            box.style.display = 'block';
        };

        // 檢查節點是否在選擇框內
        const isNodeInBox = (node, boxRect) => {
            const nodeElement = document.getElementById(node.id);
            if (!nodeElement) return false;

            const nodeRect = nodeElement.getBoundingClientRect();
            const canvasRect = this.canvasContent.getBoundingClientRect();

            // 座標轉換 - 考慮 zoom
            const nodeLeft = (nodeRect.left - canvasRect.left) / this.canvasZoom;
            const nodeTop = (nodeRect.top - canvasRect.top) / this.canvasZoom;
            const nodeRight = nodeLeft + (nodeRect.width / this.canvasZoom);
            const nodeBottom = nodeTop + (nodeRect.height / this.canvasZoom);

            // 檢查是否重疊
            return !(boxRect.right < nodeLeft ||
                boxRect.left > nodeRight ||
                boxRect.bottom < nodeTop ||
                boxRect.top > nodeBottom);
        };

        // 選取框內的所有節點
        const selectNodesInBox = (boxRect) => {
            this.selectedNodes = this.nodes.filter(node => isNodeInBox(node, boxRect));

            // 更新視覺狀態
            this.nodes.forEach(node => {
                const element = document.getElementById(node.id);
                if (element) {
                    if (this.selectedNodes.includes(node)) {
                        element.classList.add('multi-selected');
                    } else {
                        element.classList.remove('multi-selected');
                    }
                }
            });
            this.refreshHighlight();
        };

        // Alt + 滑鼠按下 - 開始框選
        this.container.addEventListener('mousedown', (e) => {
            if (e.altKey && (e.target === this.container || e.target === this.canvasContent)) {
                isBoxSelecting = true;

                // 計算起點座標 - 考慮 zoom
                const canvasRect = this.canvasContent.getBoundingClientRect();
                startX = (e.clientX - canvasRect.left) / this.canvasZoom;
                startY = (e.clientY - canvasRect.top) / this.canvasZoom;

                // 清除之前的選取
                if (!e.ctrlKey && !e.metaKey) {
                    this.selectedNodes = [];
                    this.nodes.forEach(node => {
                        const element = document.getElementById(node.id);
                        if (element) element.classList.remove('multi-selected');
                    });
                    this.refreshHighlight();
                }

                e.preventDefault();
            }
        });

        // 滑鼠移動 - 更新框選框
        document.addEventListener('mousemove', (e) => {
            if (!isBoxSelecting) return;

            // 計算當前座標 - 考慮 zoom
            const canvasRect = this.canvasContent.getBoundingClientRect();
            const currentX = (e.clientX - canvasRect.left) / this.canvasZoom;
            const currentY = (e.clientY - canvasRect.top) / this.canvasZoom;

            updateSelectionBox(currentX, currentY);

            // 實時更新選取的節點
            const left = Math.min(startX, currentX);
            const top = Math.min(startY, currentY);
            const right = Math.max(startX, currentX);
            const bottom = Math.max(startY, currentY);

            selectNodesInBox({ left, top, right, bottom });
        });

        // 滑鼠放開 - 結束框選
        document.addEventListener('mouseup', () => {
            if (isBoxSelecting) {
                isBoxSelecting = false;
                // 隱藏選擇框
                if (selectionBox) {
                    selectionBox.style.display = 'none';
                }
            }
        });

        // 點擊空白處或未選中節點時取消選擇
        document.addEventListener('mousedown', (e) => {
            if (isBoxSelecting) return;  // 正在框選時不處理
            if (e.altKey) return;  // 準備框選時不處理

            // 檢查是否點擊了已選中的節點
            const clickedNode = e.target.closest('.flow-node');
            if (clickedNode && this.selectedNodes.some(n => n.id === clickedNode.id)) {
                return;  // 點擊已選中節點，不取消（準備拖動）
            }

            // 其他情況：取消所有選擇
            if (this.selectedNodes.length > 0) {
                this.selectedNodes = [];
                this.nodes.forEach(node => {
                    const element = document.getElementById(node.id);
                    if (element) element.classList.remove('multi-selected');
                });
                this.refreshHighlight();
            }
        });
    }


    /**
     * 設置觸控手勢
     */
    setupTouchGestures() {
        let initialDistance = 0;
        let initialZoom = 1.0;
        let touches = [];

        // 觸控開始
        this.container.addEventListener('touchstart', (e) => {
            touches = Array.from(e.touches);

            if (touches.length === 2) {
                // 雙指操作，記錄初始距離
                e.preventDefault();
                const dx = touches[0].clientX - touches[1].clientX;
                const dy = touches[0].clientY - touches[1].clientY;
                initialDistance = Math.sqrt(dx * dx + dy * dy);
                initialZoom = this.canvasZoom;
            }
        }, { passive: false });

        // 觸控移動
        this.container.addEventListener('touchmove', (e) => {
            if (e.touches.length === 2) {
                // 雙指縮放
                e.preventDefault();

                const touches = Array.from(e.touches);
                const dx = touches[0].clientX - touches[1].clientX;
                const dy = touches[0].clientY - touches[1].clientY;
                const currentDistance = Math.sqrt(dx * dx + dy * dy);

                // 計算縮放比例變化
                const scale = currentDistance / initialDistance;
                const newZoom = initialZoom * scale;

                // 應用縮放
                this.canvasZoom = Math.max(0.25, Math.min(3.0, newZoom));
                this.applyCanvasZoom();
            }
        }, { passive: false });

        // 觸控結束
        this.container.addEventListener('touchend', (e) => {
            if (e.touches.length < 2) {
                initialDistance = 0;

                // 顯示最終縮放比例
                if (initialZoom !== this.canvasZoom) {
                    const percentage = Math.round(this.canvasZoom * 100);
                    toast.success(`縮放: ${percentage}%`);
                }
            }
        });
    }

    /**
     * 設定事件監聽
     */
    setupEventListeners() {
        // 右鍵選單
        this.container.addEventListener('contextmenu', (e) => {
            e.preventDefault();
            const edgeEl = e.target.closest && e.target.closest('path.edge-path');
            if (edgeEl && edgeEl.id) { this.showEdgeContextMenu(e.clientX, e.clientY, edgeEl.id); return; }
            const nodeEl = e.target.closest('.flow-node');
            this.showContextMenu(e.clientX, e.clientY, nodeEl ? nodeEl.id : null);
        });

        // 畫布點擊（點擊空白處隱藏側邊欄）
        this.container.addEventListener('click', (e) => {
            // 判斷是否點擊在節點上
            const clickedNode = e.target.closest('.flow-node');
            const clickedConnection = e.target.closest('.edge-path');

            // Z 鍵 focus 模式：點擊節點後聚焦並放大
            if (this.focusMode && clickedNode) {
                const nodeId = clickedNode.id;
                this.focusOnNode(nodeId);
                this.focusMode = false; // 退出 focus 模式
                document.body.style.cursor = 'default';
                toast.success('🎯 已聚焦到節點');
                return;
            }

            // 如果點擊的是空白處（不是節點也不是連線）
            if (!clickedNode && !clickedConnection) {
                this.hideSidebar();
                // 取消選中狀態
                this.selectedNode = null;
                this.refreshHighlight();
            }
        });

        // 鍵盤快捷鍵
        document.addEventListener('keydown', (e) => {
            // Z 鍵：進入 focus 模式
            if ((e.key === 'z' || e.key === 'Z') && !e.ctrlKey && !e.metaKey) {
                // 忽略在輸入框中的按鍵
                if (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA' || e.target.tagName === 'SELECT') return;
                
                if (!this.focusMode) {
                    this.focusMode = true;
                    document.body.style.cursor = 'crosshair';
                    toast.info('🎯 Focus 模式：點擊節點以聚焦');
                }
            }
            // Escape：退出 focus 模式 / 取消連線拖曳
            if (e.key === 'Escape') {
                if (this.focusMode) {
                    this.focusMode = false;
                    document.body.style.cursor = 'default';
                    toast.info('已退出 Focus 模式');
                }
                if (this.connectionDragState.isDragging) {
                    if (this.connectionDragState.tempLine) this.connectionDragState.tempLine.remove();
                    document.querySelectorAll('.flow-node.connect-target').forEach(n => n.classList.remove('connect-target'));
                    this.connectionDragState.isDragging = false;
                    this.connectionDragState.sourceNodeId = null;
                    this.connectionDragState.sourceHandle = 'default';
                    this.connectionDragState.tempLine = null;
                    document.removeEventListener('mousemove', this.boundUpdateConnectionDrag);
                    document.removeEventListener('mouseup', this.boundEndConnectionDrag);
                }
            }
            // Ctrl+S 儲存
            if (e.ctrlKey && e.key === 's') {
                e.preventDefault();
                this.saveFlow();
            }
            // Delete 刪除選中節點
            if (e.key === 'Delete' && this.selectedNode) {
                // 忽略在輸入框中的按鍵
                if (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA' || e.target.tagName === 'SELECT') return;
                // 有視窗開著（畫框、寫回…）時不刪節點：確認框疊在別的視窗上，關掉後灰幕會卡住整頁
                if (document.querySelector('.modal.show')) return;
                
                this.deleteNode(this.selectedNode);
            }
            // Ctrl + + 放大
            if (e.ctrlKey && (e.key === '+' || e.key === '=')) {
                e.preventDefault();
                this.zoomCanvas(0.1);
            }
            // Ctrl + - 縮小
            if (e.ctrlKey && e.key === '-') {
                e.preventDefault();
                this.zoomCanvas(-0.1);
            }
            // Ctrl + 0 重置縮放
            if (e.ctrlKey && e.key === '0') {
                e.preventDefault();
                this.resetZoom();
            }
            // Ctrl + F 適應螢幕
            if (e.ctrlKey && e.key === 'f') {
                e.preventDefault();
                this.fitScreen();
            }
            // Ctrl + D 調試流程結構
            if (e.ctrlKey && e.key === 'd') {
                e.preventDefault();
                this.debugFlowStructure();
            }
            // Ctrl+Z 還原
            if (e.ctrlKey && e.key === 'z' && !e.shiftKey) {
                e.preventDefault();
                this.undo();
            }
            // Ctrl+Y 或 Ctrl+Shift+Z 重做
            if ((e.ctrlKey && e.key === 'y') || (e.ctrlKey && e.shiftKey && e.key === 'z')) {
                e.preventDefault();
                this.redo();
            }
            // Ctrl+C 複製
            if (e.ctrlKey && e.key === 'c') {
                if (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA') return;
                this.copySelected();
            }
            // Ctrl+V 貼上
            if (e.ctrlKey && e.key === 'v') {
                if (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA') return;
                e.preventDefault();
                this.pasteNodes();
            }
            // Ctrl+P 搜尋節點
            if (e.ctrlKey && e.key === 'p') {
                e.preventDefault();
                this.showSearch();
            }
        });

    }

    /**
     * 顯示右鍵選單
     */
    showContextMenu(x, y, nodeId = null) {
        // 移除舊選單
        const oldMenu = document.querySelector('.context-menu');
        if (oldMenu) oldMenu.remove();

        // 計算畫布相對位置（考慮捲動）
        const canvasRect = this.container.getBoundingClientRect();
        const canvasX = x - canvasRect.left + this.container.scrollLeft;
        const canvasY = y - canvasRect.top + this.container.scrollTop;

        // 創建選單
        const menu = document.createElement('div');
        menu.className = 'context-menu';
        menu.style.left = x + 'px';  // 選單位置使用螢幕座標
        menu.style.top = y + 'px';

        // 儲存畫布座標供節點創建使用
        menu.dataset.canvasX = canvasX;
        menu.dataset.canvasY = canvasY;

        // 右鍵點在已載入的 Rich Menu 節點上：可以在圖上畫新框（Tim 2026-12-08）
        const rmNode = nodeId ? this.nodes.find(n => n.id === nodeId) : null;
        if (this._canDrawRichmenuAreas(rmNode)) {
            const drawItem = this._contextMenuItem('bi-bounding-box', '#e74c3c', '畫新框框（接新節點）');
            drawItem.onclick = () => { menu.remove(); this.drawRichmenuAreas(rmNode.id); };
            menu.appendChild(drawItem);
            const d = document.createElement('div');
            d.className = 'context-menu-divider';
            menu.appendChild(d);
        }

        // ✨ 添加視圖控制區塊
        const viewHeader = document.createElement('div');
        viewHeader.className = 'context-menu-header';
        viewHeader.style.cssText = 'padding: 8px 16px; font-weight: bold; color: #666; font-size: 11px;';
        viewHeader.textContent = '縮放';
        menu.appendChild(viewHeader);

        // 100%
        const zoom100Item = document.createElement('div');
        zoom100Item.className = 'context-menu-item';
        zoom100Item.innerHTML = `
        <i class="bi bi-1-square" style="color: #27ae60"></i>
        <span>100%</span>
        ${this.canvasZoom === 1.0 ? '<i class="bi bi-check-lg" style="color: #27ae60; margin-left: auto;"></i>' : ''}
    `; // safe: static icons; canvasZoom is a numeric JS float
        zoom100Item.onclick = () => {
            this.setZoom(1.0, x, y);
            menu.remove();
        };
        menu.appendChild(zoom100Item);

        // 75%
        const zoom75Item = document.createElement('div');
        zoom75Item.className = 'context-menu-item';
        zoom75Item.innerHTML = `
        <i class="bi bi-app" style="color: #16a085"></i>
        <span>75%</span>
        ${this.canvasZoom === 0.75 ? '<i class="bi bi-check-lg" style="color: #27ae60; margin-left: auto;"></i>' : ''}
    `; // safe: static icons; canvasZoom is a numeric JS float
        zoom75Item.onclick = () => {
            this.setZoom(0.75, x, y);
            menu.remove();
        };
        menu.appendChild(zoom75Item);

        // 50%
        const zoom50Item = document.createElement('div');
        zoom50Item.className = 'context-menu-item';
        zoom50Item.innerHTML = `
        <i class="bi bi-zoom-out" style="color: #3498db"></i>
        <span>50%</span>
        ${this.canvasZoom === 0.5 ? '<i class="bi bi-check-lg" style="color: #27ae60; margin-left: auto;"></i>' : ''}
    `; // safe: static icons; canvasZoom is a numeric JS float
        zoom50Item.onclick = () => {
            this.setZoom(0.5, x, y);
            menu.remove();
        };
        menu.appendChild(zoom50Item);

        // 25%
        const zoom25Item = document.createElement('div');
        zoom25Item.className = 'context-menu-item';
        zoom25Item.innerHTML = `
        <i class="bi bi-dash-square" style="color: #e67e22"></i>
        <span>25%</span>
        ${this.canvasZoom === 0.25 ? '<i class="bi bi-check-lg" style="color: #27ae60; margin-left: auto;"></i>' : ''}
    `; // safe: static icons; canvasZoom is a numeric JS float
        zoom25Item.onclick = () => {
            this.setZoom(0.25, x, y);
            menu.remove();
        };
        menu.appendChild(zoom25Item);

        // Fit Screen
        const fitScreenItem = document.createElement('div');
        fitScreenItem.className = 'context-menu-item';
        fitScreenItem.innerHTML = `
        <i class="bi bi-arrows-fullscreen" style="color: #9b59b6"></i>
        <span>適應畫布</span>
    `; // safe: static icon + hardcoded text
        fitScreenItem.onclick = () => {
            this.fitScreen();
            menu.remove();
        };
        menu.appendChild(fitScreenItem);

        const layoutItem = this._contextMenuItem('bi-diagram-3', '#2980b9', '整理版面');
        layoutItem.onclick = () => { menu.remove(); this.autoLayout(); };
        menu.appendChild(layoutItem);

        // 分隔線
        const viewDivider = document.createElement('div');
        viewDivider.className = 'context-menu-divider';
        menu.appendChild(viewDivider);

        // 新增節點：點進去選類型；關鍵字、Richmenu、Flex、Imagemap 再選「新增空白」或現有的（Tim 2026-12-08）
        const addEntry = this._contextMenuItem('bi-plus-circle', '#27ae60', '新增節點', true);
        addEntry.onclick = () => this._renderAddMenuTypes(menu, canvasX, canvasY);
        menu.appendChild(addEntry);

        // 選單裡面的點擊不要冒泡到 document（那會關掉選單）；要關的地方自己 menu.remove()
        menu.addEventListener('click', (e) => e.stopPropagation());

        document.body.appendChild(menu);
        this._fitContextMenu(menu);

        // 點選單以外的任何地方（含節點、畫布、右鍵）、按 Esc、滾輪都關閉。
        // 用 capture：節點和畫布會自己擋住 click，原本的 document click 收不到，選單就關不掉
        const close = (e) => {
            if (!menu.isConnected) { stop(); return; }
            if (e && e.type !== 'keydown' && e.type !== 'wheel' && menu.contains(e.target)) return;
            if (e && e.type === 'keydown' && e.key !== 'Escape') return;
            menu.remove();
            stop();
        };
        const events = ['pointerdown', 'contextmenu', 'keydown', 'wheel'];
        const stop = () => events.forEach(t => document.removeEventListener(t, close, true));
        setTimeout(() => events.forEach(t => document.addEventListener(t, close, true)), 0);
    }

    /** 右鍵選單的一列（圖示＋文字；more = 右邊有 › 表示還有下一層） */
    _contextMenuItem(iconClass, color, text, more = false) {
        const item = document.createElement('div');
        item.className = 'context-menu-item';
        const icon = document.createElement('i');
        icon.className = `bi ${iconClass}`;
        icon.style.color = color;
        const label = document.createElement('span');
        label.textContent = text;
        item.append(icon, label);
        if (more) {
            const chevron = document.createElement('i');
            chevron.className = 'bi bi-chevron-right';
            chevron.style.marginLeft = 'auto';
            chevron.style.color = '#999';
            item.appendChild(chevron);
        }
        return item;
    }

    _contextMenuHeader(text) {
        const header = document.createElement('div');
        header.className = 'context-menu-header';
        header.style.cssText = 'padding: 8px 16px; font-weight: bold; color: #666; font-size: 11px;';
        header.textContent = text;
        return header;
    }

    /**
     * 讓右鍵選單整個留在畫面內：太長就捲動，太靠右／下就往回移。
     * 在畫面下方按右鍵時，第二、三層（類型、現有清單）原本會超出畫面點不到。
     */
    _fitContextMenu(menu) {
        if (!menu || !menu.isConnected) return;
        const margin = 8;
        menu.style.maxHeight = `${window.innerHeight - margin * 2}px`;
        menu.style.overflowY = 'auto';
        const rect = menu.getBoundingClientRect();
        if (rect.bottom > window.innerHeight - margin) {
            menu.style.top = `${Math.max(margin, window.innerHeight - margin - rect.height)}px`;
        }
        if (rect.right > window.innerWidth - margin) {
            menu.style.left = `${Math.max(margin, window.innerWidth - margin - rect.width)}px`;
        }
    }

    /** 換成下一層：清空選單，第一列是「‹ 返回」 */
    _contextMenuPage(menu, onBack) {
        menu.replaceChildren();
        const back = this._contextMenuItem('bi-chevron-left', '#666', '返回');
        back.onclick = onBack;
        menu.appendChild(back);
        const divider = document.createElement('div');
        divider.className = 'context-menu-divider';
        menu.appendChild(divider);
    }

    /** 右鍵點的位置（畫布座標，已考慮縮放；讓節點置中在點擊處） */
    _contextMenuPosition(canvasX, canvasY) {
        return { x: canvasX / this.canvasZoom - 100, y: canvasY / this.canvasZoom - 50 };
    }

    /** 第二層：節點類型 */
    _renderAddMenuTypes(menu, canvasX, canvasY) {
        this._contextMenuPage(menu, () => {
            const rect = menu.getBoundingClientRect();
            menu.remove();
            this.showContextMenu(rect.left, rect.top);
        });
        const categories = { trigger: '觸發器', message: '訊息', action: '動作', end: '其他' };
        Object.entries(categories).forEach(([category, categoryLabel], idx) => {
            if (idx > 0) {
                const divider = document.createElement('div');
                divider.className = 'context-menu-divider';
                menu.appendChild(divider);
            }
            menu.appendChild(this._contextMenuHeader(categoryLabel));
            Object.entries(NodeTypeConfig)
                .filter(([, config]) => config.category === category)
                .forEach(([type, config]) => {
                    const item = this._contextMenuItem(config.icon, config.color, config.label, hasExistingSource(type));
                    item.onclick = () => {
                        if (hasExistingSource(type)) {
                            this._renderAddMenuExisting(menu, type, canvasX, canvasY);
                            return;
                        }
                        this.addNode(type, this._contextMenuPosition(canvasX, canvasY));
                        menu.remove();
                    };
                    menu.appendChild(item);
                });
        });
        this._fitContextMenu(menu);
    }

    /** 第三層：新增空白，或選一個現有的（關鍵字、Richmenu、Flex、Imagemap） */
    async _renderAddMenuExisting(menu, type, canvasX, canvasY) {
        const config = NodeTypeConfig[type];
        const source = EXISTING_SOURCES[type];
        this._contextMenuPage(menu, () => this._renderAddMenuTypes(menu, canvasX, canvasY));
        menu.appendChild(this._contextMenuHeader(config.label));

        const blank = this._contextMenuItem('bi-plus-lg', '#27ae60', `新增空白的${config.label}`);
        blank.onclick = () => {
            const node = this.addNode(type, this._contextMenuPosition(canvasX, canvasY));
            menu.remove();
            if (node) this.selectNode?.(node.id);
        };
        menu.appendChild(blank);

        // Richmenu／Flex／Imagemap 要圖片與版面，畫布上做不了：開編輯器新建
        const builderKind = builderKindFor(type);
        if (builderKind) {
            const open = this._contextMenuItem('bi-window-plus', '#2980b9', `新建（在${BUILDER_PAGES[builderKind].label}裡做）`);
            open.onclick = () => {
                const node = this.addNode(type, this._contextMenuPosition(canvasX, canvasY));
                menu.remove();
                if (node) this.selectNode(node.id);
                if (node) this.openBuilder(builderKind, { nodeId: node.id });
            };
            menu.appendChild(open);
        }

        const divider = document.createElement('div');
        divider.className = 'context-menu-divider';
        menu.appendChild(divider);
        menu.appendChild(this._contextMenuHeader('選現有的'));

        const search = document.createElement('input');
        search.type = 'search';
        search.className = 'form-control form-control-sm';
        search.placeholder = '搜尋名稱…';
        search.style.cssText = 'margin: 4px 12px 6px; width: calc(100% - 24px);';
        menu.appendChild(search);

        const list = document.createElement('div');
        list.className = 'context-menu-existing-list';
        list.style.cssText = 'max-height: 320px; overflow-y: auto;';
        menu.appendChild(list);

        const note = (text) => {
            const p = document.createElement('div');
            p.style.cssText = 'padding: 6px 16px; color: #999; font-size: 12px;';
            p.textContent = text;
            list.replaceChildren(p);
        };

        const render = () => {
            const choices = existingChoices(type, dataLoader.cache, search.value);
            if (choices.length === 0) {
                note(search.value ? '找不到符合的項目' : `這個帳號還沒有${config.label}`);
                return;
            }
            list.replaceChildren();
            for (const choice of choices) {
                const item = this._contextMenuItem(config.icon, config.color, choice.label);
                item.title = choice.label;
                item.onclick = async () => {
                    menu.remove();
                    const node = this.addNode(type, this._contextMenuPosition(canvasX, canvasY), true);
                    if (node) await this[source.select](node.id, choice.value);
                };
                list.appendChild(item);
            }
        };

        search.addEventListener('input', render);
        if (!Array.isArray(dataLoader.cache[source.cacheKey])) {
            note('載入中…');
            this._fitContextMenu(menu);
            try { await dataLoader[source.loader](); } catch { /* 載入函式自己會提示 */ }
        }
        if (menu.isConnected) render();
        this._fitContextMenu(menu);
        search.focus();
    }

    findOpenPosition(baseX, baseY) {
        const SPACING = 40;
        let x = baseX, y = baseY;
        let attempts = 0;
        
        while (attempts < 50) {
            const overlap = this.nodes.some(n =>
                Math.abs(n.position.x - x) < 200 &&
                Math.abs(n.position.y - y) < 100
            );
            if (!overlap) break;
            x += SPACING;
            y += SPACING;
            attempts++;
        }
        return { x, y };
    }

    /**
     * 新增節點
     */
    addNode(type, position, silent = false) {
        // 改進的 ID 生成：時間戳 + 隨機數，避免快速創建時的衝突
        const nodeId = `node_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`;
        const config = NodeTypeConfig[type];

        // 碰撞避免
        const openPosition = this.findOpenPosition(position.x, position.y);

        // ✅ 防護：如果找不到配置，提供默認值
        if (!config) {
            console.error(`[addNode] 找不到節點類型配置: ${type}`);
            console.error(`[addNode] 可用的節點類型:`, Object.keys(NodeTypeConfig));
            toast.error(`無效的節點類型: ${type}`);
            return null;
        }

        const node = {
            id: nodeId,
            type: type,
            position: openPosition,
            data: this.getDefaultNodeData(type),
            config: config
        };

        this.pushHistory();
        this.nodes.push(node);
        this.renderNode(node);
        this.updateMinimap();
        this.saveToLocalStorage();

        if (!silent) {
            toast.success(`已新增 ${config.label} 節點`);
        }

        return node;
    }

    /**
     * 取得預設節點資料
     */
    getDefaultNodeData(type) {
        const defaults = {
            [NodeTypes.RICHMENU]: {
                richmenuId: null,
                name: '選擇 Richmenu',
                buttons: []
            },
            [NodeTypes.KEYWORD]: {
                keyword: '',
                matchType: 'exact'  // exact, contains, regex
            },
            [NodeTypes.MESSAGE_TEXT]: {
                text: '請輸入訊息內容'
            },
            [NodeTypes.MESSAGE_SEQUENCE]: {
                name: '訊息序列',
                messages: [],
                delay: 0  // 訊息間延遲（毫秒）
            },
            [NodeTypes.MESSAGE_FLEX]: {
                flexId: null,
                title: '選擇 Flex Message'
            },
            [NodeTypes.MESSAGE_IMAGEMAP]: {
                imagemapId: null,
                title: '選擇 Imagemap',
                isExpanded: false  // 防止重複展開
            },
            [NodeTypes.ACTION_DELAY]: {
                seconds: 1
            },
            [NodeTypes.ACTION_CONDITION]: {
                conditions: [
                    { field: 'text', operator: 'equals', value: '' }
                ],
                branches: ['true', 'false']
            },
            [NodeTypes.ACTION_TAG]: {
                operation: 'add',  // add, remove
                tags: []
            },
            [NodeTypes.URL]: {
                url: '',
                label: 'URL 連結'
            },
            [NodeTypes.POSTBACK]: {
                data: '',
                label: 'Postback',
                displayText: ''
            },
            [NodeTypes.END]: {
                message: '流程結束'
            }
        };

        return defaults[type] || { label: '未知節點' };
    }

    /**
     * 渲染節點（簡化版，實際使用 React Flow）
     */
    renderNode(node) {
        const nodeElement = document.createElement('div');
        nodeElement.className = `flow-node node-${node.config.category}`;
        nodeElement.id = node.id;

        // 節點縮放比例（預設 1.0）
        if (!node.scale) node.scale = 1.0;

        // 根據節點類型調整寬度
        let baseWidth = 180;
        let maxWidth = 220;

        if (node.type === NodeTypes.RICHMENU && node.data.imageUrl) {
            baseWidth = 250;
            maxWidth = 300;
        } else if (node.type === NodeTypes.MESSAGE_FLEX && node.data.contents) {
            // Flex Message 需要更大的寬度
            if (node.data.contents.type === 'carousel') {
                // 長條型：所有卡片攤開、不橫向捲動，每顆按鈕的連接點隨時都看得到、線才跟得上（Tim 2026-12-09）
                baseWidth = 300;
                maxWidth = 'none';
            } else {
                baseWidth = 250;
                maxWidth = 300;
            }
        }

        const scaledWidth = baseWidth * node.scale;

        nodeElement.style.cssText = `
            position: absolute;
            left: ${node.position.x}px;
            top: ${node.position.y}px;
            background: white;
            border: 2px solid ${node.config.color};
            border-radius: 8px;
            padding: 12px;
            min-width: ${scaledWidth}px;
            max-width: ${typeof maxWidth === 'number' ? `${maxWidth}px` : maxWidth};
            ${maxWidth === 'none' ? 'width: max-content;' : ''}
            cursor: move;
            box-shadow: 0 2px 8px rgba(0,0,0,0.1);
            transform: scale(${node.scale});
            transform-origin: top left;
            transition: transform 0.2s ease;
        `;

        // 基本標題 + 縮放控制
        let innerHTML = `
            <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 8px;">
                <div style="display: flex; align-items: center; gap: 8px;">
                    <i class="bi ${node.config.icon}" style="color: ${node.config.color}"></i>
                    <span style="font-weight: bold;">${node.config.label}</span>
                </div>
                <div class="node-zoom-controls" style="display: flex; gap: 4px;">
                    <button data-fd-click="zoomNode" data-fd-args='["${node.id}",0.1]' data-fd-stop="1" 
                            style="width: 20px; height: 20px; border: none; background: #ecf0f1; border-radius: 3px; cursor: pointer; font-size: 12px; line-height: 1;"
                            title="放大">+</button>
                    <button data-fd-click="zoomNode" data-fd-args='["${node.id}",-0.1]' data-fd-stop="1" 
                            style="width: 20px; height: 20px; border: none; background: #ecf0f1; border-radius: 3px; cursor: pointer; font-size: 12px; line-height: 1;"
                            title="縮小">-</button>
                </div>
            </div>
        `;
        // 先講這是什麼類型（上面的標題），再講主要內容。Richmenu、Flex 的名稱下面本來就會印，不重複
        const mainLabel = node.data.label || node.data.name;
        if (mainLabel && mainLabel !== node.config.label && node.type !== NodeTypes.RICHMENU && node.type !== NodeTypes.MESSAGE_FLEX) {
            innerHTML += `<div class="flow-node-main" style="font-size: 12px; font-weight: bold; color: #333; margin-bottom: 4px; word-break: break-word;">${mainLabel}</div>`;
        }

        // 特殊處理：Richmenu 節點顯示圖片和按鈕區域
        if (node.type === NodeTypes.RICHMENU && node.data.imageUrl) {
            const imageContainerId = `richmenu-img-${node.id}`;
            innerHTML += `
                <div style="margin-bottom: 8px; position: relative;" id="${imageContainerId}">
                    <img data-fd-src="${node.data.imageUrl}"
                         style="width: 100%; height: auto; border-radius: 4px; border: 1px solid #ddd; display: block;"
                         alt="${node.data.name}"
                         data-fd-load="drawRichmenuButtons" data-fd-args='["${node.id}","${imageContainerId}"]'>
                </div>
                <div style="font-size: 11px; color: #666; margin-bottom: 4px;">
                    <strong>${node.data.name}</strong>
                </div>
                <div style="font-size: 10px; color: #999;">
                    ${node.data.buttons.length} 個按鈕
                </div>
            `;
        } else if (node.type === NodeTypes.MESSAGE_FLEX && node.data.contents) {
            // 特殊處理：Flex Message 節點直接渲染完整內容
            const flexContainerId = `flex-container-${node.id}`;

            innerHTML += `
                <div style="margin-bottom: 8px;">
                    <div style="font-size: 11px; font-weight: bold; color: #495057; margin-bottom: 6px;">
                        ${node.data.title || '未命名'}
                    </div>
                    <div id="${flexContainerId}" class="flex-preview-wrapper${node.data.contents.type === 'carousel' ? ' flex-wide' : ''}" style="${node.data.contents.type === 'carousel' ? '' : 'overflow-x: auto; max-width: 100%;'}"></div>
                </div>
            `;

            // 添加輸出點
            innerHTML += `
                <div class="node-output-point"
                     data-node-id="${node.id}"
                     data-output="default"
                     data-fd-mousedown="startConnectionDrag" data-fd-args='["${node.id}","output","$event","default"]' data-fd-stop="1"
                     style="position: absolute; right: -8px; top: 50%; transform: translateY(-50%);
                            width: 16px; height: 16px; background: ${node.config.color};
                            border: 2px solid white; border-radius: 50%; cursor: crosshair;
                            box-shadow: 0 2px 4px rgba(0,0,0,0.2);"
                     title="拖曳以連接到下一個節點">
                </div>
            `;
        } else if (node.type === NodeTypes.MESSAGE_IMAGEMAP && (node.data.imageUrl || node.data.baseUrl)) {
            // 特殊處理：Imagemap 節點顯示圖片和可點擊區域
            const imagemapImageUrl = node.data.imageUrl || node.data.baseUrl;
            const imageContainerId = `imagemap-img-${node.id}`;

            innerHTML += `
                <div style="margin-bottom: 8px; position: relative;" id="${imageContainerId}">
                    <img data-fd-src="${imagemapImageUrl}"
                         style="width: 100%; height: auto; border-radius: 4px; border: 1px solid #ddd; display: block; max-width: 280px;"
                         alt="${node.data.altText || node.data.title || 'Imagemap'}"
                         data-fd-load="drawImagemapAreas" data-fd-args='["${node.id}","${imageContainerId}"]' data-fd-fallback="1">
                    <div style="display: none; padding: 20px; background: #f8f9fa; border-radius: 4px; text-align: center; color: #6c757d;">
                        <i class="bi bi-image" style="font-size: 24px;"></i>
                        <div style="font-size: 11px; margin-top: 8px;">圖片載入失敗</div>
                    </div>
                </div>
                <div style="font-size: 11px; color: #666; margin-bottom: 4px;">
                    <strong>${node.data.altText || node.data.title || 'Imagemap'}</strong>
                </div>
                ${node.data.actions && node.data.actions.length > 0 ? `
                    <div style="font-size: 10px; color: #999;">
                        ${node.data.actions.length} 個可點擊區域
                    </div>
                ` : ''}
            `;

            // 添加輸出點
            innerHTML += `
                <div class="node-output-point"
                     data-node-id="${node.id}"
                     data-output="default"
                     data-fd-mousedown="startConnectionDrag" data-fd-args='["${node.id}","output","$event","default"]' data-fd-stop="1"
                     style="position: absolute; right: -8px; top: 50%; transform: translateY(-50%);
                            width: 16px; height: 16px; background: ${node.config.color};
                            border: 2px solid white; border-radius: 50%; cursor: crosshair;
                            box-shadow: 0 2px 4px rgba(0,0,0,0.2);"
                     title="拖曳以連接到下一個節點">
                </div>
            `;
        } else {
            // 其他節點類型的預覽
            innerHTML += `
                <div class="node-preview" style="font-size: 12px; color: #666;">
                    ${this.getNodeDataPreview(node)}
                </div>
            `;

            // 添加單一輸出點
            if (node.type !== NodeTypes.END) {
                innerHTML += `
                    <div class="node-output-point"
                         data-node-id="${node.id}"
                         data-output="default"
                         data-fd-mousedown="startConnectionDrag" data-fd-args='["${node.id}","output","$event","default"]' data-fd-stop="1"
                         style="position: absolute; right: -8px; top: 50%; transform: translateY(-50%);
                                width: 16px; height: 16px; background: ${node.config.color};
                                border: 2px solid white; border-radius: 50%; cursor: crosshair;
                                box-shadow: 0 2px 4px rgba(0,0,0,0.2);"
                         title="拖曳以連接到下一個節點">
                    </div>
                `;
            }
        }

        setInnerHTML(nodeElement, innerHTML);
        wireSanitizedImages(nodeElement);

        // 點擊選中
        nodeElement.onclick = (e) => {
            e.stopPropagation();
            this.selectNode(node.id);
        };

        // 雙擊編輯節點
        nodeElement.ondblclick = (e) => {
            e.stopPropagation();

            // 換 Rich Menu：舊選單展開出來的按鈕節點要清掉，新選單的按鈕重新展開
            const oldRichmenuId = node.type === NodeTypes.RICHMENU ? node.data.richmenuId : null;

            // 使用 FlowNodeAdapter 開啟編輯器
            FlowNodeAdapter.editNode(node, (updatedNode) => {
                if (oldRichmenuId && node.data.richmenuId !== oldRichmenuId) {
                    this.pushHistory();
                    this._clearRichmenuExpansion(node, { dropConnected: true });
                    node.data.isExpanded = false;
                    this.updateMinimap();
                    queueMicrotask(async () => {
                        await this.expandRichmenuButtons(node);
                        this.saveToLocalStorage();
                        if (this.selectedNode === node.id) this.showNodeProperties(node.id);
                    });
                }

                // 重新渲染節點
                const oldElement = document.getElementById(node.id);
                if (oldElement) {
                    oldElement.remove();
                }
                this.renderNode(node);

                // 更新連線
                this.updateConnectedEdges(node.id);

                // 儲存
                this.saveToLocalStorage();
            });
        };

        // 添加連接端點（左側輸入和右側輸出）
        const leftConnector = document.createElement('div');
        leftConnector.className = 'node-connector node-input';
        leftConnector.dataset.nodeId = node.id;
        leftConnector.dataset.type = 'input';
        leftConnector.style.cssText = `
            position: absolute;
            left: -6px;
            top: 50%;
            transform: translateY(-50%);
            width: 12px;
            height: 12px;
            background: white;
            border: 2px solid #3498db;
            border-radius: 50%;
            cursor: pointer;
            z-index: 10;
            transition: all 0.2s;
        `;

        const rightConnector = document.createElement('div');
        rightConnector.className = 'node-connector node-output';
        rightConnector.dataset.nodeId = node.id;
        rightConnector.dataset.type = 'output';
        rightConnector.style.cssText = `
            position: absolute;
            right: -6px;
            top: 50%;
            transform: translateY(-50%);
            width: 12px;
            height: 12px;
            background: white;
            border: 2px solid #2ecc71;
            border-radius: 50%;
            cursor: pointer;
            z-index: 10;
            transition: all 0.2s;
        `;

        // 輸出點：開始拖拉創建連接
        rightConnector.addEventListener('mousedown', (e) => {
            e.stopPropagation();
            this.startConnectionDrag(node.id, 'output', e);
        });

        // 輸入點：懸停提示
        leftConnector.addEventListener('mouseenter', () => {
            if (this.connectionDragState?.isDragging) {
                leftConnector.style.transform = 'translateY(-50%) scale(1.5)';
                leftConnector.style.borderColor = '#2ecc71';
                leftConnector.style.background = '#2ecc71';
            }
        });

        leftConnector.addEventListener('mouseleave', () => {
            leftConnector.style.transform = 'translateY(-50%) scale(1)';
            leftConnector.style.borderColor = '#3498db';
            leftConnector.style.background = 'white';
        });

        nodeElement.appendChild(leftConnector);
        nodeElement.appendChild(rightConnector);

        // 拖曳功能
        this.makeDraggable(nodeElement, node);

        this.canvasContent.appendChild(nodeElement);
        // 節點高度在之後才確定（縮圖、Flex 預覽載入完成）→ 重畫相連的線，否則線會停在舊的中點
        if (typeof ResizeObserver === 'function') {
            if (!this._nodeResizeObserver) {
                this._nodeResizeObserver = new ResizeObserver((entries) => {
                    for (const entry of entries) {
                        const el = entry.target;
                        if (!el.isConnected || !this.nodes.some(n => n.id === el.id)) {
                            this._nodeResizeObserver.unobserve(el);
                            continue;
                        }
                        if (this.edges.some(e => e.source === el.id || e.target === el.id)) this.updateConnectedEdges(el.id);
                    }
                });
            }
            this._nodeResizeObserver.observe(nodeElement);
        }

        // 特殊處理：Flex Message 渲染
        if (node.type === NodeTypes.MESSAGE_FLEX && node.data.contents) {
            const flexContainerId = `flex-container-${node.id}`;

            // 延遲一下確保 DOM 已經插入
            setTimeout(async () => {
                try {

                    // 使用全域的 createNameCardComponent
                    if (typeof window.createNameCardComponent !== 'function') {
                        console.error('[Flex Render] createNameCardComponent 尚未載入');
                        const container = document.getElementById(flexContainerId);
                        if (container) {
                            container.innerHTML = '<div style="color: orange; font-size: 10px;">等待模組載入...</div>'; // safe: static message, no user input
                        }
                        // 重試一次
                        setTimeout(() => {
                            if (typeof window.createNameCardComponent === 'function') {
                                this.renderNode(node);
                            }
                        }, 1000);
                        return;
                    }

                    const createNameCardComponent = window.createNameCardComponent;

                    const container = document.getElementById(flexContainerId);
                    if (!container) {
                        console.error('[Flex Render] 容器不存在:', flexContainerId);
                        return;
                    }

                    // 清空容器
                    container.innerHTML = ''; // safe: clear before appending flex rendered components

                    // 如果是 carousel，使用正確的 Carousel 結構
                    if (node.data.contents.type === 'carousel' && Array.isArray(node.data.contents.contents)) {

                        // 創建 chatbox wrapper
                        const chatbox = document.createElement('div');
                        chatbox.className = 'chatbox';

                        // 創建 Carousel 結構
                        const lySlider = document.createElement('div');
                        lySlider.className = 'LySlider';

                        const lyInner = document.createElement('div');
                        lyInner.className = 'lyInner';

                        node.data.contents.contents.forEach((bubble, index) => {
                            try {

                                const component = createNameCardComponent(bubble, false, false, null);
                                if (component) {
                                    lyInner.appendChild(component);
                                } else {
                                    console.warn(`[Flex Render] Bubble ${index} 返回 null`);
                                }
                            } catch (err) {
                                console.error(`[Flex Render] 渲染 carousel bubble ${index} 失敗: `, err);
                            }
                        });

                        lySlider.appendChild(lyInner);
                        chatbox.appendChild(lySlider);
                        container.appendChild(chatbox);
                    }
                    // 如果是 bubble
                    else if (node.data.contents.type === 'bubble') {

                        // 創建 chatbox wrapper
                        const chatbox = document.createElement('div');
                        chatbox.className = 'chatbox';

                        const component = createNameCardComponent(node.data.contents, false, false, null);
                        if (component) {
                            chatbox.appendChild(component);
                            container.appendChild(chatbox);
                        } else {
                            console.warn('[Flex Render] createNameCardComponent 返回 null');
                        }
                    }

                    this.attachFlexDots(node, container);

                } catch (error) {
                    console.error('[Flex Render] Flex Message 渲染錯誤:', error);
                    console.error('[Flex Render] Error stack:', error.stack);
                    const container = document.getElementById(flexContainerId);
                    if (container) {
                        const errDiv = document.createElement('div');
                        errDiv.style.color = 'red';
                        errDiv.style.fontSize = '10px';
                        errDiv.textContent = '渲染失敗: ' + error.message;
                        container.appendChild(errDiv);
                    }
                }
            }, 10);
        }
        this.refreshHighlight();
    }

    /**
     * 取得節點資料預覽
     */
    getNodeDataPreview(node) {
        switch (node.type) {
            case NodeTypes.MESSAGE_TEXT:
                return node.data.text ? node.data.text.substring(0, 30) + (node.data.text.length > 30 ? '...' : '') : '未設定';
            case NodeTypes.MESSAGE_SEQUENCE:
                const count = node.data.messages?.length || 0;
                return `📬 ${count}/5 個訊息`;
            case NodeTypes.MESSAGE_FLEX:
                return node.data.title || '未設定';
            case NodeTypes.MESSAGE_IMAGEMAP:
                return node.data.altText || node.data.title || '未設定';
            case NodeTypes.RICHMENU:
                return node.data.name || '未設定';
            case NodeTypes.KEYWORD:
                return node.data.keyword ? `用戶輸入「${node.data.keyword}」時觸發` : '尚未設定關鍵字（點節點輸入）';
            case NodeTypes.ACTION_DELAY:
                return `等待 ${node.data.seconds} 秒`;
            case NodeTypes.URL:
                return node.data.url || '未設定 URL';
            case NodeTypes.POSTBACK:
                return node.data.data || '未設定 Data';
            default:
                return node.config.description;
        }
    }

    /**
     * 縮放節點
     */
    zoomNode(nodeId, delta) {
        const node = this.nodes.find(n => n.id === nodeId);
        if (!node) return;

        // 更新縮放比例（限制在 0.5 到 2.0 之間）
        node.scale = Math.max(0.5, Math.min(2.0, (node.scale || 1.0) + delta));

        // 重新渲染節點
        const nodeElement = document.getElementById(nodeId);
        if (nodeElement) {
            nodeElement.remove();
            this.renderNode(node);
        }

        this.saveToLocalStorage();
    }

    /**
     * 開始連接
     */
    startConnection(sourceNodeId, outputHandle) {

        const sourceNode = this.nodes.find(n => n.id === sourceNodeId);
        if (!sourceNode) return;

        // 記錄連接起點
        this.connectionStart = {
            nodeId: sourceNodeId,
            output: outputHandle,
            node: sourceNode
        };

        this.isDraggingConnection = true;

        // 創建臨時連線路徑
        const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
        path.setAttribute('stroke', sourceNode.config.color);
        path.setAttribute('stroke-width', '2');
        path.setAttribute('fill', 'none');
        path.setAttribute('stroke-dasharray', '5,5');
        path.id = 'temp-connection';
        this.svgLayer.appendChild(path);
        this.tempConnection = path;

        // 改變游標
        document.body.style.cursor = 'crosshair';
    }

    /**
     * 更新臨時連線
     */
    updateTempConnection(mouseX, mouseY) {
        if (!this.tempConnection || !this.connectionStart) return;

        // 計算起點位置
        const sourceNode = this.connectionStart.node;
        const sourceElement = document.getElementById(this.connectionStart.nodeId);
        if (!sourceElement) return;

        const rect = sourceElement.getBoundingClientRect();
        const containerRect = this.container.getBoundingClientRect();

        // 起點：節點右側中央
        const startX = rect.right - containerRect.left;
        const startY = rect.top + rect.height / 2 - containerRect.top;

        // 終點：滑鼠位置
        const endX = mouseX - containerRect.left;
        const endY = mouseY - containerRect.top;

        // 繪製貝茲曲線
        const pathData = this.createCurvePath(startX, startY, endX, endY);
        this.tempConnection.setAttribute('d', pathData);
    }

    /**
     * 完成連接
     */
    finishConnection(event) {
        if (!this.connectionStart) return;

        // 判斷是否點擊在節點上
        const targetElement = event.target.closest('.flow-node');

        if (targetElement && targetElement.id !== this.connectionStart.nodeId) {
            const targetNodeId = targetElement.id;
            const targetNode = this.nodes.find(n => n.id === targetNodeId);

            if (targetNode) {
                // 創建連線
                this.createEdge(
                    this.connectionStart.nodeId,
                    this.connectionStart.output,
                    targetNodeId,
                    'input'
                );

                toast.success(`✅ 已連接: ${this.connectionStart.node.config.label} → ${targetNode.config.label} `);
            }
        } else {
        }

        this.cancelConnection();
    }

    /**
     * 取消連接
     */
    cancelConnection() {
        if (this.tempConnection) {
            this.tempConnection.remove();
            this.tempConnection = null;
        }

        this.connectionStart = null;
        this.isDraggingConnection = false;
        document.body.style.cursor = 'default';
    }

    /**
     * 創建連線
     */
    createEdge(sourceId, sourceHandle, targetId, targetHandle, options = {}) {

        // 檢查是否已存在相同連線
        const exists = this.edges.some(e =>
            e.source === sourceId &&
            e.sourceHandle === sourceHandle &&
            e.target === targetId
        );

        if (exists) {
            console.warn(`[createEdge] 連線已存在`);
            toast.warning('該連線已存在');
            return;
        }

        // Imagemap 區域：LINE 只接受 uri / message，接到會變成 postback 的節點就當場擋下
        if (!options.force) {
            const rejection = this.imagemapEdgeRejection(sourceId, sourceHandle, targetId);
            if (rejection) { toast.error(rejection); return; }
        }

        // 檢查是否會形成循環（選單之間互相切換是正常的來回，不算）
        if (!this.isMenuNavigationEdge(sourceId, targetId) && this.wouldCreateCycle(sourceId, targetId)) {
            console.warn(`[createEdge] 會形成循環`);
            toast.error('無法創建循環連線');
            return;
        }

        this.pushHistory();
        // 一顆按鈕／一個區域只能做一件事：從同一個紅點再拉一條線 = 改接（舊線換掉）
        const srcNode = this.nodes.find(n => n.id === sourceId);
        const isSlot = srcNode && /^(button_|btn_|action_)\d+$/.test(String(sourceHandle || '')) &&
            (srcNode.type === NodeTypes.RICHMENU || srcNode.type === NodeTypes.MESSAGE_IMAGEMAP);
        if (isSlot) {
            const old = this.edges.filter(e => e.source === sourceId && e.sourceHandle === sourceHandle);
            for (const o of old) {
                if (o._abortController) o._abortController.abort();
                for (const el of this.svgLayer.querySelectorAll(`[id="${o.id}"], circle[data-edge-id="${o.id}"], circle[data-edge-retarget="${o.id}"]`)) el.remove();
            }
            if (old.length) {
                this.edges = this.edges.filter(e => !old.includes(e));
                toast.info('這顆按鈕只能接一個目標，已改接到新的');
            }
        }
        const edgeId = `edge_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`;
        const edge = {
            id: edgeId,
            source: sourceId,
            sourceHandle: sourceHandle,
            target: targetId,
            targetHandle: targetHandle
        };

        this.edges.push(edge);

        this.renderEdge(edge);

        this.saveToLocalStorage();

    }

    /**
     * 渲染連線
     */
    renderEdge(edge) {

        if (!edge.target) { this.renderDanglingEdge(edge); return; }
        const sourceNode = this.nodes.find(n => n.id === edge.source);
        const targetNode = this.nodes.find(n => n.id === edge.target);

        if (!sourceNode || !targetNode) {
            console.error(`[renderEdge] 找不到節點: source = ${!!sourceNode}, target = ${!!targetNode} `);
            return;
        }

        const sourceElement = document.getElementById(edge.source);
        const targetElement = document.getElementById(edge.target);

        if (!sourceElement || !targetElement) {
            console.error(`[renderEdge] 找不到節點元素: source = ${!!sourceElement}, target = ${!!targetElement} `);
            return;
        }

        // 檢查元素是否完全渲染（有尺寸）
        if (!sourceElement.offsetWidth || !targetElement.offsetWidth) {
            console.warn(`[renderEdge] 元素尺寸未就緒，延遲 50ms 重試`);
            setTimeout(() => this.renderEdge(edge), 50);
            return;
        }

        // 舊版會在第一次畫線時自動把「中點」存成絕對座標的 controlPoint；節點一移動，線就被拉向舊位置變形。
        // 改為只保存使用者真的拖過的彎曲（edge.bend：相對於中點的偏移），舊的 controlPoint 一律忽略。
        if (edge.controlPoint) delete edge.controlPoint;
        const { startX, startY, endX, endY } = this.edgeEndpoints(sourceNode, targetNode, sourceElement, targetElement, edge.sourceHandle);


        // 根據目標節點類型決定連接線顏色
        let strokeColor = sourceNode.config.color;
        switch (targetNode.type) {
            case NodeTypes.URL:
                strokeColor = '#2ecc71'; // 綠色
                break;
            case NodeTypes.RICHMENU:
                strokeColor = '#3498db'; // 藍色
                break;
            case NodeTypes.POSTBACK:
                strokeColor = '#9b59b6'; // 紫色
                break;
            case NodeTypes.MESSAGE_TEXT:
                strokeColor = '#e67e22'; // 橙色
                break;
            default:
                strokeColor = '#95a5a6'; // 灰色
        }

        // 創建路徑
        const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
        path.id = edge.id;
        path.setAttribute('d', this.createCurvePath(startX, startY, endX, endY, this.bendPoint(edge, startX, startY, endX, endY)));
        path.setAttribute('stroke', strokeColor);
        path.setAttribute('stroke-width', '2');
        path.setAttribute('fill', 'none');
        path.setAttribute('class', 'edge-path');
        path.setAttribute('marker-end', 'url(#arrowhead)');  // ✨ 添加箭頭
        path.style.pointerEvents = 'stroke';
        path.style.cursor = 'pointer';
        path.style.filter = 'drop-shadow(0 1px 2px rgba(0,0,0,0.15))';


        // 雙擊刪除連線（避免誤刪）
        path.ondblclick = () => {
            this.deleteEdge(edge.id);
        };

        // 單擊提示
        path.onclick = () => {
            toast.info('雙擊此連接線可刪除');
        };

        // Hover 效果
        path.onmouseenter = () => {
            path.setAttribute('stroke-width', '3');
            path.setAttribute('stroke', '#e74c3c');
        };
        path.onmouseleave = () => {
            path.setAttribute('stroke-width', '2');
            path.setAttribute('stroke', sourceNode.config.color);
        };

        if (!this.svgLayer) {
            console.error(`[renderEdge] svgLayer 不存在！`);
            return;
        }

        // 添加可拖動的控制點（先插入，所以在底層）
        const controlPoint = document.createElementNS('http://www.w3.org/2000/svg', 'circle');
        const midX = (startX + endX) / 2;
        const midY = (startY + endY) / 2;

        // 控制點畫在中點＋使用者的彎曲偏移；沒拖過就在中點（不寫回 edge）
        const handle = this.bendPoint(edge, startX, startY, endX, endY) || { x: midX, y: midY };
        controlPoint.setAttribute('cx', handle.x);
        controlPoint.setAttribute('cy', handle.y);

        controlPoint.setAttribute('r', '8');
        controlPoint.setAttribute('fill', sourceNode.config.color);
        controlPoint.setAttribute('stroke', 'white');
        controlPoint.setAttribute('stroke-width', '2');
        controlPoint.setAttribute('class', 'edge-control-point');
        controlPoint.setAttribute('data-edge-id', edge.id);
        controlPoint.style.cursor = 'move';
        controlPoint.style.opacity = '0';  // 預設隱藏

        // 控制點拖動
        this.makeControlPointDraggable(controlPoint, edge, path, sourceNode);

        // 先插入控制點（在底層）
        this.svgLayer.insertBefore(controlPoint, this.svgLayer.firstChild);

        // 再插入路徑（在上層）
        this.svgLayer.appendChild(path);
        this.refreshHighlight();

        // 終點把手：拖到別的節點上 → 改接到那個節點（來源不變）
        const retargetHandle = document.createElementNS('http://www.w3.org/2000/svg', 'circle');
        // 放在箭頭前一點（節點蓋在連線圖層上方，放在終點正上會點不到）
        retargetHandle.setAttribute('cx', endX - FlowDesigner.RETARGET_HANDLE_OFFSET);
        retargetHandle.setAttribute('cy', endY);
        retargetHandle.setAttribute('r', '7');
        retargetHandle.setAttribute('fill', 'white');
        retargetHandle.setAttribute('stroke', '#e74c3c');
        retargetHandle.setAttribute('stroke-width', '2');
        retargetHandle.setAttribute('class', 'edge-retarget-handle');
        retargetHandle.setAttribute('data-edge-retarget', edge.id);
        retargetHandle.style.cursor = 'grab';
        retargetHandle.style.opacity = '0';
        retargetHandle.style.pointerEvents = 'all';
        const titleEl = document.createElementNS('http://www.w3.org/2000/svg', 'title');
        titleEl.textContent = '拖到其他節點即可改接';
        retargetHandle.appendChild(titleEl);
        retargetHandle.addEventListener('mouseenter', () => { retargetHandle.style.opacity = '1'; });
        retargetHandle.addEventListener('mouseleave', () => { if (!this.retargeting) retargetHandle.style.opacity = '0'; });
        retargetHandle.addEventListener('mousedown', (e) => this.startEdgeRetarget(edge, e));
        this.svgLayer.appendChild(retargetHandle);

        // 滑鼠懸停時顯示控制點
        path.onmouseenter = () => {
            path.setAttribute('stroke-width', '3');
            path.setAttribute('stroke', '#e74c3c');
            controlPoint.style.opacity = '0.8';
            retargetHandle.style.opacity = '1';
        };
        path.onmouseleave = () => {
            path.setAttribute('stroke-width', '2');
            path.setAttribute('stroke', sourceNode.config.color);
            if (!controlPoint.dataset.dragging) {
                controlPoint.style.opacity = '0';
            }
            if (!this.retargeting) retargetHandle.style.opacity = '0';
        };

    }

    /**
     * 拖連線的終點把手到另一個節點 → 改接（來源與按鈕不變，彎曲重設）。
     * 放在空白處或原節點 = 取消，線維持原樣。
     */
    /**
     * 中斷的線（target 為 null）：線頭還在來源的紅點上，另一端是一個可拖的把手，
     * 拖到節點上就接過去，拖到空白處就只是換位置（edge.hang = 把手相對於起點的偏移）。
     */
    renderDanglingEdge(edge) {
        const sourceNode = this.nodes.find(n => n.id === edge.source);
        const sourceElement = document.getElementById(edge.source);
        if (!sourceNode || !sourceElement || !this.svgLayer) return;
        if (!sourceElement.offsetWidth) { setTimeout(() => this.renderEdge(edge), 50); return; }
        const ends = this.edgeEndpointsById(edge);
        if (!ends) return;
        const ns = 'http://www.w3.org/2000/svg';
        const path = document.createElementNS(ns, 'path');
        path.id = edge.id;
        path.setAttribute('d', this.createCurvePath(ends.startX, ends.startY, ends.endX, ends.endY));
        path.setAttribute('stroke', sourceNode.config.color);
        path.setAttribute('stroke-width', '2');
        path.setAttribute('stroke-dasharray', '6,5');
        path.setAttribute('fill', 'none');
        path.setAttribute('class', 'edge-path edge-dangling');
        path.style.pointerEvents = 'stroke';
        path.style.cursor = 'pointer';
        path.ondblclick = () => this.deleteEdge(edge.id);
        this.svgLayer.appendChild(path);

        const handle = document.createElementNS(ns, 'circle');
        handle.setAttribute('cx', ends.endX);
        handle.setAttribute('cy', ends.endY);
        handle.setAttribute('r', '8');
        handle.setAttribute('fill', 'white');
        handle.setAttribute('stroke', '#e74c3c');
        handle.setAttribute('stroke-width', '2');
        handle.setAttribute('class', 'edge-retarget-handle edge-dangling-handle');
        handle.setAttribute('data-edge-retarget', edge.id);
        handle.style.cursor = 'grab';
        handle.style.pointerEvents = 'all';
        const title = document.createElementNS(ns, 'title');
        title.textContent = '拖到節點上就接過去';
        handle.appendChild(title);
        handle.addEventListener('mousedown', (e) => this.startEdgeRetarget(edge, e));
        this.svgLayer.appendChild(handle);
        this.refreshHighlight();
    }

    /** 中斷連線：線頭留在來源的紅點，目的地拿掉（之後可拖到別的節點）。 */
    disconnectEdge(edgeId) {
        const edge = this.edges.find(x => x.id === edgeId);
        if (!edge || !edge.target) return false;
        this.pushHistory();
        if (edge._abortController) edge._abortController.abort();
        for (const el of this.svgLayer.querySelectorAll(`[id="${edgeId}"], circle[data-edge-id="${edgeId}"], circle[data-edge-retarget="${edgeId}"]`)) el.remove();
        edge.target = null;
        edge.targetHandle = null;
        edge.hang = { dx: 90, dy: 50 };
        delete edge.bend;
        this.renderEdge(edge);
        this.updateMinimap();
        this.saveToLocalStorage();
        if (this.selectedNode === edge.source) this.showNodeProperties(edge.source);
        toast.info('已中斷，拖紅色圓點到節點上就能重新連接');
        return true;
    }

    /** 連線上的右鍵選單：連接到新節點／中斷（保留線頭）／刪除 */
    showEdgeContextMenu(x, y, edgeId) {
        const edge = this.edges.find(e => e.id === edgeId);
        if (!edge) return;
        const oldMenu = document.querySelector('.context-menu');
        if (oldMenu) oldMenu.remove();
        const canvasRect = this.container.getBoundingClientRect();
        const canvasX = x - canvasRect.left + this.container.scrollLeft;
        const canvasY = y - canvasRect.top + this.container.scrollTop;

        const menu = document.createElement('div');
        menu.className = 'context-menu edge-context-menu';
        menu.style.left = x + 'px';
        menu.style.top = y + 'px';

        const build = () => {
            menu.replaceChildren();
            const toNew = this._contextMenuItem('bi-plus-circle', '#27ae60', '連接到新節點', true);
            toNew.onclick = () => this._renderEdgeNewNodeTypes(menu, edge, canvasX, canvasY, build);
            menu.appendChild(toNew);
            if (edge.target) {
                const cut = this._contextMenuItem('bi-scissors', '#e67e22', '中斷連線（保留線頭）');
                cut.onclick = () => { menu.remove(); this.disconnectEdge(edge.id); };
                menu.appendChild(cut);
            }
            const divider = document.createElement('div');
            divider.className = 'context-menu-divider';
            menu.appendChild(divider);
            const del = this._contextMenuItem('bi-trash', '#e74c3c', '刪除連線');
            del.onclick = () => { menu.remove(); this.deleteEdge(edge.id); };
            menu.appendChild(del);
        };
        build();
        menu.addEventListener('click', (e) => e.stopPropagation());
        document.body.appendChild(menu);
        this._fitContextMenu(menu);

        const close = (e) => {
            if (!menu.isConnected) { stop(); return; }
            if (e && e.type !== 'keydown' && e.type !== 'wheel' && menu.contains(e.target)) return;
            if (e && e.type === 'keydown' && e.key !== 'Escape') return;
            menu.remove();
            stop();
        };
        const events = ['pointerdown', 'contextmenu', 'keydown', 'wheel'];
        const stop = () => events.forEach(t => document.removeEventListener(t, close, true));
        setTimeout(() => events.forEach(t => document.addEventListener(t, close, true)), 0);
    }

    /** 連線右鍵第二層：選節點類型，建好就把這條線接過去 */
    _renderEdgeNewNodeTypes(menu, edge, canvasX, canvasY, onBack) {
        this._contextMenuPage(menu, onBack);
        const categories = { trigger: '觸發器', message: '訊息', action: '動作', end: '其他' };
        Object.entries(categories).forEach(([category, categoryLabel], idx) => {
            if (idx > 0) {
                const divider = document.createElement('div');
                divider.className = 'context-menu-divider';
                menu.appendChild(divider);
            }
            menu.appendChild(this._contextMenuHeader(categoryLabel));
            Object.entries(NodeTypeConfig)
                .filter(([, config]) => config.category === category)
                .forEach(([type, config]) => {
                    const item = this._contextMenuItem(config.icon, config.color, config.label);
                    item.onclick = () => {
                        menu.remove();
                        const node = this.addNode(type, this._contextMenuPosition(canvasX, canvasY));
                        if (node && !this.retargetEdge(edge.id, node.id)) {
                            toast.warning('新節點已建立，但這條線沒有接過去');
                        }
                    };
                    menu.appendChild(item);
                });
        });
        this._fitContextMenu(menu);
    }

    startEdgeRetarget(edge, e) {
        if (e.button !== 0) return;
        e.preventDefault();
        e.stopPropagation();
        const ends = this.edgeEndpointsById(edge);
        if (!ends || !this.svgLayer) return;
        this.retargeting = edge.id;

        const pathEl = document.getElementById(edge.id);
        if (pathEl) pathEl.style.opacity = '0.25';
        const temp = document.createElementNS('http://www.w3.org/2000/svg', 'path');
        temp.setAttribute('stroke', '#e74c3c');
        temp.setAttribute('stroke-width', '2');
        temp.setAttribute('fill', 'none');
        temp.setAttribute('stroke-dasharray', '5,5');
        temp.style.pointerEvents = 'none';
        this.svgLayer.appendChild(temp);
        document.body.style.cursor = 'grabbing';

        let hovered = null;
        const nodeAt = (ev) => {
            for (const el of document.elementsFromPoint(ev.clientX, ev.clientY)) {
                const n = el.closest && el.closest('.flow-node');
                if (n) return n;
            }
            return null;
        };
        const setHover = (el) => {
            if (hovered === el) return;
            if (hovered) hovered.style.outline = '';
            hovered = el;
            if (hovered) hovered.style.outline = '3px dashed #e74c3c';
        };
        const toCanvas = (ev) => {
            const r = this.canvasContent.getBoundingClientRect();
            const z = this.canvasZoom || 1;
            return { x: (ev.clientX - r.left) / z, y: (ev.clientY - r.top) / z };
        };
        const onMove = (ev) => {
            const p = toCanvas(ev);
            temp.setAttribute('d', this.createCurvePath(ends.startX, ends.startY, p.x, p.y));
            const n = nodeAt(ev);
            setHover(n && n.id !== edge.source && n.id !== edge.target ? n : null);
        };
        const onUp = (ev) => {
            document.removeEventListener('mousemove', onMove);
            document.removeEventListener('mouseup', onUp);
            setHover(null);
            temp.remove();
            if (pathEl) pathEl.style.opacity = '';
            document.body.style.cursor = 'default';
            this.retargeting = null;
            const n = nodeAt(ev);
            if (n) this.retargetEdge(edge.id, n.id);
            else if (!edge.target) {
                // 中斷的線拖到空白處：只是把線頭放在那裡
                const p = toCanvas(ev);
                edge.hang = { dx: p.x - ends.startX, dy: p.y - ends.startY };
                for (const el of this.svgLayer.querySelectorAll(`[id="${edge.id}"], circle[data-edge-retarget="${edge.id}"]`)) el.remove();
                this.renderEdge(edge);
                this.saveToLocalStorage();
            }
        };
        document.addEventListener('mousemove', onMove);
        document.addEventListener('mouseup', onUp);
        onMove(e);
    }

    /** 把連線改接到另一個目標節點；成功回 true。 */
    retargetEdge(edgeId, newTargetId) {
        const edge = this.edges.find(x => x.id === edgeId);
        if (!edge || newTargetId === edge.target || newTargetId === edge.source) return false;
        if (!this.nodes.some(n => n.id === newTargetId)) return false;
        if (this.edges.some(x => x.id !== edgeId && x.source === edge.source && x.sourceHandle === edge.sourceHandle && x.target === newTargetId)) {
            toast.warning('該連線已存在');
            return false;
        }
        if (!this.isMenuNavigationEdge(edge.source, newTargetId) && this.wouldCreateCycle(edge.source, newTargetId)) {
            toast.error('無法創建循環連線');
            return false;
        }
        const imagemapRejection = this.imagemapEdgeRejection(edge.source, edge.sourceHandle, newTargetId);
        if (imagemapRejection) { toast.error(imagemapRejection); return false; }
        this.pushHistory();
        edge.target = newTargetId;
        delete edge.bend;
        delete edge.hang;
        if (edge._abortController) edge._abortController.abort();
        for (const el of this.svgLayer.querySelectorAll(`[id="${edgeId}"], circle[data-edge-id="${edgeId}"], circle[data-edge-retarget="${edgeId}"]`)) el.remove();
        this.renderEdge(edge);
        this.updateMinimap();
        this.saveToLocalStorage();
        if (this.selectedNode === edge.source) this.showNodeProperties(edge.source);

        const source = this.nodes.find(n => n.id === edge.source);
        const fromMenu = source && [NodeTypes.RICHMENU, NodeTypes.MESSAGE_FLEX, NodeTypes.MESSAGE_IMAGEMAP].includes(source.type);
        if (fromMenu) {
            const writeBackHint = {
                [NodeTypes.RICHMENU]: '已改接（還沒寫進 LINE）。點 Rich Menu 節點 →「寫回 Rich Menu」才會生效。',
                [NodeTypes.MESSAGE_IMAGEMAP]: '已改接（還沒存起來）。點 Imagemap 節點 →「寫回 Imagemap」才會生效。',
            };
            toast.warning(writeBackHint[source.type]
                || '已改接（只改畫布）。實際的按鈕動作沒有變，要改請到該訊息的編輯頁。');
        } else {
            toast.success('已改接');
        }
        return true;
    }

    /**
     * 使控制點可拖動
     */
    makeControlPointDraggable(controlPoint, edge, path, sourceNode) {
        let isDragging = false;
        let startX, startY;

        const controller = new AbortController();
        edge._abortController = controller; // 記在 edge 上以便刪除時清理

        controlPoint.addEventListener('mousedown', (e) => {
            e.stopPropagation();
            isDragging = true;
            startX = e.clientX;
            startY = e.clientY;
            controlPoint.dataset.dragging = 'true';
            controlPoint.style.opacity = '1';
            document.body.style.cursor = 'move';
        }, { signal: controller.signal });

        document.addEventListener('mousemove', (e) => {
            if (!isDragging) return;

            const dx = e.clientX - startX;
            const dy = e.clientY - startY;

            const currentX = parseFloat(controlPoint.getAttribute('cx'));
            const currentY = parseFloat(controlPoint.getAttribute('cy'));

            const newX = currentX + dx;
            const newY = currentY + dy;

            controlPoint.setAttribute('cx', newX);
            controlPoint.setAttribute('cy', newY);

            // 更新連接線路徑：彎曲存成「相對於目前中點」的偏移，節點移動時會跟著走
            const ends = this.edgeEndpointsById(edge);
            if (ends) {
                edge.bend = { dx: newX - (ends.startX + ends.endX) / 2, dy: newY - (ends.startY + ends.endY) / 2 };
            }
            const newPath = this.calculateEdgePath(edge);
            if (newPath) {
                path.setAttribute('d', newPath);
            }

            startX = e.clientX;
            startY = e.clientY;
        });

        document.addEventListener('mouseup', () => {
            if (isDragging) {
                isDragging = false;
                delete controlPoint.dataset.dragging;
                document.body.style.cursor = 'default';
                controlPoint.style.opacity = '0';
                this.saveToLocalStorage();
            }
        });
    }

    /**
     * 創建曲線路徑（支持自定義控制點）
     */
    createCurvePath(startX, startY, endX, endY, controlPoint = null) {
        if (controlPoint) {
            // 使用自定義控制點創建二次貝茲曲線
            return `M ${startX} ${startY} Q ${controlPoint.x} ${controlPoint.y} ${endX} ${endY} `;
        } else {
            // 使用默認的三次貝茲曲線
            const controlOffset = Math.abs(endX - startX) * 0.5;
            const cp1x = startX + controlOffset;
            const cp1y = startY;
            const cp2x = endX - controlOffset;
            const cp2y = endY;

            return `M ${startX} ${startY} C ${cp1x} ${cp1y}, ${cp2x} ${cp2y}, ${endX} ${endY} `;
        }
    }

    /**
     * 刪除連線
     */
    deleteEdge(edgeId) {
        this.pushHistory();
        const edge = this.edges.find(e => e.id === edgeId);
        if (edge && edge._abortController) {
            edge._abortController.abort();
        }

        this.edges = this.edges.filter(e => e.id !== edgeId);

        const pathElement = document.getElementById(edgeId);
        if (pathElement) pathElement.remove();

        // 同時刪除控制點與終點把手
        const controlPoint = this.svgLayer.querySelector(`circle[data-edge-id="${edgeId}"]`);
        if (controlPoint) controlPoint.remove();
        const retargetHandle = this.svgLayer.querySelector(`circle[data-edge-retarget="${edgeId}"]`);
        if (retargetHandle) retargetHandle.remove();

        this.updateMinimap();
        this.saveToLocalStorage();
        toast.success('連線已刪除');
    }

    /**
     * 開始連接拖拉 (n8n 風格)
     */
    startConnectionDrag(nodeId, type, event, handleId = 'default') {

        this.connectionDragState.isDragging = true;
        this.connectionDragState.sourceNodeId = nodeId;
        this.connectionDragState.sourceType = type;
        this.connectionDragState.sourceHandle = handleId;

        // 獲取起點坐標
        const connector = event.target;
        const rect = connector.getBoundingClientRect();
        const svgRect = this.svgLayer.getBoundingClientRect();

        const startX = rect.left + rect.width / 2 - svgRect.left;
        const startY = rect.top + rect.height / 2 - svgRect.top;

        this.connectionDragState.mouseX = startX;
        this.connectionDragState.mouseY = startY;

        // 創建臨時連接線
        const tempLine = document.createElementNS('http://www.w3.org/2000/svg', 'path');
        tempLine.setAttribute('stroke', '#2ecc71');
        tempLine.setAttribute('stroke-width', '2');
        tempLine.setAttribute('stroke-dasharray', '5,5');
        tempLine.setAttribute('fill', 'none');
        tempLine.setAttribute('class', 'temp-connection-line');

        this.svgLayer.insertBefore(tempLine, this.svgLayer.firstChild);
        this.connectionDragState.tempLine = tempLine;

        // 添加全局鼠標移動和釋放事件
        document.addEventListener('mousemove', this.boundUpdateConnectionDrag);
        document.addEventListener('mouseup', this.boundEndConnectionDrag);
    }

    /**
     * 更新連接拖拉
     */
    updateConnectionDrag(event) {
        if (!this.connectionDragState.isDragging) return;

        const svgRect = this.svgLayer.getBoundingClientRect();
        const endX = event.clientX - svgRect.left;
        const endY = event.clientY - svgRect.top;

        this.connectionDragState.mouseX = endX;
        this.connectionDragState.mouseY = endY;

        // 獲取起點坐標
        const sourceNode = this.nodes.find(n => n.id === this.connectionDragState.sourceNodeId);
        if (!sourceNode) return;

        const sourceElement = document.getElementById(sourceNode.id);
        if (!sourceElement) return;

        const sourceRect = sourceElement.getBoundingClientRect();
        const startX = sourceRect.right - svgRect.left;
        const startY = sourceRect.top + sourceRect.height / 2 - svgRect.top;

        // 移除之前的高亮
        document.querySelectorAll('.flow-node.connect-target').forEach(n => 
            n.classList.remove('connect-target'));

        // 更新臨時線的路徑
        const path = this.createCurvePath(startX, startY, endX, endY);
        this.connectionDragState.tempLine.setAttribute('d', path);

        // 高亮提示目標
        const el = document.elementFromPoint(event.clientX, event.clientY);
        const targetNode = el?.closest('.flow-node');
        if (targetNode && targetNode.id !== this.connectionDragState.sourceNodeId) {
            targetNode.classList.add('connect-target');
        }
    }

    /**
     * 結束連接拖拉
     */
    endConnectionDrag(event) {
        if (!this.connectionDragState.isDragging) return;

        // 清理臨時線
        if (this.connectionDragState.tempLine) {
            this.connectionDragState.tempLine.remove();
        }

        // 移除高亮
        document.querySelectorAll('.flow-node.connect-target').forEach(n => 
            n.classList.remove('connect-target'));

        const el = document.elementFromPoint(event.clientX, event.clientY);
        const targetNode = el?.closest('.flow-node');

        if (targetNode && targetNode.id !== this.connectionDragState.sourceNodeId) {
            this.createEdge(
                this.connectionDragState.sourceNodeId,
                this.connectionDragState.sourceHandle || 'default',
                targetNode.id,
                'input'
            );
        }

        // 重置狀態
        this.connectionDragState.isDragging = false;
        this.connectionDragState.sourceNodeId = null;
        this.connectionDragState.sourceType = null;
        this.connectionDragState.sourceHandle = 'default';
        this.connectionDragState.tempLine = null;

        // 移除全局事件監聽
        document.removeEventListener('mousemove', this.boundUpdateConnectionDrag);
        document.removeEventListener('mouseup', this.boundEndConnectionDrag);
    }

    // ─────────────────────────────────────────────
    // Undo / Redo
    // ─────────────────────────────────────────────

    // 歷史 = 每次「動作前」的畫面。history[historyIndex] 是下一次 Ctrl+Z 要還原成的樣子。
    // 第一次 undo 時把「現在」補存一筆在後面，這樣 redo 才回得去。
    _snapshot() {
        return { nodes: JSON.parse(JSON.stringify(this.nodes)), edges: JSON.parse(JSON.stringify(this.edges)) };
    }

    pushHistory() {
        // undo 之後又做新動作：丟掉 redo 路徑（含補存的「現在」）
        this.history = this.history.slice(0, this.historyIndex + 1);
        this._redoReady = false;
        this.history.push(this._snapshot());
        if (this.history.length > this.maxHistory) this.history.shift();
        else this.historyIndex++;
    }

    undo() {
        if (this.historyIndex < 0) { toast.info('已是最早的操作'); return; }
        if (!this._redoReady) { // 還在最新狀態：先把現在存起來，redo 才有地方回
            this.history = this.history.slice(0, this.historyIndex + 1);
            this.history.push(this._snapshot());
            this._redoReady = true;
        }
        this._applyHistorySnapshot(this.history[this.historyIndex]);
        this.historyIndex--;
        toast.success('↩ 已還原');
    }

    redo() {
        if (!this._redoReady || this.historyIndex + 2 > this.history.length - 1) { toast.info('沒有可重做的操作'); return; }
        this.historyIndex++;
        this._applyHistorySnapshot(this.history[this.historyIndex + 1]);
        toast.success('↪ 已重做');
    }

    _applyHistorySnapshot(snapshot) {
        this.nodes = JSON.parse(JSON.stringify(snapshot.nodes));
        this.edges = JSON.parse(JSON.stringify(snapshot.edges));
        this.renderAll();
        this.saveToLocalStorage();
    }

    // ─────────────────────────────────────────────
    // Copy / Paste
    // ─────────────────────────────────────────────

    copySelected() {
        const ids = this.selectedNodes.length > 0
            ? this.selectedNodes.map(n => n.id)
            : (this.selectedNode ? [this.selectedNode] : []);

        if (ids.length === 0) { toast.warning('請先選取節點再複製'); return; }

        const nodes = this.nodes.filter(n => ids.includes(n.id));
        const edges = this.edges.filter(e => ids.includes(e.source) && ids.includes(e.target));

        this.clipboard = {
            nodes: JSON.parse(JSON.stringify(nodes)),
            edges: JSON.parse(JSON.stringify(edges))
        };
        toast.success(`已複製 ${nodes.length} 個節點`);
    }

    pasteNodes() {
        if (!this.clipboard) { toast.warning('剪貼簿為空'); return; }
        this.pushHistory();

        const idMap = {};
        const newNodes = this.clipboard.nodes.map(node => {
            const newId = `node_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`;
            idMap[node.id] = newId;
            return { ...JSON.parse(JSON.stringify(node)), id: newId, position: { x: node.position.x + 60, y: node.position.y + 60 } };
        });

        // 關鍵字不能重複：貼上的關鍵字節點改成「價目-2」這類
        const takenKw = this.nodes.filter(n => n.type === NodeTypes.KEYWORD).map(n => n.data && n.data.keyword);
        newNodes.forEach(n => {
            if (n.type !== NodeTypes.KEYWORD || !n.data || !n.data.keyword) return;
            const kw = uniqueKeyword(n.data.keyword, takenKw);
            takenKw.push(kw);
            if (kw !== n.data.keyword) { n.data.keyword = kw; n.data.label = `🔑 ${kw}`; }
        });

        const newEdges = this.clipboard.edges.map(edge => ({
            ...JSON.parse(JSON.stringify(edge)),
            id: `edge_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`,
            source: idMap[edge.source],
            target: idMap[edge.target]
        }));

        newNodes.forEach(node => { this.nodes.push(node); this.renderNode(node); });
        newEdges.forEach(edge => { this.edges.push(edge); this.renderEdge(edge); });

        this.updateMinimap();
        this.saveToLocalStorage();
        toast.success(`已貼上 ${newNodes.length} 個節點`);
    }

    // ─────────────────────────────────────────────
    // Search  (Ctrl+P)
    // ─────────────────────────────────────────────

    showSearch() {
        if (this.searchPanel) {
            this.searchPanel.style.display = 'flex';
            this.searchPanel.querySelector('#flow-search-input').focus();
            return;
        }
        const panel = document.createElement('div');
        panel.id = 'flow-search-panel';
        panel.style.cssText = `
            position: fixed; top: 80px; left: 50%; transform: translateX(-50%);
            background: white; border-radius: 10px;
            box-shadow: 0 8px 32px rgba(0,0,0,0.2); padding: 12px 16px;
            z-index: 9999; width: 380px; display: flex; flex-direction: column; gap: 8px;
        `;
        panel.innerHTML = `
            <div style="display:flex; gap:8px; align-items:center; border-bottom:1px solid #eee; padding-bottom:8px;">
                <i class="bi bi-search" style="color:#666;"></i>
                <input type="text" id="flow-search-input" placeholder="搜尋節點名稱、類型…"
                    style="flex:1; border:none; outline:none; font-size:15px;">
                <button data-fd-click="hideSearch"
                    style="border:none; background:none; cursor:pointer; color:#aaa; font-size:16px;">✕</button>
            </div>
            <div id="flow-search-results" style="max-height:280px; overflow-y:auto;"></div>
        `; // safe: static search panel skeleton, no user input
        document.body.appendChild(panel);
        this.searchPanel = panel;

        const input = panel.querySelector('#flow-search-input');
        input.focus();
        input.addEventListener('input', () => this._performSearch(input.value));
        input.addEventListener('keydown', (e) => { if (e.key === 'Escape') this.hideSearch(); });

        // 點擊面板外關閉
        document.addEventListener('mousedown', (e) => {
            if (this.searchPanel && !this.searchPanel.contains(e.target)) this.hideSearch();
        }, { once: true });
    }

    hideSearch() {
        if (this.searchPanel) { this.searchPanel.remove(); this.searchPanel = null; }
    }

    _performSearch(query) {
        const resultsEl = document.getElementById('flow-search-results');
        if (!resultsEl) return;
        if (!query.trim()) { resultsEl.innerHTML = ''; return; } // safe: clear

        const lq = query.toLowerCase();
        const matches = this.nodes.filter(n => {
            const label = (n.data.label || n.data.name || n.config.label || '').toLowerCase();
            const type  = (n.config.label || '').toLowerCase();
            const text  = (n.data.text || n.data.keyword || '').toLowerCase();
            return label.includes(lq) || type.includes(lq) || text.includes(lq);
        });

        if (matches.length === 0) {
            resultsEl.innerHTML = '<div style="padding:10px; color:#999; text-align:center;">找不到節點</div>'; // safe: static message, no user input
            return;
        }
        resultsEl.innerHTML = ''; // safe: clear
        matches.forEach(n => {
            const itemDiv = document.createElement('div');
            itemDiv.style.cssText = 'padding:10px 12px; cursor:pointer; border-radius:6px; display:flex; gap:10px; align-items:center;';
            itemDiv.onclick = () => { flowDesigner.focusOnNode(n.id); flowDesigner.hideSearch(); };
            itemDiv.onmouseenter = () => { itemDiv.style.background = '#f0f4ff'; };
            itemDiv.onmouseleave = () => { itemDiv.style.background = 'white'; };

            const icon = document.createElement('i');
            icon.className = `bi ${n.config.icon}`; // safe: from NodeTypeConfig constant
            icon.style.cssText = `color:${n.config.color}; font-size:18px;`; // safe: NodeTypeConfig constant

            const textDiv = document.createElement('div');
            const nameDiv = document.createElement('div');
            nameDiv.style.fontWeight = '500';
            nameDiv.textContent = n.data.label || n.data.name || n.config.label;
            const typeDiv = document.createElement('div');
            typeDiv.style.cssText = 'font-size:11px; color:#999;';
            typeDiv.textContent = n.config.label; // safe: from NodeTypeConfig constant

            textDiv.appendChild(nameDiv);
            textDiv.appendChild(typeDiv);
            itemDiv.appendChild(icon);
            itemDiv.appendChild(textDiv);
            resultsEl.appendChild(itemDiv);
        });
    }

    // ─────────────────────────────────────────────
    // Minimap
    // ─────────────────────────────────────────────

    createMinimap() {
        if (this.minimapEl) return;
        const wrap = document.createElement('div');
        wrap.id = 'flow-minimap';
        wrap.title = '點擊導覽到該位置';
        wrap.style.cssText = `
            position: fixed; bottom: 20px; right: 20px;
            width: 180px; height: 110px;
            background: rgba(255,255,255,0.96);
            border: 1px solid #dee2e6; border-radius: 8px;
            box-shadow: 0 2px 12px rgba(0,0,0,0.12);
            overflow: hidden; cursor: pointer; z-index: 1500;
        `;
        const canvas = document.createElement('canvas');
        canvas.width = 180; canvas.height = 110;
        wrap.appendChild(canvas);
        document.body.appendChild(wrap);
        this.minimapEl = wrap;
        this.minimapCanvas = canvas;

        wrap.addEventListener('click', (e) => {
            const ratio = this._minimapRatio();
            if (!ratio) return;
            const rect = wrap.getBoundingClientRect();
            const mx = (e.clientX - rect.left) / wrap.offsetWidth;
            const my = (e.clientY - rect.top) / wrap.offsetHeight;
            const tx = ratio.minX + mx * ratio.rX;
            const ty = ratio.minY + my * ratio.rY;
            this.container.scrollLeft = tx * this.canvasZoom - this.container.offsetWidth / 2;
            this.container.scrollTop  = ty * this.canvasZoom - this.container.offsetHeight / 2;
        });

        // 捲動也更新 minimap viewport 框
        this.container.addEventListener('scroll', () => this.updateMinimap());
    }

    _minimapRatio() {
        if (this.nodes.length === 0) return null;
        let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
        this.nodes.forEach(n => {
            minX = Math.min(minX, n.position.x);
            minY = Math.min(minY, n.position.y);
            maxX = Math.max(maxX, n.position.x + 220);
            maxY = Math.max(maxY, n.position.y + 120);
        });
        const pad = 60;
        minX -= pad; minY -= pad; maxX += pad; maxY += pad;
        return { minX, minY, rX: maxX - minX, rY: maxY - minY };
    }

    updateMinimap() {
        if (!this.minimapCanvas) return;
        const canvas = this.minimapCanvas;
        const ctx = canvas.getContext('2d');
        const W = canvas.width, H = canvas.height;
        ctx.clearRect(0, 0, W, H);

        // 背景
        ctx.fillStyle = '#f8f9fa';
        ctx.fillRect(0, 0, W, H);

        const r = this._minimapRatio();
        if (!r) {
            ctx.fillStyle = '#dee2e6';
            ctx.font = '11px sans-serif';
            ctx.textAlign = 'center';
            ctx.fillText('尚無節點', W / 2, H / 2);
            return;
        }
        const { minX, minY, rX, rY } = r;
        const sx = W / rX, sy = H / rY;

        // 畫連線
        ctx.strokeStyle = '#bdc3c7';
        ctx.lineWidth = 1;
        this.edges.forEach(edge => {
            const src = this.nodes.find(n => n.id === edge.source);
            const tgt = this.nodes.find(n => n.id === edge.target);
            if (!src || !tgt) return;
            ctx.beginPath();
            ctx.moveTo((src.position.x + 110 - minX) * sx, (src.position.y + 60 - minY) * sy);
            ctx.lineTo((tgt.position.x - minX) * sx, (tgt.position.y + 60 - minY) * sy);
            ctx.stroke();
        });

        // 畫節點
        this.nodes.forEach(n => {
            const x = (n.position.x - minX) * sx;
            const y = (n.position.y - minY) * sy;
            const nw = Math.max(220 * sx, 4);
            const nh = Math.max(80 * sy, 3);
            ctx.fillStyle = n.config.color + 'aa';
            ctx.strokeStyle = n.config.color;
            ctx.lineWidth = 1;
            ctx.beginPath();
            if (ctx.roundRect) ctx.roundRect(x, y, nw, nh, 2);
            else ctx.rect(x, y, nw, nh);
            ctx.fill(); ctx.stroke();
        });

        // 畫 viewport 框
        const vpX = (this.container.scrollLeft / this.canvasZoom - minX) * sx;
        const vpY = (this.container.scrollTop  / this.canvasZoom - minY) * sy;
        const vpW = (this.container.offsetWidth  / this.canvasZoom) * sx;
        const vpH = (this.container.offsetHeight / this.canvasZoom) * sy;
        ctx.strokeStyle = '#3498db';
        ctx.lineWidth = 2;
        ctx.setLineDash([3, 3]);
        ctx.strokeRect(vpX, vpY, vpW, vpH);
        ctx.setLineDash([]);
    }

    /**
     * 檢查是否會形成循環
     */
    /**
     * Rich Menu 的按鈕線、以及「切換選單 → 目標選單」的線：選單 A ⇄ B 互相切換本來就是一個圈，不擋。
     * （畫布不會照連線自動執行，發佈關鍵字也只看關鍵字直接連到的回覆，有圈不會跑不完。）
     */
    /**
     * Imagemap 區域連到這個節點，LINE 收不收？收不了就回一句話說明原因（給 toast 用），可以就回 null。
     * LINE 的圖文訊息只接受 uri / message / clipboard：接到 Flex、產品功能、選單切換、另一則圖文訊息
     * 都會變成 postback，整則訊息會被 LINE 退回，所以連線不要建立。
     */
    imagemapEdgeRejection(sourceId, sourceHandle, targetId) {
        const source = this.nodes.find(n => n.id === sourceId);
        if (!source || source.type !== NodeTypes.MESSAGE_IMAGEMAP) return null;
        const m = /^action_(\d+)$/.exec(String(sourceHandle || ''));
        if (!m) return null;
        const target = this.nodes.find(n => n.id === targetId);
        const r = imagemapActionForFlowNode(target);
        return r.error ? `區域 ${Number(m[1]) + 1}：${r.error}` : null;
    }

    isMenuNavigationEdge(sourceId, targetId) {
        const src = this.nodes.find(n => n.id === sourceId);
        const tgt = this.nodes.find(n => n.id === targetId);
        return (src && src.type === NodeTypes.RICHMENU) || (tgt && tgt.type === NodeTypes.RICHMENU);
    }

    wouldCreateCycle(sourceId, targetId) {
        // 簡單的循環檢測：檢查從 target 是否能到達 source
        const visited = new Set();
        const queue = [targetId];

        while (queue.length > 0) {
            const current = queue.shift();
            if (current === sourceId) return true;
            if (visited.has(current)) continue;

            visited.add(current);

            // 找到所有從 current 出發的連線
            this.edges.forEach(edge => {
                if (edge.source === current && edge.target) {
                    queue.push(edge.target);
                }
            });
        }

        return false;
    }

    /**
     * 渲染 Flex Message 預覽
     */
    renderFlexPreview(contents) {
        if (!contents) return '';

        let preview = '';

        // Bubble 類型
        if (contents.type === 'bubble') {
            // Hero (圖片/影片)
            if (contents.hero) {
                preview += `<div style="font-size: 9px; color: #6c757d; padding: 2px 0;">📷 Hero 圖片</div>`;
            }

            // Body
            if (contents.body) {
                const bodyContents = contents.body.contents || [];
                const previewItems = bodyContents.slice(0, 2).map(item => {
                    if (item.type === 'text') {
                        const text = item.text || '';
                        const truncated = text.length > 20 ? text.substring(0, 20) + '...' : text;
                        return escapeHtml(truncated);
                    }
                    return `[${item.type}]`;
                });
                if (previewItems.length > 0) {
                    preview += `<div style="font-size: 9px; color: #495057; padding: 2px 0;">📝 ${previewItems.join(' ')}</div>`;
                }
            }

            // Footer (按鈕)
            if (contents.footer) {
                const buttons = contents.footer.contents || [];
                const buttonCount = buttons.length;
                if (buttonCount > 0) {
                    preview += `<div style="font-size: 9px; color: #6c757d; padding: 2px 0;">🔘 ${buttonCount} 個按鈕</div>`;
                }
            }
        }

        // Carousel 類型
        else if (contents.type === 'carousel') {
            const bubbles = contents.contents || [];
            preview += `<div style="font-size: 9px; color: #6c757d; padding: 2px 0;">🎠 ${bubbles.length} 個卡片</div>`;
        }

        return preview || '<div style="font-size: 9px; color: #adb5bd;">無預覽</div>';
    }

    /**
     * 繪製 Richmenu 按鈕區域
     */
    drawRichmenuButtons(nodeId, imageContainerId) {
        const node = this.nodes.find(n => n.id === nodeId);
        if (!node || !node.data.buttons || node.data.buttons.length === 0) return;

        const container = document.getElementById(imageContainerId);
        if (!container) return;

        const img = container.querySelector('img');
        if (!img) return;

        // 移除舊的 canvas（如果存在）
        const oldCanvas = container.querySelector('canvas');
        if (oldCanvas) oldCanvas.remove();

        // 創建 canvas
        const canvas = document.createElement('canvas');
        canvas.width = img.width;
        canvas.height = img.height;
        canvas.style.cssText = `
            position: absolute;
            top: 0;
            left: 0;
            width: 100%;
            height: 100%;
            pointer-events: none;
        `;

        const ctx = canvas.getContext('2d');

        // 取得原始 Richmenu 尺寸
        const originalWidth = node.data.size?.width || 2500;
        const originalHeight = node.data.size?.height || 1686;

        // 計算縮放比例
        const scaleX = img.width / originalWidth;
        const scaleY = img.height / originalHeight;

        // 繪製每個按鈕區域
        node.data.buttons.forEach((button, index) => {
            const bounds = button.bounds;
            if (!bounds) return;

            // 計算縮放後的坐標
            const x = bounds.x * scaleX;
            const y = bounds.y * scaleY;
            const width = bounds.width * scaleX;
            const height = bounds.height * scaleY;

            // 繪製紅色框框
            ctx.strokeStyle = '#e74c3c';
            ctx.lineWidth = 2;
            ctx.strokeRect(x, y, width, height);

            // 繪製半透明背景
            ctx.fillStyle = 'rgba(231, 76, 60, 0.1)';
            ctx.fillRect(x, y, width, height);

            // 繪製按鈕序號（只顯示編號，不顯示詳細內容）
            const label = `${index + 1}`;

            // 繪製白色背景圓圈（序號）
            ctx.fillStyle = '#e74c3c';
            ctx.beginPath();
            ctx.arc(x + 15, y + 15, 12, 0, 2 * Math.PI);
            ctx.fill();

            // 繪製序號文字
            ctx.fillStyle = 'white';
            ctx.font = 'bold 14px Arial';
            ctx.textAlign = 'center';
            ctx.textBaseline = 'middle';
            ctx.fillText(label, x + 15, y + 15);

            // 在按鈕右側中央繪製連接點（輸出點）
            const outputX = x + width;
            const outputY = y + height / 2;

            // 繪製白色外圈
            ctx.fillStyle = '#e74c3c';
            ctx.beginPath();
            ctx.arc(outputX, outputY, 8, 0, 2 * Math.PI);
            ctx.fill();

            // 繪製白色邊框
            ctx.strokeStyle = 'white';
            ctx.lineWidth = 2;
            ctx.stroke();

            // 繪製內部小點
            ctx.fillStyle = 'white';
            ctx.beginPath();
            ctx.arc(outputX, outputY, 3, 0, 2 * Math.PI);
            ctx.fill();
        });

        container.appendChild(canvas);

        // 添加可點擊的連接點覆蓋層
        node.data.buttons.forEach((button, index) => {
            const bounds = button.bounds;
            if (!bounds) return;

            // 計算連接點位置
            const scaleX = img.width / originalWidth;
            const scaleY = img.height / originalHeight;
            const x = bounds.x * scaleX;
            const y = bounds.y * scaleY;
            const width = bounds.width * scaleX;
            const height = bounds.height * scaleY;
            const outputX = x + width;
            const outputY = y + height / 2;

            // 創建可點擊的連接點
            const connectionPoint = document.createElement('div');
            connectionPoint.className = 'richmenu-connection-point';
            connectionPoint.dataset.nodeId = nodeId;
            // 和「展開所有按鈕」、寫回 Rich Menu 用同一個代號
            const handleId = `button_${index}`;
            connectionPoint.dataset.output = handleId;
            connectionPoint.style.cssText = `
            position: absolute;
            left: ${outputX}px;
            top: ${outputY}px;
            width: 24px;
            height: 24px;
            transform: translate(-50%, -50%);
            cursor: pointer;
            z-index: 10;
            `;
            connectionPoint.title = `連接: ${button.label}`;
            connectionPoint.addEventListener('mousedown', (e) => {
                e.stopPropagation();
                this.startConnectionDrag(nodeId, 'output', e, handleId);
            });

            container.appendChild(connectionPoint);
        });
        this.updateConnectedEdges(nodeId); // 連接點出現了，線改從各格出發
    }

    /**
     * 繪製 Imagemap 可點擊區域
     */
    drawImagemapAreas(nodeId, imageContainerId) {
        const node = this.nodes.find(n => n.id === nodeId);
        if (!node || !node.data.actions || node.data.actions.length === 0) return;

        const container = document.getElementById(imageContainerId);
        if (!container) return;

        const img = container.querySelector('img');
        if (!img) return;

        // 移除舊的 canvas（如果存在）
        const oldCanvas = container.querySelector('canvas');
        if (oldCanvas) oldCanvas.remove();

        // 創建 canvas
        const canvas = document.createElement('canvas');
        canvas.width = img.width;
        canvas.height = img.height;
        canvas.style.cssText = `
            position: absolute;
            top: 0;
            left: 0;
            width: 100%;
            height: 100%;
            pointer-events: none;
        `;

        const ctx = canvas.getContext('2d');

        // 取得原始 Imagemap 尺寸
        const originalWidth = node.data.baseSize?.width || 1040;
        const originalHeight = node.data.baseSize?.height || 1040;

        // 計算縮放比例
        const scaleX = img.width / originalWidth;
        const scaleY = img.height / originalHeight;

        // 繪製每個可點擊區域
        node.data.actions.forEach((action, index) => {
            const area = action.area;
            if (!area) return;

            let x, y, width, height;

            // Imagemap area 是一個矩形區域 {x, y, width, height}
            if (area.x !== undefined && area.y !== undefined) {
                x = area.x * scaleX;
                y = area.y * scaleY;
                width = area.width * scaleX;
                height = area.height * scaleY;

                // 繪製藍色框框（區別於 Richmenu 的紅色）
                ctx.strokeStyle = '#3498db';
                ctx.lineWidth = 2;
                ctx.strokeRect(x, y, width, height);

                // 繪製半透明背景
                ctx.fillStyle = 'rgba(52, 152, 219, 0.1)';
                ctx.fillRect(x, y, width, height);

                // 繪製區域序號
                const label = `${index + 1}`;

                // 繪製藍色背景圓圈（序號）
                ctx.fillStyle = '#3498db';
                ctx.beginPath();
                ctx.arc(x + 15, y + 15, 12, 0, 2 * Math.PI);
                ctx.fill();

                // 繪製序號文字
                ctx.fillStyle = 'white';
                ctx.font = 'bold 14px Arial';
                ctx.textAlign = 'center';
                ctx.textBaseline = 'middle';
                ctx.fillText(label, x + 15, y + 15);

                // 在區域右側中央繪製連接點（輸出點）
                const outputX = x + width;
                const outputY = y + height / 2;

                // 繪製藍色外圈
                ctx.fillStyle = '#3498db';
                ctx.beginPath();
                ctx.arc(outputX, outputY, 8, 0, 2 * Math.PI);
                ctx.fill();

                // 繪製白色邊框
                ctx.strokeStyle = 'white';
                ctx.lineWidth = 2;
                ctx.stroke();

                // 繪製內部小點
                ctx.fillStyle = 'white';
                ctx.beginPath();
                ctx.arc(outputX, outputY, 3, 0, 2 * Math.PI);
                ctx.fill();
            }
        });

        container.appendChild(canvas);

        // 添加可點擊的連接點覆蓋層
        node.data.actions.forEach((action, index) => {
            const area = action.area;
            if (!area || area.x === undefined) return;

            // 計算連接點位置
            const scaleX = img.width / originalWidth;
            const scaleY = img.height / originalHeight;
            const x = area.x * scaleX;
            const y = area.y * scaleY;
            const width = area.width * scaleX;
            const height = area.height * scaleY;
            const outputX = x + width;
            const outputY = y + height / 2;

            // 創建可點擊的連接點
            const connectionPoint = document.createElement('div');
            connectionPoint.className = 'imagemap-connection-point';
            connectionPoint.dataset.nodeId = nodeId;
            connectionPoint.dataset.output = `action_${index}`;
            connectionPoint.style.cssText = `
                position: absolute;
                left: ${outputX}px;
                top: ${outputY}px;
                width: 16px;
                height: 16px;
                transform: translate(-50%, -50%);
                cursor: pointer;
                z-index: 10;
            `;
            connectionPoint.title = `連接: 區域 ${index + 1}`;
            connectionPoint.addEventListener('mousedown', (e) => {
                e.stopPropagation();
                this.startConnectionDrag(nodeId, 'output', e, `action_${index}`);
            });

            container.appendChild(connectionPoint);
        });
        this.updateConnectedEdges(nodeId); // 連接點出現了，線改從各區域出發
    }

    /**
     * 使節點可拖曳
     */
    makeDraggable(element, node) {
        let isDragging = false;
        let startX, startY;
        let isMultiDragging = false;
        let multiDragData = [];

        element.addEventListener('mousedown', (e) => {
            if (e.target.classList.contains('bi')) return; // 忽略圖示點擊
            if (e.target.tagName === 'BUTTON') return; // 忽略按鈕點擊

            // ✨ 檢查是否是批量拖動
            const isSelected = this.selectedNodes.includes(node);

            if (isSelected && this.selectedNodes.length > 1) {
                // 批量拖動模式
                isMultiDragging = true;
                isDragging = true;

                const mouseStartX = e.clientX / this.canvasZoom;
                const mouseStartY = e.clientY / this.canvasZoom;

                multiDragData = this.selectedNodes.map(n => ({
                    node: n,
                    offsetX: mouseStartX - n.position.x,
                    offsetY: mouseStartY - n.position.y
                }));

                element.style.zIndex = 1000;
            } else {
                // 單節點拖動模式
                isDragging = true;
                startX = (e.clientX / this.canvasZoom) - node.position.x;
                startY = (e.clientY / this.canvasZoom) - node.position.y;
                element.style.zIndex = 1000;
            }
        });

        document.addEventListener('mousemove', (e) => {
            if (!isDragging) return;

            if (isMultiDragging) {
                // ✨ 批量拖動
                const mouseX = e.clientX / this.canvasZoom;
                const mouseY = e.clientY / this.canvasZoom;

                multiDragData.forEach(({ node, offsetX, offsetY }) => {
                    node.position.x = mouseX - offsetX;
                    node.position.y = mouseY - offsetY;

                    const nodeElement = document.getElementById(node.id);
                    if (nodeElement) {
                        nodeElement.style.left = node.position.x + 'px';
                        nodeElement.style.top = node.position.y + 'px';
                    }
                });

                // ✅ 更新所有相關連接線（會重新計算路徑）
                multiDragData.forEach(({ node }) => {
                    this.updateConnectedEdges(node.id);
                });
            } else {
                // 單節點拖動
                node.position.x = (e.clientX / this.canvasZoom) - startX;
                node.position.y = (e.clientY / this.canvasZoom) - startY;
                element.style.left = node.position.x + 'px';
                element.style.top = node.position.y + 'px';

                if (!this._dragUpdateScheduled) {
                    this._dragUpdateScheduled = true;
                    requestAnimationFrame(() => {
                        this.updateConnectedEdges(node.id);
                        this._dragUpdateScheduled = false;
                    });
                }
            }
        });

        document.addEventListener('mouseup', () => {
            if (isDragging) {
                isDragging = false;
                isMultiDragging = false;
                multiDragData = [];
                // 清掉拖動時的 1000。留成 1 的話，節點會蓋住連線層（z-index 1、DOM 在前），拖過的節點就把從格子出來的線蓋住
                element.style.zIndex = '';
                this.updateMinimap();
                this.saveToLocalStorage();
            }
        });
    }

    /**
     * 更新與節點相關的所有連線
     */
    updateConnectedEdges(nodeId) {

        // 找到所有與此節點相關的連線
        const relatedEdges = this.edges.filter(edge =>
            edge.source === nodeId || edge.target === nodeId
        );


        // 重新繪製每條連線
        relatedEdges.forEach(edge => {
            const pathElement = document.getElementById(edge.id);

            if (pathElement) {
                // 更新路徑（使用 calculateEdgePath 會自動使用正確的貝茲曲線）
                const newPath = this.calculateEdgePath(edge);
                if (newPath) {
                    pathElement.setAttribute('d', newPath);
                    const ends = this.edgeEndpointsById(edge);
                    const handleEl = this.svgLayer && this.svgLayer.querySelector(`circle[data-edge-id="${edge.id}"]`);
                    if (ends && handleEl) {
                        const h = this.bendPoint(edge, ends.startX, ends.startY, ends.endX, ends.endY)
                            || { x: (ends.startX + ends.endX) / 2, y: (ends.startY + ends.endY) / 2 };
                        handleEl.setAttribute('cx', h.x);
                        handleEl.setAttribute('cy', h.y);
                    }
                    const endEl = this.svgLayer && this.svgLayer.querySelector(`circle[data-edge-retarget="${edge.id}"]`);
                    if (ends && endEl) {
                        endEl.setAttribute('cx', edge.target ? ends.endX - FlowDesigner.RETARGET_HANDLE_OFFSET : ends.endX);
                        endEl.setAttribute('cy', ends.endY);
                    }
                } else {
                    console.warn(`[updateConnectedEdges] 無法計算路徑:`, edge);
                }
            } else {
                console.warn(`[updateConnectedEdges] 找不到路徑元素:`, edge.id);
            }
        });
    }

    /**
     * 計算連線的路徑（用於拖動更新）
     */
    calculateEdgePath(edge) {
        if (!edge.target) {
            const d = this.edgeEndpointsById(edge);
            return d ? this.createCurvePath(d.startX, d.startY, d.endX, d.endY) : null;
        }
        const sourceNode = this.nodes.find(n => n.id === edge.source);
        const targetNode = this.nodes.find(n => n.id === edge.target);

        if (!sourceNode || !targetNode) {
            console.warn(`[calculateEdgePath] 找不到節點: ${edge.source} -> ${edge.target} `);
            return null;
        }

        const sourceElement = document.getElementById(edge.source);
        const targetElement = document.getElementById(edge.target);

        if (!sourceElement || !targetElement) {
            console.warn(`[calculateEdgePath] 找不到節點元素`);
            return null;
        }

        const { startX, startY, endX, endY } = this.edgeEndpoints(sourceNode, targetNode, sourceElement, targetElement, edge.sourceHandle);
        return this.createCurvePath(startX, startY, endX, endY, this.bendPoint(edge, startX, startY, endX, endY));
    }

    /** 連線起點（來源節點右側中央）與終點（目標節點左側中央） */
    edgeEndpoints(sourceNode, targetNode, sourceElement, targetElement, sourceHandle) {
        const dot = this.outputDotPoint(sourceNode, sourceElement, sourceHandle);
        return {
            startX: dot ? dot.x : (sourceNode.position?.x ?? 0) + sourceElement.offsetWidth,
            startY: dot ? dot.y : (sourceNode.position?.y ?? 0) + sourceElement.offsetHeight / 2,
            endX: targetNode.position?.x ?? 0,
            endY: (targetNode.position?.y ?? 0) + targetElement.offsetHeight / 2,
        };
    }

    /**
     * Flex 節點：每一顆按鈕放一個連接點，線從按鈕出去（Tim 2026-12-09）。
     * 點放在按鈕裡面，所以跟著 Carousel 橫向捲動；捲出去的點被容器切掉，線改貼在容器邊緣（outputDotPoint）。
     * 畫面上的按鈕數量對不上資料（渲染失敗等）就不放，線退回節點右邊。
     */
    attachFlexDots(node, container) {
        const els = [...container.querySelectorAll('[data-flex-type="button"]')];
        let buttons = node.data.buttons || [];
        if (buttons.length !== els.length) {
            // 舊存檔的清單可能是舊規則抓的：照現在的規則重抓，對得上畫面才用
            const fresh = this.extractFlexButtons(node.data.contents);
            if (fresh.length === els.length) { node.data.buttons = fresh; buttons = fresh; }
        }
        if (!buttons.length || els.length !== buttons.length) return;
        const multi = node.data.contents && node.data.contents.type === 'carousel';
        els.forEach((el, i) => {
            if (getComputedStyle(el).position === 'static') el.style.position = 'relative';
            const dot = document.createElement('div');
            dot.className = 'flex-connection-point';
            dot.dataset.nodeId = node.id;
            dot.dataset.output = `button_${i}`;
            dot.title = `連接：${multi ? `第 ${buttons[i].bubble + 1} 張卡片 · ` : ''}${buttons[i].label}`;
            dot.textContent = multi ? String(buttons[i].bubble + 1) : '';
            dot.style.cssText = 'position:absolute; right:2px; top:50%; transform:translateY(-50%); width:18px; height:18px; border-radius:50%; background:#e74c3c; border:2px solid #fff; color:#fff; font-size:10px; line-height:14px; text-align:center; cursor:crosshair; z-index:10; box-shadow:0 1px 3px rgba(0,0,0,.3);';
            dot.addEventListener('mousedown', (e) => {
                e.stopPropagation();
                e.preventDefault();
                this.startConnectionDrag(node.id, 'output', e, `button_${i}`);
            });
            el.appendChild(dot);
        });
        if (!container.dataset.dotScroll) {
            container.dataset.dotScroll = '1';
            let queued = false;
            container.addEventListener('scroll', () => {
                if (queued) return;
                queued = true;
                requestAnimationFrame(() => { queued = false; this.updateConnectedEdges(node.id); });
            });
        }
        this.updateConnectedEdges(node.id);
    }

    /**
     * Rich Menu／Imagemap 節點：線從圖上那一格的連接點出去（Tim 2026-12-09），不是從節點右邊。
     * 找得到點（圖載入完才有）就回畫布座標，找不到回 null，呼叫端退回節點右邊中間。
     */
    outputDotPoint(sourceNode, sourceElement, sourceHandle) {
        if (!sourceHandle || !/^(button|btn|action)_\d+$/.test(sourceHandle)) return null;
        const handle = String(sourceHandle).replace(/^btn_/, 'button_'); // 舊存檔的 btn_N 就是 button_N
        const dot = sourceElement.querySelector(`[data-output="${handle}"]`);
        if (!dot) return null;
        const d = dot.getBoundingClientRect();
        const n = sourceElement.getBoundingClientRect();
        if (!d.width || !n.width) return null;
        let cx = d.left + d.width / 2;
        let cy = d.top + d.height / 2;
        // 點在可捲動的容器（Flex Carousel）裡、捲出去了：線貼在容器邊緣，不要飄到節點外面
        const wrap = dot.closest('.flex-preview-wrapper');
        if (wrap) {
            const w = wrap.getBoundingClientRect();
            cx = Math.min(Math.max(cx, w.left), w.right);
            cy = Math.min(Math.max(cy, w.top), w.bottom);
        }
        const k = (this.canvasZoom || 1) * (sourceNode.scale || 1);
        return {
            x: (sourceNode.position?.x ?? 0) + (cx - n.left) / k,
            y: (sourceNode.position?.y ?? 0) + (cy - n.top) / k,
        };
    }

    edgeEndpointsById(edge) {
        if (!edge.target) {
            // 中斷的線：終點 = 起點 + hang 偏移
            const src = this.nodes.find(n => n.id === edge.source);
            const srcEl = document.getElementById(edge.source);
            if (!src || !srcEl) return null;
            const dot = this.outputDotPoint(src, srcEl, edge.sourceHandle);
            const startX = dot ? dot.x : (src.position?.x ?? 0) + srcEl.offsetWidth;
            const startY = dot ? dot.y : (src.position?.y ?? 0) + srcEl.offsetHeight / 2;
            const h = edge.hang || { dx: 90, dy: 50 };
            return { startX, startY, endX: startX + h.dx, endY: startY + h.dy };
        }
        const sourceNode = this.nodes.find(n => n.id === edge.source);
        const targetNode = this.nodes.find(n => n.id === edge.target);
        const sourceElement = document.getElementById(edge.source);
        const targetElement = document.getElementById(edge.target);
        if (!sourceNode || !targetNode || !sourceElement || !targetElement) return null;
        return this.edgeEndpoints(sourceNode, targetNode, sourceElement, targetElement, edge.sourceHandle);
    }

    /** 使用者拖過的彎曲點（中點＋偏移）；沒拖過回 null → 用預設的平滑曲線 */
    bendPoint(edge, startX, startY, endX, endY) {
        const b = edge && edge.bend;
        if (!b || !Number.isFinite(b.dx) || !Number.isFinite(b.dy)) return null;
        return { x: (startX + endX) / 2 + b.dx, y: (startY + endY) / 2 + b.dy };
    }

    /**
     * 選到的節點發光，連到它的線也發光，線另一頭的節點淡淡地亮（helper/flow_highlight.js）。
     * 選取、取消、重畫節點／線之後都呼叫它，所以樣式不會掉。
     */
    refreshHighlight() {
        const ids = [...(this.selectedNodes || []).map(n => n.id), this.selectedNode];
        const hl = highlightSets(ids, this.edges);
        document.querySelectorAll('.flow-node').forEach(el => {
            el.classList.toggle('fd-glow', hl.selected.has(el.id));
            el.classList.toggle('fd-glow-neighbor', hl.neighbors.has(el.id));
        });
        if (!this.svgLayer) return;
        this.svgLayer.querySelectorAll('path.edge-path').forEach(p => {
            const on = hl.edges.has(p.id);
            p.classList.toggle('fd-edge-glow', on);
            if (on && p.parentNode) p.parentNode.appendChild(p); // 亮的線放最上面
        });
    }

    /**
     * 選中節點
     */
    selectNode(nodeId) {
        this.selectedNode = nodeId;
        this.refreshHighlight();
        this.showNodeProperties(nodeId);
        const picked = this.nodes.find(n => n.id === nodeId);
        if (picked && picked.type === NodeTypes.RICHMENU) this.checkRichmenuDrift(picked);
    }

    /**
     * 顯示節點屬性面板
     */
    showNodeProperties(nodeId) {
        const node = this.nodes.find(n => n.id === nodeId);
        if (!node) return;

        const sidebar = document.getElementById('sidebar');
        const properties = document.getElementById('node-properties');

        sidebar.classList.add('show');
        setInnerHTML(properties, `
                <h6><i class="bi ${node.config.icon}"></i> ${node.config.label}</h6>
            <p class="text-muted small">${node.config.description}</p>
            <hr>
            ${this.renderNodeProperties(node)}
            <button class="btn btn-sm btn-danger w-100 mt-3" data-fd-click="deleteNode" data-fd-args='["${nodeId}"]'>
                <i class="bi bi-trash"></i> 刪除節點
            </button>
        `);
    }

    /**
     * 切換側邊欄顯示/隱藏
     */
    toggleSidebar() {
        const sidebar = document.getElementById('sidebar');
        sidebar.classList.toggle('show');
    }

    /**
     * 隱藏側邊欄
     */
    hideSidebar() {
        const sidebar = document.getElementById('sidebar');
        sidebar.classList.remove('show');
    }

    /**
     * 渲染節點屬性編輯器
     */
    renderNodeProperties(node) {
        switch (node.type) {
            case NodeTypes.RICHMENU:
                return this.renderRichmenuProperties(node);
            case NodeTypes.MESSAGE_FLEX:
                return this.renderFlexProperties(node);
            case NodeTypes.MESSAGE_IMAGEMAP:
                return this.renderImagemapProperties(node);
            case NodeTypes.MESSAGE_TEXT:
                return this.renderTextProperties(node);
            case NodeTypes.MESSAGE_SEQUENCE:
                return this.renderSequenceProperties(node);
            case NodeTypes.KEYWORD:
                return this.renderKeywordProperties(node);
            case NodeTypes.ACTION_DELAY:
                return this.renderDelayProperties(node);
            case NodeTypes.ACTION_TAG:
                return this.renderTagProperties(node);
            default:
                return this.renderGenericProperties(node);
        }
    }

    /**
     * Richmenu 屬性編輯器
     */
    renderRichmenuProperties(node) {
        // ✅ 判斷是否已載入（有 buttons 或者是自動創建的）
        const isLoaded = node.data.buttons && node.data.buttons.length > 0;
        const isAutoCreated = node.data.isAutoCreated; // 通過 menu switch 自動創建的
        const shouldDisableSelector = isLoaded || isAutoCreated;
        // 畫布上改接過、還沒寫回 LINE 的按鈕（別名尚未載入時，改接到選單的那格會先顯示需要別名）
        const pending = isLoaded
            ? planRichMenuWriteBack({ menuNodeId: node.id, buttons: node.data.buttons, nodes: this.nodes, edges: this.edges, aliases: dataLoader.cache.aliases || [] })
            : { changes: [], errors: [] };

        return `
            ${dataLoader.renderResourceSelector('richmenu', node.data.richmenuId, shouldDisableSelector)}
            
            ${!shouldDisableSelector ? `
                <button class="btn btn-sm btn-primary w-100 mt-2" 
                        data-fd-click="selectRichmenu" data-fd-args='["${node.id}"]'>
                    <i class="bi bi-arrow-right-circle"></i> 載入 Richmenu
                </button>
            ` : ''}
            
            ${node.data.buttons.length > 0 ? `
                <div class="mt-3">
                    <button class="btn btn-sm btn-success w-100" 
                            data-fd-click="expandRichmenuButtons" data-fd-args='["$node:${node.id}"]'>
                        <i class="bi bi-diagram-3"></i> 展開所有按鈕
                    </button>
                </div>
                ${node.data.richmenuId ? `
                <div id="rm-drift-${node.id}" class="mt-2"></div>
                <button class="btn btn-sm btn-outline-primary w-100 mt-2" title="打開 Rich Menu 編輯器並選好這個選單（新增按鈕、換圖、改範圍）"
                        data-fd-click="openRichmenuEditor" data-fd-args='["${node.id}"]'>
                    <i class="bi bi-pencil-square"></i> 到編輯器修改（新增按鈕、換圖）
                </button>
                <button class="btn btn-sm btn-outline-danger w-100 mt-2" title="在選單圖上畫新的框，每個框接一個新節點"
                        data-fd-click="drawRichmenuAreas" data-fd-args='["${node.id}"]'>
                    <i class="bi bi-bounding-box"></i> 在圖上畫新框框
                </button>
                <div class="mt-2 d-flex gap-2">
                    <button class="btn btn-sm btn-primary flex-fill" title="把畫布上改接的按鈕寫進 LINE 的 Rich Menu"
                            data-fd-click="writeBackRichmenu" data-fd-args='["${node.id}"]'>
                        <i class="bi bi-cloud-upload"></i> 寫回 Rich Menu${pending.changes.length ? `（${pending.changes.length}）` : ''}
                    </button>
                    <button class="btn btn-sm btn-outline-secondary flex-fill" title="丟掉畫布上的改接，重新照 LINE 上的 Rich Menu 畫"
                            data-fd-click="resetRichmenuFromLine" data-fd-args='["${node.id}"]'>
                        <i class="bi bi-arrow-counterclockwise"></i> 重設回目前設定
                    </button>
                </div>` : ''}
                <div class="mt-3">
                    <label class="form-label">按鈕列表</label>
                    <div class="list-group list-group-flush">
                        ${node.data.buttons.map((btn, idx) => {
                            const change = pending.changes.find(c => c.index === idx);
                            const err = pending.errors.find(e => e.index === idx);
                            return `
                            <div class="list-group-item small">
                                <strong>按鈕 ${idx + 1}:</strong> ${btn.label}
                                ${change ? `<div class="text-primary">→ ${formatFlowActionLabel(change.after, dataLoader.cache.productCatalog)}（尚未寫回）</div>` : ''}
                                ${err ? `<div class="text-danger">⚠ ${err.message}</div>` : ''}
                            </div>`;
                        }).join('')}
                    </div>
                </div>
            ` : '<p class="text-muted small mt-2">尚未選擇 Richmenu</p>'}
        `;
    }

    /**
     * Flex Message 屬性編輯器
     */
    renderFlexProperties(node) {
        // 舊存檔、或從關鍵字帶出來的節點可能沒有 buttons：有 contents 就當場補上
        if (!(node.data.buttons && node.data.buttons.length) && node.data.contents) {
            node.data.buttons = this.extractFlexButtons(node.data.contents);
        }
        return `
            ${dataLoader.renderResourceSelector('flex', node.data.flexId)}
            
            <button class="btn btn-sm btn-primary w-100 mt-2" 
                    data-fd-click="selectFlex" data-fd-args='["${node.id}"]'>
                <i class="bi bi-arrow-right-circle"></i> 載入 Flex Message
            </button>
            
            ${node.data.buttons && node.data.buttons.length > 0 ? `
                <div class="mt-3">
                    <button class="btn btn-sm btn-success w-100" 
                            data-fd-click="expandFlexButtons" data-fd-args='["$node:${node.id}"]'>
                        <i class="bi bi-diagram-3"></i> 自動展開所有按鈕
                    </button>
                </div>
                <div class="mt-3">
                    <label class="form-label">Flex 按鈕（輸出點）</label>
                    <div class="list-group list-group-flush">
                        ${node.data.buttons.map((btn, idx) => `
                            <div class="list-group-item small">
                                ${btn.label}
                            </div>
                        `).join('')}
                    </div>
                </div>
            ` : ''}
        `;
    }

    /**
     * Imagemap 屬性編輯器
     */
    renderImagemapProperties(node) {

        // ✅ 判斷是否已載入（有 actions）
        const isLoaded = node.data.actions && node.data.actions.length > 0;
        const shouldDisableSelector = isLoaded;
        const catalog = dataLoader.cache.productCatalog;
        // 畫布上改接過、還沒寫回的區域；以及儲存的資料裡 LINE 不接受的型別
        const pending = isLoaded
            ? planImagemapWriteBack({ imagemapNodeId: node.id, actions: node.data.actions, nodes: this.nodes, edges: this.edges })
            : { changes: [], errors: [], invalid: [] };

        return `
            ${dataLoader.renderResourceSelector('imagemap', node.data.imagemapId, shouldDisableSelector)}
            
            ${!shouldDisableSelector ? `
                <button class="btn btn-sm btn-primary w-100 mt-2" 
                        data-fd-click="selectImagemap" data-fd-args='["${node.id}"]'>
                    <i class="bi bi-arrow-right-circle"></i> 載入 Imagemap
                </button>
            ` : ''}
            
            ${node.data.actions && node.data.actions.length > 0 ? `
                <div class="mt-3">
                    <button class="btn btn-sm btn-success w-100" 
                            data-fd-click="expandImagemapButtons" data-fd-args='["$node:${node.id}"]'>
                        <i class="bi bi-diagram-3"></i> 展開所有區域
                    </button>
                </div>
                ${node.data.baseUrl ? `
                <div id="im-drift-${node.id}" class="mt-2"></div>
                <div class="mt-2 d-flex gap-2">
                    <button class="btn btn-sm btn-primary flex-fill" title="把畫布上改接的區域存進這則圖文訊息"
                            data-fd-click="writeBackImagemap" data-fd-args='["${node.id}"]'>
                        <i class="bi bi-cloud-upload"></i> 寫回 Imagemap${pending.changes.length ? `（${pending.changes.length}）` : ''}
                    </button>
                    <button class="btn btn-sm btn-outline-secondary flex-fill" title="丟掉畫布上的改接，重新照儲存的內容畫"
                            data-fd-click="resetImagemapFromLine" data-fd-args='["${node.id}"]'>
                        <i class="bi bi-arrow-counterclockwise"></i> 重設回目前設定
                    </button>
                </div>` : ''}
                <div class="mt-3">
                    <label class="form-label">可點擊區域</label>
                    <div class="list-group list-group-flush">
                        ${node.data.actions.map((action, idx) => {
                            const change = pending.changes.find(c => c.index === idx);
                            const err = pending.errors.find(e => e.index === idx);
                            const bad = pending.invalid.find(v => v.index === idx);
                            return `
                            <div class="list-group-item small">
                                <strong>區域 ${idx + 1}:</strong> ${formatFlowActionLabel(action, catalog)}
                                ${bad ? `<div class="text-danger">⚠ ${bad.message}</div>` : ''}
                                ${change ? `<div class="text-primary">→ ${formatFlowActionLabel(change.after, catalog)}（尚未寫回）</div>` : ''}
                                ${err ? `<div class="text-danger">⚠ ${err.message}</div>` : ''}
                            </div>`;
                        }).join('')}
                    </div>
                </div>
            ` : '<p class="text-muted small mt-2">尚未選擇 Imagemap</p>'}
        `;
    }

    /**
     * 文字訊息屬性編輯器
     */
    renderTextProperties(node) {
        return `
            <div class="mb-3">
                <label class="form-label">訊息內容</label>
                <textarea class="form-control" rows="4" id="text-content-${node.id}"
                          data-fd-input="updateNodeText" data-fd-args='["${node.id}","$value"]'>${node.data.text || ''}</textarea>
                <div class="form-text">最多 2000 字</div>
            </div>
        `;
    }

    /**
     * 訊息序列屬性編輯器
     */
    renderSequenceProperties(node) {
        const messages = node.data.messages || [];
        const messagesHTML = messages.map((msg, index) => `
            <div class="message-item mb-2 p-2 border rounded" data-index="${index}">
                <div class="d-flex justify-content-between align-items-center mb-1">
                    <span class="badge bg-primary">${index + 1}</span>
                    <button class="btn btn-sm btn-danger" data-fd-click="removeSequenceMessage" data-fd-args='["${node.id}",${index}]'>
                        <i class="bi bi-trash"></i>
                    </button>
                </div>
                <div class="mb-1">
                    <select class="form-select form-select-sm" data-fd-change="updateMessageType" data-fd-args='["${node.id}",${index},"$value"]'>
                        <option value="text" ${msg.type === 'text' ? 'selected' : ''}>文字訊息</option>
                        <option value="image" ${msg.type === 'image' ? 'selected' : ''}>圖片訊息 (暫未支援)</option>
                    </select>
                </div>
                ${msg.type === 'text' ? `
                    <textarea class="form-control form-control-sm" rows="2" 
                              data-fd-change="updateMessageContent" data-fd-args='["${node.id}",${index},"$value"]'>${msg.text || ''}</textarea>
                ` : ''}
            </div>
        `).join('');

        return `
            <div class="mb-3">
                <div class="d-flex justify-content-between align-items-center mb-2">
                    <label class="form-label mb-0">訊息列表 (${messages.length}/5)</label>
                    <button class="btn btn-sm btn-success" 
                            data-fd-click="addSequenceMessage" data-fd-args='["${node.id}"]'
                            ${messages.length >= 5 ? 'disabled' : ''}>
                        <i class="bi bi-plus-circle"></i> 新增
                    </button>
                </div>
                <div id="messages-container-${node.id}">
                    ${messagesHTML || '<div class="text-muted">尚無訊息</div>'}
                </div>
            </div>
            <div class="mb-3">
                <label class="form-label">訊息間延遲（毫秒）</label>
                <input type="number" class="form-control" min="0" max="5000" step="100"
                       value="${node.data.delay || 0}"
                       data-fd-change="updateSequenceDelay" data-fd-args='["${node.id}","$value"]'>
                <div class="form-text">0-5000 毫秒</div>
            </div>
        `;
    }

    /**
     * 關鍵字屬性編輯器
     */
    renderKeywordProperties(node) {
        // Quick Reply 清單第一次用到才載；載好重畫一次
        if (!Array.isArray(dataLoader.cache.quickReplies)) {
            dataLoader.loadQuickReplies().then(() => { if (this.selectedNode === node.id) this.showNodeProperties(node.id); });
        }
        return `
            <div class="mb-3">
                ${dataLoader.renderResourceSelector('keyword', node.data.keyword)}
                <button class="btn btn-primary w-100 mt-2" data-fd-click="selectKeyword" data-fd-args='["${node.id}"]'>
                    <i class="bi bi-download"></i> 載入 Keyword
                </button>
            </div>
            <div class="mb-3">
                <label class="form-label">關鍵字</label>
                <input type="text" class="form-control" value="${escapeHtml(node.data.keyword || '')}"
                       id="keyword-${node.id}" placeholder="輸入新的關鍵字，例如：價格"
                       data-fd-change="updateNodeKeyword" data-fd-args='["${node.id}","$value"]'>
                <small class="text-muted">可以直接輸入新的關鍵字，或從上方選現有的載入（會帶出它的回覆）。接好回覆節點後按「發佈關鍵字」才會生效。</small>
            </div>
            <div class="mb-3">
                <label class="form-label">比對方式</label>
                <select class="form-select" id="match-type-${node.id}"
                        data-fd-change="updateNodeMatchType" data-fd-args='["${node.id}","$value"]' disabled>
                    <option value="exact" ${node.data.matchType === 'exact' ? 'selected' : ''}>完全符合</option>
                    <option value="contains" ${node.data.matchType === 'contains' ? 'selected' : ''}>包含</option>
                    <option value="regex" ${node.data.matchType === 'regex' ? 'selected' : ''}>正則表達式</option>
                </select>
                <small class="text-muted">從 keyword 載入後自動設定</small>
            </div>
            <div class="form-check mb-3">
                <input class="form-check-input" type="checkbox" id="button-only-${node.id}" ${node.data.buttonOnly === true ? 'checked' : ''}
                       data-fd-change="updateNodeButtonOnly" data-fd-args='["${node.id}","$checked"]'>
                <label class="form-check-label" for="button-only-${node.id}">只限按鈕觸發</label>
                <div class="form-text">勾了之後，客人在聊天室打這個字不會回；只有 Rich Menu 按鈕會。</div>
            </div>
            <div class="mb-3">
                <label class="form-label">Quick Reply（最後一則訊息下方的小按鈕）</label>
                <select class="form-select form-select-sm" id="quick-reply-${node.id}"
                        data-fd-change="updateNodeQuickReply" data-fd-args='["${node.id}","$value"]'>
                    <option value="">不要</option>
                    ${(dataLoader.cache.quickReplies || []).map(q => `<option value="${escapeHtml(q.id)}" ${q.id === node.data.quickReplyId ? 'selected' : ''}>${escapeHtml(q.name || q.id)}</option>`).join('')}
                    ${node.data.quickReplyId && !(dataLoader.cache.quickReplies || []).some(q => q.id === node.data.quickReplyId) ? `<option value="${escapeHtml(node.data.quickReplyId)}" selected>（目前的設定）</option>` : ''}
                </select>
                <button class="btn btn-sm btn-outline-primary w-100 mt-2" data-fd-click="newQuickReply" data-fd-args='["${node.id}"]'>
                    <i class="bi bi-plus-lg"></i> 新建 Quick Reply（在這裡編輯）
                </button>
            </div>
        `;
    }

    updateNodeButtonOnly(nodeId, checked) {
        const node = this.nodes.find(n => n.id === nodeId);
        if (!node) return;
        node.data.buttonOnly = checked === true;
        this.saveToLocalStorage();
    }

    updateNodeQuickReply(nodeId, value) {
        const node = this.nodes.find(n => n.id === nodeId);
        if (!node) return;
        node.data.quickReplyId = String(value || '');
        this.saveToLocalStorage();
    }

    /** 在大視窗開 Quick Reply 編輯器；存好就把新的那組設給這個關鍵字節點 */
    async newQuickReply(nodeId) {
        const before = (await dataLoader.loadQuickReplies()).map(q => q.id);
        const saved = await this._openEmbeddedEditor(builderUrl('quickreply', window.location.href, { embed: true }), BUILDER_PAGES.quickreply.label);
        if (!saved) return;
        dataLoader.cache.quickReplies = null;
        const list = await dataLoader.loadQuickReplies();
        const fresh = newlyAdded(before, list.map(q => ({ value: q.id })));
        if (fresh.length) this.updateNodeQuickReply(nodeId, fresh[fresh.length - 1].value);
        if (this.selectedNode) this.showNodeProperties(this.selectedNode);
        toast.success(fresh.length ? '已存好新的 Quick Reply，並設給這個關鍵字' : 'Quick Reply 已存檔');
    }

    /**
     * 延遲屬性編輯器
     */
    renderDelayProperties(node) {
        return `
            <div class="mb-3">
                <label class="form-label">延遲時間（秒）</label>
                <input type="number" class="form-control" min="1" max="300"
                       value="${node.data.seconds}"
                       id="delay-${node.id}"
                       data-fd-change="updateNodeDelay" data-fd-args='["${node.id}","$value"]'>
                <div class="form-text">1-300 秒</div>
            </div>
        `;
    }

    /**
     * 標籤屬性編輯器
     */
    renderTagProperties(node) {
        return `
            <div class="mb-3">
                <label class="form-label">操作類型</label>
                <select class="form-select" id="tag-operation-${node.id}"
                        data-fd-change="updateNodeTagOperation" data-fd-args='["${node.id}","$value"]'>
                    <option value="add" ${node.data.operation === 'add' ? 'selected' : ''}>新增標籤</option>
                    <option value="remove" ${node.data.operation === 'remove' ? 'selected' : ''}>移除標籤</option>
                </select>
            </div>
            <div class="mb-3">
                <label class="form-label">標籤</label>
                <input type="text" class="form-control" 
                       placeholder="輸入標籤，用逗號分隔"
                       value="${(node.data.tags || []).join(', ')}"
                       id="tags-${node.id}"
                       data-fd-change="updateNodeTags" data-fd-args='["${node.id}","$value"]'>
            </div>
        `;
    }

    /**
     * 通用屬性編輯器
     */
    renderGenericProperties(node) {
        return `
            <div class="mb-3">
                <label class="form-label">節點 ID</label>
                <input type="text" class="form-control form-control-sm" value="${node.id}" disabled>
            </div>
            <div class="mb-3">
                <label class="form-label">節點資料</label>
                <textarea class="form-control form-control-sm" rows="5">${JSON.stringify(node.data, null, 2)}</textarea>
            </div>
        `;
    }

    // ========== 節點資料更新函數 ==========

    /**
     * 載入 Keyword 列表（用於自動匹配）
     */
    async loadKeywordList() {
        // 如果快取未過期（5分鐘），直接使用
        const now = Date.now();
        if (this.keywordList && this.keywordListLoadTime && (now - this.keywordListLoadTime < 5 * 60 * 1000)) {
            return this.keywordList;
        }

        try {
            const data = await api.get('/keyword/list');
            this.keywordList = data.data || [];
            this.keywordListLoadTime = now;

            return this.keywordList;
        } catch (error) {
            console.error('[Keyword] 載入失敗:', error);
            return [];
        }
    }

    /**
     * 匹配文字到 Keyword
     * @param {string} text - 要匹配的文字
     * @returns {object|null} - 匹配到的 keyword 物件，或 null
     */
    async matchKeyword(text) {
        if (!text) return null;
        const keywords = await this.loadKeywordList();
        return findKeywordByText(text, keywords);
    }

    /** 按鈕的 postback 是 lm:reply?key=X（寫回後的樣子）→ 對應的關鍵字，找不到回 null */
    async matchKeywordPostback(data) {
        if (!/^lm:reply\?key=/.test(String(data || ''))) return null;
        return keywordFromPostback(data, await this.loadKeywordList());
    }

    /** 展開時為「對應到關鍵字」的按鈕畫關鍵字節點（三種展開共用） */
    _keywordNodeForButton(kw, label, position) {
        const node = this.addNode(NodeTypes.KEYWORD, position, true);
        if (node && node.data) {
            node.data.keyword = kw.keyword;
            node.data.matchType = kw.matchType || 'exact';
            node.data.label = `🔑 ${label}`;
            const el = document.getElementById(node.id);
            if (el) { el.remove(); this.renderNode(node); }
        }
        return node;
    }

    /**
     * 選擇 Richmenu
     */
    async selectRichmenu(nodeId, value) {
        // value：右鍵「新增節點 → 選現有的」直接傳入；屬性面板則讀下拉選單
        const richMenuId = value ?? document.getElementById('resource-select-richmenu')?.value;

        if (!richMenuId) {
            toast.warning('請先選擇一個 Richmenu');
            return;
        }

        showLoader('載入 Richmenu 資料中...');
        try {
            const details = await dataLoader.loadRichmenuDetails(richMenuId);
            if (details) {
                const node = this.nodes.find(n => n.id === nodeId);
                if (node) {
                    node.data.richmenuId = details.richMenuId;
                    node.data.alias = details.alias || '';
                    node.data.name = details.name;
                    node.data.buttons = details.buttons;
                    node.data.imageUrl = details.imageUrl;
                    node.data.size = details.size;  // ✅ 儲存尺寸資訊

                    // 重新渲染節點以顯示圖片和按鈕框框
                    const nodeElement = document.getElementById(nodeId);
                    if (nodeElement) {
                        nodeElement.remove();
                        this.renderNode(node);
                    }

                    this.showNodeProperties(nodeId);
                    this.saveToLocalStorage();
                    toast.success('✅ Richmenu 已載入');
                }
            }
        } catch (error) {
            console.error('[載入 Richmenu] 錯誤:', error);
            toast.error('載入 Richmenu 失敗');
        } finally {
            hideLoader();
        }
    }

    /**
     * 自動展開 Richmenu 按鈕，創建對應的節點
     */
    async expandRichmenuButtons(richmenuNode, processedRichmenus = new Set()) {
        if (!richmenuNode.data.buttons || richmenuNode.data.buttons.length === 0) {
            return;
        }

        // ✅ 檢查是否已展開（避免重複展開）
        if (richmenuNode.data.isExpanded) {
            toast.warning('此 Richmenu 已展開，請勿重複展開');
            return;
        }

        showLoader(`展開 ${richmenuNode.data.buttons.length} 個按鈕...`);
        try {
            // 標記此 Richmenu 已處理（避免循環）
            processedRichmenus.add(richmenuNode.data.richmenuId);


            // 改進的佈局算法：根據按鈕類型分組排列
            // 節點依按鈕所在的排分三群：上排的放選單上方、中排放右邊、下排放下方（和「整理版面」同一套）
            const rmEl = document.getElementById(richmenuNode.id);
            const rmRect = rmEl ? rmEl.getBoundingClientRect() : null;
            const rmZoom = this.canvasZoom || 1;
            const menuItems = [];
            richmenuNode.data.buttons.forEach((b, idx) => {
                if (!b.action || b.action.type === 'none') return;
                const info = this.menuButtonInfo(richmenuNode, `button_${idx}`);
                menuItems.push({ id: String(idx), group: info ? info.menuGroup : 'side', order: info ? info.menuOrder : idx, w: 240, h: 110 });
            });
            const menuPlaced = placeAroundMenu(
                richmenuNode.position,
                { w: rmRect ? rmRect.width / rmZoom : 300, h: rmRect ? rmRect.height / rmZoom : 200 },
                menuItems,
            ).pos;
            const baseX = richmenuNode.position.x + 400; // 找不到位置時的退路
            const startY = richmenuNode.position.y - 100;
            const verticalGap = 120;

            // 按類型分組
            const buttonsByType = {
                uri: [],
                richmenuswitch: [],
                postback: [],
                message: [],
                other: []
            };

            richmenuNode.data.buttons.forEach((button, index) => {
                const action = button.action || button;
                const type = action.type || 'other';
                buttonsByType[type] = buttonsByType[type] || [];
                buttonsByType[type].push({ button, action, index });
            });

            let currentY = startY;


            for (let i = 0; i < richmenuNode.data.buttons.length; i++) {
                const button = richmenuNode.data.buttons[i];
                const action = button.action;


                if (!action || action.type === 'none') {
                    // 重要：即使跳過按鈕，也要增加 Y 位置，避免後續節點重疊
                    currentY += verticalGap;
                    continue;
                }

                const position = menuPlaced[String(i)] || { x: baseX, y: currentY };
                let newNode = null;
                let keepOwnership = false;

                try {
                    // 添加微小延遲避免 Date.now() ID 衝突
                    await new Promise(resolve => setTimeout(resolve, 5));

                    switch (action.type) {
                        case 'uri':
                            newNode = this.addNode(NodeTypes.URL, position, true); // silent mode
                            if (newNode && newNode.data) {
                                newNode.data.url = action.uri || '';
                                newNode.data.label = `🔘 ${i + 1} - ${uriDisplayName({ ...action, label: action.label || button.label }, dataLoader.cache.productCatalog)}`;
                                // 重新渲染
                                const element = document.getElementById(newNode.id);
                                if (element) {
                                    element.remove();
                                    this.renderNode(newNode);
                                }
                            }
                            break;

                        case 'message':

                            // ✅ 檢查是否匹配 keyword
                            const matchedKeyword = await this.matchKeyword(action.text);

                            if (matchedKeyword) {
                                // 匹配到 keyword，創建 KEYWORD 節點
                                newNode = this.addNode(NodeTypes.KEYWORD, position, true);
                                if (newNode && newNode.data) {
                                    newNode.data.keyword = matchedKeyword.keyword;
                                    newNode.data.matchType = matchedKeyword.matchType || 'exact';
                                    newNode.data.label = `🔑 ${action.text}`;
                                    // 重新渲染
                                    const element = document.getElementById(newNode.id);
                                    if (element) {
                                        element.remove();
                                        this.renderNode(newNode);
                                    }

                                    // TODO: 連接到 keyword 的回覆訊息
                                    // 這需要從後端獲取 keyword 的回覆資料
                                }
                            } else {
                                // 沒有匹配，創建普通 Text 節點
                                newNode = this.addNode(NodeTypes.MESSAGE_TEXT, position, true);
                                if (newNode && newNode.data) {
                                    newNode.data.text = action.text || '';
                                    newNode.data.label = `🔘 ${i + 1} - ${action.label || button.label || 'Message'}`;
                                    // 重新渲染
                                    const element = document.getElementById(newNode.id);
                                    if (element) {
                                        element.remove();
                                        this.renderNode(newNode);
                                    }
                                }
                            }
                            break;

                        case 'postback': {
                            const pbKw = await this.matchKeywordPostback(action.data);
                            if (pbKw) { newNode = this._keywordNodeForButton(pbKw, pbKw.keyword, position); break; }
                            newNode = this.addNode(NodeTypes.POSTBACK, position, true); // silent mode
                            if (newNode && newNode.data) {
                                newNode.data.data = action.data || '';
                                newNode.data.label = `🔘 ${i + 1} - ${postbackDisplayName(action, dataLoader.cache.productCatalog)}`;
                                newNode.data.displayText = action.displayText || '';
                                // 重新渲染
                                const element = document.getElementById(newNode.id);
                                if (element) {
                                    element.remove();
                                    this.renderNode(newNode);
                                }
                            }
                            break;
                        }

                        case 'richmenuswitch': {
                            // 切換按鈕直接連到目標 Richmenu（和手動畫新框、選 Richmenu 的做法一致），不再夾一個 Menu Switch 節點
                            const targetAliasOrId = action.richMenuAliasId;
                            const actualRichmenuId = await dataLoader.resolveRichmenuAlias(targetAliasOrId);

                            let targetNode = actualRichmenuId
                                ? this.nodes.find(n => n.type === NodeTypes.RICHMENU && n.data.richmenuId === actualRichmenuId)
                                : null;

                            if (!targetNode && actualRichmenuId) {
                                targetNode = this.addNode(NodeTypes.RICHMENU, { x: position.x, y: position.y }, true);
                                if (targetNode) {
                                    try {
                                        const details = await dataLoader.loadRichmenuDetails(actualRichmenuId);
                                        if (details) {
                                            targetNode.data.richmenuId = details.richMenuId;
                                            targetNode.data.alias = details.alias || '';
                                            targetNode.data.name = details.name;
                                            targetNode.data.buttons = details.buttons;
                                            targetNode.data.imageUrl = details.imageUrl;
                                            targetNode.data.size = details.size;
                                            targetNode.data.isAutoCreated = true;

                                            const element = document.getElementById(targetNode.id);
                                            if (element) {
                                                element.remove();
                                                this.renderNode(targetNode);
                                            }
                                            if (!processedRichmenus.has(actualRichmenuId)) {
                                                await this.expandRichmenuButtons(targetNode, processedRichmenus);
                                            }
                                        }
                                    } catch (error) {
                                        console.error('[自動展開] 載入 Richmenu 失敗:', error);
                                    }
                                }
                            }

                            if (targetNode) {
                                newNode = targetNode;
                                keepOwnership = true; // 目標選單是獨立節點，不算這個按鈕「展開出來的」
                            } else {
                                // 解析不到目標選單：退回舊做法，留一個 Menu Switch 節點讓人看得到
                                console.error(`[自動展開] 無法解析 Richmenu ID/Alias: ${targetAliasOrId}`);
                                const switchNode = this.addNode(NodeTypes.POSTBACK, position, true);
                                if (switchNode && switchNode.data) {
                                    switchNode.data.data = `switch_to_${targetAliasOrId}`;
                                    switchNode.data.label = `🔄 ${i + 1} - Menu Switch`;
                                    switchNode.data.displayText = `切換到: ${action.label || button.label || targetAliasOrId}`;
                                    switchNode.data.isMenuSwitch = true;
                                    switchNode.data.targetRichmenuId = targetAliasOrId;
                                    const switchElement = document.getElementById(switchNode.id);
                                    if (switchElement) {
                                        switchElement.remove();
                                        this.renderNode(switchNode);
                                    }
                                }
                                newNode = switchNode;
                            }
                            break;
                        }

                        default:
                            console.warn(`[自動展開] 未知的動作類型: ${action.type}`);
                    }

                    if (newNode) {
                        if (newNode.data && !keepOwnership) newNode.data.expandedFrom = richmenuNode.id; // 重設時用來找回自己展開出來的節點
                        this.createEdge(richmenuNode.id, `button_${i}`, newNode.id, null);
                    } else {
                        console.error(`[自動展開] 節點創建失敗，按鈕 ${i + 1}`);
                    }

                    // 無論節點是否創建成功，都要增加 Y 位置（為下一個按鈕預留空間）
                    currentY += verticalGap;
                } catch (error) {
                    console.error(`[自動展開] 處理按鈕 ${i + 1} 時發生錯誤:`, error);
                    // 發生錯誤時也要增加 Y 位置
                    currentY += verticalGap;
                }
            }

            // 不需要 renderAll，因為每個節點和連接都已經在創建時渲染了

            // ✅ 標記為已展開
            richmenuNode.data.isExpanded = true;

            this.saveToLocalStorage();
            toast.success(`✅ 已展開 ${richmenuNode.data.name} 的所有按鈕`);
        } catch (error) {
            console.error('[自動展開] 發生錯誤:', error);
            toast.error('展開失敗: ' + error.message);
        } finally {
            hideLoader();
        }
    }

    /**
     * 自動展開 Flex Message 按鈕，創建對應的節點
     */
    async expandFlexButtons(flexNode) {
        if (!flexNode.data.buttons || flexNode.data.buttons.length === 0) {
            toast.warning('此 Flex Message 沒有按鈕');
            return;
        }

        // ✅ 檢查是否已展開
        if (flexNode.data.isExpanded) {
            toast.warning('此 Flex Message 已展開，請勿重複展開');
            return;
        }

        showLoader(`展開 ${flexNode.data.buttons.length} 個按鈕...`);
        try {
            // 每個按鈕的節點排在「自己那張 bubble 的正下方」（同一張的疊起來），不是全部堆在右邊
            const flexEl = document.getElementById(flexNode.id);
            const zoom = this.canvasZoom || 1;
            const fRect = flexEl ? flexEl.getBoundingClientRect() : null;
            const EST = { w: 240, h: 110 }; // 子節點還沒畫出來，先用估的；之後按「整理版面」會用實際尺寸
            const items = [];
            flexNode.data.buttons.forEach((b, idx) => {
                if (!b.action || b.action.type === 'none') return;
                const info = flexEl ? this.flexBubbleInfo(flexNode, flexEl, `button_${idx}`) : null;
                items.push({ id: String(idx), bubble: info ? info.srcBubble : (b.bubble || 0), colX: info ? info.colX : 0, colW: info ? info.colW : 260, offY: idx, ...EST });
            });
            const placed = placeUnderBubbles(
                flexNode.position,
                { w: fRect ? fRect.width / zoom : 300, h: fRect ? fRect.height / zoom : 300 },
                items,
            ).pos;
            const verticalGap = 120;
            let currentY = flexNode.position.y - 100;

            for (let i = 0; i < flexNode.data.buttons.length; i++) {
                const button = flexNode.data.buttons[i];
                const action = button.action;

                if (!action || action.type === 'none') {
                    currentY += verticalGap;
                    continue;
                }

                const position = placed[String(i)] || { x: flexNode.position.x + 400, y: currentY };
                let newNode = null;

                await new Promise(resolve => setTimeout(resolve, 5));

                switch (action.type) {
                    case 'uri':
                        newNode = this.addNode(NodeTypes.URL, position, true);
                        if (newNode) {
                            newNode.data.url = action.uri || '';
                            newNode.data.label = `🔘 ${i + 1} - ${uriDisplayName({ ...action, label: action.label || button.label }, dataLoader.cache.productCatalog)}`;
                            const el = document.getElementById(newNode.id);
                            if (el) { el.remove(); this.renderNode(newNode); }
                        }
                        break;
                    case 'message': {
                        const msgKw = await this.matchKeyword(action.text);
                        if (msgKw) { newNode = this._keywordNodeForButton(msgKw, action.text, position); break; }
                        newNode = this.addNode(NodeTypes.MESSAGE_TEXT, position, true);
                        if (newNode) {
                            newNode.data.text = action.text || '';
                            newNode.data.label = `🔘 ${i + 1} - ${action.label || button.label || 'Message'}`;
                            const el = document.getElementById(newNode.id);
                            if (el) { el.remove(); this.renderNode(newNode); }
                        }
                        break;
                    }
                    case 'postback': {
                        const pbKw = await this.matchKeywordPostback(action.data);
                        if (pbKw) { newNode = this._keywordNodeForButton(pbKw, pbKw.keyword, position); break; }
                        newNode = this.addNode(NodeTypes.POSTBACK, position, true);
                        if (newNode) {
                            newNode.data.data = action.data || '';
                            newNode.data.label = `🔘 ${i + 1} - ${postbackDisplayName(action, dataLoader.cache.productCatalog)}`;
                            const el = document.getElementById(newNode.id);
                            if (el) { el.remove(); this.renderNode(newNode); }
                        }
                        break;
                    }
                }

                if (newNode) {
                    if (newNode.data) newNode.data.expandedFrom = flexNode.id; // 重設時用來找回自己展開出來的節點
                    this.createEdge(flexNode.id, `button_${i}`, newNode.id, 'input');
                }

                currentY += verticalGap;
            }


            flexNode.data.isExpanded = true;
            this.saveToLocalStorage();
            toast.success(`✅ 已展開 ${flexNode.data.title || 'Flex Message'} 的所有按鈕`);
        } catch (error) {
            console.error('[展開 Flex] 錯誤:', error);
            toast.error('展開失敗');
        } finally {
            hideLoader();
        }
    }

    /**
     * 自動展開 Imagemap 按鈕，創建對應的節點
     */
    async expandImagemapButtons(imagemapNode) {
        if (!imagemapNode.data.actions || imagemapNode.data.actions.length === 0) {
            toast.warning('此 Imagemap 沒有可點擊區域');
            return;
        }

        // 檢查是否已展開
        if (imagemapNode.data.isExpanded) {
            toast.warning('此 Imagemap 已展開，請勿重複展開');
            return;
        }

        showLoader(`展開 ${imagemapNode.data.actions.length} 個可點擊區域...`);
        try {

            // 佈局設定
            const baseX = imagemapNode.position.x + 400; // 按鈕節點在右側
            const startY = imagemapNode.position.y - 100;
            const verticalGap = 120;
            let currentY = startY;

            for (let i = 0; i < imagemapNode.data.actions.length; i++) {
                const action = imagemapNode.data.actions[i];


                if (!action || action.type === 'none') {
                    currentY += verticalGap;
                    continue;
                }

                const position = { x: baseX, y: currentY };
                let newNode = null;

                // 添加微小延遲避免 ID 衝突
                await new Promise(resolve => setTimeout(resolve, 5));

                switch (action.type) {
                    case 'uri':
                        newNode = this.addNode(NodeTypes.URL, position, true);
                        if (newNode && newNode.data) {
                            newNode.data.url = action.linkUri || '';
                            newNode.data.label = `🗺️ ${i + 1} - ${uriDisplayName(action, dataLoader.cache.productCatalog)}`;
                            const el = document.getElementById(newNode.id);
                            if (el) { el.remove(); this.renderNode(newNode); }
                        }
                        break;

                    case 'message':

                        // 檢查是否匹配 keyword
                        const matchedKeyword = await this.matchKeyword(action.text);

                        if (matchedKeyword) {
                            newNode = this.addNode(NodeTypes.KEYWORD, position, true);
                            if (newNode && newNode.data) {
                                newNode.data.keyword = matchedKeyword.keyword;
                                newNode.data.matchType = matchedKeyword.matchType || 'exact';
                                newNode.data.label = `🔑 ${action.text}`;
                                const el = document.getElementById(newNode.id);
                                if (el) { el.remove(); this.renderNode(newNode); }
                            }
                        } else {
                            newNode = this.addNode(NodeTypes.MESSAGE_TEXT, position, true);
                            if (newNode && newNode.data) {
                                newNode.data.text = action.text || '';
                                newNode.data.label = `🗺️ ${i + 1} - ${action.text?.substring(0, 15) || 'Text'}`;
                                const el = document.getElementById(newNode.id);
                                if (el) { el.remove(); this.renderNode(newNode); }
                            }
                        }
                        break;

                    case 'postback': {
                        const pbKw = await this.matchKeywordPostback(action.data);
                        if (pbKw) { newNode = this._keywordNodeForButton(pbKw, pbKw.keyword, position); break; }
                        newNode = this.addNode(NodeTypes.POSTBACK, position, true);
                        if (newNode) {
                            newNode.data.data = action.data || '';
                            newNode.data.label = `🗺️ ${i + 1} - ${postbackDisplayName(action, dataLoader.cache.productCatalog)}`;
                            const el = document.getElementById(newNode.id);
                            if (el) { el.remove(); this.renderNode(newNode); }
                        }
                        break;
                    }

                    default:
                }

                // 創建連線（展開的是「目前儲存的內容」，既有的不合法型別也要畫出來讓人看到，所以跳過型別檢查）
                if (newNode) {
                    if (newNode.data) newNode.data.expandedFrom = imagemapNode.id; // 重設時用來找回自己展開出來的節點
                    this.createEdge(imagemapNode.id, `action_${i}`, newNode.id, 'input', { force: true });
                }

                currentY += verticalGap;
            }

            imagemapNode.data.isExpanded = true;
            this.saveToLocalStorage();
            toast.success(`✅ 已展開 ${imagemapNode.data.title || 'Imagemap'} 的所有區域`);
        } catch (error) {
            console.error('[展開 Imagemap] 錯誤:', error);
            toast.error('展開失敗: ' + error.message);
        } finally {
            hideLoader();
        }
    }

    /**
     * 選擇 Flex Message
     */
    async selectFlex(nodeId, value) {
        const flexId = value ?? document.getElementById('resource-select-flex')?.value;

        if (!flexId) {
            toast.warning('請先選擇一個 Flex Message');
            return;
        }

        showLoader('載入 Flex Message 資料中...');
        try {
            const details = await dataLoader.loadFlexMessageDetails(flexId);
            if (details) {
                const node = this.nodes.find(n => n.id === nodeId);
                if (node) {
                    node.data.flexId = details.flexId;
                    node.data.title = details.title || '未命名';
                    node.data.altText = details.altText || details.title;
                    node.data.contents = details.contents; // 保存完整的 Flex JSON

                    // ✅ 提取按鈕資料
                    node.data.buttons = this.extractFlexButtons(details.contents);

                    // 重新渲染節點以顯示預覽
                    const nodeElement = document.getElementById(nodeId);
                    if (nodeElement) {
                        nodeElement.remove();
                        this.renderNode(node);
                    }

                    this.showNodeProperties(nodeId);
                    this.saveToLocalStorage();
                    toast.success('✅ Flex Message 已載入');
                }
            }
        } catch (error) {
            console.error('[載入 Flex] 錯誤:', error);
            toast.error('載入失敗');
        } finally {
            hideLoader();
        }
    }

    /**
     * 選擇 Keyword
     */
    async selectKeyword(nodeId, value) {
        const keyword = value ?? document.getElementById('resource-select-keyword')?.value;

        if (!keyword) {
            toast.warning('請先選擇一個關鍵字');
            return;
        }

        showLoader('載入 Keyword 資料中...');
        try {
            // 從 keyword list 中找到這個 keyword
            const keywords = await this.loadKeywordList();
            const keywordData = keywords.find(kw => kw.keyword === keyword);

            if (keywordData) {
                const node = this.nodes.find(n => n.id === nodeId);
                if (node) {
                    node.data.keyword = keywordData.keyword;
                    node.data.matchType = keywordData.matchType || 'exact';
                    node.data.label = `🔑 ${keywordData.keyword}`;
                    node.data.buttonOnly = keywordData.buttonOnly === true;
                    node.data.quickReplyId = keywordData.quickReplyId || '';

                    // ✅ 載入並創建回覆節點
                    if (keywordData.replies && keywordData.replies.length > 0) {

                        const baseX = node.position.x + 400;
                        const startY = node.position.y - 50;
                        const verticalGap = 120;
                        let currentY = startY;

                        for (let i = 0; i < keywordData.replies.length; i++) {
                            const reply = keywordData.replies[i];
                            const position = { x: baseX, y: currentY };
                            let replyNode = null;


                            // 根據回覆類型創建對應節點
                            if (reply.type === 'imagemap') {

                                replyNode = this.addNode(NodeTypes.MESSAGE_IMAGEMAP, position, true);
                                if (replyNode) {
                                    try {
                                        // ✅ 關鍵修正：reply 本身就包含完整資料！
                                        // 不需要再從 dataLoader 載入，直接使用 reply 的資料
                                        if (reply.baseUrl && reply.actions) {

                                            // 直接設置完整資料
                                            replyNode.data.imagemapId = reply.baseUrl;
                                            replyNode.data.title = reply.altText || 'Imagemap';
                                            replyNode.data.altText = reply.altText;
                                            replyNode.data.baseUrl = reply.baseUrl;
                                            replyNode.data.baseSize = reply.baseSize;
                                            replyNode.data.actions = reply.actions;
                                            replyNode.data.imageUrl = reply.baseUrl;
                                            replyNode.data.label = `🗺️ ${reply.altText || 'Imagemap'}`;

                                            // 重新渲染以顯示圖片
                                            const el = document.getElementById(replyNode.id);
                                            if (el) {
                                                el.remove();
                                                this.renderNode(replyNode);
                                            }

                                            // ⚠️ 不要自動展開，讓用戶手動展開避免位置混亂
                                        } else {
                                            console.warn('[載入 Keyword] ❌ reply 缺少 baseUrl 或 actions');
                                            replyNode.data.label = `🗺️ Imagemap (資料不完整)`;
                                        }

                                    } catch (error) {
                                        console.error('[載入 Keyword] 載入 Imagemap 失敗:', error);
                                        replyNode.data.label = `🗺️ Imagemap (載入失敗)`;
                                    }
                                }
                            } else if (reply.type === 'flex') {

                                replyNode = this.addNode(NodeTypes.MESSAGE_FLEX, position, true);
                                if (replyNode) {
                                    try {
                                        // ✅ 載入完整的 Flex Message 資料
                                        if (reply.id) {
                                            const flexMessages = await dataLoader.loadFlexMessages();
                                            const flexMessage = flexMessages.find(fm => fm.id === reply.id);

                                            if (flexMessage && flexMessage.contents) {

                                                // 設置完整資料
                                                replyNode.data.flexId = flexMessage.id;
                                                replyNode.data.title = flexMessage.title || reply.title || 'Flex Message';
                                                replyNode.data.contents = flexMessage.contents;
                                                replyNode.data.altText = flexMessage.altText || flexMessage.title;
                                                replyNode.data.buttons = this.extractFlexButtons(flexMessage.contents); // 右側「Flex 按鈕」清單、展開都靠它
                                                replyNode.data.label = `📱 ${flexMessage.title || 'Flex Message'}`;

                                                // 重新渲染以顯示 Flex 內容
                                                const el = document.getElementById(replyNode.id);
                                                if (el) {
                                                    el.remove();
                                                    this.renderNode(replyNode);
                                                }

                                                // ⚠️ 不要自動展開，讓用戶手動展開避免位置混亂
                                            } else {
                                                console.warn('[載入 Keyword] ❌ 找不到 Flex Message:', reply.id);
                                                replyNode.data.flexId = reply.id;
                                                replyNode.data.title = reply.title || 'Flex Message';
                                                replyNode.data.label = `📱 ${reply.title || 'Flex Message (未載入)'}`;
                                            }
                                        } else {
                                            console.warn('[載入 Keyword] ❌ reply 缺少 id');
                                            replyNode.data.title = reply.title || 'Flex Message';
                                            replyNode.data.label = `📱 ${reply.title || 'Flex Message (無ID)'}`;
                                        }

                                    } catch (error) {
                                        console.error('[載入 Keyword] 載入 Flex 失敗:', error);
                                        replyNode.data.flexId = reply.id;
                                        replyNode.data.title = reply.title || 'Flex Message';
                                        replyNode.data.label = `📱 ${reply.title || 'Flex Message (載入失敗)'}`;
                                    }
                                }
                            } else if (reply.type === 'message' || reply.type === 'text') {

                                // ✅ 檢查是否匹配 keyword
                                const matchedKeyword = await this.matchKeyword(reply.text);

                                if (matchedKeyword) {
                                    // 匹配到 keyword，創建 KEYWORD 節點
                                    replyNode = this.addNode(NodeTypes.KEYWORD, position, true);
                                    if (replyNode) {
                                        replyNode.data.keyword = matchedKeyword.keyword;
                                        replyNode.data.matchType = matchedKeyword.matchType || 'exact';
                                        replyNode.data.label = `🔑 ${reply.text}`;

                                        const el = document.getElementById(replyNode.id);
                                        if (el) { el.remove(); this.renderNode(replyNode); }
                                    }
                                } else {
                                    // 沒有匹配，創建普通 Text 節點
                                    replyNode = this.addNode(NodeTypes.MESSAGE_TEXT, position, true);
                                    if (replyNode) {
                                        replyNode.data.text = reply.text || '';
                                        replyNode.data.label = `💬 ${reply.text?.substring(0, 20) || 'Text'}`;

                                        const el = document.getElementById(replyNode.id);
                                        if (el) { el.remove(); this.renderNode(replyNode); }
                                    }
                                }
                            }

                            // 創建連接
                            if (replyNode) {
                                this.createEdge(nodeId, 'output', replyNode.id, 'input');
                            }

                            currentY += verticalGap;
                        }
                    }

                    // 重新渲染 keyword 節點
                    const nodeElement = document.getElementById(nodeId);
                    if (nodeElement) {
                        nodeElement.remove();
                        this.renderNode(node);
                    }

                    this.showNodeProperties(nodeId);
                    this.saveToLocalStorage();
                    toast.success(`✅ Keyword 已載入，創建 ${keywordData.replies?.length || 0} 個回覆節點`);
                }
            } else {
                toast.error('找不到指定的 Keyword');
            }
        } catch (error) {
            console.error('[載入 Keyword] 錯誤:', error);
            toast.error('載入失敗');
        } finally {
            hideLoader();
        }
    }

    /**
     * 從 Flex JSON 提取按鈕資料
     */
    extractFlexButtons(contents) {
        return extractFlexButtons(contents);
    }

    /**
     * 選擇 Imagemap
     */
    async selectImagemap(nodeId, value) {
        // 嘗試多種方式找到選擇器（value 直接傳入時不需要）
        let selectElement = value !== undefined ? { value } : document.getElementById('resource-select-imagemap');

        // 如果找不到，嘗試在屬性面板中查找
        if (!selectElement) {
            const propertiesPanel = document.getElementById('node-properties');
            if (propertiesPanel) {
                selectElement = propertiesPanel.querySelector('select.form-select');
            }
        }


        if (!selectElement) {
            console.error('[selectImagemap] 找不到選擇器元素');
            toast.error('找不到選擇器');
            return;
        }

        const imagemapId = selectElement.value;

        if (!imagemapId) {
            toast.warning('請先選擇一個 Imagemap');
            return;
        }

        const node = this.nodes.find(n => n.id === nodeId);
        if (!node) {
            toast.error('找不到節點');
            return;
        }

        try {
            showLoader('載入 Imagemap 資料...');

            // 載入所有 Imagemap
            const imagemaps = await dataLoader.loadImagemaps();

            // Debug: 顯示所有 Imagemap 的 baseUrl
            if (imagemaps.length > 0) {
            }

            const imagemap = imagemaps.find(i => i.baseUrl === imagemapId);

            if (!imagemap) {
                console.error('[selectImagemap] 找不到 Imagemap！');
                console.error('[selectImagemap] 尋找的 baseUrl:', imagemapId);
                console.error('[selectImagemap] 可用的 baseUrls:', imagemaps.map(i => i.baseUrl));
                throw new Error('找不到 Imagemap');
            }


            // 更新節點資料（使用 baseUrl 作為 ID）
            node.data.imagemapId = imagemap.baseUrl;  // 使用 baseUrl 作為 ID
            node.data.title = imagemap.altText || imagemap.baseUrl;
            node.data.altText = imagemap.altText;
            node.data.baseUrl = imagemap.baseUrl;    // Imagemap 基礎 URL
            node.data.baseSize = imagemap.baseSize;  // 圖片尺寸
            node.data.actions = imagemap.actions;    // 保存 actions
            node.data.imageUrl = imagemap.baseUrl;   // 使用 baseUrl 作為圖片 URL


            // 重新渲染節點以顯示圖片
            const oldElement = document.getElementById(node.id);
            if (oldElement) {
                oldElement.remove();
            }
            this.renderNode(node);

            // 更新連線
            this.updateConnectedEdges(node.id);

            // 更新屬性面板
            this.showNodeProperties(nodeId);

            // 儲存
            this.saveToLocalStorage();

            toast.success('✅ Imagemap 已載入');
        } catch (err) {
            console.error('❌ [selectImagemap] 載入 Imagemap 失敗:', err);
            console.error('[selectImagemap] 錯誤堆疊:', err.stack);
            toast.error('載入 Imagemap 失敗: ' + err.message);
        } finally {
            hideLoader();
        }
    }

    /**
     * 更新文字內容
     */
    updateNodeText(nodeId, text) {
        const node = this.nodes.find(n => n.id === nodeId);
        if (node) {
            node.data.text = text;

            // 更新節點的視覺顯示
            const nodeElement = document.getElementById(nodeId);
            if (nodeElement) {
                const previewElement = nodeElement.querySelector('.node-preview');
                if (previewElement) {
                    const preview = text.length > 30 ? text.substring(0, 30) + '...' : text;
                    previewElement.textContent = preview || '(空白訊息)';
                }
            }

            this.saveToLocalStorage();
        }
    }

    /**
     * 添加訊息到序列
     */
    addSequenceMessage(nodeId) {
        const node = this.nodes.find(n => n.id === nodeId);
        if (node && node.data.messages) {
            if (node.data.messages.length >= 5) {
                toast.warning('最多只能添加 5 個訊息');
                return;
            }

            // 添加新的文字訊息
            node.data.messages.push({
                type: 'text',
                text: '請輸入訊息內容'
            });

            // 重新渲染屬性面板
            this.selectNode(nodeId);

            //更新節點預覽
            this.updateNodePreview(nodeId);

            this.saveToLocalStorage();
            toast.success('已添加訊息');
        }
    }

    /**
     * 刪除序列中的訊息
     */
    removeSequenceMessage(nodeId, index) {
        const node = this.nodes.find(n => n.id === nodeId);
        if (node && node.data.messages) {
            node.data.messages.splice(index, 1);

            // 重新渲染屬性面板
            this.selectNode(nodeId);

            // 更新節點預覽
            this.updateNodePreview(nodeId);

            this.saveToLocalStorage();
            toast.success('已刪除訊息');
        }
    }

    /**
     * 更新訊息內容
     */
    updateMessageContent(nodeId, index, content) {
        const node = this.nodes.find(n => n.id === nodeId);
        if (node && node.data.messages && node.data.messages[index]) {
            node.data.messages[index].text = content;
            this.saveToLocalStorage();
        }
    }

    /**
     * 更新訊息類型
     */
    updateMessageType(nodeId, index, type) {
        const node = this.nodes.find(n => n.id === nodeId);
        if (node && node.data.messages && node.data.messages[index]) {
            node.data.messages[index].type = type;

            // 重新渲染屬性面板以顯示對應的編輯器
            this.selectNode(nodeId);
            this.saveToLocalStorage();
        }
    }

    /**
     * 更新序列延遲時間
     */
    updateSequenceDelay(nodeId, delay) {
        const node = this.nodes.find(n => n.id === nodeId);
        if (node) {
            node.data.delay = parseInt(delay) || 0;
            this.saveToLocalStorage();
        }
    }

    /**
     * 更新節點預覽
     */
    updateNodePreview(nodeId) {
        const node = this.nodes.find(n => n.id === nodeId);
        if (!node) return;

        const nodeElement = document.getElementById(nodeId);
        if (nodeElement) {
            const previewElement = nodeElement.querySelector('.node-preview');
            if (previewElement) {
                previewElement.textContent = this.getNodeDataPreview(node);
            }
        }
    }

    /**
     * 更新關鍵字
     */
    updateNodeKeyword(nodeId, keyword) {
        const node = this.nodes.find(n => n.id === nodeId);
        if (!node) return;
        const value = String(keyword ?? '').trim();
        node.data.keyword = value;
        // 畫布上的節點標題跟著顯示新的關鍵字（新關鍵字不必先存在，發佈時才建立）
        node.data.label = value ? `🔑 ${value}` : '';
        const el = document.getElementById(nodeId);
        if (el) {
            el.remove();
            this.renderNode(node);
            this.updateConnectedEdges(nodeId);
            this.refreshHighlight();
        }
        this.saveToLocalStorage();
    }

    /**
     * 更新比對方式
     */
    updateNodeMatchType(nodeId, matchType) {
        const node = this.nodes.find(n => n.id === nodeId);
        if (node) {
            node.data.matchType = matchType;
            this.saveToLocalStorage();
        }
    }

    /**
     * 更新延遲時間
     */
    updateNodeDelay(nodeId, seconds) {
        const node = this.nodes.find(n => n.id === nodeId);
        if (node) {
            node.data.seconds = parseInt(seconds);
            this.saveToLocalStorage();
        }
    }

    /**
     * 更新標籤操作
     */
    updateNodeTagOperation(nodeId, operation) {
        const node = this.nodes.find(n => n.id === nodeId);
        if (node) {
            node.data.operation = operation;
            this.saveToLocalStorage();
        }
    }

    /**
     * 更新標籤
     */
    updateNodeTags(nodeId, tagsString) {
        const node = this.nodes.find(n => n.id === nodeId);
        if (node) {
            node.data.tags = tagsString.split(',').map(t => t.trim()).filter(t => t);
            this.saveToLocalStorage();
        }
    }

    /**
     * 縮放畫布
     */
    zoomCanvas(delta) {
        const oldZoom = this.canvasZoom;
        this.canvasZoom = Math.max(0.25, Math.min(3.0, this.canvasZoom + delta));

        if (oldZoom === this.canvasZoom) {
            if (this.canvasZoom >= 3.0) {
                toast.info('已達最大縮放 (300%)');
            } else {
                toast.info('已達最小縮放 (25%)');
            }
            return;
        }

        // 應用縮放
        this.applyCanvasZoom();

        const percentage = Math.round(this.canvasZoom * 100);
        // toast.success(`縮放: ${percentage}%`); // 移除：縮放時不顯示 toast
    }

    /**
     * 在指定點縮放（用於滾輪縮放）
     */
    zoomAtPoint(delta, mouseX, mouseY) {
        const oldZoom = this.canvasZoom;
        this.canvasZoom = Math.max(0.25, Math.min(3.0, this.canvasZoom + delta));

        if (oldZoom === this.canvasZoom) return;

        // 計算縮放前的滾動位置
        const oldScrollX = this.container.scrollLeft;
        const oldScrollY = this.container.scrollTop;

        // 應用縮放
        this.applyCanvasZoom();

        // 調整滾動位置，使滑鼠位置保持不變
        const zoomRatio = this.canvasZoom / oldZoom;
        const newScrollX = (oldScrollX + mouseX) * zoomRatio - mouseX;
        const newScrollY = (oldScrollY + mouseY) * zoomRatio - mouseY;

        this.container.scrollLeft = newScrollX;
        this.container.scrollTop = newScrollY;

        const percentage = Math.round(this.canvasZoom * 100);
        // toast.success(`縮放: ${percentage}%`); // 移除：滾輪縮放時不顯示 toast
    }


    /**
     * 設定固定縮放級別（以滑鼠位置為中心）
     */
    setZoom(zoom, mouseX = null, mouseY = null) {
        const oldZoom = this.canvasZoom;
        this.canvasZoom = zoom;

        // 如果有滑鼠位置，以滑鼠為中心縮放
        if (mouseX !== null && mouseY !== null) {
            const containerRect = this.container.getBoundingClientRect();
            const relativeX = mouseX - containerRect.left;
            const relativeY = mouseY - containerRect.top;

            // 計算縮放前的滾動位置
            const oldScrollX = this.container.scrollLeft;
            const oldScrollY = this.container.scrollTop;

            // 應用縮放
            this.applyCanvasZoom();

            // 調整滾動位置，使滑鼠位置保持不變
            const zoomRatio = this.canvasZoom / oldZoom;
            const newScrollX = (oldScrollX + relativeX) * zoomRatio - relativeX;
            const newScrollY = (oldScrollY + relativeY) * zoomRatio - relativeY;

            this.container.scrollLeft = newScrollX;
            this.container.scrollTop = newScrollY;
        } else {
            // 沒有滑鼠位置，直接縮放
            this.applyCanvasZoom();
        }

        const percentage = Math.round(zoom * 100);
        toast.success(`縮放: ${percentage}%`);
    }

    /**
     * 重置縮放
     */
    resetZoom() {
        this.canvasZoom = 1.0;
        this.applyCanvasZoom();
        toast.success('縮放已重置 (100%)');
    }

    /**
     * Richmenu 節點的某顆按鈕在選單的哪一排（top／side／bottom）與排序值。找不到按鈕資料回 null。
     */
    menuButtonInfo(node, handle) {
        if (node.type !== NodeTypes.RICHMENU || !/^(button|btn)_\d+$/.test(String(handle || ''))) return null;
        const idx = Number(String(handle).replace(/^(button|btn)_/, ''));
        const b = node.data?.buttons?.[idx]?.bounds;
        if (!b) return null;
        const group = menuGroupOf(b, node.data.size);
        return { menuGroup: group, menuOrder: group === 'side' ? (b.y || 0) * 10000 + (b.x || 0) : (b.x || 0) };
    }

    /**
     * Flex 節點的某顆按鈕：在第幾張 bubble、那張 bubble 左緣離節點左緣多少、寬多少（畫布座標）。
     * 不是 Flex、或找不到畫面上的按鈕就回 null。
     */
    flexBubbleInfo(node, element, handle) {
        if (node.type !== NodeTypes.MESSAGE_FLEX || !/^button_\d+$/.test(String(handle || ''))) return null;
        const idx = Number(String(handle).slice(7));
        const btn = node.data?.buttons?.[idx];
        if (!btn || !Number.isInteger(btn.bubble)) return null;
        const dot = element.querySelector(`[data-output="${handle}"]`);
        const item = dot && dot.closest('.lyItem');
        const zoom = this.canvasZoom || 1;
        const colX = item ? (item.getBoundingClientRect().left - element.getBoundingClientRect().left) / zoom : 0;
        const colW = item ? item.getBoundingClientRect().width / zoom : 260;
        return { srcBubble: btn.bubble, colX: Math.max(0, Math.round(colX)), colW: Math.round(colW) };
    }

    /**
     * 整理版面：一層一欄由左到右，節點對齊自己的連出點，同欄照連出點高度排，連線大多不交叉（helper/flow_layout.js）。
     * 會改所有節點的位置，所以先記一筆歷史，Ctrl+Z 可以還原。
     */
    autoLayout() {
        if (this.nodes.length < 2) {
            toast.warning('節點太少，不用整理');
            return;
        }
        const zoom = this.canvasZoom || 1;
        const sizes = {};
        for (const n of this.nodes) {
            const el = document.getElementById(n.id);
            if (!el) continue;
            const r = el.getBoundingClientRect();
            sizes[n.id] = { w: r.width / zoom, h: r.height / zoom };
        }
        const edges = this.edges.map(e => {
            const src = this.nodes.find(n => n.id === e.source);
            const el = document.getElementById(e.source);
            const dot = src && el ? this.outputDotPoint(src, el, e.sourceHandle) : null;
            const fx = src && el ? (this.flexBubbleInfo(src, el, e.sourceHandle) || this.menuButtonInfo(src, e.sourceHandle)) : null;
            return { source: e.source, target: e.target, srcOffsetY: dot ? dot.y - (src.position?.y ?? 0) : undefined, srcOffsetX: dot ? dot.x - (src.position?.x ?? 0) : undefined, ...(fx || {}) };
        });
        // 排好的整批放在整張畫布的正中央（畫布 5000×5000，中心 2500），上下左右都有空間可以移動
        const half = (parseFloat(this.canvasContent.style.width) || 5000) / 2;
        const pos = centerOn(layoutFlow(this.nodes.map(n => ({ id: n.id, type: n.type })), edges, sizes), sizes, half, half);

        this.pushHistory();
        for (const n of this.nodes) {
            const p = pos[n.id];
            if (!p) continue;
            n.position = { x: p.x, y: p.y };
            const el = document.getElementById(n.id);
            if (el) { el.style.left = `${p.x}px`; el.style.top = `${p.y}px`; }
        }
        this.nodes.forEach(n => this.updateConnectedEdges(n.id));
        this.updateMinimap();
        this.saveToLocalStorage();
        this.fitScreen();
        toast.success('已整理版面。不滿意按 Ctrl+Z；要移動一批節點：按住 Alt（Mac 是 Option）在空白處拖曳框選，再拖其中一個');
    }

    /** 適應螢幕（顯示所有節點） */
    fitScreen() {
        if (this.nodes.length === 0) {
            toast.warning('沒有節點可顯示');
            return;
        }

        // 計算所有節點的邊界
        let minX = Infinity, minY = Infinity;
        let maxX = -Infinity, maxY = -Infinity;

        this.nodes.forEach(node => {
            const x = node.position.x;
            const y = node.position.y;
            const width = 250; // 節點平均寬度
            const height = 200; // 節點平均高度

            minX = Math.min(minX, x);
            minY = Math.min(minY, y);
            maxX = Math.max(maxX, x + width);
            maxY = Math.max(maxY, y + height);
        });

        // 計算需要的縮放比例
        const contentWidth = maxX - minX + 100; // 添加邊距
        const contentHeight = maxY - minY + 100;
        const containerWidth = this.container.clientWidth;
        const containerHeight = this.container.clientHeight;

        const scaleX = containerWidth / contentWidth;
        const scaleY = containerHeight / contentHeight;
        const targetZoom = Math.min(scaleX, scaleY, 1.0); // 最大不超過 100%

        this.canvasZoom = Math.max(0.25, targetZoom);
        this.applyCanvasZoom();

        // 置中顯示
        const centerX = (minX + maxX) / 2;
        const centerY = (minY + maxY) / 2;

        this.container.scrollLeft = centerX * this.canvasZoom - containerWidth / 2;
        this.container.scrollTop = centerY * this.canvasZoom - containerHeight / 2;

        const percentage = Math.round(this.canvasZoom * 100);
        toast.success(`已適應螢幕 (${percentage}%)`);
    }

    /**
     * 聚焦到指定節點（居中並放大）
     */
    focusOnNode(nodeId) {
        const node = this.nodes.find(n => n.id === nodeId);
        if (!node) return;

        // 設置縮放為 1.5x
        this.canvasZoom = 1.5;
        this.applyCanvasZoom();

        // 獲取容器尺寸
        const containerW = this.container.clientWidth;
        const containerH = this.container.clientHeight;

        // 直接調整容器的滾動位置 (考慮縮放後的座標)
        this.container.scrollLeft = node.position.x * this.canvasZoom - containerW / 2 + (100 * this.canvasZoom);
        this.container.scrollTop = node.position.y * this.canvasZoom - containerH / 2 + (50 * this.canvasZoom);

        // 選中該節點
        this.selectNode(nodeId);
        this.showNodeProperties(nodeId);
    }

    /**
     * 應用畫布縮放
     */
    applyCanvasZoom() {
        if (!this.canvasContent) return;

        this.canvasContent.style.transform = `scale(${this.canvasZoom})`;
        this.canvasContent.style.transformOrigin = 'top left';

        // 調整內容容器大小以配合縮放
        const baseSize = 5000;
        this.canvasContent.style.width = `${baseSize}px`;
        this.canvasContent.style.height = `${baseSize}px`;
    }

    /**
     * 刪除節點（包含級聯刪除展開的子節點）
     */
    deleteNode(nodeId) {
        // 收集所有要刪除的節點（包含子節點）
        const nodesToDelete = collectOwnedDescendants(this.nodes, this.edges, nodeId);
        nodesToDelete.push(nodeId);  // 加入自己

        const message = nodesToDelete.length > 1
            ? `⚠️ 確定要刪除此節點嗎？\n\n將同時刪除 ${nodesToDelete.length} 個節點（只屬於它的下游節點）及相關連線。`
            : '⚠️ 確定要刪除此節點嗎？\n\n相關連線也會一併刪除。';

        // 使用 Modal 確認
        this.showConfirm(
            '刪除節點',
            message.replace(/\n/g, '<br>'),
            () => this._executeDeleteNode(nodesToDelete)
        );
    }

    /**
     * 執行刪除節點（內部方法）
     */
    _executeDeleteNode(nodesToDelete) {
        this.pushHistory();

        // ✅ 先刪除相關的邊的 DOM 元素（SVG path 和控制點）
        const edgesToRemove = this.edges.filter(edge =>
            nodesToDelete.includes(edge.source) || nodesToDelete.includes(edge.target)
        );


        edgesToRemove.forEach(edge => {
            // 移除 SVG path（使用 edge.id）
            const pathElement = document.getElementById(edge.id);
            if (pathElement) {
                pathElement.remove();
            }

            // 移除控制點（使用 data-edge-id 屬性）
            const controlPoint = document.querySelector(`[data-edge-id="${edge.id}"]`);
            if (controlPoint) {
                controlPoint.remove();
            }
        });

        // 刪除所有節點和相關的邊
        this.nodes = this.nodes.filter(n => !nodesToDelete.includes(n.id));
        this.edges = this.edges.filter(e =>
            !nodesToDelete.includes(e.source) && !nodesToDelete.includes(e.target)
        );

        // 從 DOM 移除所有節點元素
        nodesToDelete.forEach(id => {
            const element = document.getElementById(id);
            if (element) element.remove();
        });

        this.selectedNode = null;
        document.getElementById('sidebar').classList.remove('show');
        this.updateMinimap();
        this.saveToLocalStorage();

        const message = nodesToDelete.length > 1
            ? `已刪除 ${nodesToDelete.length} 個節點（包含展開的子節點）`
            : '節點已刪除';
        toast.success(message);
    }

    /**
     * 調試：輸出流程結構
     */
    debugFlowStructure() {

        // 準備 HTML 輸出
        let htmlOutput = '<div style="font-family: monospace; font-size: 12px; line-height: 1.6;">';
        htmlOutput += '<h3 style="margin-top: 0;">📊 流程結構調試信息</h3>';

        // 1. 節點信息
        htmlOutput += `<h4>📦 節點列表 (共 ${this.nodes.length} 個):</h4>`;
        htmlOutput += '<div style="margin-left: 20px;">';

        this.nodes.forEach((node, index) => {
            const label = node.data.label || node.config.label;

            htmlOutput += `<div style="margin-bottom: 15px; padding: 10px; background: #f8f9fa; border-left: 3px solid ${node.config.color};">`;
            htmlOutput += `<strong>${index + 1}. ${label}</strong><br>`;
            htmlOutput += `ID: <code>${node.id}</code><br>`;
            htmlOutput += `類型: ${node.type}<br>`;
            htmlOutput += `位置: (${node.position.x}, ${node.position.y})<br>`;

            // 顯示節點數據摘要
            if (node.type === NodeTypes.URL) {
                const url = node.data.url || '(空)';
                htmlOutput += `URL: <a href="${url}" target="_blank">${url}</a><br>`;
            } else if (node.type === NodeTypes.MESSAGE_TEXT) {
                const text = (node.data.text || '(空)').substring(0, 50);
                htmlOutput += `文字: ${text}...<br>`;
            } else if (node.type === NodeTypes.POSTBACK) {
                const data = node.data.data || '(空)';
                htmlOutput += `Data: ${data}<br>`;
            } else if (node.type === NodeTypes.RICHMENU) {
                const name = node.data.name || '(未命名)';
                htmlOutput += `<span style="color: #0066cc; font-weight: bold;">名稱: ${name}</span><br>`;
                htmlOutput += `Richmenu ID: ${node.data.richmenuId}<br>`;
                htmlOutput += `按鈕數: ${node.data.buttons?.length || 0}<br>`;
            }
            htmlOutput += '</div>';
        });
        htmlOutput += '</div>';

        // 2. 連接信息
        htmlOutput += `<h4>🔗 連接列表 (共 ${this.edges.length} 條):</h4>`;
        htmlOutput += '<div style="margin-left: 20px;">';

        this.edges.forEach((edge, index) => {
            const sourceNode = this.nodes.find(n => n.id === edge.source);
            const targetNode = this.nodes.find(n => n.id === edge.target);

            const sourceLabel = sourceNode?.data.label || sourceNode?.config.label || edge.source;
            const targetLabel = targetNode?.data.label || targetNode?.config.label || edge.target;


            htmlOutput += `<div style="margin-bottom: 10px; padding: 8px; background: #e7f3ff; border-radius: 4px;">`;
            htmlOutput += `<strong>${index + 1}.</strong> ${sourceLabel} → ${targetLabel}<br>`;
            htmlOutput += `<small>起點: ${edge.source}</small><br>`;
            htmlOutput += `<small>終點: ${edge.target}</small><br>`;

            if (edge.sourceHandle) {
                htmlOutput += `<small>Handle: ${edge.sourceHandle}</small><br>`;
            }

            // 計算路徑坐標
            if (sourceNode && targetNode) {
                const sourceEl = document.getElementById(edge.source);
                const targetEl = document.getElementById(edge.target);
                if (sourceEl && targetEl) {
                    const startX = sourceNode.position.x + sourceEl.offsetWidth;
                    const startY = sourceNode.position.y + sourceEl.offsetHeight / 2;
                    const endX = targetNode.position.x;
                    const endY = targetNode.position.y + targetEl.offsetHeight / 2;
                    htmlOutput += `<small style="color: #666;">路徑: (${startX.toFixed(1)}, ${startY.toFixed(1)}) → (${endX.toFixed(1)}, ${endY.toFixed(1)})</small>`;
                }
            }
            htmlOutput += '</div>';
        });
        htmlOutput += '</div>';

        // 3. 連接關係圖
        htmlOutput += '<h4>🌳 連接關係樹:</h4>';
        htmlOutput += '<div style="margin-left: 20px;">';

        const nodeConnections = new Map();

        // 建立連接關係
        this.nodes.forEach(node => {
            nodeConnections.set(node.id, {
                node: node,
                outgoing: [],
                incoming: []
            });
        });

        this.edges.forEach(edge => {
            const sourceConn = nodeConnections.get(edge.source);
            const targetConn = nodeConnections.get(edge.target);
            if (sourceConn) sourceConn.outgoing.push(edge);
            if (targetConn) targetConn.incoming.push(edge);
        });

        // 輸出關係樹
        nodeConnections.forEach((conn, nodeId) => {
            if (conn.outgoing.length > 0) {
                const nodeLabel = conn.node.data.label || conn.node.config.label;
                htmlOutput += `<div style="margin-bottom: 10px;"><strong>${nodeLabel}:</strong><br>`;

                conn.outgoing.forEach(edge => {
                    const target = this.nodes.find(n => n.id === edge.target);
                    const targetLabel = target?.data.label || target?.config.label || edge.target;
                    htmlOutput += `<div style="margin-left: 20px;">└─→ ${targetLabel}</div>`;
                });
                htmlOutput += '</div>';
            }
        });
        htmlOutput += '</div>';

        htmlOutput += '</div>';

        // 顯示在畫面上的 Modal
        const modal = document.createElement('div');
        modal.style.cssText = `
            position: fixed;
            top: 50%;
            left: 50%;
            transform: translate(-50%, -50%);
            background: white;
            padding: 20px;
            border-radius: 8px;
            box-shadow: 0 4px 20px rgba(0,0,0,0.3);
            max-width: 80%;
            max-height: 80%;
            overflow: auto;
            z-index: 10000;
        `;
        setInnerHTML(modal, htmlOutput);

        // 添加關閉按鈕
        const closeBtn = document.createElement('button');
        closeBtn.textContent = '關閉';
        closeBtn.style.cssText = `
            position: sticky;
            top: 0;
            float: right;
            margin-bottom: 10px;
            padding: 8px 16px;
            background: #e74c3c;
            color: white;
            border: none;
            border-radius: 4px;
            cursor: pointer;
        `;
        closeBtn.onclick = () => {
            document.body.removeChild(overlay);
        };
        modal.insertBefore(closeBtn, modal.firstChild);

        // 添加遮罩
        const overlay = document.createElement('div');
        overlay.style.cssText = `
            position: fixed;
            top: 0;
            left: 0;
            width: 100%;
            height: 100%;
            background: rgba(0,0,0,0.5);
            z-index: 9999;
        `;
        overlay.onclick = () => {
            document.body.removeChild(overlay);
        };
        overlay.appendChild(modal);
        document.body.appendChild(overlay);

        toast.success('調試信息已顯示（同時已輸出到 Console）');

        return {
            nodes: this.nodes.length,
            edges: this.edges.length,
            summary: `${this.nodes.length} 個節點, ${this.edges.length} 條連接`
        };
    }

    /**
     * saveFlow
     * 儲存流程
     * 
     * Why (為什麼要這樣寫):
     * - 如果使用者按了多次 Ctrl+S 或多次點擊儲存，會在這瞬間發出好幾個儲存請求。防護鎖 `isSaving` 可確保畫面上只存一次。
     * 
     * Pre-conditions:
     * - `this.nodes` 和 `this.edges` 必須存在。
     * - 不允許並發執行。
     * 
     * Post-conditions:
     * - 從 API 獲取最新的 `flowId`。
     * - 將狀態保存在 LocalStorage 中。
     */
    async saveFlow() {
        if (this.isSaving) return false;
        this.isSaving = true;
        const flowData = {
            id: this.flowId,
            name: this.flowName,
            nodes: this.nodes,
            edges: this.edges,
            createdAt: this.flowId ? undefined : new Date().toISOString(),
            updatedAt: new Date().toISOString()
        };

        try {
            const result = await api.post('/flow/save', flowData);
            this.flowId = result.flowId;

            this.saveToLocalStorage();
            this.isDirty = false;
            toast.success('✅ 流程已儲存');
            return true;
        } catch (err) {
            console.error('儲存失敗:', err);
            toast.error('❌ 儲存失敗: ' + err.message);
            return false;
        } finally {
            this.isSaving = false;
        }
    }

    /**
     * 全部發佈到 LINE：關鍵字 → Imagemap → Rich Menu → 存 Flow，一個按鈕照順序做完（helper/publish_all.js）。
     * 先列清單給人確認；有擋的不能按。執行時失敗就停，列出哪些做了、哪些沒做。
     */
    async publishAll() {
        showLoader('檢查要發佈的內容…');
        let plan;
        let aliases = [];
        const drift = [];
        let savedImagemaps = [];
        try {
            aliases = await this.loadAliases();
            const published = await dataLoader.reloadData('keyword');
            plan = planPublishAll({ nodes: this.nodes, edges: this.edges, aliases, publishedKeywords: Array.isArray(published) ? published : [] });
            // 在別處改過的選單／Imagemap：寫回會蓋掉那邊的修改，先擋
            for (const m of plan.menus) {
                const node = this.nodes.find(n => n.id === m.nodeId);
                const live = await this.resolveLiveRichmenu(node);
                if (!live) { drift.push(`選單「${m.name}」在 LINE 上找不到，請先按「重設回目前設定」或重新選擇`); continue; }
                if (live.via !== 'id' || richMenuButtonsDiffer(node.data.buttons, live.menu.areas).changed) {
                    drift.push(`選單「${m.name}」在別處改過，請先點它按「重設回目前設定」再改接`);
                }
            }
            if (plan.imagemaps.length) savedImagemaps = await this.fetchSavedImagemaps();
            for (const im of plan.imagemaps) {
                const node = this.nodes.find(n => n.id === im.nodeId);
                const current = savedImagemaps.find(i => i && i.baseUrl === node.data.baseUrl);
                if (!current) drift.push(`Imagemap「${im.name}」找不到（可能已被刪除）`);
                else if (imagemapAreasDiffer(node.data.actions, current.actions || []).changed) drift.push(`Imagemap「${im.name}」在編輯器改過，請先點它按「重設回目前設定」再改接`);
            }
        } catch (err) {
            console.error('[publishAll] 檢查失敗:', err);
            toast.error('讀取 LINE 上目前的設定失敗，請稍後再試');
            return;
        } finally {
            hideLoader();
        }

        const blockers = [...plan.blockers, ...drift];
        const { bsModal, body, footer } = this._createDomModal('全部發佈到 LINE', 'bi-cloud-upload text-warning');
        const line = (cls, text, parent = body) => { const el = document.createElement('div'); el.className = cls; el.textContent = text; parent.appendChild(el); return el; };

        if (blockers.length) {
            const box = line('alert alert-danger small', '先處理這些，才能發佈：');
            blockers.forEach(b => line('mt-1', `• ${b}`, box));
        }
        if (plan.skipped.length) {
            const box = line('alert alert-warning small', '這些關鍵字節點不會發佈：');
            plan.skipped.forEach(s => line('mt-1', `• ${s.keyword}：${s.reason}`, box));
        }

        // 照執行順序列出每一步
        const steps = [];
        for (const r of plan.rules) {
            steps.push({ label: `關鍵字「${r.keyword}」${r.buttonOnly ? '（只限按鈕）' : ''}：${r.replies.length} 則回覆${r.quickReplyId ? '＋Quick Reply' : ''}`, run: async () => {
                const res = await api.post('/keyword/save', r);
                return !!(res && res.success);
            } });
        }
        for (const im of plan.imagemaps) {
            steps.push({ label: `Imagemap「${im.name}」：改 ${im.plan.changes.length} 個區域`, run: async () => {
                const node = this.nodes.find(n => n.id === im.nodeId);
                const saved = await this.fetchSavedImagemaps();
                return this._submitImagemapWriteBack(node, im.plan, saved);
            } });
        }
        for (const m of plan.menus) {
            steps.push({ label: `Rich Menu「${m.name}」：改 ${m.plan.changes.length} 格（LINE 會換一個新的選單 ID）`, run: async () => {
                const node = this.nodes.find(n => n.id === m.nodeId);
                return this._submitRichmenuWriteBack(node, m.plan, aliases);
            } });
        }
        steps.push({ label: '存 Flow', run: () => this.saveFlow() });

        if (plan.empty) line('alert alert-info small', '畫布上沒有要發佈到 LINE 的東西，只會存 Flow。');
        line('mb-1', '會照這個順序做：');
        const ol = document.createElement('ol');
        ol.className = 'small';
        for (const step of steps) {
            const li = document.createElement('li');
            const status = document.createElement('span');
            status.className = 'me-1';
            const text = document.createElement('span');
            text.textContent = step.label;
            li.append(status, text);
            ol.appendChild(li);
            step.el = li;
            step.status = status;
        }
        body.appendChild(ol);
        line('small text-muted', '中途失敗會停在那一步；已經做好的不會被弄壞，修好後再按一次就好。');

        const cancel = document.createElement('button');
        cancel.type = 'button';
        cancel.className = 'btn btn-secondary';
        cancel.setAttribute('data-bs-dismiss', 'modal');
        cancel.textContent = '關閉';
        footer.appendChild(cancel);
        if (!blockers.length) {
            const go = document.createElement('button');
            go.type = 'button';
            go.className = 'btn btn-warning';
            go.textContent = `開始發佈（${steps.length} 步）`;
            go.onclick = async () => {
                go.disabled = true;
                cancel.disabled = true;
                go.textContent = '發佈中…';
                const result = await this._runPublishSteps(steps);
                cancel.disabled = false;
                go.remove();
                line(result.failed ? 'alert alert-danger small mt-2' : 'alert alert-success small mt-2',
                    result.failed ? `做了 ${result.done} 步，第 ${result.done + 1} 步失敗，後面的沒做。修好後再按一次「全部發佈到 LINE」。` : `全部完成（${result.done} 步）。`);
                try { await dataLoader.reloadData('keyword'); } catch { /* 下次再載 */ }
            };
            footer.appendChild(go);
        }
        bsModal.show();
    }

    /** 照順序執行；失敗就停，後面的標成沒做 */
    async _runPublishSteps(steps) {
        const mark = (step, icon, note = '') => { step.status.textContent = icon; if (note) step.status.title = note; };
        let failed = false;
        let done = 0;
        for (const step of steps) {
            if (failed) { mark(step, '⏸', '沒做（前面失敗）'); continue; }
            mark(step, '⏳');
            let ok = false;
            try { ok = await step.run(); } catch (err) { console.error('[publishAll] 失敗:', step.label, err); ok = false; }
            if (!ok) {
                failed = true;
                mark(step, '❌', '失敗');
                continue;
            }
            mark(step, '✅');
            done++;
        }
        return { done, failed };
    }

    /**
     * loadFlow
     * 載入流程
     * 
     * Why (為什麼要這樣寫):
     * - 避免網路卡頓時使用者多次點選載入不同流程，導致最後呈現出的畫面與預期狀態不同步。
     * 
     * Pre-conditions:
     * - 不可傳入空 `flowId`。
     * - 確保不在載入中。
     * 
     * Post-conditions:
     * - 從 API 獲取完整節點與連線設定並取代本地變數 (`this.nodes`, `this.edges`)。
     * - 觸發 `renderAll()` 更新 DOM 視圖。
     */
    async loadFlow(flowId) {
        if (!flowId) return;
        if (this.isLoading) return;
        this.isLoading = true;
        try {
            const data = await api.get(`/flow/get/${flowId}`);

            if (!data.flow) {
                throw new Error('流程資料不存在');
            }
            const flowData = data.flow;
            this.flowId = flowData.id;
            this.flowName = flowData.name;
            this.nodes = flowData.nodes;
            this.edges = flowData.edges;

            this.renderAll();
            toast.success('✅ 流程已載入');
        } catch (err) {
            console.error('載入失敗:', err);
            toast.error('❌ 載入失敗: ' + err.message);
        } finally {
            this.isLoading = false;
        }
    }

    /**
     * reloadFlow
     * 重新載入流程（刷新最新資料）
     * 
     * Why (為什麼要這樣寫):
     * - 在切換專案，或某些按鈕強制要求重新讀取關聯圖表（如 Richmenu 圖片）時使用。加入鎖定防止瘋狂重整。
     * 
     * Pre-conditions:
     * - 先確認是否已經載入中 (isLoading)
     * 
     * Post-conditions:
     * - 所有資料會被重置為遠端最新進度或 localStorage 的備份。
     */
    async reloadFlow() {
        if (this.isLoading) return;
        this.isLoading = true;
        try {
            showLoader('正在重新載入流程資料...');

            // 如果有 flowId，從後端載入
            if (this.flowId) {
                // ✅ 重新載入所有 Richmenu 節點的圖片資料
                await this.refreshAllRichmenuData();

                toast.success('✅ 流程已從後端重新載入');
            }
            // 如果沒有 flowId，從 localStorage 重新載入
            else {
                const data = localStorage.getItem('flow_designer_draft');
                if (data) {
                    const parsed = JSON.parse(data);
                    this.nodes = parsed.nodes || [];
                    this.edges = parsed.edges || [];
                    this.flowId = parsed.flowId;
                    this.flowName = parsed.flowName || '未命名流程';
                    this.renderAll();

                    // ✅ 重新載入所有 Richmenu 節點的圖片資料
                    await this.refreshAllRichmenuData();

                    toast.success('✅ 流程已從本地重新載入');
                } else {
                    toast.warning('⚠️ 沒有可載入的流程資料');
                }
            }
        } catch (err) {
            console.error('重新載入失敗:', err);
            toast.error('❌ 重新載入失敗: ' + err.message);
        } finally {
            this.isLoading = false;
            hideLoader();
        }
    }

    /**
     * 重新載入所有 Richmenu 節點的資料（圖片等）
     */
    async refreshAllRichmenuData() {
        const richmenuNodes = this.nodes.filter(n => n.type === NodeTypes.RICHMENU && n.data.richmenuId);

        if (richmenuNodes.length === 0) {
            return;
        }


        for (const node of richmenuNodes) {
            try {
                const details = await dataLoader.loadRichmenuDetails(node.data.richmenuId);
                if (details) {
                    // 更新節點資料
                    node.data.name = details.name;
                    node.data.imageUrl = details.imageUrl;
                    node.data.buttons = details.buttons || [];

                    // 重新渲染節點
                    const nodeElement = document.getElementById(node.id);
                    if (nodeElement) {
                        nodeElement.remove();
                        this.renderNode(node);
                    }

                }
            } catch (error) {
                console.error(`[刷新 Richmenu] ❌ ${node.id} 刷新失敗:`, error);
            }
        }

    }

    /**
     * 重新渲染所有節點
     */
    /**
     * 舊流程裡由原始 postback data／網址產生的名稱（例如「1 - px:ip:plans」「4 - URI」）換成中文名稱。
     * 只改「名稱就是 data 本身」的節點，使用者自己改過的名稱不動。
     */
    relabelPostbackNodes() {
        const catalog = dataLoader.cache.productCatalog;
        for (const n of this.nodes) {
            if (n.type !== NodeTypes.POSTBACK || !n.data || typeof n.data.data !== 'string' || !n.data.data) continue;
            const label = typeof n.data.label === 'string' ? n.data.label : '';
            const m = /^(.*?\d+ - )(.*)$/.exec(label);
            if (!m || m[2] !== n.data.data) continue;
            const name = postbackDisplayName({ type: 'postback', data: n.data.data }, catalog);
            if (name && name !== n.data.data) n.data.label = `${m[1]}${name}`;
        }
        // URI 節點：名稱是「URL」「URI」或網址本身（含被截斷的）時，換成目錄名稱／LIFF／網域
        for (const n of this.nodes) {
            if (n.type !== NodeTypes.URL || !n.data || typeof n.data.url !== 'string' || !n.data.url) continue;
            const m = /^(.*?\d+ - )(.*)$/.exec(typeof n.data.label === 'string' ? n.data.label : '');
            if (!m) continue;
            const rest = m[2].trim();
            const placeholder = /^(url|uri)$/i.test(rest) || (/^https?:\/\//i.test(rest) && n.data.url.startsWith(rest));
            if (!placeholder) continue;
            const name = uriDisplayName({ type: 'uri', uri: n.data.url }, catalog);
            if (name && name !== rest) n.data.label = `${m[1]}${name}`;
        }
    }

    renderAll() {
        this.relabelPostbackNodes();
        // 清空畫布內容
        if (this.canvasContent) {
            this.canvasContent.remove();
        }

        // 重新創建 SVG 圖層和內容容器
        this.createSvgLayer();

        // 渲染所有節點
        this.nodes.forEach(node => this.renderNode(node));

        // 渲染所有連線
        this.edges.forEach(edge => this.renderEdge(edge));

        this.updateMinimap();
    }

    /**
     * 儲存到 LocalStorage
     */
    saveToLocalStorage() {
        const data = {
            nodes: this.nodes,
            edges: this.edges,
            flowId: this.flowId,
            flowName: this.flowName
        };
        localStorage.setItem('flow_designer_draft', JSON.stringify(data));
        this.isDirty = true;
        this.scheduleAutoSave();
    }

    scheduleAutoSave() {
        if (this._autoSaveTimer) clearTimeout(this._autoSaveTimer);
        this._autoSaveTimer = setTimeout(() => {
            if (this.flowId) {
                this.saveFlow();
            }
        }, 30000); // 30 秒無操作後自動儲存
    }

    exportFlow() {
        const data = JSON.stringify({
            name: this.flowName,
            nodes: this.nodes,
            edges: this.edges,
            exportedAt: new Date().toISOString()
        }, null, 2);
        
        const blob = new Blob([data], { type: 'application/json' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `${this.flowName || 'flow'}_${Date.now()}.json`;
        a.click();
        URL.revokeObjectURL(url);
    }

    importFlow() {
        const input = document.createElement('input');
        input.type = 'file';
        input.accept = '.json';
        input.onchange = async (e) => {
            const file = e.target.files[0];
            if (!file) return;
            const text = await file.text();
            const data = JSON.parse(text);
            this.flowName = data.name;
            this.nodes = data.nodes || [];
            this.edges = data.edges || [];
            this.flowId = null; // 匯入為新流程
            this.renderAll();
            toast.success('流程已匯入');
        };
        input.click();
    }

    /**
     * 從 LocalStorage 載入
     */
    loadFromLocalStorage() {
        const data = localStorage.getItem('flow_designer_draft');
        if (data) {
            try {
                const parsed = JSON.parse(data);
                this.nodes = parsed.nodes || [];
                this.edges = parsed.edges || [];
                this.flowId = parsed.flowId;
                this.flowName = parsed.flowName;
                this.renderAll();
                // 草稿裡的 Richmenu 圖片是上一頁的 blob: 網址，重新整理後已失效 → 重新抓
                if (this.nodes.some(n => n.type === NodeTypes.RICHMENU && n.data && n.data.richmenuId)) {
                    this.refreshAllRichmenuData().catch(err => console.warn('重新載入 Richmenu 圖片失敗:', err));
                }
            } catch (err) {
                console.error('載入草稿失敗:', err);
            }
        }
    }

    /**
     * 清空流程
     */
    clearFlow() {
        if (this.nodes.length > 0) {
            // 使用 Modal 確認對話框
            this.showConfirm(
                '清空畫布',
                '⚠️ 確定要清空畫布嗎？所有節點和連線都會被刪除，且無法復原。',
                () => this._executeClearFlow()
            );
        } else {
            // 畫布已經是空的，直接清空
            this._executeClearFlow();
        }
    }

    /**
     * 顯示確認對話框（使用 Bootstrap Modal）
     * @param {string} title - 標題
     * @param {string} message - 訊息
     * @param {Function} onConfirm - 確認後執行的回調函數
     */
    showConfirm(title, message, onConfirm) {
        const modal = document.getElementById('confirmModal');
        const modalTitle = document.getElementById('confirmModalTitle');
        const modalBody = document.getElementById('confirmModalBody');
        const confirmBtn = document.getElementById('confirmModalConfirm');

        if (!modal || !modalTitle || !modalBody || !confirmBtn) {
            console.error('[showConfirm] Modal 元素未找到');
            // 降級到原生 confirm
            if (window.confirm(message)) {
                onConfirm();
            }
            return;
        }

        // 設置內容
        modalTitle.textContent = title;
        setInnerHTML(modalBody, `<p class="mb-0">${message}</p>`);

        // 同一個元素只用一個 Modal 實例（每次 new 會留下舊實例，灰幕關不乾淨）
        const bsModal = bootstrap.Modal.getOrCreateInstance(modal);
        modal.addEventListener('hidden.bs.modal', clearStaleBackdrop, { once: true });

        // 移除舊的事件監聽器（如果有）
        const newConfirmBtn = confirmBtn.cloneNode(true);
        confirmBtn.parentNode.replaceChild(newConfirmBtn, confirmBtn);

        // 綁定確認按鈕事件
        newConfirmBtn.addEventListener('click', () => {
            bsModal.hide();
            onConfirm();
        }, { once: true });

        // 顯示 Modal
        bsModal.show();
    }

    /**
     * 執行清空流程（內部方法）
     */
    _executeClearFlow() {
        this.nodes = [];
        this.edges = [];
        this.flowId = null;
        this.flowName = '未命名流程';
        this.renderAll();
        localStorage.removeItem('flow_designer_draft');

        toast.success('✅ 畫布已清空');
    }

    /**
     * 顯示 Flex Message 完整預覽
     */
    showFlexPreview(nodeId) {
        const node = this.nodes.find(n => n.id === nodeId);
        if (!node || !node.data.contents) {
            toast.error('無法載入 Flex Message 資料');
            return;
        }

        // 取得 modal 元素
        const modal = document.getElementById('flexPreviewModal');
        const content = document.getElementById('flexPreviewContent');

        // 清空內容
        content.innerHTML = ''; // safe: clear

        try {
            // 檢查 flex2html 是否已載入
            if (typeof flex2html !== 'function') {
                toast.error('flex2html 尚未載入');
                console.error('flex2html function not found');
                return;
            }

            // 準備 Flex Message 資料
            const flexMessage = {
                type: 'flex',
                altText: node.data.altText || node.data.title || 'Flex Message',
                contents: node.data.contents
            };

            // 建立一個唯一的容器 ID
            const containerId = `flex-preview-${Date.now()}`;
            content.innerHTML = `<div id="${containerId}"></div>`; // safe: containerId = 'flex-preview-' + Date.now(), no user input

            // 使用 flex2html 渲染
            flex2html(containerId, flexMessage);

            // 顯示 modal
            const bsModal = new bootstrap.Modal(modal);
            bsModal.show();

            toast.success('Flex Message 已渲染');

        } catch (error) {
            console.error('Flex Message 渲染錯誤:', error);
            toast.error('Flex Message 渲染失敗: ' + error.message);
            {
                const errAlert = document.createElement('div');
                errAlert.className = 'alert alert-danger';
                errAlert.innerHTML = '<strong>渲染錯誤</strong><br>'; // safe: static text only
                const errMsg = document.createTextNode(error.message);
                errAlert.appendChild(errMsg);
                content.innerHTML = ''; // safe: clear
                content.appendChild(errAlert);
            }
        }
    }

    /**
     * 顯示流程列表 (✅ 已實作)
     */
    async showFlowList() {
        showLoader();
        try {
            const data = await api.get('/flow/list');
            const flows = data.flows || [];

            const modalId = `flow-list-modal-${Date.now()}`;
            document.querySelectorAll('[id^="flow-list-modal-"]').forEach(el => el.remove());
            document.querySelectorAll('.modal-backdrop').forEach(el => el.remove());
            const modalHtml = `
                <div class="modal fade" id="${modalId}" tabindex="-1">
                    <div class="modal-dialog modal-lg">
                        <div class="modal-content">
                            <div class="modal-header">
                                <h5 class="modal-title"><i class="bi bi-list-stars me-2"></i>我的流程列表</h5>
                                <button type="button" class="btn-close" data-bs-dismiss="modal"></button>
                            </div>
                            <div class="modal-body">
                                ${flows.length === 0 ? '<div class="text-center p-5 text-muted">目前暫無儲存的流程</div>' : `
                                <div class="table-responsive">
                                    <table class="table table-hover align-middle">
                                        <thead>
                                            <tr>
                                                <th>流程名稱</th>
                                                <th>節點數</th>
                                                <th>更新時間</th>
                                                <th class="text-end">操作</th>
                                            </tr>
                                        </thead>
                                        <tbody>
                                            ${flows.map(f => `
                                                <tr>
                                                    <td>
                                                        <div class="fw-bold">${escapeHtml(f.name)}</div>
                                                        <small class="text-muted font-monospace">${escapeHtml(f.id)}</small>
                                                    </td>
                                                    <td><span class="badge bg-info">${f.nodeCount}</span></td>
                                                    <td><small>${new Date(f.updatedAt).toLocaleString()}</small></td>
                                                    <td class="text-end">
                                                        <button class="btn btn-sm btn-primary btn-load-flow" data-id="${f.id}">
                                                            <i class="bi bi-folder2-open"></i> 載入
                                                        </button>
                                                        <button class="btn btn-sm btn-outline-danger btn-del-flow" data-id="${escapeHtml(f.id)}" data-name="${escapeHtml(f.name)}">
                                                            <i class="bi bi-trash"></i>
                                                        </button>
                                                    </td>
                                                </tr>
                                            `).join('')}
                                        </tbody>
                                    </table>
                                </div>
                                `}
                            </div>
                        </div>
                    </div>
                </div>
            `;

            document.body.insertAdjacentHTML('beforeend', modalHtml);
            const modalEl = document.getElementById(modalId);
            const bsModal = new bootstrap.Modal(modalEl);

            // 綁定載入事件
            modalEl.querySelectorAll('.btn-load-flow').forEach(btn => {
                btn.onclick = async () => {
                    const id = btn.dataset.id;
                    bsModal.hide();
                    await this.loadFlow(id);
                };
            });

            // 綁定刪除事件
            modalEl.querySelectorAll('.btn-del-flow').forEach(btn => {
                btn.onclick = async () => {
                    const id = btn.dataset.id;
                    if (confirm(`確定要刪除流程「${btn.dataset.name}」嗎？此動作無法復原。`)) {
                        await api.delete(`/flow/delete/${id}`);
                        toast.success('流程已刪除');
                        bsModal.hide();
                        this.showFlowList(); // 重新整理
                    }
                };
            });

            modalEl.addEventListener('hidden.bs.modal', () => modalEl.remove());
            bsModal.show();
        } catch (err) {
            console.error('載入流程列表失敗:', err);
            toast.error('無法取得流程列表');
        } finally {
            hideLoader();
        }
    }

    /**
     * 建立純 DOM Bootstrap Modal 的共用輔助
     */
    _createDomModal(titleText, iconClass, sizeClass = 'modal-lg') {
        const modalEl = document.createElement('div');
        modalEl.className = 'modal fade';
        modalEl.tabIndex = -1;

        const dialog = document.createElement('div');
        dialog.className = `modal-dialog ${sizeClass} modal-dialog-centered modal-dialog-scrollable`;
        const content = document.createElement('div');
        content.className = 'modal-content';

        const header = document.createElement('div');
        header.className = 'modal-header';
        const title = document.createElement('h5');
        title.className = 'modal-title d-flex align-items-center gap-2';
        const icon = document.createElement('i');
        icon.className = `bi ${iconClass}`;
        const titleSpan = document.createElement('span');
        titleSpan.textContent = titleText;
        title.append(icon, titleSpan);
        const closeBtn = document.createElement('button');
        closeBtn.type = 'button';
        closeBtn.className = 'btn-close';
        closeBtn.setAttribute('data-bs-dismiss', 'modal');
        header.append(title, closeBtn);

        const body = document.createElement('div');
        body.className = 'modal-body';

        const footer = document.createElement('div');
        footer.className = 'modal-footer';

        content.append(header, body, footer);
        dialog.appendChild(content);
        modalEl.appendChild(dialog);
        document.body.appendChild(modalEl);

        const bsModal = new bootstrap.Modal(modalEl);
        modalEl.addEventListener('hidden.bs.modal', () => modalEl.remove());
        return { modalEl, bsModal, body, footer };
    }

    /**
     * 找出這個選單在 LINE 上目前的版本（編輯器改過會換新 ID）；換了 ID 就把畫布上指向舊 ID 的選單節點一起改過來。
     * @returns {Promise<{menu: object, richMenuId: string, via: string}|null>}
     */
    async resolveLiveRichmenu(node) {
        const { richmenus, aliases } = await dataLoader.refreshRichmenuState();
        const live = findCurrentRichMenu({ richMenuId: node.data.richmenuId, alias: node.data.alias, name: node.data.name }, richmenus, aliases);
        if (live && live.richMenuId !== node.data.richmenuId) {
            const oldId = node.data.richmenuId;
            for (const n of this.nodes) {
                if (n.type === NodeTypes.RICHMENU && n.data.richmenuId === oldId) n.data.richmenuId = live.richMenuId;
            }
            this.saveToLocalStorage();
        }
        return live;
    }

    /** 在側欄顯示「LINE 上的選單已在別處改過」 */
    showRichmenuDrift(node, diff) {
        const box = document.getElementById(`rm-drift-${node.id}`);
        if (!box) return;
        box.replaceChildren();
        if (!diff || !diff.changed) return;
        const alert = document.createElement('div');
        alert.className = 'alert alert-warning small mb-0 py-2';
        alert.textContent = diff.before !== diff.after
            ? `LINE 上的這個選單已經改過（按鈕 ${diff.before} → ${diff.after} 個）。請按「重設回目前設定」更新畫布。`
            : 'LINE 上的這個選單已經改過（按鈕內容不同）。請按「重設回目前設定」更新畫布。';
        box.appendChild(alert);
    }

    /** 比對畫布與 LINE 上的選單，不同就在側欄提示（點選選單節點、或從編輯器切回這個分頁時） */
    async checkRichmenuDrift(node) {
        if (!node || node.type !== NodeTypes.RICHMENU || !node.data.richmenuId || !Array.isArray(node.data.buttons)) return null;
        try {
            const live = await this.resolveLiveRichmenu(node);
            const diff = live
                ? richMenuButtonsDiffer(node.data.buttons, live.menu.areas)
                : { changed: true, before: node.data.buttons.length, after: 0 };
            if (this.selectedNode === node.id) this.showRichmenuDrift(node, diff);
            return diff;
        } catch (err) {
            console.warn('[checkRichmenuDrift] 無法比對:', err);
            return null;
        }
    }

    /**
     * 在 Flow Designer 裡的大視窗開編輯器（主後台的編輯頁，嵌入模式）。
     * 編輯器存檔成功會通知（helper/embed.js），收到就關掉大視窗。
     * 疊在目前開著的 modal 裡面（Bootstrap 會把焦點搶回 modal，放外面打不了字）。
     * @returns {Promise<boolean>} 有沒有存檔
     */
    _openEmbeddedEditor(url, title) {
        return new Promise((resolve) => {
            const host = document.querySelector('.modal.show') || document.body;
            const overlay = document.createElement('div');
            overlay.className = 'fd-embedded-editor';
            overlay.style.cssText = 'position: fixed; inset: 0; z-index: 2000; background: rgba(0,0,0,0.45); display: flex; padding: 16px;';
            const panel = document.createElement('div');
            panel.style.cssText = 'flex: 1; display: flex; flex-direction: column; background: #fff; border-radius: 8px; overflow: hidden; box-shadow: 0 10px 40px rgba(0,0,0,0.3);';
            const bar = document.createElement('div');
            bar.style.cssText = 'display: flex; align-items: center; gap: 8px; padding: 8px 12px; border-bottom: 1px solid #eee;';
            const label = document.createElement('strong');
            label.textContent = title;
            const hint = document.createElement('span');
            hint.className = 'text-muted small';
            hint.textContent = '存檔後會自動回到 Flow';
            const close = document.createElement('button');
            close.type = 'button';
            close.className = 'btn btn-sm btn-outline-secondary ms-auto';
            close.textContent = '關閉';
            bar.append(label, hint, close);
            const frame = document.createElement('iframe');
            frame.src = url;
            frame.title = title;
            frame.style.cssText = 'flex: 1; width: 100%; border: 0;';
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

    /**
     * 新建 Richmenu／Flex／Imagemap／Quick Reply：在大視窗開編輯器，存檔後重新載入清單、找出剛做好的。
     * 目前選取的節點是同一種時，直接幫它選好。
     * @returns {Promise<string|null>} 剛做好的那個的值（richMenuId／flexId／baseUrl）；沒存檔或找不到 → null
     */
    async openBuilder(kind, { nodeId } = {}) {
        const url = builderUrl(kind, window.location.href, { embed: true });
        if (!url) return null;
        const nodeType = { richmenu: NodeTypes.RICHMENU, flex: NodeTypes.MESSAGE_FLEX, imagemap: NodeTypes.MESSAGE_IMAGEMAP }[kind] || null;
        const source = nodeType ? EXISTING_SOURCES[nodeType] : null;
        if (source && !Array.isArray(dataLoader.cache[source.cacheKey])) {
            try { await dataLoader[source.loader](); } catch { /* 載入函式自己會提示 */ }
        }
        const before = nodeType ? existingChoices(nodeType, dataLoader.cache).map(c => c.value) : [];

        const saved = await this._openEmbeddedEditor(url, BUILDER_PAGES[kind].label);
        if (!saved) return null;

        let pick = null;
        if (nodeType) {
            try { await dataLoader.reloadData(kind); } catch { /* 載入函式自己會提示 */ }
            const fresh = newlyAdded(before, existingChoices(nodeType, dataLoader.cache));
            pick = fresh.length ? fresh[fresh.length - 1].value : null;
        }
        const targetId = nodeId !== undefined ? nodeId : this.selectedNode;
        const target = targetId && this.nodes.find(n => n.id === targetId);
        if (pick && target && target.type === nodeType) {
            await this[source.select](target.id, pick);
        } else if (this.selectedNode) {
            this.showNodeProperties(this.selectedNode);
        }
        const name = BUILDER_PAGES[kind].label.replace(' 編輯器', '').replace('編輯器', '');
        if (pick) toast.success(`已存好新的${name}`);
        else if (nodeType) toast.info?.(`已存檔；清單已更新，沒有新增的${name}（是改了現有的嗎？）`);
        return pick;
    }

    /** 在大視窗打開 Rich Menu 編輯器並選好這個選單；關掉後比對選單有沒有在那邊改過 */
    async openRichmenuEditor(nodeId) {
        const node = this.nodes.find(n => n.id === nodeId);
        if (!node || !node.data.richmenuId) return;
        let id = node.data.richmenuId;
        try {
            const live = await this.resolveLiveRichmenu(node);
            if (live) id = live.richMenuId;
        } catch { /* 用畫布上的 ID */ }
        const url = new URL('../index.html', window.location.href);
        url.searchParams.set('edit', id);
        url.searchParams.set('embed', '1');
        url.hash = 'richmenu';
        await this._openEmbeddedEditor(url.toString(), `Rich Menu 編輯器：${node.data.name || id}`);
        dataLoader.cache.richmenus = null;
        await this.checkRichmenuDrift(node);
    }

    /** 讀 LINE 上的 Rich Menu 別名（寫回時要用最新的） */
    async loadAliases() {
        const data = await api.get('/alias/list');
        const aliases = Array.isArray(data && data.aliases) ? data.aliases : [];
        dataLoader.cache.aliases = aliases;
        return aliases;
    }

    _canDrawRichmenuAreas(node) {
        return !!(node && node.type === NodeTypes.RICHMENU && node.data.richmenuId && Array.isArray(node.data.buttons)
            && typeof node.data.imageUrl === 'string' && /^(blob:|https:)/.test(node.data.imageUrl));
    }

    /**
     * 在 Rich Menu 圖上畫新框，每個框當場選要接什麼（關鍵字／Flex／網址／另一個選單），
     * 確定後在畫布上建節點、從新框的紅點接過去。要按「寫回 Rich Menu」才會到 LINE。
     */
    async drawRichmenuAreas(nodeId) {
        const node = this.nodes.find(n => n.id === nodeId);
        if (!this._canDrawRichmenuAreas(node)) { toast.warning('請先載入一個 Rich Menu'); return; }
        const size = node.data.size || { width: 2500, height: 1686 };
        const drawn = [];

        // 選單用的清單（Flex、選單、關鍵字）先載好
        for (const type of ['message_flex', 'message_imagemap', 'richmenu', 'keyword']) {
            const src = EXISTING_SOURCES[type];
            if (!Array.isArray(dataLoader.cache[src.cacheKey])) {
                try { await dataLoader[src.loader](); } catch { /* 載入函式自己會提示 */ }
            }
        }

        const { bsModal, body, footer } = this._createDomModal('在 Rich Menu 上畫新框框', 'bi-bounding-box text-danger', 'modal-xl');
        const hint = document.createElement('div');
        hint.className = 'small text-muted mb-2';
        hint.textContent = '在圖上按住拖拉畫框。灰色是原本的格，綠色是新畫的。每個新框在下面選要接什麼，確定後再按「寫回 Rich Menu」才會到 LINE。';
        body.appendChild(hint);

        const stage = document.createElement('div');
        stage.style.cssText = 'position: relative; user-select: none; touch-action: none;';
        const img = document.createElement('img');
        img.src = node.data.imageUrl;
        img.alt = node.data.name || 'Rich Menu';
        img.style.cssText = 'width: 100%; height: auto; display: block; border: 1px solid #ddd; border-radius: 4px;';
        img.draggable = false;
        const canvas = document.createElement('canvas');
        canvas.style.cssText = 'position: absolute; inset: 0; width: 100%; height: 100%; cursor: crosshair;';
        stage.append(img, canvas);
        body.appendChild(stage);

        const list = document.createElement('div');
        list.className = 'mt-3';
        body.appendChild(list);
        const errorBox = document.createElement('div');
        errorBox.className = 'alert alert-danger small mt-2 d-none';
        body.appendChild(errorBox);

        const keywordList = document.createElement('datalist');
        keywordList.id = `rm-draw-kw-${node.id}`;
        for (const c of existingChoices('keyword', dataLoader.cache)) {
            const o = document.createElement('option');
            o.value = c.value;
            keywordList.appendChild(o);
        }
        body.appendChild(keywordList);

        const scale = () => (img.clientWidth > 0 ? img.clientWidth / size.width : 0);
        let dragStart = null;
        let dragNow = null;

        const paint = () => {
            const s = scale();
            canvas.width = img.clientWidth;
            canvas.height = img.clientHeight;
            const ctx = canvas.getContext('2d');
            ctx.clearRect(0, 0, canvas.width, canvas.height);
            const box = (b, stroke, fill, label) => {
                ctx.fillStyle = fill;
                ctx.fillRect(b.x * s, b.y * s, b.width * s, b.height * s);
                ctx.strokeStyle = stroke;
                ctx.lineWidth = 2;
                ctx.strokeRect(b.x * s, b.y * s, b.width * s, b.height * s);
                if (label) {
                    ctx.fillStyle = stroke;
                    ctx.font = 'bold 14px sans-serif';
                    ctx.textBaseline = 'top';
                    ctx.fillText(label, b.x * s + 6, b.y * s + 6);
                }
            };
            node.data.buttons.forEach((b, i) => b.bounds && box(b.bounds, '#7f8c8d', 'rgba(127,140,141,0.15)', String(i + 1)));
            drawn.forEach((a, i) => box(a.bounds, '#27ae60', 'rgba(39,174,96,0.2)', `新${i + 1}`));
            if (dragStart && dragNow) {
                const r = toMenuRect(dragStart, dragNow, s, size);
                const bad = newAreaProblem(r, [...node.data.buttons.map(b => b.bounds), ...drawn.map(a => a.bounds)].filter(Boolean), size);
                if (r) box(r, bad ? '#e74c3c' : '#27ae60', bad ? 'rgba(231,76,60,0.15)' : 'rgba(39,174,96,0.1)');
            }
        };

        const point = (e) => {
            const rect = canvas.getBoundingClientRect();
            return { x: e.clientX - rect.left, y: e.clientY - rect.top };
        };
        canvas.addEventListener('pointerdown', (e) => {
            dragStart = point(e);
            dragNow = dragStart;
            canvas.setPointerCapture(e.pointerId);
        });
        canvas.addEventListener('pointermove', (e) => {
            if (!dragStart) return;
            dragNow = point(e);
            paint();
        });
        canvas.addEventListener('pointerup', (e) => {
            if (!dragStart) return;
            const r = toMenuRect(dragStart, point(e), scale(), size);
            dragStart = null;
            dragNow = null;
            const others = [...node.data.buttons.map(b => b.bounds), ...drawn.map(a => a.bounds)].filter(Boolean);
            const bad = newAreaProblem(r, others, size);
            if (bad) {
                // 單純點一下（沒拖）不提示
                if (r && (r.width > 5 || r.height > 5)) toast.warning(bad);
            } else {
                drawn.push({ bounds: r, target: { type: 'message_text', value: '' } });
                renderList();
            }
            paint();
        });
        img.addEventListener('load', paint);
        if (img.complete) paint();

        const renderList = () => {
            list.replaceChildren();
            errorBox.classList.add('d-none');
            if (drawn.length === 0) {
                const p = document.createElement('div');
                p.className = 'text-muted small';
                p.textContent = '還沒畫新框。';
                list.appendChild(p);
            }
            drawn.forEach((area, i) => {
                const row = document.createElement('div');
                row.className = 'd-flex gap-2 align-items-center mb-2';
                const name = document.createElement('span');
                name.className = 'badge bg-success';
                name.textContent = `新${i + 1}`;

                const typeSel = document.createElement('select');
                typeSel.className = 'form-select form-select-sm';
                typeSel.style.maxWidth = '180px';
                for (const t of NEW_AREA_TARGETS) {
                    const o = document.createElement('option');
                    o.value = t.type;
                    o.textContent = t.label;
                    typeSel.appendChild(o);
                }
                typeSel.value = area.target.type;
                typeSel.onchange = () => { area.target = { type: typeSel.value, value: '' }; renderList(); };

                const spec = NEW_AREA_TARGETS.find(t => t.type === area.target.type);
                let valueEl;
                if (spec.input === 'select') {
                    valueEl = document.createElement('select');
                    valueEl.className = 'form-select form-select-sm';
                    const blank = document.createElement('option');
                    blank.value = '';
                    blank.textContent = `選一個${spec.label}…`;
                    valueEl.appendChild(blank);
                    if (spec.canCreate) {
                        const fresh = document.createElement('option');
                        fresh.value = NEW_BLANK;
                        fresh.textContent = `＋ 新建${spec.label}（在這裡編輯）`;
                        valueEl.appendChild(fresh);
                    }
                    for (const c of existingChoices(spec.type, dataLoader.cache)) {
                        if (spec.type === 'richmenu' && c.value === node.data.richmenuId) continue;
                        const o = document.createElement('option');
                        o.value = c.value;
                        o.textContent = c.label;
                        valueEl.appendChild(o);
                    }
                    valueEl.onchange = async () => {
                        area.target.value = valueEl.value;
                        // 「＋ 新建」：當場在大視窗開編輯器，存好就選它；沒存就留著「新建」（建空白節點，之後再做）
                        if (valueEl.value === NEW_BLANK) {
                            const pick = await this.openBuilder(NEW_AREA_BUILDER[spec.type], { nodeId: null });
                            if (pick) area.target.value = pick;
                            renderList();
                        }
                    };
                } else {
                    valueEl = document.createElement(spec.input === 'textarea' ? 'textarea' : 'input');
                    if (spec.input === 'textarea') valueEl.rows = 2;
                    else valueEl.type = 'text';
                    valueEl.className = 'form-control form-control-sm';
                    valueEl.placeholder = spec.placeholder || '';
                    if (spec.type === 'keyword') valueEl.setAttribute('list', keywordList.id);
                    valueEl.oninput = () => { area.target.value = valueEl.value; };
                }
                valueEl.value = area.target.value;

                const del = document.createElement('button');
                del.type = 'button';
                del.className = 'btn btn-sm btn-outline-secondary';
                del.title = '刪掉這個新框';
                del.textContent = '✕';
                del.onclick = () => { drawn.splice(i, 1); renderList(); paint(); };

                row.append(name, typeSel, valueEl, del);
                list.appendChild(row);
            });
            ok.textContent = drawn.length ? `建立 ${drawn.length} 個新框` : '建立新框';
            ok.disabled = drawn.length === 0;
        };

        const cancel = document.createElement('button');
        cancel.type = 'button';
        cancel.className = 'btn btn-secondary';
        cancel.setAttribute('data-bs-dismiss', 'modal');
        cancel.textContent = '取消';
        const ok = document.createElement('button');
        ok.type = 'button';
        ok.className = 'btn btn-primary';
        footer.append(cancel, ok);
        ok.onclick = async () => {
            const errors = validateNewAreas(drawn, node.data.buttons, size);
            if (errors.length) {
                errorBox.replaceChildren(...errors.map(er => { const d = document.createElement('div'); d.textContent = er.message; return d; }));
                errorBox.classList.remove('d-none');
                return;
            }
            ok.disabled = true;
            await this._addRichmenuAreas(node, drawn);
            bsModal.hide();
        };
        renderList();
        bsModal.show();
        // modal 打開後圖片才有寬度
        setTimeout(paint, 300);
    }

    async _addRichmenuAreas(node, drawn) {
        const knownKeywords = new Set(existingChoices('keyword', dataLoader.cache).map(c => c.value));
        const takenKeywords = [...knownKeywords, ...this.nodes.filter(n => n.type === NodeTypes.KEYWORD).map(n => n.data.keyword)];
        let k = 0;
        let firstBlank = null;
        for (const area of drawn) {
            const index = node.data.buttons.length;
            const spec = NEW_AREA_TARGETS.find(t => t.type === area.target.type);
            const value = area.target.value.trim();
            node.data.buttons.push({ id: `button_${index}`, label: `新框：${spec.label}`, bounds: area.bounds, action: null, isNew: true });

            // 文字／Imagemap：按鈕裝不下訊息，中間夾一個「只限按鈕」的關鍵字（客人打字不觸發）
            if (spec.viaKeyword) {
                const y = node.position.y + k * 140;
                k++;
                const name = buttonKeywordName(takenKeywords);
                takenKeywords.push(name);
                const kw = this.addNode(NodeTypes.KEYWORD, { x: node.position.x + 450, y }, true);
                const msg = this.addNode(spec.type, { x: node.position.x + 750, y }, true);
                if (!kw || !msg) continue;
                kw.data.buttonOnly = true;
                this.updateNodeKeyword(kw.id, name);
                if (spec.type === NodeTypes.MESSAGE_TEXT) {
                    msg.data.text = value;
                    msg.data.label = `💬 ${value.substring(0, 20)}`;
                    const el = document.getElementById(msg.id);
                    if (el) { el.remove(); this.renderNode(msg); }
                } else if (value !== NEW_BLANK) {
                    await this.selectImagemap(msg.id, value);
                }
                if (value === NEW_BLANK && !firstBlank) firstBlank = msg.id;
                this.createEdge(kw.id, 'output', msg.id, 'input');
                this.createEdge(node.id, `button_${index}`, kw.id, 'input');
                continue;
            }

            const target = this.addNode(spec.type, { x: node.position.x + 450, y: node.position.y + k * 140 }, true);
            k++;
            if (!target) continue;
            if (spec.type === 'keyword') {
                if (knownKeywords.has(value)) await this.selectKeyword(target.id, value);
                else this.updateNodeKeyword(target.id, value);
            } else if (spec.type === 'url') {
                target.data.url = value;
                target.data.label = `🔗 ${uriDisplayName({ type: 'uri', uri: value }, dataLoader.cache.productCatalog)}`;
                const el = document.getElementById(target.id);
                if (el) { el.remove(); this.renderNode(target); }
            } else if (spec.type === 'message_flex') {
                if (value !== NEW_BLANK) await this.selectFlex(target.id, value);
            } else if (spec.type === 'richmenu') {
                if (value !== NEW_BLANK) await this.selectRichmenu(target.id, value);
            }
            if (value === NEW_BLANK && !firstBlank) firstBlank = target.id;
            this.createEdge(node.id, `button_${index}`, target.id, 'input');
        }
        const el = document.getElementById(node.id);
        if (el) {
            el.remove();
            this.renderNode(node);
            this.updateConnectedEdges(node.id);
        }
        this.saveToLocalStorage();
        // 有沒做完的「新建」：打開那個空白節點的屬性，上面有「新建（在這裡編輯）」
        if (firstBlank) this.selectNode(firstBlank);
        else if (this.selectedNode === node.id) this.showNodeProperties(node.id);
        toast.success(firstBlank
            ? `已加 ${drawn.length} 個新框。還沒做的那個請按右邊「新建（在這裡編輯）」，做好再寫回 Rich Menu`
            : `已加 ${drawn.length} 個新框。確認沒問題後，點選單節點按「寫回 Rich Menu」才會到 LINE`);
    }

    /**
     * 把畫布上「Rich Menu 按鈕 → 節點」的改接寫回 LINE。
     * LINE 不能修改選單：後端會建新選單、搬圖、改別名／預設、改分眾規則，再刪舊的（richMenuId 會換）。
     */
    async writeBackRichmenu(nodeId) {
        const node = this.nodes.find(n => n.id === nodeId);
        if (!node || node.type !== NodeTypes.RICHMENU || !node.data.richmenuId) return;

        let aliases;
        try {
            const live = await this.resolveLiveRichmenu(node);
            if (!live) { toast.error('LINE 上找不到這個選單，請先按「重設回目前設定」或重新選擇選單'); return; }
            const diff = richMenuButtonsDiffer(node.data.buttons, live.menu.areas);
            if (live.via !== 'id' || diff.changed) {
                this.showRichmenuDrift(node, diff);
                toast.warning('LINE 上的選單已在別處改過，請先按「重設回目前設定」再改接、寫回，以免蓋掉剛才的修改');
                return;
            }
            aliases = dataLoader.cache.aliases || await this.loadAliases();
        } catch (err) { toast.error('讀取 LINE 上的選單失敗，請稍後再試'); return; }
        const plan = planRichMenuWriteBack({ menuNodeId: node.id, buttons: node.data.buttons, nodes: this.nodes, edges: this.edges, aliases });
        const catalog = dataLoader.cache.productCatalog;
        const { bsModal, body, footer } = this._createDomModal('寫回 Rich Menu', 'bi-cloud-upload text-primary');

        const addLine = (cls, text) => { const p = document.createElement('div'); p.className = cls; p.textContent = text; body.appendChild(p); return p; };
        addLine('fw-bold mb-2', `選單：${node.data.name || node.data.richmenuId}`);

        if (plan.errors.length > 0) {
            addLine('alert alert-danger', '有按鈕接到不能當按鈕的節點，請先改好再寫回：');
            plan.errors.forEach(e => addLine('small text-danger mb-1', `• ${e.message}`));
        }
        if (plan.changes.length === 0 && plan.errors.length === 0) {
            addLine('alert alert-info mb-0', '畫布上沒有改接過的按鈕，不需要寫回。');
        }
        if (plan.changes.length > 0) {
            addLine('mb-1', '這次會改的按鈕：');
            const list = document.createElement('ul');
            list.className = 'small';
            for (const c of plan.changes) {
                const li = document.createElement('li');
                li.textContent = `按鈕 ${c.index + 1}：${c.before ? formatFlowActionLabel(c.before, catalog) : '（新框）'} → ${formatFlowActionLabel(c.after, catalog)}`;
                list.appendChild(li);
            }
            body.appendChild(list);
            addLine('alert alert-warning small mb-0', 'LINE 不能直接修改選單：會建立一個新選單取代舊的（圖片、別名、預設選單、分眾規則會一起換過去），選單 ID 會改變。客人手機上可能要重開聊天室才看到新的。');
        }

        const cancel = document.createElement('button');
        cancel.type = 'button';
        cancel.className = 'btn btn-secondary';
        cancel.setAttribute('data-bs-dismiss', 'modal');
        cancel.textContent = '取消';
        footer.appendChild(cancel);

        if (plan.changes.length > 0 && plan.errors.length === 0) {
            const go = document.createElement('button');
            go.type = 'button';
            go.className = 'btn btn-primary';
            go.textContent = `確認寫回（${plan.changes.length} 格）`;
            go.onclick = async () => {
                go.disabled = true;
                go.textContent = '寫回中...';
                const ok = await this._submitRichmenuWriteBack(node, plan, aliases);
                if (ok) bsModal.hide();
                else { go.disabled = false; go.textContent = '再試一次'; }
            };
            footer.appendChild(go);
        }
        bsModal.show();
    }

    async _submitRichmenuWriteBack(node, plan, aliases) {
        const oldId = node.data.richmenuId;
        try {
            const meta = await api.get(`/richmenu/metadata/${oldId}`);
            const size = (meta && meta.size) || node.data.size || { width: 2500, height: 1686 };
            const menuAliases = aliases.filter(a => a.richMenuId === oldId);
            const item = {
                richMenuId: oldId,
                name: (meta && meta.name) || node.data.name || 'Rich Menu',
                diamention: [size.width, size.height],
                areas: plan.areas,
                chatBarText: (meta && meta.chatBarText) || '選單',
                selected: !!(meta && meta.selected === true),
                alias: menuAliases.length > 0 ? menuAliases[0].richMenuAliasId : '',
            };
            const result = await api.post('/richmenu/sync', { add: [], update: [item], remove: [], setDefault: null });
            const errors = Array.isArray(result && result.errors) ? result.errors : [];
            const updated = result && Array.isArray(result.updated) ? result.updated[0] : null;
            if (!updated || !updated.richMenuId) {
                toast.error(`寫回失敗：${errors.map(e => e.error).join('；') || '伺服器沒有回報結果'}`);
                return false;
            }
            const newId = updated.richMenuId;
            for (const n of this.nodes) {
                if (n.type === NodeTypes.RICHMENU && n.data.richmenuId === oldId) {
                    n.data.richmenuId = newId;
                    if (n === node) {
                        n.data.buttons = plan.areas.map((a, i) => ({ id: `btn_${i}`, label: dataLoader.getActionLabel(a.action), bounds: a.bounds, action: a.action }));
                    }
                }
            }
            dataLoader.cache.richmenus = null;
            this.saveToLocalStorage();
            if (this.selectedNode === node.id) this.showNodeProperties(node.id);
            if (errors.length > 0) {
                toast.warning(`Rich Menu 已更新，但有部分問題：${errors.map(e => e.error).join('；')}`);
            } else {
                const extra = menuAliases.length > 1 ? `（注意：此選單有 ${menuAliases.length} 個別名，只有「${item.alias}」改指新選單）` : '';
                toast.success(`已寫回 Rich Menu（${plan.changes.length} 格）${extra}`);
            }
            return true;
        } catch (err) {
            console.error('[writeBackRichmenu] 失敗:', err);
            toast.error(`寫回失敗：${err.message || err}`);
            return false;
        }
    }

    /**
     * 重設回目前設定：丟掉這個 Rich Menu 在畫布上的改接，照 LINE 上的實際設定重新畫。
     * 只刪「展開時自動產生、重設後沒有任何連線」的節點；自己放的節點（Flex、關鍵字…）保留。
     */
    resetRichmenuFromLine(nodeId) {
        const node = this.nodes.find(n => n.id === nodeId);
        if (!node || node.type !== NodeTypes.RICHMENU || !node.data.richmenuId) return;
        this.showConfirm(
            '重設回目前設定',
            '會丟掉這個 Rich Menu 在畫布上的改接，照 LINE 上目前的設定重新畫出按鈕。<br>你自己放的節點不會被刪。',
            () => this._executeResetRichmenu(node)
        );
    }

    /** 把這個 Rich Menu 節點連出去的線拆掉，並刪掉它自己展開出來、現在沒人連的節點（你自己放的不刪） */
    _clearRichmenuExpansion(node, { dropConnected = false } = {}) {
        const outgoing = this.edges.filter(e => e.source === node.id);
        const formerTargets = new Set(outgoing.map(e => e.target));
        const removeEdgeDom = (edge) => {
            if (edge._abortController) edge._abortController.abort();
            for (const el of this.svgLayer.querySelectorAll(`[id="${edge.id}"], circle[data-edge-id="${edge.id}"], circle[data-edge-retarget="${edge.id}"]`)) el.remove();
        };
        outgoing.forEach(removeEdgeDom);
        this.edges = this.edges.filter(e => e.source !== node.id);

        const autoMade = (n) => n && n.type !== NodeTypes.RICHMENU && typeof n.data?.label === 'string' && /^(🔘|🔄|🗺️) \d+ - /.test(n.data.label);
        // 這個選單展開出來的節點（含之前改接時被斷開的），重設後沒有任何連線就刪掉
        const orphanIds = this.nodes.filter(n => {
            if (!autoMade(n)) return false;
            if (!formerTargets.has(n.id) && n.data.expandedFrom !== node.id) return false;
            if (dropConnected) return true; // 換選單：舊按鈕節點一律清掉（它後面接的 Flex／關鍵字等你自己的節點留著，只斷線）
            return !this.edges.some(e => (e.source === n.id && !this.nodes.find(t => t.id === e.target && t.type === NodeTypes.RICHMENU)) || e.target === n.id);
        }).map(n => n.id);
        // 被刪的 Menu Switch 節點若還連著目標選單，也一起清掉那條線
        const switchEdges = this.edges.filter(e => orphanIds.includes(e.source));
        switchEdges.forEach(removeEdgeDom);
        this.edges = this.edges.filter(e => !orphanIds.includes(e.source) && !orphanIds.includes(e.target));
        this.nodes = this.nodes.filter(n => !orphanIds.includes(n.id));
        orphanIds.forEach(id => { const el = document.getElementById(id); if (el) el.remove(); });
    }

    async _executeResetRichmenu(node) {
        showLoader('讀取目前的 Rich Menu...');
        let details = null;
        let live = null;
        try {
            live = await this.resolveLiveRichmenu(node);
            if (live) details = await dataLoader.loadRichmenuDetails(live.richMenuId);
        } finally {
            hideLoader();
        }
        if (!live) { toast.error('LINE 上找不到這個選單（可能已刪除，或改了名稱又沒有別名）。請刪掉這個節點後重新選擇選單。'); return; }
        if (!details) { toast.error('讀取選單內容失敗，請稍後再試'); return; }
        node.data.alias = details.alias || node.data.alias || '';
        if (details.imageUrl) node.data.imageUrl = details.imageUrl;

        this.pushHistory();
        this._clearRichmenuExpansion(node);

        node.data.buttons = details.buttons;
        node.data.name = details.name;
        node.data.size = details.size;
        node.data.isExpanded = false;
        const el = document.getElementById(node.id);
        if (el) { el.remove(); this.renderNode(node); }

        await this.expandRichmenuButtons(node);
        this.updateMinimap();
        this.saveToLocalStorage();
        if (this.selectedNode === node.id) this.showNodeProperties(node.id);
        toast.success('已照 LINE 上目前的設定重新畫出按鈕');
    }

    /** 讀目前儲存的圖文訊息清單（不吃快取，寫回前要拿最新的） */
    async fetchSavedImagemaps() {
        const data = await api.get('/imagemap/list');
        const list = Array.isArray(data && data.imagemaps) ? data.imagemaps : [];
        dataLoader.cache.imagemaps = list;
        return list;
    }

    /** 在側欄顯示「這則圖文訊息已在編輯器改過」 */
    showImagemapDrift(node, diff) {
        const box = document.getElementById(`im-drift-${node.id}`);
        if (!box) return;
        box.replaceChildren();
        if (!diff || !diff.changed) return;
        const alert = document.createElement('div');
        alert.className = 'alert alert-warning small mb-0 py-2';
        alert.textContent = diff.before !== diff.after
            ? `這則圖文訊息已經在別處改過（區域 ${diff.before} → ${diff.after} 個）。請按「重設回目前設定」更新畫布。`
            : '這則圖文訊息已經在別處改過（區域內容不同）。請按「重設回目前設定」更新畫布。';
        box.appendChild(alert);
    }

    /**
     * 把畫布上「Imagemap 區域 → 節點」的改接存回圖文訊息（/imagemap/save-one，只存這一則，帶 rev 防互蓋）。
     * LINE 的圖文訊息只接受 uri / message，型別檢查在連線時就擋過一次，這裡是最後一道。
     */
    async writeBackImagemap(nodeId) {
        const node = this.nodes.find(n => n.id === nodeId);
        if (!node || node.type !== NodeTypes.MESSAGE_IMAGEMAP || !node.data.baseUrl) return;

        let saved;
        let current;
        try {
            saved = await this.fetchSavedImagemaps();
            current = saved.find(i => i && i.baseUrl === node.data.baseUrl);
        } catch (err) {
            console.error('[writeBackImagemap] 讀取失敗:', err);
            toast.error('讀取目前的圖文訊息失敗，請稍後再試');
            return;
        }
        if (!current) { toast.error('找不到這則圖文訊息（可能已被刪除），請按「重設回目前設定」或重新選擇'); return; }

        const diff = imagemapAreasDiffer(node.data.actions, current.actions || []);
        if (diff.changed) {
            this.showImagemapDrift(node, diff);
            toast.warning('這則圖文訊息已在編輯器改過，請先按「重設回目前設定」再改接、寫回，以免蓋掉剛才的修改');
            return;
        }

        const plan = planImagemapWriteBack({ imagemapNodeId: node.id, actions: node.data.actions, nodes: this.nodes, edges: this.edges });
        const catalog = dataLoader.cache.productCatalog;
        const { bsModal, body, footer } = this._createDomModal('寫回 Imagemap', 'bi-cloud-upload text-primary');

        const addLine = (cls, text) => { const el = document.createElement('div'); el.className = cls; el.textContent = text; body.appendChild(el); return el; };
        addLine('fw-bold mb-2', `圖文訊息：${node.data.altText || node.data.title || node.data.baseUrl}`);

        if (plan.errors.length > 0) {
            addLine('alert alert-danger', '有區域接到 LINE 不接受的節點，請先改好再寫回：');
            plan.errors.forEach(e => addLine('small text-danger mb-1', `• ${e.message}`));
        }
        if (plan.invalid.length > 0) {
            addLine('alert alert-warning small', '這則圖文訊息裡本來就有 LINE 不接受的區域（寫回時原樣保留，但送出去會被整則退回）：');
            plan.invalid.forEach(v => addLine('small text-warning-emphasis mb-1', `• ${v.message}`));
        }
        if (plan.changes.length === 0 && plan.errors.length === 0) {
            addLine('alert alert-info mb-0', '畫布上沒有改接過的區域，不需要寫回。');
        }
        if (plan.changes.length > 0) {
            addLine('mb-1', '這次會改的區域：');
            const list = document.createElement('ul');
            list.className = 'small';
            for (const c of plan.changes) {
                const li = document.createElement('li');
                li.textContent = `區域 ${c.index + 1}：${formatFlowActionLabel(c.before, catalog)} → ${formatFlowActionLabel(c.after, catalog)}`;
                list.appendChild(li);
            }
            body.appendChild(list);
            addLine('alert alert-warning small mb-0', '寫回後，客人點這張圖的那一格就會照新的動作走（圖片與區域範圍不變）。');
        }

        const cancel = document.createElement('button');
        cancel.type = 'button';
        cancel.className = 'btn btn-secondary';
        cancel.setAttribute('data-bs-dismiss', 'modal');
        cancel.textContent = '取消';
        footer.appendChild(cancel);

        if (plan.changes.length > 0 && plan.errors.length === 0) {
            const go = document.createElement('button');
            go.type = 'button';
            go.className = 'btn btn-primary';
            go.textContent = `確認寫回（${plan.changes.length} 格）`;
            go.onclick = async () => {
                go.disabled = true;
                go.textContent = '寫回中...';
                const ok = await this._submitImagemapWriteBack(node, plan, saved);
                if (ok) bsModal.hide();
                else { go.disabled = false; go.textContent = '再試一次'; }
            };
            footer.appendChild(go);
        }
        bsModal.show();
    }

    async _submitImagemapWriteBack(node, plan, saved) {
        // 只存這一則（/imagemap/save-one），帶讀到時的 rev：讀完到按確認之間若有人在圖文訊息編輯器存過，
        // 後端回 409，不會把對方的修改蓋掉（以前整份清單覆寫，連別則的修改也一起蓋）
        const current = saved.find(i => i && i.baseUrl === node.data.baseUrl);
        const item = { ...current, actions: plan.actions };
        const baseRev = Number.isInteger(current && current.rev) ? current.rev : 0;

        // rawResponse：自己處理錯誤，才能把 HTTP 狀態與伺服器講的原因直接說給人看
        // （ApiClient 預設只丟一個 `HTTP 500`，出事時查不出是哪一種）
        let res;
        try {
            res = await api.post('/imagemap/save-one', { item, baseRev }, { rawResponse: true, showErrorToast: false });
        } catch (err) {
            console.error('[writeBackImagemap] 送不出去:', err);
            const why = err && (err.message || err.type) ? (err.message || err.type) : String(err);
            toast.error(`寫回失敗：請求送不出去（${why}）。請確認網路，或重新整理頁面讓登入重新驗證。`);
            return false;
        }
        if (res.status === 409) {
            toast.error('這則圖文訊息剛剛在別處被改過或刪除了，請按「重設回目前設定」看最新的內容，再改接、寫回');
            return false;
        }
        if (!res.ok) {
            const detail = await res.text().catch(() => '');
            console.error('[writeBackImagemap] HTTP', res.status, detail);
            const hint = res.status === 401 ? '（登入過期了，請重新整理頁面）'
                : res.status === 429 ? '（太頻繁，等一分鐘再試）' : '';
            toast.error(`寫回失敗：HTTP ${res.status}${hint}${detail ? ` — ${String(detail).slice(0, 200)}` : ''}`);
            return false;
        }

        let body = null;
        try { body = await res.json(); } catch { /* 下面以 success 判斷 */ }
        if (!body || body.success !== true) {
            console.error('[writeBackImagemap] 回應不是 success:true:', body);
            toast.error(`寫回失敗：${(body && body.error) || '伺服器回應不是預期的格式'}`);
            return false;
        }

        // 存完再讀一次確認真的進去了。少了這一步，「顯示成功但重整後設定沒留下」查不出原因。
        let verified = null;
        try {
            const fresh = await this.fetchSavedImagemaps();
            verified = fresh.find(i => i && i.baseUrl === node.data.baseUrl) || null;
        } catch (err) {
            console.warn('[writeBackImagemap] 寫回後讀不回來，略過確認:', err);
        }
        if (verified && imagemapAreasDiffer(plan.actions, verified.actions || []).changed) {
            console.error('[writeBackImagemap] 讀回來的內容與送出的不同', { sent: plan.actions, got: verified.actions });
            toast.error('伺服器回報成功，但讀回來的內容跟送出去的不一樣，設定沒有真的存進去。請重新整理後再試一次。');
            return false;
        }

        node.data.actions = verified && Array.isArray(verified.actions) ? verified.actions : plan.actions;
        this.saveToLocalStorage();
        if (this.selectedNode === node.id) this.showNodeProperties(node.id);
        toast.success(`已寫回 Imagemap（${plan.changes.length} 格）${verified ? '' : '（沒能讀回確認，請重整檢查）'}`);
        return true;
    }

    /**
     * 重設回目前設定：丟掉這則 Imagemap 在畫布上的改接，照儲存的內容重新畫出區域。
     * 只刪「展開時自動產生、重設後沒有任何連線」的節點；自己放的節點保留。
     */
    resetImagemapFromLine(nodeId) {
        const node = this.nodes.find(n => n.id === nodeId);
        if (!node || node.type !== NodeTypes.MESSAGE_IMAGEMAP || !node.data.baseUrl) return;
        this.showConfirm(
            '重設回目前設定',
            '會丟掉這則圖文訊息在畫布上的改接，照目前儲存的內容重新畫出區域。<br>你自己放的節點不會被刪。',
            () => this._executeResetImagemap(node)
        );
    }

    async _executeResetImagemap(node) {
        showLoader('讀取目前的圖文訊息...');
        let current = null;
        try {
            const saved = await this.fetchSavedImagemaps();
            current = saved.find(i => i && i.baseUrl === node.data.baseUrl) || null;
        } catch (err) {
            console.error('[resetImagemapFromLine] 讀取失敗:', err);
        } finally {
            hideLoader();
        }
        if (!current) { toast.error('找不到這則圖文訊息（可能已被刪除）。請刪掉這個節點後重新選擇。'); return; }

        this.pushHistory();
        const outgoing = this.edges.filter(e => e.source === node.id);
        const formerTargets = new Set(outgoing.map(e => e.target));
        const removeEdgeDom = (edge) => {
            if (edge._abortController) edge._abortController.abort();
            for (const el of this.svgLayer.querySelectorAll(`[id="${edge.id}"], circle[data-edge-id="${edge.id}"], circle[data-edge-retarget="${edge.id}"]`)) el.remove();
        };
        outgoing.forEach(removeEdgeDom);
        this.edges = this.edges.filter(e => e.source !== node.id);

        // 這則圖文訊息展開出來的節點（含之前改接時被斷開的），重設後沒有任何連線就刪掉
        const autoMade = (n) => n && n.type !== NodeTypes.MESSAGE_IMAGEMAP && typeof n.data?.label === 'string' && /^🗺️ \d+ - /.test(n.data.label);
        const orphanIds = this.nodes.filter(n => {
            if (!autoMade(n)) return false;
            if (!formerTargets.has(n.id) && n.data.expandedFrom !== node.id) return false;
            return !this.edges.some(e => e.source === n.id || e.target === n.id);
        }).map(n => n.id);
        this.edges.filter(e => orphanIds.includes(e.source) || orphanIds.includes(e.target)).forEach(removeEdgeDom);
        this.edges = this.edges.filter(e => !orphanIds.includes(e.source) && !orphanIds.includes(e.target));
        this.nodes = this.nodes.filter(n => !orphanIds.includes(n.id));
        orphanIds.forEach(id => { const el = document.getElementById(id); if (el) el.remove(); });

        node.data.actions = Array.isArray(current.actions) ? current.actions : [];
        node.data.altText = current.altText || node.data.altText;
        node.data.title = current.altText || node.data.title;
        node.data.baseSize = current.baseSize || node.data.baseSize;
        node.data.isExpanded = false;
        const el = document.getElementById(node.id);
        if (el) { el.remove(); this.renderNode(node); }

        await this.expandImagemapButtons(node);
        this.updateMinimap();
        this.saveToLocalStorage();
        if (this.selectedNode === node.id) this.showNodeProperties(node.id);
        this.showImagemapDrift(node, { changed: false });
        toast.success('已照目前儲存的內容重新畫出區域');
    }

    /**
     * 路線 A：將畫布上的「關鍵字 → 回覆節點」一鍵發佈到 LM `/keyword/save` 立即生效
     */
    async showPublishKeywordsModal() {
        const { rules, skipped } = extractKeywordRulesFromFlow(this.nodes, this.edges);
        const { bsModal, body, footer } = this._createDomModal('發佈關鍵字規則至 LINE', 'bi-rocket-takeoff text-success');

        if (rules.length === 0) {
            const empty = document.createElement('div');
            empty.className = 'alert alert-info mb-0';
            empty.textContent = '畫布上目前沒有可發佈的「關鍵字 → 回覆節點（文字 / Flex / Imagemap）」連線。請先放置關鍵字節點並連到回覆節點。';
            body.appendChild(empty);
        } else {
            const intro = document.createElement('p');
            intro.className = 'small text-muted';
            intro.textContent = `即將同步 ${rules.length} 條關鍵字自動回覆到目前的 LINE 官方帳號（同名關鍵字將更新為畫布內容，立即生效）：`;
            body.appendChild(intro);

            const list = document.createElement('ul');
            list.className = 'list-group mb-3';
            for (const r of rules) {
                const li = document.createElement('li');
                li.className = 'list-group-item d-flex justify-content-between align-items-center';
                const left = document.createElement('div');
                const kw = document.createElement('strong');
                kw.textContent = r.keyword;
                const meta = document.createElement('div');
                meta.className = 'small text-muted';
                meta.textContent = `回覆類型：${r.replies.map((x) => x.type).join('、')}` + (r.addTags.length ? `｜自動貼標：${r.addTags.join(', ')}` : '');
                left.append(kw, meta);
                const badge = document.createElement('span');
                badge.className = 'badge bg-primary rounded-pill';
                badge.textContent = `${r.replies.length} 則`;
                li.append(left, badge);
                list.appendChild(li);
            }
            body.appendChild(list);
        }

        if (skipped.length > 0) {
            const warn = document.createElement('div');
            warn.className = 'alert alert-warning small mb-0';
            const title = document.createElement('div');
            title.className = 'fw-bold mb-1';
            title.textContent = `略過 ${skipped.length} 個節點：`;
            warn.appendChild(title);
            for (const s of skipped) {
                const row = document.createElement('div');
                row.textContent = `• ${s.keyword}：${s.reason}`;
                warn.appendChild(row);
            }
            body.appendChild(warn);
        }

        const cancelBtn = document.createElement('button');
        cancelBtn.type = 'button';
        cancelBtn.className = 'btn btn-secondary';
        cancelBtn.setAttribute('data-bs-dismiss', 'modal');
        cancelBtn.textContent = '關閉';
        footer.appendChild(cancelBtn);

        if (rules.length > 0) {
            const publishBtn = document.createElement('button');
            publishBtn.type = 'button';
            publishBtn.className = 'btn btn-success';
            publishBtn.textContent = `確認發佈 (${rules.length} 條)`;
            publishBtn.onclick = async () => {
                publishBtn.disabled = true;
                publishBtn.textContent = '發佈中...';
                let okCount = 0;
                for (const rule of rules) {
                    try {
                        const res = await api.post('/keyword/save', rule);
                        if (res && res.success) okCount++;
                    } catch (err) {
                        console.error('[FlowPublish] 發佈關鍵字失敗:', rule.keyword, err);
                    }
                }
                await dataLoader.reloadData('keyword');
                bsModal.hide();
                if (okCount === rules.length) {
                    toast.success(`已發佈 ${okCount} 條關鍵字規則並即時生效`);
                } else {
                    toast.warning(`已發佈 ${okCount} / ${rules.length} 條規則，部分失敗請查看主控台`);
                }
            };
            footer.appendChild(publishBtn);
        }

        bsModal.show();
    }

    /**
     * 路線 A：顯示目前 OA 的分眾圖文選單入口（含 IP 產品分眾如 ip:vip），可一鍵放上畫布展開
     */
    async showSegmentedEntriesModal() {
        showLoader('載入分眾選單規則...');
        try {
            const [rules, richmenus] = await Promise.all([
                dataLoader.reloadData('segmentedRules'),
                dataLoader.loadRichmenus(),
            ]);
            const entries = summarizeSegmentedEntryRules(rules, richmenus);
            const { bsModal, body, footer } = this._createDomModal('分眾圖文選單入口總覽', 'bi-layers text-info');

            if (entries.length === 0) {
                const empty = document.createElement('div');
                empty.className = 'alert alert-info mb-0';
                empty.textContent = '目前尚未設定分眾圖文選單規則（所有好友皆顯示預設選單）。可至主後台「分眾圖文選單」新增標籤或產品分眾（例如 ip:vip）。';
                body.appendChild(empty);
            } else {
                const list = document.createElement('div');
                list.className = 'list-group';
                for (const entry of entries) {
                    const row = document.createElement('div');
                    row.className = 'list-group-item d-flex justify-content-between align-items-center gap-2';

                    const info = document.createElement('div');
                    const line1 = document.createElement('div');
                    const priBadge = document.createElement('span');
                    priBadge.className = 'badge bg-dark me-2';
                    priBadge.textContent = `#${entry.priority}`;
                    const condBadge = document.createElement('span');
                    condBadge.className = `badge me-2 ${entry.kind === 'segment' ? 'bg-info text-dark' : 'bg-secondary'}`;
                    condBadge.textContent = entry.kind === 'segment' ? `產品分眾 ${entry.conditionText}` : `標籤 ${entry.conditionText}`;
                    const menuName = document.createElement('strong');
                    menuName.textContent = `→ ${entry.richMenuName}`;
                    line1.append(priBadge, condBadge, menuName);
                    info.appendChild(line1);

                    const addBtn = document.createElement('button');
                    addBtn.type = 'button';
                    addBtn.className = 'btn btn-sm btn-outline-primary flex-shrink-0';
                    addBtn.textContent = '放到畫布';
                    addBtn.onclick = async () => {
                        bsModal.hide();
                        const cx = (this.container ? this.container.scrollLeft : 0) / (this.canvasZoom || 1) + 80 + this.nodes.length * 30;
                        const cy = (this.container ? this.container.scrollTop : 0) / (this.canvasZoom || 1) + 120 + this.nodes.length * 25;
                        const node = this.addNode('richmenu', { x: cx, y: cy });
                        if (node) {
                            const details = await dataLoader.loadRichmenuDetails(entry.richMenuId);
                            if (details) {
                                node.data = { ...node.data, ...details, richmenuId: details.richMenuId, label: `[${entry.conditionText}] ${details.name}` };
                                const existingEl = document.getElementById(node.id);
                                if (existingEl) existingEl.remove();
                                this.renderNode(node);
                                await this.expandRichmenuButtons(node);
                                toast.success(`已將「${details.name}」放上畫布並展開按鈕`);
                            }
                        }
                    };

                    row.append(info, addBtn);
                    list.appendChild(row);
                }
                body.appendChild(list);
            }

            const closeBtn = document.createElement('button');
            closeBtn.type = 'button';
            closeBtn.className = 'btn btn-secondary';
            closeBtn.setAttribute('data-bs-dismiss', 'modal');
            closeBtn.textContent = '關閉';
            footer.appendChild(closeBtn);
            bsModal.show();
        } catch (err) {
            console.error('載入分眾規則失敗:', err);
            toast.error('無法載入分眾選單規則');
        } finally {
            hideLoader();
        }
    }

    /**
     * 路線 A：顯示目前流程的版本歷史並支援一鍵還原
     */
    async showVersionHistoryModal() {
        if (!this.flowId) {
            toast.warning('請先儲存或載入一個流程，才能檢視版本歷史');
            return;
        }
        showLoader('載入版本歷史...');
        try {
            const res = await api.get(`/flow/versions/${encodeURIComponent(this.flowId)}`);
            const versions = Array.isArray(res?.versions) ? res.versions : [];
            const { bsModal, body, footer } = this._createDomModal(`版本歷史（${this.flowName || this.flowId}）`, 'bi-clock-history text-primary');

            if (versions.length === 0) {
                const empty = document.createElement('div');
                empty.className = 'alert alert-info mb-0';
                empty.textContent = '尚無歷史版本紀錄（每次儲存會自動保留 30 天快照）。';
                body.appendChild(empty);
            } else {
                const list = document.createElement('div');
                list.className = 'list-group';
                for (const v of versions) {
                    const row = document.createElement('div');
                    row.className = 'list-group-item d-flex justify-content-between align-items-center gap-2';

                    const info = document.createElement('div');
                    const timeEl = document.createElement('div');
                    timeEl.className = 'fw-semibold';
                    timeEl.textContent = v.updatedAt ? new Date(v.updatedAt).toLocaleString('zh-TW') : v.timestamp;
                    const meta = document.createElement('div');
                    meta.className = 'small text-muted';
                    meta.textContent = `${v.name || '未命名流程'}｜${v.nodeCount || 0} 節點 / ${v.edgeCount || 0} 連線`;
                    info.append(timeEl, meta);

                    const restoreBtn = document.createElement('button');
                    restoreBtn.type = 'button';
                    restoreBtn.className = 'btn btn-sm btn-outline-primary flex-shrink-0';
                    restoreBtn.textContent = '還原此版本';
                    restoreBtn.onclick = async () => {
                        showLoader('還原版本中...');
                        try {
                            const snap = await api.get(`/flow/version/${encodeURIComponent(this.flowId)}/${encodeURIComponent(v.timestamp)}`);
                            if (!snap?.flow) throw new Error('版本資料不存在');
                            this.flowName = snap.flow.name || this.flowName;
                            this.nodes = snap.flow.nodes || [];
                            this.edges = snap.flow.edges || [];
                            this.renderAll();
                            this.isDirty = true;
                            bsModal.hide();
                            toast.success('已還原版本到畫布（按「儲存」可覆寫為最新版本）');
                        } catch (err) {
                            toast.error('還原版本失敗：' + (err.message || err));
                        } finally {
                            hideLoader();
                        }
                    };

                    row.append(info, restoreBtn);
                    list.appendChild(row);
                }
                body.appendChild(list);
            }

            const closeBtn = document.createElement('button');
            closeBtn.type = 'button';
            closeBtn.className = 'btn btn-secondary';
            closeBtn.setAttribute('data-bs-dismiss', 'modal');
            closeBtn.textContent = '關閉';
            footer.appendChild(closeBtn);
            bsModal.show();
        } catch (err) {
            console.error('載入版本歷史失敗:', err);
            toast.error('無法載入版本歷史');
        } finally {
            hideLoader();
        }
    }
}

// 匯出供全域使用
export default FlowDesigner;

// =================================================================
// 🎯 pageInit - 頁面初始化函數（支援主頁面導航）
// =================================================================

/**
 * Flow Designer 頁面初始化函數
 * 
 * 用途：
 * 1. 讓 Flow Designer 可以從主頁面（index.html）導航進入
 * 2. 防止重複初始化
 * 3. 與其他 builder (richmenu, flex, imagemap) 保持一致
 * 
 * 呼叫時機：
 * - 從主頁面點擊「視覺化流程設計」
 * - 直接訪問 flow_designer_full.html
 * - 從其他頁面跳轉回來
 */
export async function pageInit() {

    // 防止重複初始化
    if (window._flowDesignerInitialized) {
        return;
    }

    // 開頁要等 LIFF、帳號、各種資料，這段時間畫面是空的，先顯示載入中（結束一定收掉）
    showLoader('流程設計器載入中...');
    try {
        // LIFF 初始化（取得 Bearer token 供 API 使用）
        // ⚠️ 注意：此頁從主頁以新分頁開啟，不可呼叫 liff.login()（會重定向離開本頁）。
        // 若在 LINE App 內且已登入：取得 profile 並更新 userId。
        // 若在桌機瀏覽器：略過登入，依賴主頁面已存入 localStorage 的 userId。
        if (configLiffId && typeof liff !== 'undefined') {
            try {
                const liffTimeout = new Promise((_, reject) =>
                    setTimeout(() => reject(new Error('LIFF init timeout')), 3000)
                );
                await Promise.race([liff.init({ liffId: configLiffId }), liffTimeout]);

                if (liff.isLoggedIn()) {
                    // 已登入（LINE App 環境）：取得最新 profile
                    const profile = await liff.getProfile();
                    if (profile?.userId) setUserId(profile.userId);
                }
                // 未登入（桌機瀏覽器）：不呼叫 liff.login()，讓 getUserId() 從 localStorage 讀取
            } catch (liffErr) {
                // 非 LIFF 環境或超時 — 繼續，依賴 localStorage userId
                console.warn('[Flow Designer] LIFF init skipped:', liffErr.message);
            }
        }

        // API 要靠 LIFF 的 access token。這個分頁沒有登入時，後面每個請求都會 401，
        // 與其跳出一串「登入已過期」，先講清楚怎麼做。
        const isLocal = ['localhost', '127.0.0.1'].includes(window.location.hostname);
        let liffReady = false;
        try { liffReady = typeof liff !== 'undefined' && liff.isLoggedIn(); } catch { liffReady = false; }
        if (!isLocal && !liffReady) {
            toast.warning('流程設計器沒有拿到登入資訊。請回到 LINE 管理後台重新整理（確認已登入）後，再從選單開啟流程設計器。');
        }

        // 初始化選擇器
        await initializeFlowSelectors();

        // 資料（Richmenu、Flex、Imagemap、關鍵字…）在 LIFF 初始化之後才載入，請求才會帶登入資訊
        await dataLoader.loadAllData();

        // 檢查容器是否存在
        const container = document.getElementById('flow-canvas');
        if (!container) {
            console.error('[Flow Designer] 找不到容器 #flow-canvas');
            return;
        }

        // 初始化 Flow Designer
        installFlowEventBridge();
        window.flowDesigner = new FlowDesigner('flow-canvas');

        // 標記已初始化
        window._flowDesignerInitialized = true;


    } catch (error) {
        console.error('❌ [Flow Designer] 初始化失敗:', error);
        window._flowDesignerInitialized = false;
    } finally {
        hideLoader();
    }
}

/**
 * 初始化 Flow Designer 的 Bot 和 Project 選擇器
 */
async function initializeFlowSelectors() {
    const botSelect = document.getElementById('flow-bot-select');
    const projectSelect = document.getElementById('flow-project-select');

    if (!botSelect) {
        return;
    }

    try {
        // 獲取 userId
        let userId = getUserId();

        // 如果沒有 userId，嘗試從 URL 參數獲取
        if (!userId) {
            const urlParams = new URLSearchParams(window.location.search);
            userId = urlParams.get('testUserId') || urlParams.get('userId');
        }

        if (!userId) {
            console.warn('[Flow Designer] 無法取得 userId');
            return;
        }

        // 載入 Bot 列表
        const botData = await api.get('/token/list');

        // 填充 Bot 下拉選單
        botSelect.innerHTML = '<option value="">選擇帳號...</option>'; // safe: static placeholder option
        Object.keys(botData).forEach(botName => {
            const option = document.createElement('option');
            option.value = botName;
            option.textContent = botName;
            botSelect.appendChild(option);
        });

        // 嘗試從 localStorage 獲取上次選擇的 Bot
        const savedBot = localStorage.getItem('flow_designer_bot');
        if (savedBot && botData[savedBot]) {
            botSelect.value = savedBot;
        } else if (Object.keys(botData).length > 0) {
            // 如果沒有保存的選擇，使用第一個
            botSelect.value = Object.keys(botData)[0];
        }

        // 同步選擇到後端
        if (botSelect.value) {
            await api.post('/token/set', { project: botSelect.value });
        }

        // Bot 切換事件
        botSelect.addEventListener('change', async (e) => {
            const newBot = e.target.value;
            if (!newBot) return;

            // 檢查是否有未保存的變更
            if (window.flowDesigner && window.flowDesigner.nodes.length > 0) {
                const confirmed = confirm(
                    `切換到「${newBot}」將會清除目前的流程畫布。\n\n` +
                    `不同 LINE@ 帳號的 Richmenu、Flex 等資源都不同，\n` +
                    `切換後將載入該帳號的資料。\n\n` +
                    `確定要切換嗎？`
                );
                if (!confirmed) {
                    // 恢復選擇
                    botSelect.value = localStorage.getItem('flow_designer_bot') || '';
                    return;
                }
            }

            try {
                // 保存選擇到 localStorage
                localStorage.setItem('flow_designer_bot', newBot);

                // 同步到後端
                await api.post('/token/set', { project: newBot });

                toast.info(`正在切換至 ${newBot}...`);

                // 清除所有節點和連線
                if (window.flowDesigner) {
                    // 清除畫布狀態
                    window.flowDesigner.nodes = [];
                    window.flowDesigner.edges = [];
                    window.flowDesigner.selectedNode = null;
                    window.flowDesigner.selectedNodes = [];
                    window.flowDesigner.flowId = null;  // 重置 flowId
                    window.flowDesigner.flowName = '未命名流程';  // 重置名稱

                    // 清除畫布上的 DOM 元素
                    if (window.flowDesigner.canvasContent) {
                        const existingNodes = window.flowDesigner.canvasContent.querySelectorAll('.flow-node');
                        existingNodes.forEach(node => node.remove());
                    }

                    // 清除連線
                    if (window.flowDesigner.svgLayer) {
                        window.flowDesigner.svgLayer.querySelectorAll('path.edge-path').forEach(p => p.remove());
                    }

                    // ✅ 清除 localStorage 中的舊流程草稿 (正確的 key)
                    localStorage.removeItem('flow_designer_draft');

                    // ✅ 清除 dataLoader 快取並重新載入新 Bot 的資料
                    if (window.dataLoader) {
                        window.dataLoader.clearCache();
                        await window.dataLoader.loadAllData();
                    }

                    // 不再調用 reloadFlow，因為那會從 localStorage 載入舊資料
                    // 畫布已清空，等待用戶新建流程或右鍵添加節點

                    toast.success(`已切換至 ${newBot}，畫布已清空`);
                }
            } catch (err) {
                console.error('❌ 切換 LINE@ 失敗:', err);
                toast.error('切換失敗，請稍後再試');
            }
        });

        // Project 選擇器 (目前是 placeholder，未來擴充)
        if (projectSelect) {
            projectSelect.addEventListener('change', (e) => {
                const newProject = e.target.value;
                // 未來實作：根據專案過濾流程
            });
        }


    } catch (err) {
        console.error('❌ [Flow Designer] 無法載入選擇器:', err);
    }
}

// 自動執行初始化（如果直接訪問此頁面）
if (typeof window !== 'undefined') {
    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', pageInit);
    } else {
        // DOM 已載入，立即執行
        pageInit();
    }
}

