// Which radio the pages are for (radios.ts): the connected one (HELLO's model, or an RM-08 found on USB), else the
// owner's pick. The RT-950 Pro unless the RM-08 is picked; in the RM-08 tester build that pick is the RM-08 install's
// own (rm08install.chosen, kept for the visit), so its wizard and the pages agree. A release build has the RT-950 Pro
// only (the RM-08's card is locked) and none of the RM-08's state (vite.config.js rm08Off).
import { radio } from "./radio.svelte";
import { RM08_BUILD } from "./rm08build";
import { chooseRm08, rm08install } from "./rm08install.svelte";
import { radioCard } from "./radios";

class RadioPick {
  /** The radio's slug the pages are for. */
  get slug(): string {
    const m = radio.shownModel;
    if (m) return m.slug;
    return RM08_BUILD && (rm08install.holds || rm08install.chosen) ? "rm08" : "rt950";
  }
  /** A radio connected (or found on USB): no pick to make. */
  get known(): boolean {
    return !!radio.shownModel;
  }
  /** The owner picked a radio (a locked one is no pick). */
  pick(slug: string) {
    const r = radioCard(slug);
    if (!r || r.soon) return;
    if (RM08_BUILD) chooseRm08(slug === "rm08");
  }
}

export const radioPick = new RadioPick();
