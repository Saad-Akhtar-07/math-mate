import { ArrowRight, Check, CircleAlert, Clock, Plus, RotateCcw, Target } from 'lucide-react'
import { useEffect } from 'react'
import { Link } from 'react-router-dom'
import TopicIcon from '../components/TopicIcon.jsx'
import useLearnerProgress from '../hooks/useLearnerProgress.js'
import useOverview from '../hooks/useOverview.js'
import { useAvailableTopics, useTopicQuestions } from '../hooks/useQuestionContent.js'
import { syllabus } from '../data/syllabus.js'
import { workspacePath } from '../utils/paths.js'
import { continueQuestion, isMarked, practiceDays, relativeDay, SKILL_LEVELS, suggestQuestions, summariseProgress } from '../utils/progress.js'
import { recentDays } from '../utils/streak.js'
import { checksInLastDays, currentTopic, overallProgress, topicStrand, topicSummary } from '../utils/topics.js'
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

function ContinueCard({ topic, item, responses, reviews }) {
  const { question } = item
  const subtopic = topic.subtopics.find((entry) => question.subtopicCodes?.includes(entry.code))
  const nextPart = question.parts.find((part) => !isFullMarks(reviews.get(part.id))) || question.parts[0]
  const hasParts = question.parts.length > 1 || question.parts[0]?.label !== 'Answer'
  return <section className="hm-hero" aria-labelledby="continue-heading">
    <div className="hm-hero-top">
      <h2 id="continue-heading" className="hm-kicker">Continue Learning</h2>
      {item.at && <span className="hm-when"><Clock size={15} aria-hidden="true" />Last practised · {relativeDay(item.at)}</span>}
    </div>
    <div className="hm-hero-text">
      <h3>{question.title}</h3>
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

function StartCard({ topic, suggestion, isNew }) {
  return <section className="hm-hero" aria-labelledby="start-heading">
    <div className="hm-hero-top"><h2 id="start-heading" className="hm-kicker">Continue Learning</h2></div>
    <div className="hm-hero-text">
      <h3>{isNew ? 'Try your first question' : suggestion?.question.title || 'Choose a question to practise'}</h3>
      <p>{isNew ? 'Pick an easy first question and save your working as you go.' : suggestion?.reason || 'Open your practice list to find another question or revisit earlier work.'}</p>
    </div>
    <Link className="db-button hm-hero-button" to={suggestion ? workspacePath(topic.number, suggestion.question, suggestion.subtopic?.code) : '/practice'}>
      {suggestion ? 'Start practising' : 'Browse practice'}<ArrowRight size={18} aria-hidden="true" />
    </Link>
  </section>
}

function SuggestionCard({ topic, suggestion }) {
  const { question, subtopic, kind, label, reason } = suggestion
  const style = KIND[kind]
  const Icon = style.icon
  const difficulty = question.difficulty?.label
  return <Link className="hm-suggestion" to={workspacePath(topic.number, question, subtopic?.code)}>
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
function WeekCard({ days, checked, topicTitle }) {
  const practised = days?.filter((day) => day.practised).length
  return <section className="db-card hm-panel" aria-labelledby="week-heading">
    <h2 id="week-heading">Weekly activity</h2>
    {topicTitle && days && <p className="db-muted">{topicTitle} only</p>}
    {days ? <><ol className="hm-days" aria-label="Days practised in the last 7 days">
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
    </dl></> : <p className="db-muted">Weekly activity is unavailable right now.</p>}
    <Link className="db-button is-quiet" to="/progress">See full progress<ArrowRight size={16} aria-hidden="true" /></Link>
  </section>
}

function GoalCard({ today, topicTitle }) {
  return <section className="db-card hm-panel" aria-labelledby="daily-heading">
    <h2 id="daily-heading"><Target size={18} aria-hidden="true" />Daily learning goal</h2>
    <p className="db-muted">Practise once today by saving work or checking an answer.</p>
    {today ? <div className="hm-goal">
      <span>{today.practised ? 'Goal reached' : 'Ready to start'}</span>
      <span>{Number(today.practised)} of 1</span>
      <progress aria-label="Daily practice goal" max="1" value={Number(today.practised)} />
    </div> : <p className="db-muted">Today’s progress is unavailable.</p>}
    {today && topicTitle && <p className="db-muted">Tracking {topicTitle} only.</p>}
  </section>
}

function StatsCard({ stats, topicTitle }) {
  return <section className="db-card hm-panel" aria-labelledby="stats-heading">
    <h2 id="stats-heading">Learning stats</h2>
    {stats ? <>
      <p className="db-muted">{topicTitle || 'All topics'}</p>
      <dl className="hm-stats">
        <div><dt>Questions attempted</dt><dd>{stats.tried}</dd></div>
        <div><dt>Accuracy</dt><dd>{stats.average === null ? '—' : `${stats.average}%`}</dd></div>
      </dl>
      <p className="db-muted">{stats.average === null ? 'Check an answer to see your accuracy.' : 'Accuracy is the average mark across checked answers.'}</p>
    </> : <p className="db-muted">Learning stats are unavailable right now.</p>}
  </section>
}

function RecentActivity({ topic, questions, progress }) {
  const activity = questions.flatMap((question) => {
    const events = question.parts.flatMap((part) => {
      const response = progress.responses.get(part.id)
      const review = progress.reviews.get(part.id)
      return [
        ...(response?.updated_at && (response.has_work || response.submitted || response.typed_work?.trim() || response.attachments?.length)
          ? [{ at: response.updated_at, label: response.submitted ? 'Answer submitted' : 'Working saved' }] : []),
        ...(isMarked(review) && review.created_at
          ? [{ at: review.created_at, label: `Checked · ${review.marks_awarded} of ${review.marks_maximum} marks` }] : []),
      ]
    })
    const latest = events.sort((left, right) => Date.parse(right.at) - Date.parse(left.at))[0]
    return latest ? [{ question, ...latest }] : []
  }).sort((left, right) => Date.parse(right.at) - Date.parse(left.at)).slice(0, 4)

  return <section className="db-card hm-panel" aria-labelledby="activity-heading">
    <div className="db-section-head">
      <div><h2 id="activity-heading">Recent learning activity</h2>{topic && <p>{topic.title}</p>}</div>
      <Link className="db-link" to={topic ? `/progress?topic=${topic.number}` : '/progress'}>View progress<ArrowRight size={16} aria-hidden="true" /></Link>
    </div>
    {activity.length ? <ul className="hm-activity">
      {activity.map(({ question, at, label }) => <li key={question.id}>
        <Link to={workspacePath(topic.number, question)}>
          <span><strong>{question.title}</strong><span>{label}</span></span>
          <time dateTime={at}>{relativeDay(at)}</time>
          <ArrowRight size={16} aria-hidden="true" />
        </Link>
      </li>)}
    </ul> : <p className="db-muted">{progress.error ? 'Recent activity is unavailable right now.' : 'Saved or checked work will appear here after practice.'}</p>}
  </section>
}

// The mistake the marker has seen most often and that has not been put right yet.
function MistakeCard({ mistake }) {
  const topic = syllabus.find((item) => item.number === mistake.subtopic?.split('.')[0])
  const subtopic = topic?.subtopics.find((item) => item.code === mistake.subtopic)
  return <section className="db-card hm-mistake" aria-labelledby="mistake-heading">
    <h2 id="mistake-heading"><CircleAlert size={18} aria-hidden="true" />Mistake to watch</h2>
    <p className="hm-mistake-text">{mistake.description}</p>
    <p className="db-muted">Seen {mistake.seen} {mistake.seen === 1 ? 'time' : 'times'} in your checked answers{subtopic ? ` · ${subtopic.code} ${subtopic.title}` : ''}</p>
    {subtopic && <Link className="db-link" to={`/topic/${topic.number}/${subtopic.code}`}>Practise this<ArrowRight size={15} aria-hidden="true" /></Link>}
  </section>
}

function TopicTile({ topic, count, summary, current, known }) {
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
          : <span className="hm-tile-note">{tried ? (summary.average === null ? 'Not checked yet' : `${summary.average}% average`) : known ? 'Not started' : 'Progress unavailable'}</span>}
      </span>
    </> : <span className="hm-tile-foot"><span>Questions coming soon</span></span>}
  </>
  return count > 0
    ? <Link className="hm-tile" to={`/topic/${topic.number}`}>{body}</Link>
    : <span className="hm-tile is-soon" aria-disabled="true">{body}</span>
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

  const ready = Boolean(topic && !loading && !progress.loading && !error)
  const topicProgressKnown = ready && !progress.error
  const summary = summariseProgress(questions, progress.responses, progress.reviews)
  const current = ready ? continueQuestion(questions, progress.responses, progress.reviews) : null
  const suggestions = ready ? suggestQuestions(topic, questions, progress.responses, progress.reviews, { exclude: current ? [current.question.id] : [], skills: progress.skills }) : []
  const startedAnywhere = Boolean(overview?.topics.some((item) => item.tried_questions > 0))
  const isNew = topicProgressKnown && summary.tried === 0 && !startedAnywhere
  const days = overview ? recentDays(new Set(overview.activity.map((item) => item.day)))
    : topicProgressKnown && questions.length > 0 && !questions.some((question) => question.localDraftOnly)
      ? practiceDays(progress.responseList, progress.reviewList) : null
  const stats = overview ? overallProgress(overview) : topicProgressKnown && questions.length > 0 ? summary : null
  const showProgress = ready || (!waiting && (!topic || error) && overview)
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

      {(ready || showProgress) && <div className="hm-grid">
        <div className="hm-main">
          {ready && (current ? <ContinueCard topic={topic} item={current} responses={progress.responses} reviews={progress.reviews} />
            : <StartCard topic={topic} suggestion={suggestions[0]} isNew={isNew && suggestions.length > 0} />)}
          {ready && <section className="db-section" aria-labelledby="suggested-heading">
            <div className="db-section-head">
              <div>
                <h2 id="suggested-heading" className="db-section-title">Your Next Steps</h2>
                <p>{isNew || progress.error ? 'Find a question to get started.' : `Suggestions for ${topic.title}.`}</p>
              </div>
              <Link className="db-link" to={`/topic/${topic.number}`}>Browse all questions</Link>
            </div>
            {suggestions.length ? <div className="hm-suggestions">{suggestions.map((suggestion) => <SuggestionCard key={suggestion.question.id} topic={topic} suggestion={suggestion} />)}</div>
              : <p className="db-muted">There are no suggested questions for this topic right now.</p>}
          </section>}
        </div>
        {showProgress && <aside className="hm-side" aria-label="Your progress">
          <GoalCard today={days?.at(-1)} topicTitle={!overview ? topic?.title : null} />
          <StatsCard stats={stats} topicTitle={!overview ? topic?.title : null} />
          <WeekCard days={days} checked={overview ? checksInLastDays(overview) : null} topicTitle={!overview ? topic?.title : null} />
          {mistake && <MistakeCard mistake={mistake} />}
        </aside>}
      </div>}

      {ready && <section className="db-section" aria-labelledby="syllabus-heading">
        <div className="db-section-head">
          <div>
            <h2 id="syllabus-heading" className="db-section-title">Topic mastery</h2>
            <p>See which questions you’ve tried and where there’s enough evidence for a mastery level.</p>
          </div>
        </div>
        <div className="hm-tiles">
          {available.topics.map(({ topic: item, count }) => <TopicTile key={item.number} topic={item} count={count}
            summary={overview ? topicSummary(overview, item.number) : topicProgressKnown && item.number === topic.number ? { tried_questions: summary.tried, average: summary.average } : null}
            known={Boolean(overview || (topicProgressKnown && item.number === topic.number))}
            current={(startedAnywhere || summary.tried > 0) && item.number === topic.number} />)}
        </div>
      </section>}
      {ready && <RecentActivity topic={topic} questions={questions} progress={progress} />}
    </div>
  </main>
}
