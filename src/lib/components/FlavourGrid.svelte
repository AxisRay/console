<script lang="ts">
  // UPD-37: the flavours as cards to pick from (Install; Update's "Change flavour…"): each with pictures of the radio
  // in it (Ferrite's simulator renders), its name and its text (flavours.ts). Two columns, one on a narrow window;
  // more flavours add rows. A flavour Console has no pictures of shows its card without them.
  import { flavourName, flavourText } from "../flavours";
  import stdRadio from "../../assets/radios/rt950.svg?url";
  import stdMenu from "../../assets/flavours/standard-menu.png?url";
  import xlRadio from "../../assets/radios/rt950-xl.svg?url";
  import xlMenu from "../../assets/flavours/xl-menu.png?url";

  let {
    flavours,
    value,
    onpick,
    disabled = false,
    mine = null,
    label = "Flavour",
    compact = false,
  }: {
    flavours: string[];
    /** The flavour chosen (null: none yet). */
    value: string | null;
    onpick: (slug: string) => void;
    disabled?: boolean;
    /** The flavour the connected radio runs, marked "On your radio" (null: none connected). */
    mine?: string | null;
    label?: string;
    /** Smaller pictures (the Update tab: its summary and button stay in view). */
    compact?: boolean;
  } = $props();

  // By slug: the radio with its home screen in that flavour (src/assets/radios/, scripts/radio-pictures.mjs), then a
  // settings list (sim/golden/052-d3-settings-list.png). `radio`: the whole radio, drawn; else the screen alone.
  const PICTURES: Record<string, { src: string; what: string; radio?: boolean }[]> = {
    "": [
      { src: stdRadio, what: "the radio's home screen", radio: true },
      { src: stdMenu, what: "a settings menu" },
    ],
    xl: [
      { src: xlRadio, what: "the radio's home screen", radio: true },
      { src: xlMenu, what: "a settings menu" },
    ],
  };
  const group = `flavour-${Math.random().toString(36).slice(2, 8)}`;
</script>

<div class="grid" class:compact role="radiogroup" aria-label={label} data-k="flavour-grid">
  {#each flavours as f (f)}
    <label class="flavour" class:on={value === f} class:off={disabled} data-k="flavour-card" data-slug={f}>
      <input type="radio" name={group} value={f} checked={value === f} {disabled} onchange={() => onpick(f)} />
      {#if PICTURES[f]}
        <span class="pics">
          {#each PICTURES[f] as p (p.src)}<img src={p.src} alt={`${flavourName(f)}: ${p.what}`} class:radio={p.radio} loading="lazy" />{/each}
        </span>
      {/if}
      <span class="head">
        <strong data-k="flavour-name">{flavourName(f)}</strong>
        {#if mine !== null && f === mine}<span class="tag">On your radio</span>{/if}
        {#if value === f}<span class="tag chosen">Chosen</span>{/if}
      </span>
      {#if flavourText(f)}<span class="text" data-k="flavour-text">{flavourText(f)}</span>{/if}
    </label>
  {/each}
</div>

<style>
  .grid {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 12px;
    margin: 12px 0;
  }
  @media (max-width: 640px) {
    .grid {
      grid-template-columns: minmax(0, 1fr);
    }
  }
  .flavour {
    display: flex;
    flex-direction: column;
    gap: 8px;
    padding: 12px;
    border: 1px solid var(--line);
    border-radius: 10px;
    background: var(--raised);
    cursor: pointer;
    position: relative;
  }
  .flavour.on {
    border-color: var(--blue);
    box-shadow: 0 0 0 1px var(--blue) inset;
  }
  .flavour.off {
    cursor: default;
    opacity: 0.7;
  }
  .flavour:focus-within {
    outline: 2px solid var(--blue);
    outline-offset: 2px;
  }
  input {
    position: absolute;
    opacity: 0;
    pointer-events: none;
  }
  .pics {
    display: flex;
    gap: 12px;
    align-items: flex-end;
    justify-content: center;
    height: 220px;
  }
  .compact .pics {
    height: 130px;
  }
  img {
    display: block;
    height: 100%;
    width: auto;
    min-width: 0;
    object-fit: contain;
  }
  /* the screen alone: as tall as the radio's own screen reads, framed */
  img:not(.radio) {
    height: 62%;
    aspect-ratio: 3 / 4;
    border-radius: 6px;
    border: 1px solid var(--line);
    background: #000;
    margin-bottom: 14%;
  }
  .head {
    display: flex;
    align-items: center;
    gap: 8px;
    flex-wrap: wrap;
  }
  .tag {
    font-size: 12px;
    padding: 1px 8px;
    border-radius: 999px;
    border: 1px solid var(--line);
    color: var(--sub);
  }
  .tag.chosen {
    border-color: var(--blue);
    color: var(--blue);
  }
  .text {
    color: var(--sub);
    line-height: 1.4;
  }
</style>
