import { useEffect, useState } from 'react'
import { cachedProgress, refreshProgress } from '../api/progressCache.js'
import { getOverview } from '../api/submissions.js'

const KEY = 'overview'

/**
 * The signed-in student's all-topics summary: progress per topic, the days they
 * practised (for the streak) and repeated mistakes.
 * `overview` stays null when it cannot be loaded, and screens then fall back to
 * what they can work out from a single topic.
 */
export default function useOverview() {
  const [state, setState] = useState(() => {
    const saved = cachedProgress(KEY)
    return { overview: saved || null, loading: !saved, error: '' }
  })

  useEffect(() => {
    let active = true
    // Minutes ahead of UTC, so the server can group practice into the student's own days.
    refreshProgress(KEY, () => getOverview(-new Date().getTimezoneOffset()))
      .then((overview) => { if (active) setState({ overview, loading: false, error: '' }) })
      .catch((error) => { if (active) setState((current) => ({ overview: current.overview, loading: false, error: error.message })) })
    return () => { active = false }
  }, [])

  return state
}
