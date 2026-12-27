/**
 * Says in the address what is on screen, so coming back or reloading finds it
 * as it was. A null takes it out. `step`: something to go back from.
 */
export function address(change: Record<string, string | null>, step = false) {
  const query = new URLSearchParams(window.location.search)
  for (const [key, value] of Object.entries(change)) {
    if (value) query.set(key, value)
    else query.delete(key)
  }
  window.history[step ? 'pushState' : 'replaceState'](null, '', query.size ? `?${query}` : window.location.pathname)
}
