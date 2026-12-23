// Shrinks text until it fits its box, for the TV, where nothing can scroll. Starts from the size the
// CSS gives (so short text keeps its full size) and steps down only as far as needed.

export interface FitOptions {
  /** Anything that changes the content: refits when it changes. */
  key: unknown;
  /** Smallest size to go down to, in px. */
  minPx?: number;
  /**
   * Custom property to set instead of font-size, with the starting size in px (the CSS default is
   * used for font-size).
   */
  variable?: { name: string; maxPx: number };
}

function overflows(node: HTMLElement): boolean {
  if (node.scrollHeight > node.clientHeight + 1 || node.scrollWidth > node.clientWidth + 1) return true;
  // Content aligned to the end overflows off the top, which scrollHeight doesn't count.
  const first = node.firstElementChild;
  return !!first && first.getBoundingClientRect().top < node.getBoundingClientRect().top - 1;
}

export function fit(node: HTMLElement, options: FitOptions) {
  let opts = options;
  let frame = 0;

  function set(px: number | null) {
    if (opts.variable) {
      if (px === null) node.style.removeProperty(opts.variable.name);
      else node.style.setProperty(opts.variable.name, `${px}px`);
    } else node.style.fontSize = px === null ? "" : `${px}px`;
  }

  function run() {
    set(null);
    const max = opts.variable ? opts.variable.maxPx : parseFloat(getComputedStyle(node).fontSize);
    const min = Math.min(opts.minPx ?? 14, max);
    set(max);
    if (!node.clientHeight || !overflows(node)) return;
    let lo = min;
    let hi = max;
    for (let i = 0; i < 10 && hi - lo > 0.5; i++) {
      const mid = (lo + hi) / 2;
      set(mid);
      if (overflows(node)) hi = mid;
      else lo = mid;
    }
    set(lo);
  }

  function schedule() {
    cancelAnimationFrame(frame);
    frame = requestAnimationFrame(run);
  }

  const observer = new ResizeObserver(schedule);
  observer.observe(node);
  // Web fonts change the measurements once they arrive.
  void document.fonts?.ready.then(schedule);
  schedule();

  return {
    update(next: FitOptions) {
      opts = next;
      schedule();
    },
    destroy() {
      cancelAnimationFrame(frame);
      observer.disconnect();
    },
  };
}
