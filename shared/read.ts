/**
 * One dismiss for what only needs acknowledging (invariant 318, `a-read-only-item-has-one-read`): an answer to the
 * developer's own question, an agent's update (a finished turn, a merged or closed PR), a notice. It is labelled Read
 * on every surface (Home, the sidebar, Catch up, the workspace view, phones, the pill and the agent tool's `read`),
 * and a click takes the item off the list at once; a refusal brings it back with a toast. An action the agent is told
 * about (a task card's Done) is not this: it sends something.
 */
export const READ_WORD = "Read";
export const READ_HINT = "Marks it read and takes it off the list; it stays in the history";
export const READ_FAILED = "Couldn't mark it read";
