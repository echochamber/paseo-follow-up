/**
 * The one Send for a send that waits on the developer (invariant 317, a-send-that-waits-on-you-has-its-send). A send
 * Auto-send won't make (an agent the developer hasn't messaged lately, Auto-send off, the backlog) is a Needs-you item
 * only, so wherever it shows, its Send is here: `useSendBatch` is the one path (`follow.send`, what happened in
 * `sendOutcome`'s words), `SendButton` the button on a card or page (NeedsYouList: Home's pane, Catch up, the panel,
 * phones; the new view's page), and a row's Send chip calls the same `useSendBatch` (client/row-chips.tsx).
 */
import { useCallback, useContext, useState } from "react";
import { useRoutedRpc as useRpc } from "./fleet";
import { useToast } from "@getpaseo/plugin/client/ui";
import { QueryClientContext } from "@tanstack/react-query";
import { sendRpc } from "../shared/contracts";
import { sendOutcome } from "../shared/sending";
import { sendButton } from "../shared/send-words";
import { agentName, type NeedItem } from "../shared/attention";
import type { ListWorkspace as Workspace } from "../shared/list";
import { overviewKey, workspaceKey } from "./keys";
import { Button, errorText, type Theme } from "./kit";

/** Sends the batch and returns what happened, in one sentence; throws only when the request itself failed. */
export function useSendBatch() {
  const send = useRpc(sendRpc);
  // A list surface drawn outside a QueryClientProvider (a row's chips) still sends; it just has no cache to refresh.
  const cache = useContext(QueryClientContext);
  return useCallback(async (workspaceId: string, batchId: string) => {
    try { return sendOutcome(await send({ workspaceId, batchId }), batchId); }
    finally { void cache?.invalidateQueries({ queryKey: workspaceKey(workspaceId) }); void cache?.invalidateQueries({ queryKey: overviewKey }); }
  }, [send, cache]);
}

/** The send's button: filled (it waits on the developer), disabled with its blocker as the hint when the server would refuse. */
export function SendButton({ w, item, theme, compact, busy = false, after }: { w: Pick<Workspace, "id" | "mainAgentTitle">; item: Extract<NeedItem, { kind: "send" }>; theme: Theme; compact: boolean;
  /** Another action on the same card is running. */ busy?: boolean; after?: () => void }) {
  const sendBatch = useSendBatch(); const toast = useToast();
  const [sending, setSending] = useState(false);
  const press = async () => {
    setSending(true);
    try {
      const o = await sendBatch(w.id, item.batchId);
      if (o.tone === "error") toast.error(o.text); else toast.show(o.text, { variant: o.tone });
      after?.();
    } catch (e) { toast.error(errorText(e)); }
    finally { setSending(false); }
  };
  return <Button theme={theme} compact={compact} kind="primary" icon="Send" title={sendButton(item.what)} accessibilityLabel={`Send ${item.what} to ${agentName(w)}`}
    accessibilityHint={item.blocker ?? undefined} loading={sending} disabled={busy || sending || !!item.blocker} onPress={() => void press()} />;
}
