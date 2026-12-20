/**
 * Keeps the screen on (no sleep, no screensaver) while the page is visible. Browsers drop the
 * lock whenever the tab is hidden, so it is taken again on return. Where the browser doesn't
 * support it, this does nothing.
 */
export function useWakeLock() {
  $effect(() => {
    if (!("wakeLock" in navigator)) return;
    let lock: WakeLockSentinel | null = null;
    let stopped = false;
    const take = async () => {
      if (stopped || document.visibilityState !== "visible" || (lock && !lock.released)) return;
      try {
        lock = await navigator.wakeLock.request("screen");
      } catch {
        // Refused (battery saver, or no permission); try again on the next visit or click.
      }
    };
    const onVisible = () => void take();
    void take();
    document.addEventListener("visibilitychange", onVisible);
    // Some browsers only grant it after a click on the page.
    document.addEventListener("pointerdown", onVisible);
    return () => {
      stopped = true;
      document.removeEventListener("visibilitychange", onVisible);
      document.removeEventListener("pointerdown", onVisible);
      void lock?.release();
    };
  });
}
