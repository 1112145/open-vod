import { onBeforeUnmount, onMounted } from "vue";

/** Reloads again and again while a view is open and visible. `load` returns the pause in ms. */
export function usePolling(load: () => Promise<number>): { reload: () => Promise<void> } {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let active = true;
  let run = 0;

  const reload = async (): Promise<void> => {
    clearTimeout(timer);
    const current = ++run;
    const pause = document.hidden ? 5_000 : await load().catch(() => 10_000);
    if (active && current === run) timer = setTimeout(() => void reload(), pause);
  };
  onMounted(reload);
  onBeforeUnmount(() => {
    active = false;
    clearTimeout(timer);
  });
  return { reload };
}
