// js/canvas.module.js

export const CanvasHelper = (() => {
    let canvas = null;
    let ctx = null;
    let scaleFactor = 1;
    let img = null;
  
    function init(c, context, scale, image) {
      if (!c || !context) {
        console.error("[CanvasHelper] 初始化失敗：canvas 或 context 為 null");
        return;
      }
      canvas = c;
      ctx = context;
      scaleFactor = scale;
      img = image;
    }
  
    function clearCanvas() {
      ctx.clearRect(0, 0, canvas.width, canvas.height);
    }
  
    function drawRectangles(areas = []) {
      areas.forEach((area, index) => {
        const { x, y, width, height } = area.area;
        const sx = x * scaleFactor;
        const sy = y * scaleFactor;
        const sw = width * scaleFactor;
        const sh = height * scaleFactor;
  
        ctx.fillStyle = "rgba(255, 0, 0, 0.3)";
        ctx.fillRect(sx, sy, sw, sh);
  
        ctx.strokeStyle = "#ff0000";
        ctx.lineWidth = 2;
        ctx.strokeRect(sx, sy, sw, sh);
  
        ctx.fillStyle = "#ff0000";
        ctx.font = "bold 24px Arial";
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        ctx.fillText(index + 1, sx + sw / 2, sy + sh / 2);
      });
    }
  
    function redrawCanvasWithAreas(areas = []) {
      if (!ctx || !canvas) {
        console.error("[CanvasHelper] redrawCanvasWithAreas：尚未初始化 canvas 或 context");
        return;
      }
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
      drawRectangles(areas);
    }
  
    /**
     * 找出 (x, y) 落在哪一個區塊裡，回傳索引；沒有就 -1。
     *
     * 區塊是畫在 canvas 上的像素，不是 DOM 元素，所以點擊要自己做命中判斷。
     * 由後往前找：畫在後面的蓋在上面，重疊時要拿到看得見的那一個。
     * 座標是圖片原始座標（呼叫端已經把滑鼠位置換算過）。
     *
     * @param {Array<object>} areas 區塊清單
     * @param {number} x 圖片座標 x
     * @param {number} y 圖片座標 y
     * @returns {number} 索引，找不到為 -1
     */
    function findAreaAt(areas, x, y) {
      if (!Array.isArray(areas) || !Number.isFinite(x) || !Number.isFinite(y)) return -1;
      for (let i = areas.length - 1; i >= 0; i--) {
        const a = areas[i] && areas[i].area;
        if (!a) continue;
        if (x >= a.x && x < a.x + a.width && y >= a.y && y < a.y + a.height) return i;
      }
      return -1;
    }

    function isOverlap(a, b) {
      const r1 = a.area;
      const r2 = b.area;
      return (
        r1.x < r2.x + r2.width &&
        r1.x + r1.width > r2.x &&
        r1.y < r2.y + r2.height &&
        r1.y + r1.height > r2.y
      );
    }
  
    return {
      init,
      clearCanvas,
      drawRectangles,
      redrawCanvasWithAreas,
      findAreaAt,
      isOverlap
    };
  })();