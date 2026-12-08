<script lang="ts">
  // A job of the RM-08's install, update or way back (rm08install.svelte.ts) while it runs and after: its message and
  // progress, what the owner must do now (switch the radio on), its lines, and its error.
  import { rm08install as R, type Job } from "../rm08install.svelte";

  let { job }: { job: Exclude<Job, ""> } = $props();
  const mine = $derived(R.running === job);
</script>

{#if mine}
  <div class="progress-box" role="region" aria-label="Progress" aria-live="polite">
    {#if R.prompt}<p class="prompt" data-k="rm08-power" role="alert">{R.prompt}</p>{/if}
    <p data-k="rm08-message">{R.message}</p>
    {#if R.total > 0}<progress max={R.total} value={R.done}></progress><span class="pct">{R.pct}%</span>{/if}
    <p class="warn">Keep the USB cable in and the 13.8 V supply on until this says done.</p>
  </div>
{/if}
{#if !mine && R.step[job] !== "idle" || mine}
  {#each R.lines as l, i (i)}<p class="sub line" data-k="rm08-line">{l}</p>{/each}
{/if}
{#if R.error && R.errorAt === job}<div class="banner" role="alert" data-k="rm08-error">{R.error}</div>{/if}

<style>
  .progress-box {
    margin-top: 10px;
  }
  .prompt {
    padding: 10px 14px;
    border: 2px solid var(--amber);
    border-radius: 8px;
    font-weight: 600;
  }
  progress {
    width: 70%;
    vertical-align: middle;
  }
  .pct {
    margin-left: 8px;
  }
  .warn {
    color: var(--amber);
  }
  .sub {
    color: var(--sub);
    margin: 4px 0 0;
    font-size: 13px;
  }
  .banner {
    margin-top: 10px;
    padding: 10px 14px;
    border: 1px solid var(--red);
    border-radius: 8px;
    color: var(--red);
  }
</style>
