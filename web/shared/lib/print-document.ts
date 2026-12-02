const FALLBACK_RESTORE_MS = 60_000;

// The browser names the saved PDF after the document title.
export function printDocument(title?: string): void {
  if (title === undefined) {
    window.print();
    return;
  }
  const previous = document.title;
  let restored = false;
  const restore = () => {
    if (restored) return;
    restored = true;
    document.title = previous;
    window.removeEventListener("afterprint", restore);
    clearTimeout(timer);
  };
  const timer = setTimeout(restore, FALLBACK_RESTORE_MS);
  window.addEventListener("afterprint", restore);
  document.title = title;
  window.print();
}
