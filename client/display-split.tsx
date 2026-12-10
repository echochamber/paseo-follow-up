// A resizable side pane whose share is a Display field. Home's detail pane and Catch up's queue rail use it
// (invariant 357).
import { type ReactNode, useEffect, useState } from "react";
import { useRpc, useSettings } from "@getpaseo/plugin/client";
import { useToast } from "@getpaseo/plugin/client/ui";
import { errorText } from "../shared/errors";
import type { Theme } from "./kit";
import { ResizableSplit } from "./split";
import { displayPreferences, displayRpc, writeDisplay, type DisplayClient } from "../shared/display";
import { subscribeDisplay } from "./display-store";

/** A resizable side pane whose share is a Display field (Home's detail pane, Catch up's queue rail). */
export function DisplaySplit({ theme, main, side, field, defaultFraction, range, minSide, minMain, label, testID }: {
  theme: Theme; main: ReactNode; side: ReactNode; field: "home_detail_fraction" | "catch_up_rail_fraction";
  defaultFraction: number; range: [number, number]; minSide: number; minMain: number; label: string; testID: string;
}) {
  const settings = useSettings(displayPreferences);
  const readDisplay = useRpc(displayRpc.read); const saveDisplay = useRpc(displayRpc.write);
  const toast = useToast();
  // The host's settings read paints first; the Display feed (an agent's set_display, another device) and this
  // device's own saves replace it. undefined = never set (the default); null = nothing pushed yet.
  const [pushed, setPushed] = useState<number | undefined | null>(null);
  useEffect(() => subscribeDisplay(values => setPushed(values[field])), [field]);
  const fraction = pushed !== null ? pushed : settings.status === "ready" ? settings.values[field] : undefined;
  const commit = (next: number) => {
    setPushed(next);
    const client: DisplayClient = { rpc: (contract, input) => (contract as unknown) === displayRpc.read ? readDisplay(input as never) : saveDisplay(input as never) };
    void writeDisplay(client, { [field]: next })
      .then(ok => { if (!ok) toast.error("Couldn't save the pane's width. It resets when this screen reopens."); })
      .catch(e => toast.error(errorText(e)));
  };
  return <ResizableSplit theme={theme} main={main} side={side} testID={testID} label={label}
    fraction={fraction} defaultFraction={defaultFraction} range={range} minSide={minSide} minMain={minMain} onCommit={commit} />;
}
