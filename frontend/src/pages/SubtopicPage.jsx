import { ArrowRight, Check, ChevronRight, PenLine, RotateCcw, Search } from 'lucide-react'
import { useEffect, useState } from 'react'
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import PreviousNextNav from '../components/PreviousNextNav.jsx'
import { syllabus } from '../data/syllabus.js'
import useLearnerProgress from '../hooks/useLearnerProgress.js'
import { useTopicQuestions } from '../hooks/useQuestionContent.js'
import { questionMarks, questionProgress, summariseProgress } from '../utils/progress.js'
import { learnPath } from '../utils/paths.js'
import { matchesQuestionFilters, paperLabel, paperSource, questionListFilters, readQuestionFilters } from '../utils/questionFilters.js'
import NotFound from './NotFound.jsx'
import './Dashboard.css'
import './Subtopic.css'

const PAGE_SIZE = 20
const STATUS_FILTERS = [
  ['all', 'All'], ['new', 'Not started'], ['progress', 'In progress'], ['retry', 'Try again'], ['done', 'Full marks'],
]
const DIFFICULTY_LEVEL = { easy: 1, medium: 2, hard: 3 }

function StatusIcon({ status }) {
  if (status === 'done') return <span className="sl-status-icon is-good" aria-hidden="true"><Check size={18} strokeWidth={2.6} /></span>
  if (status === 'retry') return <span className="sl-status-icon is-bad" aria-hidden="true"><RotateCcw size={17} /></span>
  if (status === 'progress') return <span className="sl-status-icon is-part" aria-hidden="true"><PenLine size={17} /></span>
  return null
}

function Difficulty({ label }) {
  const level = DIFFICULTY_LEVEL[label]
  if (!level) return null
  return <span className="sl-difficulty">
    <span className="sl-difficulty-bars" aria-hidden="true">{[1, 2, 3].map((step) => <i key={step} className={step <= level ? 'is-on' : ''} />)}</span>
    {label.charAt(0).toUpperCase() + label.slice(1)}
  </span>
}

export default function SubtopicPage() {
  const { topicNumber, subtopicNumber } = useParams()
  const navigate = useNavigate()
  const [searchParams, setSearchParams] = useSearchParams()
  const [limit, setLimit] = useState(PAGE_SIZE)
  const topic = syllabus.find((item) => item.number === topicNumber)
  const subtopic = topic?.subtopics.find((item) => item.code === subtopicNumber)
  const { questions: topicQuestions, loading, error } = useTopicQuestions(topic?.number)
  const progress = useLearnerProgress(topic?.number, topicQuestions, loading)

  useEffect(() => {
    if (topic) document.title = `${subtopic ? `${subtopic.code} ${subtopic.title}` : `${topic.title} question bank`} | Math Mate`
    window.scrollTo(0, 0)
    setLimit(PAGE_SIZE)
  }, [topic, subtopic])

  if (!topic || (subtopicNumber && !subtopic)) return <NotFound />

  const filters = readQuestionFilters(searchParams)
  const { status: statusFilter, paper: paperFilter, difficulty: difficultyFilter, source: sourceFilter } = filters
  const statusReady = !progress.loading && !progress.error
  const waitingForStatus = Boolean(statusFilter !== 'all' && topicQuestions.length && progress.loading)
  const updateFilter = (key, value) => {
    const next = new URLSearchParams(searchParams)
    if (value && (key === 'q' || value !== 'all')) next.set(key, value)
    else next.delete(key)
    setSearchParams(next, { replace: true })
    setLimit(PAGE_SIZE)
  }
  const clearFilters = () => { setSearchParams(new URLSearchParams(), { replace: true }); setLimit(PAGE_SIZE) }

  const changeScope = (number, code) => {
    const next = questionListFilters(searchParams)
    if (number !== topic.number) next.delete('source')
    navigate(`/topic/${number}/${code || 'questions'}${next.size ? `?${next}` : ''}`)
  }
  const subtopicQuestions = subtopic ? topicQuestions.filter((question) => question.subtopicCodes?.includes(subtopic.code)) : topicQuestions
  const summary = summariseProgress(subtopicQuestions, progress.responses, progress.reviews)
  const items = subtopicQuestions.map((question) => ({ question, progress: questionProgress(question, progress.responses, progress.reviews) }))
  const narrowed = items.filter(({ question }) => matchesQuestionFilters(question, filters))
  const statusCounts = Object.fromEntries(STATUS_FILTERS.map(([key]) => [key, key === 'all' ? narrowed.length : narrowed.filter((item) => item.progress.status === key).length]))
  const filtered = narrowed.filter((item) => !statusReady || statusFilter === 'all' || item.progress.status === statusFilter)
  const visible = filtered.slice(0, limit)
  const filtersActive = questionListFilters(searchParams).size > 0
  const sourcePapers = new Map(topicQuestions.map(({ paper }) => [paperSource(paper), paper]))
  const sources = [...sourcePapers].filter(([key]) => key).sort(([left], [right]) => right.localeCompare(left))
  // Preserve the status-based ordering while the learner works through this selection.
  const selection = statusReady && statusFilter !== 'all' ? { practiceQuestionIds: filtered.map(({ question }) => question.id) } : undefined

  const workspacePath = (question) => {
    const params = new URLSearchParams(subtopic ? { subtopic: subtopic.code } : { from: 'bank' })
    for (const [key, value] of questionListFilters(searchParams)) params.set(key, value)
    params.set('question', question.id)
    return `/topic/${topic.number}/practice?${params}`
  }
  const firstWith = (status) => filtered.find((item) => item.progress.status === status)
  const nextItem = firstWith('progress') || firstWith('new') || firstWith('retry') || filtered[0]

  const facts = [`${subtopicQuestions.length} ${subtopicQuestions.length === 1 ? 'question' : 'questions'}`]
  if (summary.tried) facts.push(`You have tried ${summary.tried}`)
  if (summary.average !== null) facts.push(`Average score ${summary.average}%`)

  return <main className="sl-page" id="main-content" tabIndex="-1">
    <div className="sl-inner">
      <nav aria-label="Breadcrumb"><ol className="sl-breadcrumb">
        <li><Link to="/practice">Practice</Link></li>
        <li aria-hidden="true"><ChevronRight size={14} /></li>
        <li><Link to={`/topic/${topic.number}`}>{topic.title}</Link></li>
        <li aria-hidden="true"><ChevronRight size={14} /></li>
        <li aria-current="page">{subtopic ? `${subtopic.code} ${subtopic.title}` : 'Question bank'}</li>
      </ol></nav>

      <header className="sl-head">
        <div className="sl-head-text">
          <div className="sl-title-row"><span className="sl-code">{subtopic?.code || `Topic ${topic.number}`}</span><h1>{subtopic?.title || `${topic.title} question bank`}</h1></div>
          <p>{loading ? 'Loading questions…' : error ? 'Questions could not be loaded.' : subtopicQuestions.length ? facts.join(' · ') : 'Questions are coming soon.'}</p>
          <Link className="db-link" to={learnPath(topic.number, subtopic?.code)}>{subtopic ? 'Learn this subtopic' : 'Learn this topic'}<ArrowRight size={16} aria-hidden="true" /></Link>
        </div>
        {nextItem && !waitingForStatus && <Link className="sl-start" to={workspacePath(nextItem.question)} state={selection}>
          {nextItem.progress.status === 'progress' ? 'Continue question' : 'Start next question'}<ArrowRight size={18} aria-hidden="true" />
        </Link>}
      </header>

      {subtopic?.outcomes?.length > 0 && <details className="sl-outcomes">
        <summary>What the syllabus expects · {subtopic.outcomes.length} learning {subtopic.outcomes.length === 1 ? 'outcome' : 'outcomes'}</summary>
        <ol>{subtopic.outcomes.map((outcome) => <li key={outcome}>{outcome}</li>)}</ol>
      </details>}

      {progress.error && <p className="sl-note" role="status">Your progress could not be loaded. You can still practise every question.</p>}

      <section className="sl-filters" aria-label="Question filters">
        <label className="sl-search">Search questions
          <span><Search size={18} aria-hidden="true" /><input className="ui-input" type="search" value={searchParams.get('q') || ''} placeholder="Title, question number or paper" onChange={(event) => updateFilter('q', event.target.value)} /></span>
        </label>
        <div className="sl-selects">
          <label>Topic
            <select value={topic.number} onChange={(event) => changeScope(event.target.value)}>
              {syllabus.map((item) => <option key={item.number} value={item.number}>{item.title}</option>)}
            </select>
          </label>
          <label>Subtopic
            <select value={subtopic?.code || ''} onChange={(event) => changeScope(topic.number, event.target.value)}>
              <option value="">All subtopics</option>
              {topic.subtopics.map((item) => <option key={item.code} value={item.code}>{item.code} {item.title}</option>)}
            </select>
          </label>
          <label>Paper
            <select value={paperFilter} onChange={(event) => updateFilter('paper', event.target.value)}>
              <option value="all">All papers</option><option value="non-calculator">Non-calculator</option><option value="calculator">Calculator</option>
            </select>
          </label>
          <label>Difficulty
            <select value={difficultyFilter} onChange={(event) => updateFilter('difficulty', event.target.value)}>
              <option value="all">Any</option><option value="easy">Easy</option><option value="medium">Medium</option><option value="hard">Hard</option>
            </select>
          </label>
          <label>Source paper
            <select value={sourceFilter} onChange={(event) => updateFilter('source', event.target.value)}>
              <option value="all">Any source</option>
              {sourceFilter !== 'all' && !sourcePapers.has(sourceFilter) && <option value={sourceFilter}>Selected source</option>}
              {sources.map(([key, paper]) => <option value={key} key={key}>{paperLabel(paper)}</option>)}
            </select>
          </label>
        </div>
        <div className="sl-status-filter" role="group" aria-label="Show questions">
          {STATUS_FILTERS.map(([key, label]) => <button type="button" key={key} aria-pressed={(statusReady ? statusFilter : 'all') === key} disabled={key !== 'all' && !statusReady} onClick={() => updateFilter('status', key)}>
            {label}{(statusReady || key === 'all') && <span>{statusCounts[key]}</span>}
          </button>)}
        </div>
      </section>

      {loading || waitingForStatus ? <div className="sl-list" role="status" aria-label="Loading questions">
        {Array.from({ length: 5 }, (_, index) => <div className="sl-row-skeleton" key={index}><i /><span><i /><i /></span></div>)}
      </div>
        : error ? <div className="sl-empty"><h2>Questions could not be loaded</h2><p>{error}</p><button type="button" className="sl-button" onClick={() => window.location.reload()}>Try again</button></div>
          : !subtopicQuestions.length ? <div className="sl-empty"><h2>No questions yet</h2><p>Questions will appear here when they are added.</p></div>
            : !filtered.length ? <div className="sl-empty"><h2>No questions match these filters</h2><button type="button" className="sl-button" onClick={clearFilters}>Show all questions</button></div>
              : <section className="sl-results" aria-label="Questions">
                <ul>{visible.map(({ question, progress: item }) => {
                  const marks = questionMarks(question)
                  return <li key={question.id}>
                  <Link className="sl-row" to={workspacePath(question)} state={selection}>
                    <span className="sl-row-main"><strong>{question.title}</strong><span>{paperLabel(question.paper)}{question.parts.length > 1 ? ` · ${question.parts.length} parts` : ''}</span></span>
                    <span className="sl-card-meta"><Difficulty label={question.difficulty?.label} />
                      <span>{marks} {marks === 1 ? 'mark' : 'marks'}</span></span>
                    {statusReady && item.status !== 'new' && <span className={`sl-row-status is-${item.tone}`}><StatusIcon status={item.status} />{item.label}</span>}
                    {statusReady && item.status === 'new' && <span className="sl-row-status is-neutral">Not started</span>}
                  </Link>
                </li>})}</ul>
                <div className="sl-list-foot">
                  <span>Showing {visible.length} of {filtered.length}</span>
                  {visible.length < filtered.length && <button type="button" className="sl-button" onClick={() => setLimit((current) => current + PAGE_SIZE)}>Show more questions</button>}
                  {filtersActive && <button type="button" className="sl-link-button" onClick={clearFilters}>Clear filters</button>}
                </div>
              </section>}

      {subtopic && <PreviousNextNav code={subtopic.code} />}
    </div>
  </main>
}
