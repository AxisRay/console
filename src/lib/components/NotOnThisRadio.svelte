<script lang="ts">
  // A page made for the RT-950 Pro, opened while another radio is connected (core model.rs): the reason in place of
  // its flows, so nothing is started that the radio can't do (the RM-08 has no UART bootloader: its updates take a
  // .binX through Radtel's USB HID bootloader). Not connected, or the radio can: the page as it is.
  import type { Snippet } from "svelte";
  import { radio } from "../radio.svelte";
  import type { RadioModel } from "../core";

  let { can, why, children }: { can: (m: RadioModel) => boolean; why: (m: RadioModel) => string; children: Snippet } = $props();
  const m = $derived(radio.model);
</script>

{#if m && !can(m)}
  <div class="page">
    <section class="card" data-k="not-on-this-radio">
      <h2>Not for the {m.name}</h2>
      <p>{why(m)}</p>
    </section>
  </div>
{:else}
  {@render children()}
{/if}

<style>
  .page {
    padding: 16px 20px;
    max-width: 760px;
  }
  .card {
    border: 1px solid var(--line);
    border-radius: 10px;
    padding: 14px 18px;
    background: var(--surface);
  }
  h2 {
    margin: 0 0 8px;
    font-size: 17px;
  }
  p {
    margin: 0;
    color: var(--sub);
  }
</style>
