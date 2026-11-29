// React Native's global URLSearchParams (react-native/src/types/globals.d.ts) types its iterator as a plain
// IterableIterator, while @types/node 24 expects Node's disposable URLSearchParamsIterator. With both loaded, the global
// URL stops being assignable to node:url's URL, so `readFile(new URL(..., import.meta.url))` fails to type-check.
// Adding Node's iterator signature to the merged global interface makes the two agree again.
import type { URLSearchParams as NodeURLSearchParams } from "node:url";

declare global {
  interface URLSearchParams {
    [Symbol.iterator](): ReturnType<NodeURLSearchParams[typeof Symbol.iterator]>;
  }
}
