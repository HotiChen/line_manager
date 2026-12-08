/** 貼上節點時，關鍵字不能和畫布上已有的一樣（發佈時重複的會被默默略過）：加「-2」「-3」… */
export function uniqueKeyword(base, taken) {
  const used = new Set((taken || []).map(k => String(k || '').trim()).filter(Boolean));
  const b = String(base || '').trim();
  if (!b || !used.has(b)) return b;
  let i = 2;
  while (used.has(`${b}-${i}`)) i++;
  return `${b}-${i}`;
}
