// Native: persistent localStorage backed by expo-sqlite.
import 'expo-sqlite/localStorage/install';

export const storage: Storage | undefined = globalThis.localStorage;
