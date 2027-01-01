import { useCallback, useEffect, useState } from 'react'

/**
 * The whole page goes full screen and the caller lays its part over it. Asking for one element
 * instead would hide tooltips and dialogs, which are drawn at the end of the page.
 * Where the browser has no full screen mode, such as on iPhones, the caller still fills the window.
 */
export function useFullScreen(): [boolean, () => void] {
  const [full, setFull] = useState(false)
  const toggle = useCallback(() => {
    if (full) {
      setFull(false)
    } else {
      setFull(true)
      document.documentElement.requestFullscreen?.().catch(() => {})
    }
  }, [full])

  useEffect(() => {
    if (!full) return
    const changed = () => !document.fullscreenElement && setFull(false)
    // Browsers leave real full screen on Escape by themselves. This covers the fallback.
    const key = (e: KeyboardEvent) => e.key === 'Escape' && !e.defaultPrevented && setFull(false)
    document.addEventListener('fullscreenchange', changed)
    document.addEventListener('keydown', key)
    const overflow = document.documentElement.style.overflow
    document.documentElement.style.overflow = 'hidden'
    return () => {
      document.removeEventListener('fullscreenchange', changed)
      document.removeEventListener('keydown', key)
      document.documentElement.style.overflow = overflow
      // Also runs when the user opens an event from the map.
      if (document.fullscreenElement) void document.exitFullscreen().catch(() => {})
    }
  }, [full])
  return [full, toggle]
}
