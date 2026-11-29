/**
 * The reply draft's pure parts (client/reply-draft.ts, a-reply-draft-is-kept): the storage key, the bound, and the
 * two-way sync between the box and the agent's composer.
 */

/** Drafts kept in memory at once (the newest agents); older ones still read back from storage. */
export const DRAFT_AGENTS = 40;
export const draftTextKey = (agentId: string) => `follow-up.reply-draft.${agentId}`;
/** How many of the box's own recent writes it recognises when they come back from the composer. */
const ECHOES = 64;

/**
 * Keeps the reply box and the agent's composer on one text without dropping a keystroke. The box's own state is what
 * the developer types into; each change is written to the composer at once (`local`). The composer tells us its text
 * whenever it changes (`incoming`), and that includes the box's own writes coming back, possibly late and out of
 * order while typing fast or composing with an IME. Those echoes are ignored; only text the box never wrote (an edit
 * in the chat's composer, a Send there) replaces the box's text.
 */
export class DraftSync {
  private recent: string[] = [];
  constructor(private readonly write: (text: string) => void) {}
  /** The developer changed the box: remember it, then write it through. */
  local(text: string): void {
    this.recent.push(text);
    if (this.recent.length > ECHOES) this.recent.splice(0, this.recent.length - ECHOES);
    this.write(text);
  }
  /** The composer's text now. Returns the box's new text, or null to keep what it has. */
  incoming(prompt: string, current: string): string | null {
    if (prompt === current) return null;
    if (this.recent.includes(prompt)) return null;
    // An edit from the other side: it wins, and the box's echoes before it are stale.
    this.recent = [];
    return prompt;
  }
  /** Sent from the box: the composer is cleared too. */
  clear(): void { this.local(""); }
}
