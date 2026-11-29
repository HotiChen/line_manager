/**
 * Rich Menu 常用版型預設（純函式，無 DOM 依賴）。
 *
 * 讓使用者（特別在手機或初次建立選單時）可一鍵產生無縫隙、不重疊的精準座標，
 * 再針對每個區塊點擊 ✏️ 套用動作或已連結產品功能（LM-4M）。
 */

export const RICHMENU_LAYOUT_PRESETS = Object.freeze([
  { id: 'grid-3x2', label: '六宮格 (3×2)', description: '上 3 格、下 3 格（最常用）' },
  { id: 'grid-2x2', label: '四宮格 (2×2)', description: '上 2 格、下 2 格' },
  { id: 'grid-3x1', label: '三格橫排 (1×3)', description: '單排 3 格（適合半高選單）' },
  { id: 'grid-2x1', label: '左右對分 (2格)', description: '左 1 格、右 1 格' },
  { id: 'top1-bottom2', label: '上 1 下 2', description: '上方主視覺 1 大格＋下方 2 格' },
]);

function splitSpan(total, parts) {
  const base = Math.floor(total / parts);
  const segments = [];
  let offset = 0;
  for (let i = 0; i < parts; i++) {
    const size = i === parts - 1 ? total - offset : base;
    segments.push({ start: offset, size });
    offset += size;
  }
  return segments;
}

function buildGrid(width, height, cols, rows) {
  const xs = splitSpan(width, cols);
  const ys = splitSpan(height, rows);
  const boundsList = [];
  for (const y of ys) {
    for (const x of xs) {
      boundsList.push({ x: x.start, y: y.start, width: x.size, height: y.size });
    }
  }
  return boundsList;
}

/**
 * 依指定版型與選單圖片尺寸產生精準、不重疊且完整覆蓋的區域陣列。
 *
 * @param {string} presetId 版型 ID（見 RICHMENU_LAYOUT_PRESETS）
 * @param {number} [width=2500] 選單寬度（px）
 * @param {number} [height=1686] 選單高度（px）
 * @returns {Array<{bounds: {x: number, y: number, width: number, height: number}, action: object}>}
 */
export function generatePresetAreas(presetId, width = 2500, height = 1686) {
  const w = Number.isFinite(width) && width > 0 ? Math.round(width) : 2500;
  const h = Number.isFinite(height) && height > 0 ? Math.round(height) : 1686;

  let boundsList = [];
  switch (presetId) {
    case 'grid-3x2':
      boundsList = buildGrid(w, h, 3, 2);
      break;
    case 'grid-2x2':
      boundsList = buildGrid(w, h, 2, 2);
      break;
    case 'grid-3x1':
      boundsList = buildGrid(w, h, 3, 1);
      break;
    case 'grid-2x1':
      boundsList = buildGrid(w, h, 2, 1);
      break;
    case 'top1-bottom2': {
      const rows = splitSpan(h, 2);
      const bottomCols = splitSpan(w, 2);
      boundsList = [
        { x: 0, y: rows[0].start, width: w, height: rows[0].size },
        { x: bottomCols[0].start, y: rows[1].start, width: bottomCols[0].size, height: rows[1].size },
        { x: bottomCols[1].start, y: rows[1].start, width: bottomCols[1].size, height: rows[1].size },
      ];
      break;
    }
    default:
      return [];
  }

  return boundsList.map((bounds, idx) => ({
    bounds,
    action: {
      type: 'message',
      label: `區塊 ${idx + 1}`,
      text: `區塊 ${idx + 1}`,
    },
  }));
}
