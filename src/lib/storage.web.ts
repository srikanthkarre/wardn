// Web: the browser's own localStorage (undefined during any server render).
export const storage: Storage | undefined =
  typeof window !== 'undefined' ? window.localStorage : undefined;
