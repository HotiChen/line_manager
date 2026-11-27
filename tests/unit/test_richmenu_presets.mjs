import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { RICHMENU_LAYOUT_PRESETS, generatePresetAreas } from "../../helper/richmenu_presets.js";

function areasOverlap(a, b) {
  return !(
    a.x + a.width <= b.x ||
    b.x + b.width <= a.x ||
    a.y + a.height <= b.y ||
    b.y + b.height <= a.y
  );
}

describe("helper/richmenu_presets.js", () => {
  it("所有內建版型在 2500×1686 與 2500×843 下都無重疊且完整覆蓋面積", () => {
    const sizes = [
      [2500, 1686],
      [2500, 843],
    ];
    for (const preset of RICHMENU_LAYOUT_PRESETS) {
      for (const [w, h] of sizes) {
        const areas = generatePresetAreas(preset.id, w, h);
        assert.ok(areas.length >= 2, `${preset.id} 至少有 2 個區塊`);

        let totalArea = 0;
        for (let i = 0; i < areas.length; i++) {
          const b = areas[i].bounds;
          assert.ok(Number.isInteger(b.x) && b.x >= 0);
          assert.ok(Number.isInteger(b.y) && b.y >= 0);
          assert.ok(Number.isInteger(b.width) && b.width > 0);
          assert.ok(Number.isInteger(b.height) && b.height > 0);
          assert.ok(b.x + b.width <= w);
          assert.ok(b.y + b.height <= h);
          totalArea += b.width * b.height;

          for (let j = i + 1; j < areas.length; j++) {
            assert.equal(areasOverlap(b, areas[j].bounds), false, `${preset.id} 區塊 ${i} 與 ${j} 不可重疊`);
          }
          assert.equal(areas[i].action.type, "message");
          assert.ok(areas[i].action.label.length <= 20);
        }
        assert.equal(totalArea, w * h, `${preset.id} (${w}x${h}) 總面積應精確等於整張選單`);
      }
    }
  });

  it("各版型區塊數與上 1 下 2 幾何配置正確", () => {
    assert.equal(generatePresetAreas("grid-3x2").length, 6);
    assert.equal(generatePresetAreas("grid-2x2").length, 4);
    assert.equal(generatePresetAreas("grid-3x1").length, 3);
    assert.equal(generatePresetAreas("grid-2x1").length, 2);

    const top1Bottom2 = generatePresetAreas("top1-bottom2", 2500, 1686);
    assert.equal(top1Bottom2.length, 3);
    assert.deepEqual(top1Bottom2[0].bounds, { x: 0, y: 0, width: 2500, height: 843 });
    assert.deepEqual(top1Bottom2[1].bounds, { x: 0, y: 843, width: 1250, height: 843 });
    assert.deepEqual(top1Bottom2[2].bounds, { x: 1250, y: 843, width: 1250, height: 843 });
  });

  it("未知版型回傳空陣列；異常尺寸安全退回 2500×1686", () => {
    assert.deepEqual(generatePresetAreas("unknown"), []);
    const fallback = generatePresetAreas("grid-2x1", 0, -10);
    assert.equal(fallback.length, 2);
    assert.equal(fallback[0].bounds.width + fallback[1].bounds.width, 2500);
    assert.equal(fallback[0].bounds.height, 1686);
  });
});
