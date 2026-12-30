/**
 * Repeats `load` while the page is on screen: every 3 s for the first minute (the guest is probably paying),
 * then every 15 s. Nothing is requested while the page is hidden. Returns a stop function.
 */
export function pollWhileVisible(load: () => unknown) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let since = Date.now();
  let stopped = false;
  const next = () => {
    clearTimeout(timer);
    if (!stopped && document.visibilityState === 'visible') timer = setTimeout(run, Date.now() - since < 60_000 ? 3000 : 15_000);
  };
  const run = async () => { await load(); next(); };
  const wake = () => {
    clearTimeout(timer);
    if (document.visibilityState === 'visible') { since = Date.now(); void run(); }
  };
  document.addEventListener('visibilitychange', wake);
  next();
  return () => { stopped = true; clearTimeout(timer); document.removeEventListener('visibilitychange', wake); };
}
