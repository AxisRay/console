<script lang="ts">
  // The RM-08 over USB (rm08panel.svelte.ts): the stock settings backup and the update with a .binX. Minimal on
  // purpose: the RM-08's own Firmware page comes with the radio models.
  import { rm08panel, type How } from "../rm08panel.svelte";
  import { bridgeEnabled } from "../transport/bridge";

  let how = $state<How>("usb");
  let file = $state<Uint8Array | null>(null);
  let name = $state("");
  const ok = $derived(rm08panel.available());

  async function pick(e: Event) {
    const f = (e.target as HTMLInputElement).files?.[0];
    if (!f) return;
    name = f.name;
    file = new Uint8Array(await f.arrayBuffer());
  }
</script>

<section class="card" aria-label="RM-08 over USB">
  <h2>RM-08 over USB</h2>
  <p class="sub">Connect the radio's USB-C DATA port. The browser asks which device to use (Chrome or Edge).</p>
  {#if bridgeEnabled()}
    <label class="sub"><input type="checkbox" checked={how === "bridge"} onchange={(e) => (how = e.currentTarget.checked ? "bridge" : "usb")} /> Through the development bridge</label>
  {/if}
  {#if ok !== true}<p class="sub">{ok}</p>{/if}
  <div class="row">
    <button class="btn" disabled={!!rm08panel.busy || (ok !== true && how === "usb")} onclick={() => rm08panel.backup(how)}>Back up stock settings</button>
  </div>
  <div class="row">
    <input type="file" accept=".binX,.binx" aria-label="RM-08 update file" onchange={pick} />
    <button class="btn primary" disabled={!file || !!rm08panel.busy || (ok !== true && how === "usb")} onclick={() => file && rm08panel.update(file, how)}>Update{name ? ` with ${name}` : ""}</button>
  </div>
  {#if rm08panel.busy && rm08panel.total}<p class="sub" data-k="rm08-progress">{rm08panel.busy}: {Math.round((rm08panel.done * 100) / rm08panel.total)}%</p>{/if}
  {#each rm08panel.lines as l}<p class="sub">{l}</p>{/each}
  {#if rm08panel.error}<p class="err" role="alert" data-k="rm08-error">{rm08panel.error}</p>{/if}
</section>
