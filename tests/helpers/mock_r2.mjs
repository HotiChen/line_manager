/**
 * 記憶體版的 R2 bucket mock（只做 worker 真正用到的那幾個方法）。
 *
 * 跟 mock_kv.mjs 同樣的理由：傳空的 `env = {}` 會走到 fail-open 或提早 return，
 * 測不到真實行為，所以需要一個會記住東西的假 bucket。
 */

/**
 * 建立一個假的 R2 bucket。
 *
 * @param {object} [initial] 初始內容，key -> { body: Uint8Array|string, httpMetadata?: object, customMetadata?: object }
 * @returns {object} 具備 put／get／head／delete／list 的假 bucket，另有 _store 供斷言
 */
export function createMockR2(initial = {}) {
  const store = new Map();

  const toBytes = (body) => {
    if (body instanceof Uint8Array) return body;
    if (body instanceof ArrayBuffer) return new Uint8Array(body);
    return new TextEncoder().encode(String(body));
  };

  for (const [key, value] of Object.entries(initial)) {
    store.set(key, {
      bytes: toBytes(value.body ?? ''),
      httpMetadata: value.httpMetadata ?? {},
      customMetadata: value.customMetadata ?? {},
    });
  }

  const objectFor = (key, entry) => ({
    key,
    size: entry.bytes.byteLength,
    httpMetadata: entry.httpMetadata,
    customMetadata: entry.customMetadata,
    body: entry.bytes,
    arrayBuffer: async () => entry.bytes.buffer.slice(
      entry.bytes.byteOffset, entry.bytes.byteOffset + entry.bytes.byteLength),
  });

  return {
    async put(key, body, options = {}) {
      const entry = {
        bytes: toBytes(body),
        httpMetadata: options.httpMetadata ?? {},
        customMetadata: options.customMetadata ?? {},
      };
      store.set(key, entry);
      return objectFor(key, entry);
    },
    async get(key) {
      const entry = store.get(key);
      return entry ? objectFor(key, entry) : null;
    },
    async head(key) {
      const entry = store.get(key);
      if (!entry) return null;
      const obj = objectFor(key, entry);
      delete obj.body;
      return obj;
    },
    async delete(key) {
      store.delete(key);
    },
    async list({ prefix = '' } = {}) {
      const objects = [...store.entries()]
        .filter(([key]) => key.startsWith(prefix))
        .map(([key, entry]) => {
          const obj = objectFor(key, entry);
          delete obj.body;
          return obj;
        });
      return { objects, truncated: false };
    },
    _store: store,
  };
}
