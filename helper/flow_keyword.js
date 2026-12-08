/** 貼上節點時，關鍵字不能和畫布上已有的一樣（發佈時重複的會被默默略過）：加「-2」「-3」… */
export function uniqueKeyword(base, taken) {
  const used = new Set((taken || []).map(k => String(k || '').trim()).filter(Boolean));
  const b = String(base || '').trim();
  if (!b || !used.has(b)) return b;
  let i = 2;
  while (used.has(`${b}-${i}`)) i++;
  return `${b}-${i}`;
}

/** 伺服器的關鍵字紀錄沒有 matchType 時當 exact；keyword 欄可用逗號放多個 */
export function findKeywordByText(text, list) {
  if (!text || !Array.isArray(list)) return null;
  return list.find(kw => {
    if (!kw || typeof kw.keyword !== 'string') return false;
    const mt = kw.matchType || 'exact';
    if (mt === 'exact') return kw.keyword.split(/[,，、]/).map(s => s.trim()).filter(Boolean).includes(text);
    if (mt === 'contains') return text.includes(kw.keyword);
    if (mt === 'regex') { try { return new RegExp(kw.keyword).test(text); } catch { return false; } }
    return false;
  }) || null;
}

/** 按鈕的 postback 是 lm:reply?key=X（寫回時關鍵字節點的樣子）→ 找回那個關鍵字 */
export function keywordFromPostback(data, list) {
  const m = /^lm:reply\?key=(.+)$/.exec(String(data || ''));
  if (!m) return null;
  let key;
  try { key = decodeURIComponent(m[1]); } catch { return null; }
  return findKeywordByText(key, list);
}
