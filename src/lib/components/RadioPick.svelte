<script lang="ts">
  // Step one on the pages that ask what you have (Install, Update, Back to stock): the radio, as cards (radios.ts).
  // A connected radio (or an RM-08 found on USB) skips the pick: its own card alone, marked. What the page shows
  // for the chosen radio comes under it (radiopick.svelte.ts's slug).
  import RadioGrid from "./RadioGrid.svelte";
  import { RADIOS, radioCard } from "../radios";
  import { radioPick } from "../radiopick.svelte";
  import { radio } from "../radio.svelte";

  /** Smaller cards (the Update tab). */
  let { compact = false }: { compact?: boolean } = $props();

  const shown = $derived(radioPick.known ? [radioCard(radioPick.slug)].filter((r) => !!r) : RADIOS);
</script>

<section class="card pick" data-k="radio-pick">
  <h2>{radioPick.known ? "Your radio" : "Which radio is it?"}</h2>
  <RadioGrid {compact} radios={shown} value={radioPick.slug} onpick={(s) => radioPick.pick(s)} tag={radioPick.known ? (radio.model ? "Connected" : "Found on USB") : ""} />
</section>

<style>
  .pick {
    max-width: 760px;
    margin-bottom: 12px;
  }
  h2 {
    margin: 0 0 10px;
    font-size: 15px;
  }
</style>
