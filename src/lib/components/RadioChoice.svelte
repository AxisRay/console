<script lang="ts">
  // Nothing connected says which radio this is (off, or waiting in its bootloader): the owner says it.
  import { radio } from "../radio.svelte";
  import { rm08install, chooseRm08 } from "../rm08install.svelte";
</script>

{#if !radio.shownModel}
  <div class="choice card" role="radiogroup" aria-label="Which radio">
    <span class="sub">Your radio:</span>
    <label><input type="radio" name="radio-kind" checked={!rm08install.chosen} onchange={() => chooseRm08(false)} /> RT-950 Pro</label>
    <label><input type="radio" name="radio-kind" checked={rm08install.chosen} onchange={() => chooseRm08(true)} /> RM-08</label>
  </div>
{/if}

<style>
  .choice {
    display: flex;
    gap: 16px;
    align-items: center;
    flex-wrap: wrap;
    margin-bottom: 12px;
  }
  .sub {
    color: var(--sub);
  }
  label {
    display: flex;
    gap: 6px;
    align-items: center;
    cursor: pointer;
  }
</style>
