<script lang="ts">
  // Install on an RM-08 (rm08install.svelte.ts; BACKUP-16, UPD-34): the RT-950 Pro's flow over the RM-08's USB.
  // 1. the whole-chip backup through the reader image, saved first (it holds stock's settings too),
  // 2. the update file's RM-08 entry: its .binX through the bootloader, its SPI parts once Ferrite runs.
  import { rm08install as R } from "../rm08install.svelte";
  import { rm08panel, rm08Firmware } from "../rm08panel.svelte";
  import { radio } from "../radio.svelte";
  import Rm08Progress from "./Rm08Progress.svelte";
  import Rm08FfwPick from "./Rm08FfwPick.svelte";

  void R.load();
  const fw = $derived(rm08Firmware());
  const busy = $derived(!!R.running || !!rm08panel.busy);
  let supply = $state(false);
  let images: HTMLInputElement;
  let backupIn: HTMLInputElement;
  async function pickBackup(e: Event) {
    const el = e.currentTarget as HTMLInputElement;
    const files = Array.from(el.files ?? []);
    el.value = "";
    if (files.length) await R.pick("backup", files);
  }
  async function pickImages(e: Event) {
    const el = e.currentTarget as HTMLInputElement;
    const files = Array.from(el.files ?? []);
    el.value = "";
    if (files.length) await R.pick("image", files);
  }
  const kb = (n: number) => `${Math.round(n / 1024)} KB`;
</script>

<div class="page">
  <section class="card" aria-label="RM-08 install">
    <h1>Install Ferrite on the RM-08</h1>
    <p>
      Over the RM-08's USB-C DATA port, as the RT-950 Pro installs over its cable: Console backs up the whole radio first (its
      SPI flash, and the MCU's flash with stock's menu icons) through a read-only reader image, and nothing is written until
      you have saved that backup. Then Ferrite's image goes in through Radtel's bootloader, and its SPI parts once it runs.
    </p>
    <p class="sub">Each time the bootloader finishes, the radio switches itself off: Console says when to press its power key. On its stock firmware the radio can't start its bootloader by itself: Console asks you to hold EXIT and BAND while you switch it on.</p>
    <dl class="facts">
      <dt>Your radio</dt>
      <dd data-k="rm08-install-radio">{R.running ? "in Console's hands for this step" : fw === "ferrite" ? "Ferrite" : fw === "stock" ? "its stock firmware" : fw === "silent" ? "not answering (its bootloader, or off)" : "not connected (or running the reader): plug in its USB-C cable; Back up finds it"}</dd>
      <dt>Reader</dt>
      <dd>{R.reader ? R.reader.name : "none: choose ferrite-rm08-reader.binX below"}</dd>
    </dl>
  </section>


  <section class="card" aria-label="Whole-chip backup">
    <h2>1. Back up the whole radio</h2>
    <p class="sub">The reader goes in through the bootloader (it can't write: it has no write code), reads the MCU's flash twice and the SPI flash, checked against the radio's own CRC.</p>
    <div class="row">
      <button class="btn" class:primary={!R.backup} disabled={busy || !R.reader} onclick={() => R.backUp()}>Back up</button>
      <button class="btn" disabled={busy} onclick={() => backupIn.click()}>Use a backup I have…</button>
      <input bind:this={backupIn} type="file" accept=".fbin" hidden aria-label="RM-08 backup (.fbin)" onchange={pickBackup} />
    </div>
    <p class="sub">Already backed up this radio (on stock, before Ferrite)? Choose that .fbin and go straight to Install: the radio can be on stock or waiting in its bootloader.</p>
    {#if R.backup && R.backupFrom === "file"}
      <dl class="facts" data-k="rm08-backup-file">
        <dt>Backup</dt><dd>{R.backup.name}</dd>
        <dt>Radio ID</dt><dd class="mono">{R.backup.uid || "not in the file"}</dd>
        <dt>SPI flash</dt><dd>{R.backup.chip || kb(R.backup.spi.length)}</dd>
      </dl>
      {#if R.backupProblems.length}<ul class="err">{#each R.backupProblems as p, i (i)}<li>{p}</li>{/each}</ul>{/if}
      {#if R.leftover}<p class="warn">This backup holds Ferrite's data, not stock's.</p>{/if}
    {/if}
    {#if R.error && R.errorAt === "restore"}<p class="err">{R.error}</p>{/if}
    <Rm08Progress job="backup" />
    {#if R.backup && R.backupFrom === "taken"}
      <dl class="facts" data-k="rm08-backup">
        <dt>Radio ID</dt><dd class="mono">{R.backup.uid}</dd>
        <dt>SPI flash</dt><dd>{R.backup.chip} (SHA-256 {R.check?.sha256.slice(0, 16)}…)</dd>
        <dt>MCU flash</dt><dd>{kb(R.backup.mcu.length)}, with stock's menu icons</dd>
      </dl>
      {#if R.backupProblems.length}<ul class="err">{#each R.backupProblems as p, i (i)}<li>{p}</li>{/each}</ul>{/if}
      {#if R.leftover}<p class="warn" data-k="rm08-leftover">This chip holds an earlier Ferrite install's data: it isn't a backup of stock. Keep the backup you took before Ferrite was first installed.</p>{/if}
      <div class="row">
        <button class="btn" class:primary={!R.saved} disabled={busy} onclick={() => R.save()}>Save the backup…</button>
        {#if R.downloaded && !R.saved}<button class="btn" onclick={() => R.confirmSaved()}>I have the downloaded file</button>{/if}
        {#if R.saved}<span class="ok" data-k="rm08-saved">Saved: {R.savedAs}</span>{/if}
      </div>
    {/if}
  </section>

  <section class="card" aria-label="Install">
    <h2>2. Install</h2>
    <Rm08FfwPick />
    {#if R.leftover}
      <label class="check"><input type="checkbox" bind:checked={R.eraseOk} aria-label="Erase the earlier install's data" /> Erase the earlier install's data first (settings, channels, logs; not calibration, the trims, the SSB patch or the parts), with the restorer image.</label>
    {/if}
    <label class="check" data-k="rm08-install-supply"><input type="checkbox" bind:checked={supply} aria-label="The supply gives 13.8 V" /> The radio is on a 13.8 V supply (at least 11.5 V) that won't be switched off during the install.</label>
    {#if R.installBlock && R.step.install !== "done"}<p class="sub" data-k="rm08-install-block">{R.installBlock}</p>{/if}
    <div class="row">
      <button class="btn primary" disabled={busy || !!R.installBlock || (!supply && !R.ferriteIn)} onclick={() => R.install()}>{R.ferriteIn ? "Finish the install (its SPI parts)" : "Install Ferrite"}</button>
    </div>
    <Rm08Progress job="install" />
    {#if R.step.install === "done"}
      <div class="good-box" role="region" aria-label="Installed"><p><strong>Done.</strong> Ferrite runs with its SPI parts; Console connects to it.</p></div>
    {/if}
  </section>

  <details class="card">
    <summary>Advanced: the reader and restorer images</summary>
    <p class="sub">The RM-08's reader (ferrite-rm08-reader.binX) and restorer (ferrite-rm08-restorer.binX), when this copy of Console doesn't include them.</p>
    <div class="row">
      <button class="btn" onclick={() => images.click()}>Choose images…</button>
      <input bind:this={images} type="file" accept=".binX,.binx" multiple hidden aria-label="RM-08 reader or restorer" onchange={pickImages} />
    </div>
    <p class="sub">Reader: {R.reader?.name ?? "none"}. Restorer: {R.restorer?.name ?? "none"}.</p>
    {#each R.fileNotes as n, i (i)}<p class="sub">{n}</p>{/each}
  </details>
  {#if radio.error && !R.running}<p class="sub">{radio.error}</p>{/if}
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
    margin: 0 0 8px;
    font-size: 15px;
  }
  p {
    margin: 6px 0;
  }
  .sub {
    color: var(--sub);
  }
  .facts {
    display: grid;
    grid-template-columns: max-content 1fr;
    gap: 4px 14px;
    margin: 10px 0 0;
  }
  dt {
    color: var(--sub);
  }
  dd {
    margin: 0;
  }
  .mono {
    font-family: var(--mono, monospace);
  }
  .row {
    display: flex;
    gap: 8px;
    align-items: center;
    flex-wrap: wrap;
    margin-top: 8px;
  }
  .check {
    display: flex;
    gap: 8px;
    align-items: flex-start;
    margin-top: 10px;
  }
  .ok {
    color: var(--green);
  }
  .warn {
    color: var(--amber);
  }
  .err {
    color: var(--red);
  }
  .good-box {
    margin-top: 10px;
    padding: 10px 14px;
    border: 1px solid var(--green);
    border-radius: 8px;
  }
  summary {
    cursor: pointer;
    font-weight: 600;
  }
</style>
