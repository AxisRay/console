<script lang="ts">
  // The update file for an RM-08 (ferrite-update-2, UPD-32 – UPD-35): what it holds for this radio (its image, its
  // parts, which are shared with the RT-950 Pro), every radio it is for, and the language pack to write (choose one;
  // English is built in).
  import { rm08install as R } from "../rm08install.svelte";
  import { devOpts } from "../devopts.svelte";

  let input: HTMLInputElement;
  async function picked(e: Event) {
    const el = e.currentTarget as HTMLInputElement;
    const files = Array.from(el.files ?? []);
    el.value = "";
    if (files.length) await R.pick("ffw", files);
  }
  const s = $derived(R.ffwSummary);
  const kb = (n: number) => `${(n / 1024).toFixed(1)} KB`;
</script>

<div class="ffw" data-k="rm08-ffw">
  <div class="row">
    <button class="btn" disabled={!!R.running} onclick={() => input.click()}>Choose an update file (.ffw)…</button>
    <input bind:this={input} type="file" accept=".ffw,.FFW" hidden aria-label="Update file (.ffw)" onchange={picked} />
    <label class="sub opt"><input type="checkbox" checked={devOpts.allowUnsigned} onchange={(e) => { devOpts.allowUnsigned = (e.currentTarget as HTMLInputElement).checked; if (R.ffwPicked) R.setFfw(R.ffwPicked, R.ffwSource || "file"); }} aria-label="Allow unsigned files" /> Allow unsigned files (developer)</label>
  </div>
  {#if s}
    <p class="sub" data-k="rm08-ffw-summary">
      Ferrite {s.version} ({R.ffwSource === "bundled" ? "included" : R.ffwPicked?.name}){s.signed !== null ? ", signed" : ", unsigned"}: for
      {s.models.map((m) => m.name).join(" and ")}. The RM-08's: {s.mcu?.file} ({kb(s.mcu?.size ?? 0)}), then
      {s.parts.map((p) => p.file.replace(/^spi\//, "")).join(", ") || "no SPI parts"}.
    </p>
    {#if s.shared.length}<p class="sub" data-k="rm08-ffw-shared">Shared with the RT-950 Pro (stored once): {s.shared.map((f) => f.replace(/^spi\//, "")).join(", ")}.</p>{/if}
    {#if s.languages.length}
      <label class="lang" data-k="rm08-language">
        Language:
        <select aria-label="Language pack" value={R.language} disabled={!!R.running} onchange={(e) => R.chooseLanguage((e.currentTarget as HTMLSelectElement).value)}>
          <option value="">English (built in)</option>
          {#each s.languages as l (l.option)}<option value={l.option}>{l.name}</option>{/each}
        </select>
        {#if R.languageWhy}<span class="sub">{R.languageWhy}</span>{/if}
      </label>
    {/if}
  {/if}
  {#if R.ffwError}<p class="err" role="alert" data-k="rm08-ffw-error">{R.ffwError}</p>{/if}
</div>

<style>
  .row {
    display: flex;
    gap: 8px;
    align-items: center;
    flex-wrap: wrap;
  }
  .opt {
    display: flex;
    gap: 6px;
    align-items: center;
  }
  .sub {
    color: var(--sub);
    margin: 6px 0 0;
  }
  .lang {
    display: flex;
    gap: 8px;
    align-items: center;
    margin-top: 8px;
  }
  .err {
    color: var(--red);
    margin: 8px 0 0;
    white-space: pre-line;
  }
</style>
