/**
 * 關鍵字匹配邏輯
 */
/**
 * @param {{typed?: boolean}} [opts] typed：客人在聊天室打字（跳過「只限按鈕」的關鍵字）；
 *   不帶 = Rich Menu 按鈕的 lm:reply，全部都找。
 */
export function findMatchingKeyword(message, keywordList, { typed = false } = {}) {
    if (!message || !keywordList || !Array.isArray(keywordList)) {
        return null;
    }

    const trimmedMsg = message.trim();
    if (!trimmedMsg) return null;

    // 支援逗號分隔的多個關鍵字，且均為不區分大小寫
    for (const item of keywordList) {
        if (!item.keyword) continue;
        if (typed && item.buttonOnly === true) continue;

        // 分割可能存在的逗號
        const keywords = item.keyword.split(/[,，]/);

        for (let kw of keywords) {
            kw = kw.trim();
            if (!kw) continue;

            // 1. 精確匹配 (不區分大小寫)
            if (kw.toLowerCase() === trimmedMsg.toLowerCase()) {
                return item;
            }
        }
    }

    // 2. 模糊匹配 (未來可選)
    return null;
}
