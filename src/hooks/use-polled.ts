import { useEffect, useState } from 'react'

/** Loads a URL now and every so often while the tab is in view. */
export function usePolled<T>(url: string | null, every: number): { data: T | null; now: Date } {
  const [state, setState] = useState<{ url: string | null; data: T | null; now: Date }>(() => ({ url, data: null, now: new Date() }))
  useEffect(() => {
    if (!url) return
    let alive = true
    const load = async () => {
      const res = await fetch(url).catch(() => null)
      if (!alive || !res?.ok) return
      const data = (await res.json()) as T
      if (alive) setState({ url, data, now: new Date() })
    }
    void load()
    const timer = window.setInterval(() => {
      if (!document.hidden) void load()
    }, every)
    return () => {
      alive = false
      window.clearInterval(timer)
    }
  }, [url, every])
  // Another address's figures are not this one's.
  return { data: state.url === url ? state.data : null, now: state.now }
}
