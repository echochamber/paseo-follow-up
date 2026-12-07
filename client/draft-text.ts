import { useCallback, useEffect, useRef, useState } from "react";
import { DraftSync, ownText, setOwnText } from "./reply-draft";
import { useComposer, useHostComposers, type UseComposers } from "./composers";
import { composerText } from "../shared/composer-text";

/**
 * The reply box's words for `agentId` (a-reply-draft-is-kept): the agent's composer draft when Paseo can reach it, so
 * the box and the chat show one text, else this agent's own kept words. Null agent: plain local state.
 * `set` is what typing calls; `clear` is a send. The box's own state is what it draws, so a keystroke is never lost to
 * a write coming back late (DraftSync).
 */
export function useDraftText(agentId: string | null, use: UseComposers | null = useHostComposers): { value: string; set: (text: string) => void; clear: () => void; shared: boolean } {
  const composer = useComposer({ agentId: agentId ?? "" }, use);
  const composerRef = useRef(composer); composerRef.current = composer;
  const read = () => !agentId ? "" : composer ? composerText(composer) : ownText(agentId);
  const [held, setHeld] = useState(() => ({ agentId, value: read() }));
  const value = held.agentId === agentId ? held.value : read();
  const valueRef = useRef(value); valueRef.current = value;
  const sync = useRef<DraftSync | null>(null);
  sync.current ??= new DraftSync(text => composerRef.current?.setPrompt(text));
  // A new agent: a fresh sync, so its echoes never match another agent's words.
  useEffect(() => { sync.current = new DraftSync(text => composerRef.current?.setPrompt(text)); if (held.agentId !== agentId) setHeld({ agentId, value: read() }); }, [agentId]); // eslint-disable-line react-hooks/exhaustive-deps
  // The composer changed: take an edit made there; ignore our own writes coming back.
  const prompt = composer ? composerText(composer) : undefined;
  useEffect(() => {
    if (prompt === undefined || !agentId) return;
    const next = sync.current!.incoming(prompt, valueRef.current);
    if (next === null) return;
    setOwnText(agentId, next);
    setHeld({ agentId, value: next });
  }, [prompt, agentId]);
  const set = useCallback((text: string) => {
    setHeld({ agentId, value: text });
    if (!agentId) return;
    setOwnText(agentId, text);
    if (composerRef.current) sync.current!.local(text);
  }, [agentId]);
  const clear = useCallback(() => set(""), [set]);
  return { value, set, clear, shared: !!composer };
}
