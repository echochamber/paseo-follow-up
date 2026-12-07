/**
 * A host composer's text, read one way everywhere (invariant 299, hermes-sees-what-v8-sees). Paseo types a composer's
 * `prompt` as a string, but 2026-12-07 the Android app handed Follow-up a composer whose `prompt` was undefined, and
 * the question card's `composer?.prompt.includes(…)` threw on every Catch up card that asked something. So a composer
 * is typed here as the host may really hand it over, `prompt` unknown, and every read goes through `composerText`
 * (tests/composer-text.test.ts fails on a bare `.prompt` read in the client).
 */
export type HostComposer = { readonly prompt?: unknown };

/** The composer's draft text: a string, `""` when the composer or its text is missing. */
export function composerText(composer: HostComposer | null | undefined): string {
  const prompt = composer?.prompt;
  return typeof prompt === "string" ? prompt : "";
}

/**
 * Whether Follow-up can read this composer's text. One it can't is treated as no composer at all: Put in chat falls back
 * to Copy and the reply box keeps its own words, rather than inserting at the wrong place or taking "" as an edit that
 * wipes the box.
 */
export function readsText(composer: HostComposer | null | undefined): boolean {
  return typeof composer?.prompt === "string";
}
