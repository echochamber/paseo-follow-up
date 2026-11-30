// The reply box's `/` list opening below the box (the-slash-list-floats) asks the agent card holding it to let it out:
// the card normally clips what draws past it, so while the list is open below, it draws past its edge and above the
// cards after it, as it does for its ? hint. Kept in its own module so the card and the reply box share it without a
// cycle.
import { createContext } from "react";

/** Set by the agent card; the list calls it with true while it's open below the box, false when it closes or moves. */
export const LetListOut = createContext<((out: boolean) => void) | null>(null);

/**
 * Set by the panel's column slot holding a card: each slot is its own stacking context, so a card drawing past its
 * edge (an open `/` list below the box, its ? hint) asks its slot to rise over the slots after it while it's out.
 */
export const RaiseSlot = createContext<((up: boolean) => void) | null>(null);
