<script lang="ts">
  // The Firmware page on an RM-08 (rm08panel.svelte.ts): its updates take a .binX through Radtel's USB bootloader,
  // not the RT-950 Pro's .ffw over the cable. Connected on Ferrite: the update ('U', then the bootloader). On its
  // stock firmware: the stock settings backup first, then Ferrite's .binX the same way. Silent (its bootloader):
  // the update again. Back to stock is Radtel's own .binX through the same update: Console never ships it.
  import { rm08panel, rm08Firmware } from "../rm08panel.svelte";
  import { radio } from "../radio.svelte";
  import { binxProblems, loadCore } from "../core";
  import { supplyCheck } from "../batteryGuard";
  import { rm08install as R } from "../rm08install.svelte";
  import Rm08FfwPick from "./Rm08FfwPick.svelte";
  import Rm08Progress from "./Rm08Progress.svelte";

  void R.load();
  // UPD-35: the language pack the radio holds, kept, once a file is chosen and Ferrite answers
  let askedFor: unknown = null;
  $effect(() => {
    const s = R.ffwSummary;
    if (fw === "ferrite" && s && askedFor !== R.ffwPicked && radio.connectedLink) {
      askedFor = R.ffwPicked;
      void R.languageFromRadio();
    }
  });

  const fw = $derived(rm08Firmware());
  const model = $derived(radio.shownModel);
  let file = $state<Uint8Array | null>(null);
  let name = $state("");
  let problems = $state<string[]>([]);
  let input: HTMLInputElement;

  // The supply before the update (UPD-29's guard for a fixed supply): Ferrite reads its volts; stock and the
  // bootloader can't say, so the owner confirms it.
  let mv = $state<number | null>(null);
  let confirmed = $state(false);
  $effect(() => {
    if (fw === "ferrite") void radio.power().then((p) => (mv = p && p.mv > 0 ? p.mv : null));
    else mv = null;
  });
  const minMv = $derived(model?.supply.kind === "fixed" ? model.supply.amber_mv : 11500);
  const supply = $derived(supplyCheck(mv, "updating", minMv));
  const noReading = $derived(
    fw === "ferrite"
      ? supply.level === "unknown"
        ? "Ferrite didn't report the supply's volts."
        : ""
      : fw === "stock"
        ? "On its stock firmware the radio can't tell Console its supply's volts."
        : "In its bootloader the radio can't tell Console its supply's volts.",
  );
  const powerOk = $derived(supply.level === "ok" || (supply.level === "unknown" && confirmed));

  async function pick(e: Event) {
    const el = e.currentTarget as HTMLInputElement;
    const f = el.files?.[0];
    el.value = "";
    if (!f) return;
    await loadCore();
    name = f.name;
    file = new Uint8Array(await f.arrayBuffer());
    problems = binxProblems(file);
  }

  const busy = $derived(!!rm08panel.busy);
  const pct = $derived(rm08panel.total ? Math.round((rm08panel.done * 100) / rm08panel.total) : 0);
  const mine = $derived(radio.info?.firmware ?? radio.hello?.firmware ?? "");
  // Connected another way (the demo radio): the update needs the radio's USB.
  const viaUsb = $derived(fw !== "ferrite" || radio.kind === "usb");
  const verb = $derived(fw === "stock" ? "Install" : "Update");
</script>

<div class="page">
  <section class="card" aria-label="RM-08 firmware">
    <h1>Firmware on the {model?.name ?? "RM-08"}</h1>
    <dl class="facts">
      <dt>Your radio</dt>
      <dd data-k="rm08-firmware">
        {#if fw === "ferrite"}Ferrite {mine}{:else if fw === "stock"}its stock firmware{:else if fw === "silent"}not answering: waiting in its bootloader, or off{:else}not connected{/if}
      </dd>
      <dt>Over</dt>
      <dd>{radio.label || radio.usbFound?.label || "USB"}</dd>
    </dl>
    <p class="sub hint">
      The RM-08 updates with a .binX file through Radtel's bootloader on its USB-C DATA port. The bootloader itself is never
      changed, so a radio left in it by a failed update can always be updated again from here.
    </p>
  </section>

  {#if fw === "stock"}
    <section class="card" aria-label="Stock settings backup">
      <h2>1. Back up the stock settings</h2>
      <p class="sub">
        Saves the stock firmware's settings (64 KB of the radio's memory, and a description) to this computer, before Ferrite goes on.
        Read only: nothing on the radio changes. Ferrite on the RM-08 doesn't touch this memory.
      </p>
      <div class="row">
        <button class="btn" class:primary={!rm08panel.backedUp} disabled={busy} onclick={() => rm08panel.backup()}>{rm08panel.busy === "backup" ? "Backing up…" : "Back up stock settings"}</button>
        {#if rm08panel.backedUp}<span class="ok" data-k="rm08-backed-up">Saved {rm08panel.backedUp}</span>{/if}
      </div>
    </section>
  {/if}

  {#if fw === "ferrite"}
    <section class="card" aria-label="Ferrite update file">
      <h2>Update with the update file</h2>
      <p class="sub">
        Ferrite's update file (.ffw, one for both radios): the RM-08's image through the bootloader, then its SPI parts (texts,
        logo, terminal pages, dictionary, airline table) and the language pack you choose. The radio switches itself off twice:
        Console says when to press the power key.
      </p>
      <Rm08FfwPick />
      <div class="row">
        <button class="btn primary" disabled={!R.ffwSummary || !!R.running || busy || !powerOk || !viaUsb} onclick={() => R.update(powerOk)}>
          {R.running === "update" ? "Updating…" : `Update to Ferrite ${R.ffwSummary?.version ?? ""}`}
        </button>
      </div>
      <Rm08Progress job="update" />
      {#if R.step.update === "done"}<p class="ok" data-k="rm08-updated">Updated: Console connects to the radio again.</p>{/if}
    </section>
  {:else if fw === "stock"}
    <p class="sub hint" data-k="rm08-install-link">To install Ferrite with the whole-chip backup first and its SPI parts: <a href="#/install">Install</a>. Back to stock with your backup: <a href="#/restore">Back to stock</a>.</p>
  {/if}

  <section class="card" aria-label="RM-08 update">
    <h2>{fw === "stock" ? "2. Install Ferrite" : fw === "silent" ? "Update the radio waiting in its bootloader" : "Update with a .binX"}</h2>
    <p class="sub">
      {#if fw === "stock"}
        Choose Ferrite's .binX for the RM-08. The radio restarts into its bootloader, takes the file, then starts Ferrite.
      {:else}
        Choose a .binX for the RM-08: a Ferrite release, or Radtel's own stock firmware file to go back to stock (from Radtel;
        Console doesn't include it).
      {/if}
    </p>
    <div class="row">
      <button class="btn" disabled={busy} onclick={() => input.click()}>Choose a .binX…</button>
      <input bind:this={input} type="file" accept=".binX,.binx" hidden aria-label="RM-08 update file" onchange={pick} />
      {#if name}<span class="fname" data-k="rm08-file">{name}{file ? ` (${(file.length / 1024).toFixed(1)} KB)` : ""}</span>{/if}
    </div>
    {#if problems.length}
      <div class="banner" role="alert" aria-label="File refused">
        <strong>Not an RM-08 update.</strong>
        <ul>
          {#each problems as p, i (i)}<li>{p}</li>{/each}
        </ul>
      </div>
    {/if}

    {#if supply.level === "refuse"}
      <p class="err" role="alert" data-k="rm08-supply">{supply.text}</p>
    {:else if supply.level === "ok"}
      <p class="sub" data-k="rm08-supply">Supply {supply.volts?.toFixed(1)} V: enough for the update.</p>
    {:else}
      <label class="confirm" data-k="rm08-supply">
        <input type="checkbox" bind:checked={confirmed} aria-label="The supply gives 13.8 V" />
        {noReading} The radio is on a 13.8 V supply (at least {(minMv / 1000).toFixed(1)} V) that won't be switched off during the update.
      </label>
    {/if}

    <div class="row">
      <button class="btn primary" disabled={!file || problems.length > 0 || busy || !powerOk || !viaUsb} onclick={() => file && rm08panel.update(file)}>
        {rm08panel.busy === "update" ? `${verb === "Install" ? "Installing" : "Updating"}…` : `${verb}${name ? ` with ${name}` : ""}`}
      </button>
    </div>
    {#if !viaUsb}<p class="sub" data-k="rm08-not-usb">The update goes over the RM-08's USB: connect it with USB to update.</p>{/if}
    {#if busy && rm08panel.total}
      <progress max="100" value={pct}></progress>
      <p class="sub" data-k="rm08-progress">{rm08panel.busy}: {pct}%</p>
    {/if}
    {#each rm08panel.lines as l, i (i)}<p class="sub line">{l}</p>{/each}
    {#if rm08panel.error}<p class="err" role="alert" data-k="rm08-error">{rm08panel.error}</p>{/if}
  </section>

  {#if fw === "ferrite"}
    <p class="sub hint">Channels and settings stay as they are through an update. A bare .binX carries no SPI parts: the update file does.</p>
  {/if}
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
    margin: 0 0 10px;
    font-size: 15px;
  }
  .facts {
    display: grid;
    grid-template-columns: max-content 1fr;
    gap: 4px 14px;
    margin: 12px 0 0;
  }
  dt {
    color: var(--sub);
  }
  dd {
    margin: 0;
  }
  .row {
    display: flex;
    gap: 8px;
    align-items: center;
    flex-wrap: wrap;
    margin-top: 8px;
  }
  .sub {
    color: var(--sub);
    margin: 0;
  }
  .hint {
    margin-top: 6px;
    font-size: 13px;
  }
  .line {
    margin-top: 4px;
    font-size: 13px;
  }
  .fname {
    font-family: var(--mono, monospace);
  }
  .ok {
    color: var(--green);
  }
  .err {
    color: var(--red);
    margin: 8px 0 0;
  }
  .confirm {
    display: flex;
    gap: 8px;
    align-items: flex-start;
    margin-top: 10px;
    cursor: pointer;
  }
  progress {
    width: 100%;
    margin-top: 10px;
  }
  .banner {
    margin-top: 10px;
    padding: 10px 14px;
    border: 1px solid var(--red);
    border-radius: 8px;
    color: var(--red);
  }
  ul {
    margin: 6px 0 0;
    padding-left: 18px;
  }
</style>
