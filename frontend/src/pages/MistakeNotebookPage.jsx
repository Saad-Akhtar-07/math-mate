import { ArrowRight, NotebookPen, RotateCcw } from 'lucide-react'
import { useEffect, useMemo, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { getTutorReviews } from '../api/submissions.js'
import { useAuth } from '../auth/AuthContext.jsx'
import MistakeDetails from '../components/MistakeDetails.jsx'
import ReviewFilters from '../components/ReviewFilters.jsx'
import { syllabus } from '../data/syllabus.js'
import useOverview from '../hooks/useOverview.js'
import { useAvailableTopics, useTopicQuestions } from '../hooks/useQuestionContent.js'
import { workspacePath } from '../utils/paths.js'
import { isMarked } from '../utils/progress.js'
import { matchesQuestionFilters, paperLabel, readQuestionFilters } from '../utils/questionFilters.js'
import { currentTopic } from '../utils/topics.js'
import './Dashboard.css'
import './Review.css'

const PAGE_SIZE = 12
const LOADING = { loading: true, entries: [], error: false }

function useMistakes(topicNumber, retry) {
  const [state, setState] = useState(null)
  useEffect(() => {
    if (!topicNumber) return
    let active = true
    getTutorReviews(topicNumber).then((reviews) => {
      if (!active) return
      const entries = reviews.filter((item) => isMarked(item)
        && Number.isFinite(item.marks_awarded) && Number.isFinite(item.marks_maximum)
        && item.marks_awarded >= 0 && item.marks_awarded < item.marks_maximum)
        .sort((left, right) => (Date.parse(right.created_at) || 0) - (Date.parse(left.created_at) || 0))
      setState({ topicNumber, retry, loading: false, entries, error: false })
    }).catch(() => {
      if (active) setState({ topicNumber, retry, loading: false, entries: [], error: true })
    })
    return () => { active = false }
  }, [topicNumber, retry])
  return state?.topicNumber === topicNumber && state?.retry === retry ? state : LOADING
}

function RecurringMisconceptions({ items }) {
  if (!items?.length) return null
  return <section className="db-card rv-patterns" aria-labelledby="rv-misconceptions">
    <h2 id="rv-misconceptions">Recurring misconceptions</h2>
    <p className="db-muted">Patterns recorded across your checked work in all topics.</p>
    <ul>{items.map((item) => {
      const topic = syllabus.find((entry) => entry.number === item.subtopic?.split('.')[0])
      const subtopic = topic?.subtopics.find((entry) => entry.code === item.subtopic)
      return <li key={item.id}><strong>{item.description}</strong>
        <span className="db-muted">Seen {item.seen} {item.seen === 1 ? 'time' : 'times'}</span>
        {subtopic && <Link className="db-link" to={`/topic/${topic.number}/${subtopic.code}`}>Practise {subtopic.title}<ArrowRight size={15} aria-hidden="true" /></Link>}
      </li>
    })}</ul>
  </section>
}

function MistakeCard({ review, info, topic, expanded, onToggle }) {
  const { question, part } = info || {}
  const date = new Date(review.created_at)
  const validDate = Boolean(review.created_at) && Number.isFinite(date.getTime())
  const difficulty = question?.difficulty?.label
  return <li className="db-card rv-entry">
    <div className="rv-entry-head">
      <div>
        <h3>{question?.title || 'Question details unavailable'}{part?.label ? ` · ${part.label}` : ''}</h3>
        <p className="db-muted">{[topic.title, paperLabel(question?.paper, false), difficulty && difficulty[0].toUpperCase() + difficulty.slice(1)].filter(Boolean).join(' · ')}</p>
        <p className="db-muted">Attempt {review.attempt_number} · {validDate
          ? <time dateTime={review.created_at}>{date.toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' })}</time>
          : 'Date unavailable'}</p>
      </div>
      <span className={`db-chip is-${review.marks_awarded > 0 ? 'part' : 'bad'}`}>
        {review.marks_awarded > 0 ? 'Partially correct' : 'Incorrect'} · {review.marks_awarded} / {review.marks_maximum} marks
      </span>
    </div>
    <div className="rv-actions">
      <button type="button" className="db-button is-quiet" aria-expanded={expanded} aria-controls={`mistake-${review.id}`} onClick={onToggle}>
        {expanded ? 'Hide review' : 'Review attempt'}
      </button>
      {question && <Link className="db-button" to={workspacePath(topic.number, question, undefined, review.question_part_id)}>
        <RotateCcw size={16} aria-hidden="true" />Retry question
      </Link>}
    </div>
    <div id={`mistake-${review.id}`} hidden={!expanded}>
      {expanded && <MistakeDetails questionId={question?.id} partId={review.question_part_id} review={review} />}
    </div>
  </li>
}

function Notebook() {
  const [params, setParams] = useSearchParams()
  const [retry, setRetry] = useState(0)
  const [limit, setLimit] = useState(PAGE_SIZE)
  const [openAttempt, setOpenAttempt] = useState(null)
  const available = useAvailableTopics()
  const { overview, loading: overviewLoading } = useOverview()
  const requested = syllabus.find((item) => item.number === params.get('topic'))
  const topic = requested || (!available.loading && !overviewLoading ? currentTopic(available.topics, overview) || syllabus[0] : null)
  const catalogue = useTopicQuestions(topic?.number)
  const mistakes = useMistakes(topic?.number, retry)
  const { difficulty, query } = readQuestionFilters(params)
  const partInfo = useMemo(() => new Map(catalogue.questions.flatMap((question) =>
    question.parts.map((part) => [part.id, { question, part }]))), [catalogue.questions])
  const matches = mistakes.entries.filter((entry) => {
    if (difficulty === 'all' && !query.length) return true
    const question = partInfo.get(entry.question_part_id)?.question
    return question && matchesQuestionFilters(question, { difficulty, query, paper: 'all', source: 'all' })
  })
  const waiting = !topic || catalogue.loading || mistakes.loading

  useEffect(() => {
    document.title = 'Mistake Notebook | Math Mate'
    window.scrollTo(0, 0)
  }, [])

  function updateFilter(key, value) {
    const next = new URLSearchParams(params)
    if (value) next.set(key, value)
    else next.delete(key)
    setParams(next, { replace: true })
    setLimit(PAGE_SIZE)
    setOpenAttempt(null)
  }

  return <main className="db-page" id="main-content" tabIndex="-1">
    <div className="db-inner">
      <header className="db-head"><div className="db-head-text">
        <h1>Mistake Notebook</h1>
        <p>Review checked work that lost marks, see the expected answer, and try the question again.</p>
      </div></header>
      <ReviewFilters search={params.get('q') || ''} topic={topic?.number || ''} difficulty={params.get('difficulty') || ''} onChange={updateFilter} />
      <section className="db-section" aria-labelledby="rv-attempts">
        <div className="db-section-head">
          <div><h2 id="rv-attempts" className="db-section-title">Attempts to review</h2>
            <p>{topic?.title ? `${topic.title} · ` : ''}From up to 250 recent checks per topic.</p></div>
          {!waiting && !mistakes.error && <span className="db-muted" role="status">{matches.length} {matches.length === 1 ? 'match' : 'matches'}</span>}
        </div>
        {!waiting && catalogue.error && <p className="db-note" role="status">Question details could not load. Marks and feedback remain available.</p>}
        {waiting ? <p className="db-card" role="status">Loading attempts…</p>
          : mistakes.error ? <div className="db-empty"><h3>Attempts could not be loaded</h3><button type="button" className="db-button is-quiet" onClick={() => setRetry((value) => value + 1)}>Try again</button></div>
            : !matches.length ? <div className="db-empty rv-empty">
              <NotebookPen size={24} aria-hidden="true" />
              <h3>{mistakes.entries.length ? 'No attempts match these filters' : 'No mistakes to review in this topic'}</h3>
              <p>{mistakes.entries.length ? 'Try a different search or difficulty.' : 'Incorrect or partially correct marked checks will appear here.'}</p>
              {mistakes.entries.length ? <button type="button" className="db-button is-quiet" onClick={() => {
                const next = new URLSearchParams(params)
                next.delete('q')
                next.delete('difficulty')
                setParams(next, { replace: true })
                setLimit(PAGE_SIZE)
              }}>Clear filters</button> : <Link className="db-button" to={`/topic/${topic.number}`}>Practise this topic<ArrowRight size={16} aria-hidden="true" /></Link>}
            </div> : <>
              <ul className="rv-list">{matches.slice(0, limit).map((review) => <MistakeCard key={review.id} review={review}
                info={partInfo.get(review.question_part_id)} topic={topic} expanded={openAttempt === review.id}
                onToggle={() => setOpenAttempt((current) => current === review.id ? null : review.id)} />)}</ul>
              {matches.length > limit && <button type="button" className="db-button is-quiet rv-more" onClick={() => setLimit((value) => value + PAGE_SIZE)}>Show more attempts</button>}
            </>}
      </section>
      <RecurringMisconceptions items={overview?.mistakes?.recurring} />
    </div>
  </main>
}

export default function MistakeNotebookPage() {
  const { user } = useAuth()
  return <Notebook key={user?.id} />
}
