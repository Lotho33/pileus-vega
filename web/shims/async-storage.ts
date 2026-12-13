// AsyncStorage on the web build: localStorage (the TV keeps it per app).
const ls = (): Storage | null => {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
};

const AsyncStorage = {
  async getItem(k: string): Promise<string | null> {
    return ls()?.getItem(k) ?? null;
  },
  async setItem(k: string, v: string): Promise<void> {
    ls()?.setItem(k, v);
  },
  async removeItem(k: string): Promise<void> {
    ls()?.removeItem(k);
  },
  async getAllKeys(): Promise<string[]> {
    const s = ls();
    const out: string[] = [];
    for (let i = 0; s && i < s.length; i++) {
      out.push(s.key(i)!);
    }
    return out;
  },
  async multiGet(keys: string[]): Promise<[string, string | null][]> {
    return keys.map(k => [k, ls()?.getItem(k) ?? null]);
  },
  async multiSet(pairs: [string, string][]): Promise<void> {
    pairs.forEach(([k, v]) => ls()?.setItem(k, v));
  },
  async multiRemove(keys: string[]): Promise<void> {
    keys.forEach(k => ls()?.removeItem(k));
  },
  async clear(): Promise<void> {
    ls()?.clear();
  },
};

export default AsyncStorage;
