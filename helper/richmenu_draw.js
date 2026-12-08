/** Rich Menu 編輯頁畫框用的小工具（純計算） */

/** 把滑鼠位置限制在畫布裡（拖出圖外時框跟著貼在邊緣，不是停住不動） */
export function clampPoint(p, width, height) {
    return {
        x: Math.min(Math.max(p.x, 0), width),
        y: Math.min(Math.max(p.y, 0), height),
    };
}
