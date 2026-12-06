// Last-known progress, kept in memory for this tab only.
// A screen shows the saved copy at once and refreshes it in the background, so moving
// between Home, Practice and Progress does not show a loading placeholder every time.
// Nothing is written to disk, and the copy is dropped when the signed-in user changes.

const entries = new Map()

/** The last saved value for a key, or undefined. */
export function cachedProgress(key) {
  return entries.get(key)?.value
}

/**
 * Fetch fresh data for a key and remember it. Simultaneous callers share one request.
 * A failed request leaves the last saved value in place.
 */
export function refreshProgress(key, load) {
  const entry = entries.get(key) || {}
  if (entry.request) return entry.request
  const request = Promise.resolve().then(load).then((value) => {
    if (entries.get(key)?.request === request) entries.set(key, { value })
    return value
  }, (error) => {
    const current = entries.get(key)
    if (current?.request === request) {
      if ('value' in current) entries.set(key, { value: current.value })
      else entries.delete(key)
    }
    throw error
  })
  entries.set(key, { ...entry, request })
  return request
}

export function clearProgressCache() {
  entries.clear()
}
