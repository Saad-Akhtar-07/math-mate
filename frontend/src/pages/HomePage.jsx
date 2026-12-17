import { ArrowRight, Check, CircleAlert, Clock, Plus, RotateCcw, Target } from 'lucide-react'
import { useEffect } from 'react'
import { Link } from 'react-router-dom'
import TopicIcon from '../components/TopicIcon.jsx'
import useLearnerProgress from '../hooks/useLearnerProgress.js'
import useOverview from '../hooks/useOverview.js'
import { useAvailableTopics, useTopicQuestions } from '../hooks/useQuestionContent.js'
import { syllabus } from '../data/syllabus.js'
import { workspacePath } from '../utils/paths.js'
import { continueQuestion, practiceDays, relativeDay, SKILL_LEVELS, suggestQuestions, summariseProgress } from '../utils/progress.js'
import { recentDays } from '../utils/streak.js'
import { checksInLastDays, currentTopic, topicStrand, topicSummary } from '../utils/topics.js'
import { isFullMarks, partStatus } from '../utils/workspace.js'
import './Dashboard.css'
import './Home.css'

const KIND = {
  retry: { tone: 'bad', icon: RotateCcw, action: 'Retry' },
  focus: { tone: 'part', icon: Target, action: 'Start' },
  new: { tone: 'brand', icon: Plus, action: 'Start' },
  next: { tone: 'neutral', icon: ArrowRight, action: 'Start' },
}

function paperLine(question) {
  const paper = question.paper
  return paper ? `${paper.session} ${paper.year} · Paper ${paper.component} · Question ${question.number}` : ''
}

// The one filled panel on the page: the question to carry on with.
function ContinueCard({ topic, item, responses, reviews }) {
  const { question } = item
  const subtopic = topic.subtopics.find((entry) => question.subtopicCodes?.includes(entry.code))
  const nextPart = question.parts.find((part) => !isFullMarks(reviews.get(part.id))) || question.parts[0]
  const hasParts = question.parts.length > 1 || question.parts[0]?.label !== 'Answer'
  return <section className="hm-hero rise" aria-labelledby="continue-heading">
    <div className="hm-hero-top">
      <span className="hm-kicker">Continue</span>
      <span className="hm-when"><Clock size={15} aria-hidden="true" />Last practised · {relativeDay(item.at)}</span>
    </div>
    <div className="hm-hero-text">
      <h2 id="continue-heading">{question.title}</h2>
      <p>{subtopic ? `${subtopic.code} ${subtopic.title} · ` : ''}{paperLine(question)}</p>
    </div>
    {hasParts && <ul className="hm-parts" aria-label="Parts of this question">
      {question.parts.map((part) => {
        const response = responses.get(part.id)
        const status = partStatus({ review: reviews.get(part.id), submitted: response?.submitted, hasWork: Boolean(response?.has_work || response?.typed_work?.trim() || response?.attachments?.length) })
        const label = status.kind === 'draft' ? 'Working saved, not checked yet' : status.label
        return <li key={part.id} className={`db-chip is-${status.tone}`}>{status.kind === 'full' && <Check size={14} strokeWidth={2.6} aria-hidden="true" />}{part.label} {label}</li>
      })}
    </ul>}
    <Link className="db-button hm-hero-button" to={workspacePath(topic.number, question, subtopic?.code)}>
      {hasParts ? `Continue part ${nextPart.label}` : 'Continue question'}<ArrowRight size={18} aria-hidden="true" />
    </Link>
  </section>
}

// A new student has nothing to continue, so the panel offers the first step instead.
function StartCard({ topic, suggestion }) {
  return <section className="hm-hero rise" aria-labelledby="start-heading">
    <div className="hm-hero-top"><span className="hm-kicker">Start here</span></div>
    <div className="hm-hero-text">
      <h2 id="start-heading">Try your first question</h2>
      <p>Write your working, press Check my work, and your tutor will go through it with you one step at a time.</p>
    </div>
    <Link className="db-button hm-hero-button" to={workspacePath(topic.number, suggestion.question, suggestion.subtopic?.code)}>
      Start practising<ArrowRight size={18} aria-hidden="true" />
    </Link>
  </section>
}

function SuggestionCard({ topic, suggestion, index }) {
  const { question, subtopic, kind, label, reason } = suggestion
  const style = KIND[kind]
  const Icon = style.icon
  const difficulty = question.difficulty?.label
  return <Link className="hm-suggestion rise" style={{ '--i': index + 1 }} to={workspacePath(topic.number, question, subtopic?.code)}>
    <span className={`db-chip is-${style.tone}`}><Icon size={14} aria-hidden="true" />{label}</span>
    <h3>{question.title}</h3>
    <p>{reason}</p>
    <span className="hm-suggestion-foot">
      <span>{[subtopic?.code, difficulty && difficulty.charAt(0).toUpperCase() + difficulty.slice(1), `${question.total_marks} ${question.total_marks === 1 ? 'mark' : 'marks'}`].filter(Boolean).join(' · ')}</span>
      <span className="hm-suggestion-action">{style.action}<ArrowRight size={15} aria-hidden="true" /></span>
    </span>
  </Link>
}

// The last seven days. The streak itself lives in the navigation, where it shows on every page.
// Without the all-topics summary the days come from the open topic and the count is left out.
function WeekCard({ days, checked }) {
  const practised = days.filter((day) => day.practised).length
  return <section className="db-card hm-week rise" style={{ '--i': 1 }} aria-labelledby="week-heading">
    <h2 id="week-heading">Your week</h2>
    <ol className="hm-days" aria-label="Days practised in the last 7 days">
      {days.map((day) => {
        const name = day.date.toLocaleDateString(undefined, { weekday: 'long' })
        return <li key={day.date.toISOString()} aria-label={`${day.today ? 'Today' : name}, ${day.practised ? 'practised' : 'not practised'}`} className={day.today ? 'is-today' : undefined}>
          <span className={`hm-day${day.practised ? ' is-on' : ''}`} aria-hidden="true">{day.practised && <Check size={14} strokeWidth={2.8} />}</span>
          <span aria-hidden="true">{day.today ? 'Today' : day.date.toLocaleDateString(undefined, { weekday: 'narrow' })}</span>
        </li>
      })}
    </ol>
    <dl className="hm-week-stats">
      <div><dt>Days practised</dt><dd>{practised}<span> of 7</span></dd></div>
      {checked !== null && <div><dt>Answers checked</dt><dd>{checked}</dd></div>}
    </dl>
    <Link className="db-button is-quiet" to="/progress">See full progress<ArrowRight size={16} aria-hidden="true" /></Link>
  </section>
}

// The mistake the marker has seen most often and that has not been put right yet.
function MistakeCard({ mistake }) {
  const topic = syllabus.find((item) => item.number === mistake.subtopic?.split('.')[0])
  const subtopic = topic?.subtopics.find((item) => item.code === mistake.subtopic)
  return <section className="db-card hm-mistake rise" style={{ '--i': 2 }} aria-labelledby="mistake-heading">
    <h2 id="mistake-heading"><CircleAlert size={18} aria-hidden="true" />Mistake to watch</h2>
    <p className="hm-mistake-text">{mistake.description}</p>
    <p className="db-muted">Seen {mistake.seen} {mistake.seen === 1 ? 'time' : 'times'} in your checked answers{subtopic ? ` · ${subtopic.code} ${subtopic.title}` : ''}</p>
    {subtopic && <Link className="db-link" to={`/topic/${topic.number}/${subtopic.code}`}>Practise this<ArrowRight size={15} aria-hidden="true" /></Link>}
  </section>
}

function TopicTile({ topic, count, summary, current, index }) {
  const tried = summary?.tried_questions || 0
  const share = count ? Math.min(100, Math.round((100 * tried) / count)) : 0
  const level = summary?.level ? SKILL_LEVELS[summary.level] : null
  const body = <>
    <span className="hm-tile-top">
      <TopicIcon number={topic.number} />
      <span className="hm-tile-name"><span>Topic {topic.number}</span><strong>{topic.title}</strong></span>
      {current && <span className="db-chip is-outline">Current</span>}
    </span>
    {count > 0 ? <>
      <span className={`db-bar is-${topicStrand(topic.number)}`} aria-hidden="true">{tried > 0 && <span style={{ width: `${Math.max(share, 3)}%` }} />}</span>
      <span className="hm-tile-foot">
        <span>{tried ? `${tried} of ${count} tried` : `${count} ${count === 1 ? 'question' : 'questions'}`}</span>
        {level ? <span className={`db-chip is-${level.tone}`}>{level.label}</span>
          : <span className="hm-tile-note">{tried ? (summary.average === null ? 'Not checked yet' : `${summary.average}% average`) : 'Not started'}</span>}
      </span>
    </> : <span className="hm-tile-foot"><span>Questions coming soon</span></span>}
  </>
  return count > 0
    ? <Link className="hm-tile rise" style={{ '--i': index }} to={`/topic/${topic.number}`}>{body}</Link>
    : <span className="hm-tile is-soon rise" style={{ '--i': index }} aria-disabled="true">{body}</span>
}

function HomeSkeleton() {
  return <div role="status" aria-label="Loading your dashboard" className="hm-skeleton">
    <div className="hm-grid">
      <div className="hm-main">
        <span className="sk is-card hm-sk-hero" />
        <div className="hm-sk-row"><span className="sk is-card" /><span className="sk is-card" /><span className="sk is-card" /></div>
      </div>
      <div className="hm-side"><span className="sk is-card hm-sk-side" /></div>
    </div>
    <div className="hm-tiles">{Array.from({ length: 6 }, (_, index) => <span key={index} className="sk is-card hm-sk-tile" />)}</div>
  </div>
}

export default function HomePage() {
  const available = useAvailableTopics()
  const { overview, loading: overviewLoading } = useOverview()
  // Home opens with the topic practised most recently, so it waits for the summary to arrive (or fail).
  const waiting = available.loading || overviewLoading
  const topic = waiting ? null : currentTopic(available.topics, overview)
  const { questions, loading, error } = useTopicQuestions(topic?.number)
  const progress = useLearnerProgress(topic?.number, questions, loading || waiting)

  useEffect(() => {
    document.title = 'Math Mate | O Level Mathematics practice'
    window.scrollTo(0, 0)
  }, [])

  const ready = topic && !loading && !progress.loading
  const summary = summariseProgress(questions, progress.responses, progress.reviews)
  const current = ready ? continueQuestion(questions, progress.responses, progress.reviews) : null
  const suggestions = ready ? suggestQuestions(topic, questions, progress.responses, progress.reviews, { exclude: current ? [current.question.id] : [], skills: progress.skills }) : []
  const startedAnywhere = Boolean(overview?.topics.some((item) => item.tried_questions > 0))
  const isNew = ready && summary.tried === 0 && !startedAnywhere
  const days = overview ? recentDays(new Set(overview.activity.map((item) => item.day))) : practiceDays(progress.responseList, progress.reviewList)
  const mistake = overview?.mistakes.recurring[0]

  return <main className="db-page" id="main-content" tabIndex="-1">
    <div className="db-inner">
      <div className="db-head">
        <div className="db-head-text">
          <p className="db-overline">O Level Mathematics · 4024</p>
          <h1>{isNew ? 'Welcome to Math Mate' : 'Welcome back'}</h1>
          <p>{isNew ? 'Pick a question, write your working, then press Check my work. Your tutor helps when you get stuck.' : 'Pick up where you stopped, or try a question chosen for you.'}</p>
        </div>
      </div>

      {(available.error || error) && <div className="db-empty"><h2>Questions could not be loaded</h2><p>Check your connection and try again.</p><button type="button" className="db-button is-quiet" onClick={() => window.location.reload()}>Try again</button></div>}
      {!waiting && !available.error && !topic && <div className="db-empty"><h2>No questions yet</h2><p>Practice questions will appear here when they are added.</p></div>}
      {progress.error && <p className="db-note" role="status">Your progress could not be loaded. You can still practise every question.</p>}

      {!ready && !available.error && !error && (waiting || topic) && <HomeSkeleton />}

      {ready && <div className="hm-grid">
        <div className="hm-main">
          {current && <ContinueCard topic={topic} item={current} responses={progress.responses} reviews={progress.reviews} />}
          {!current && isNew && suggestions[0] && <StartCard topic={topic} suggestion={suggestions[0]} />}
          {suggestions.length > 0 && <section className="db-section" aria-labelledby="suggested-heading">
            <div className="db-section-head">
              <div>
                <h2 id="suggested-heading" className="db-section-title">{isNew ? 'Good places to start' : 'Suggested next'}</h2>
                <p>{isNew ? 'Easy first questions from different subtopics.' : `Chosen from the answers you have checked in ${topic.title}.`}</p>
              </div>
              <Link className="db-link" to={`/topic/${topic.number}`}>Browse all questions</Link>
            </div>
            <div className="hm-suggestions">{suggestions.map((suggestion, index) => <SuggestionCard key={suggestion.question.id} topic={topic} suggestion={suggestion} index={index} />)}</div>
          </section>}
        </div>
        <aside className="hm-side" aria-label="Your progress">
          <WeekCard days={days} checked={overview ? checksInLastDays(overview) : null} />
          {mistake && <MistakeCard mistake={mistake} />}
        </aside>
      </div>}

      {ready && <section className="db-section hm-syllabus" aria-labelledby="syllabus-heading">
        <div className="db-section-head">
          <div>
            <h2 id="syllabus-heading" className="db-section-title">Your syllabus</h2>
            <p>{overview ? 'Every topic of the course and how far you have got.' : 'Every topic of the course. Open one to practise it.'}</p>
          </div>
        </div>
        <div className="hm-tiles">
          {available.topics.map(({ topic: item, count }, index) => <TopicTile key={item.number} topic={item} count={count}
            summary={topicSummary(overview, item.number)} current={startedAnywhere && item.number === topic.number} index={index} />)}
        </div>
      </section>}
    </div>
  </main>
}
