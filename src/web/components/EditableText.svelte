<script lang="ts">
  // A text input that saves after a pause in typing (and on blur), and accepts updates
  // from the server only while it isn't being edited, so live syncs never clobber typing.
  let {
    value,
    onsave,
    label,
    placeholder = "",
    maxlength,
    multiline = false,
    rows = 2,
    disabled = false,
  }: {
    value: string;
    onsave: (v: string) => void;
    label: string;
    placeholder?: string;
    maxlength?: number;
    multiline?: boolean;
    rows?: number;
    disabled?: boolean;
  } = $props();

  let local = $state("");
  let focused = $state(false);
  let lastSent: string | null = null;
  let timer: ReturnType<typeof setTimeout> | undefined;

  $effect.pre(() => {
    const v = value;
    if (!focused) local = v;
  });

  function flush() {
    clearTimeout(timer);
    if (local !== value && local !== lastSent) {
      lastSent = local;
      onsave(local);
    }
  }

  function oninput() {
    clearTimeout(timer);
    timer = setTimeout(flush, 600);
  }
</script>

{#if multiline}
  <textarea
    aria-label={label}
    bind:value={local}
    {placeholder}
    {maxlength}
    {disabled}
    {rows}
    {oninput}
    onfocus={() => (focused = true)}
    onblur={() => {
      focused = false;
      flush();
    }}
  ></textarea>
{:else}
  <input
    type="text"
    aria-label={label}
    bind:value={local}
    {placeholder}
    {maxlength}
    {disabled}
    {oninput}
    onfocus={() => (focused = true)}
    onblur={() => {
      focused = false;
      flush();
    }}
  />
{/if}

<style>
  input,
  textarea {
    width: 100%;
    min-height: 40px;
    padding: 8px 10px;
    border: 1px solid var(--line);
    border-radius: 6px;
    background: var(--card);
    font: inherit;
    resize: vertical;
  }
</style>
