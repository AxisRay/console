<script lang="ts">
  // Back to stock on an RM-08 (rm08install.svelte.ts; BACKUP-16.2): the restorer image through the bootloader writes
  // the whole-chip backup back into Ferrite's ranges (never calibration, the bootloader's fonts or the update area),
  // then stock's app goes in with its menu icons (Radtel's .binX and the backup's MCU dump). Ferrite itself refuses to
  // do it on the RM-08 (LINK-76.6).
  import { rm08install as R } from "../rm08install.svelte";
  import { rm08Firmware } from "../rm08panel.svelte";
  import Rm08Progress from "./Rm08Progress.svelte";

  void R.load();
  const fw = $derived(rm08Firmware());
  let supply = $state(false);
  async function picked(kind: "backup" | "stock" | "image", e: Event) {
    const el = e.currentTarget as HTMLInputElement;
    const files = Array.from(el.files ?? []);
    el.value = "";
    if (files.length) await R.pick(kind, files);
  }
</script>

<div class="page">
  <section class="card" aria-label="RM-08 back to stock">
    <h1>Back to stock (RM-08)</h1>
    <p>
      Console puts the restorer on the radio through Radtel's bootloader, writes your whole-chip backup back where Ferrite
      may have written (never calibration, the bootloader's fonts or the update area) and reads it back, then installs
      Radtel's firmware with stock's menu icons from your backup. Console doesn't include Radtel's firmware: use the .binX
      for your radio from Radtel.
    </p>

    <h2>1. Your files</h2>
    <div class="two">
      <label class="drop">
        <input type="file" accept=".fbin" hidden aria-label="RM-08 backup file" onchange={(e) => picked("backup", e)} />
        <span class="what">Your whole-chip backup (.fbin)</span>
        <span data-k="rm08-restore-backup">{R.backup ? `${R.backup.name} (radio ID ${R.backup.uid})` : "Click to choose"}</span>
      </label>
      <label class="drop">
        <input type="file" accept=".binX,.binx,.zip" hidden aria-label="Radtel's stock firmware for the RM-08" onchange={(e) => picked("stock", e)} />
        <span class="what">Radtel's stock firmware (.binX, or its zip)</span>
        <span>{R.stock ? R.stock.name : "Click to choose"}</span>
      </label>
    </div>
    {#if R.stockNotes.length}<ul class="sub" data-k="rm08-stock-notes">{#each R.stockNotes as n, i (i)}<li>{n}</li>{/each}</ul>{/if}
    {#if R.stockError}<p class="err" data-k="rm08-stock-error">{R.stockError}</p>{/if}
    <p class="sub">Restorer: {R.restorer?.name ?? "none"} <label class="btn small">Choose…<input type="file" accept=".binX,.binx" hidden aria-label="RM-08 restorer" onchange={(e) => picked("image", e)} /></label></p>

    <h2>2. The radio</h2>
    <p class="sub" data-k="rm08-restore-radio">{R.running ? "In Console's hands for this step" : fw === "ferrite" ? "Running Ferrite" : fw === "stock" ? "On its stock firmware" : fw === "silent" ? "Not answering (its bootloader, or off)" : "Not connected: connect it with USB (top bar)"}.</p>

    <h2>3. Back to stock</h2>
    {#if R.confirmUid && R.running !== "restore"}
      <div class="banner warn" role="group" aria-label="Confirm the radio">
        <p>Console can't tell which radio this backup is from. This radio's ID is <strong class="mono">{R.confirmUid}</strong>.</p>
        <label class="check">Type this radio's ID: <input class="mono" type="text" aria-label="This radio's ID" bind:value={R.typedUid} /></label>
      </div>
    {/if}
    <label class="check"><input type="checkbox" bind:checked={supply} aria-label="The supply gives 13.8 V" /> The radio is on a 13.8 V supply that won't be switched off until this says done.</label>
    {#if R.restoreBlock && R.step.restore !== "done"}<p class="sub" data-k="rm08-restore-block">{R.restoreBlock}</p>{/if}
    <div class="row">
      <button class="btn primary" disabled={!!R.running || !!R.restoreBlock || !supply || (!fw && !R.holds)} onclick={() => R.restore()}>Back to stock</button>
    </div>
    <Rm08Progress job="restore" />
    {#if R.step.restore === "done"}
      <div class="good-box" role="region" aria-label="Back on stock"><p><strong>Done.</strong> The radio runs its stock firmware with your stock data and its menu icons.</p></div>
    {/if}
  </section>
</div>

<style>
  .page {
    display: flex;
    flex-direction: column;
    gap: 16px;
    max-width: 760px;
  }
  h1 {
    margin: 0 0 8px;
    font-size: 18px;
  }
  h2 {
    margin: 22px 0 6px;
    font-size: 15px;
  }
  p {
    margin: 6px 0;
  }
  .sub {
    color: var(--sub);
  }
  .err {
    color: var(--red);
  }
  .mono {
    font-family: var(--mono, monospace);
  }
  .row {
    display: flex;
    gap: 8px;
    align-items: center;
    margin-top: 8px;
  }
  .check {
    display: flex;
    gap: 8px;
    align-items: center;
    flex-wrap: wrap;
    margin-top: 8px;
  }
  .two {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 8px;
  }
  .drop {
    display: flex;
    flex-direction: column;
    gap: 4px;
    padding: 16px;
    border: 1px dashed var(--line);
    border-radius: 8px;
    text-align: center;
    cursor: pointer;
    color: var(--sub);
    overflow-wrap: anywhere;
  }
  .drop .what {
    color: var(--text);
    font-weight: 600;
  }
  .banner.warn {
    margin-top: 10px;
    padding: 10px 14px;
    border: 1px solid var(--amber);
    border-radius: 8px;
  }
  .good-box {
    margin-top: 10px;
    padding: 10px 14px;
    border: 1px solid var(--green);
    border-radius: 8px;
  }
  @media (max-width: 600px) {
    .two {
      grid-template-columns: 1fr;
    }
  }
</style>
