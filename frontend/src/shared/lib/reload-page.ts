/** Loads the page again from the server. Its own module, so tests can replace it. */
export function reloadPage(): void {
  window.location.reload();
}
