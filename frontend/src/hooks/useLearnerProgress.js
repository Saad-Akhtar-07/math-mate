import { useEffect, useState } from 'react'
import { cachedProgress, refreshProgress } from '../api/progressCache.js'
import { getDashboardProgress } from '../api/submissions.js'
import { readDrafts } from '../data/localDrafts.js'
import { latestReviewsByPart, responsesByPart } from '../utils/progress.js'

// Maps hold the latest per part; the lists keep every saved answer and attempt (for dates and history).
// Skills are the backend's BKT estimates per syllabus outcome, and their mean per subtopic.
const EMPTY = { responses: new Map(), reviews: new Map(), responseList: [], reviewList: [], skills: [], subtopicSkills: [] }

function fromDashboard({ responses, assessments: reviews, skills = [], subtopic_skills: subtopicSkills = [] }) {
  return { responses: responsesByPart(responses), reviews: latestReviewsByPart(reviews), responseList: responses, reviewList: reviews, skills, subtopicSkills }
}

/**
 * Saved work and latest marks for a topic, for showing progress in lists.
 * Reads the signed-in user's saved work and marking history.
 * Questions served from bundled data (local-only mode) use the drafts saved on this device.
 * A topic seen earlier in this visit is shown at once from memory and refreshed in the background.
 */
export default function useLearnerProgress(topicNumber, questions, questionsLoading) {
  const [state, setState] = useState({ key: '', ...EMPTY, loading: true, error: '' })
  const localOnly = questions.some((question) => question.localDraftOnly)
  const aiEnabled = questions.some((question) => !question.localDraftOnly && question.capabilities?.aiTutor !== false)
  const key = `${topicNumber}:${questions.length}:${localOnly}:${aiEnabled}`

  useEffect(() => {
    if (!topicNumber || questionsLoading) return undefined
    if (!questions.length) {
      setState({ key, ...EMPTY, loading: false, error: '' })
      return undefined
    }
    if (localOnly) {
      const drafts = Object.entries(readDrafts(topicNumber)).map(([id, typedWork]) => ({ question_part_id: id, typed_work: typedWork }))
      setState({ key, ...EMPTY, responses: responsesByPart(drafts), responseList: drafts, loading: false, error: '' })
      return undefined
    }
    let active = true
    const cacheKey = `dashboard:${topicNumber}`
    const saved = cachedProgress(cacheKey)
    setState((current) => saved ? { key, ...fromDashboard(saved), loading: false, error: '' } : { ...current, key, loading: true, error: '' })
    refreshProgress(cacheKey, () => getDashboardProgress(topicNumber))
      .then((data) => { if (active) setState({ key, ...fromDashboard(data), loading: false, error: '' }) })
      // A failed refresh keeps the copy already on screen.
      .catch((error) => { if (active && !saved) setState({ key, ...EMPTY, loading: false, error: error.message }) })
    return () => { active = false }
  }, [key, questionsLoading])

  return state.key === key ? state : { ...EMPTY, loading: true, error: '' }
}
