import { ArrowRight, Award, ChevronDown, CircleAlert, CircleCheck, Flame, ListChecks, Percent, Target } from 'lucide-react'
import { Fragment, useEffect, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import TopicTabs from '../components/TopicTabs.jsx'
import { syllabus } from '../data/syllabus.js'
import useLearnerProgress from '../hooks/useLearnerProgress.js'
import useOverview from '../hooks/useOverview.js'
import { useAvailableTopics, useTopicQuestions } from '../hooks/useQuestionContent.js'
import { learnPath, workspacePath } from '../utils/paths.js'
import { focusArea, isMarked, marksBreakdown, relativeDay, shortSkill, SKILL_LEVELS, subtopicStats, suggestQuestions, summariseProgress } from '../utils/progress.js'
import { fullQuestionsByHelp, recentAssessments, weeklyAccuracy } from '../utils/progressAnalytics.js'
import { calendarWeeks, recentDays, streakFrom, streakMessage } from '../utils/streak.js'
import { currentTopic, overallProgress, topicSummary } from '../utils/topics.js'
import { isFullMarks } from '../utils/workspace.js'
import './Dashboard.css'
import './Progress.css'

const RECENT_LIMIT = 8
const BREAKDOWN_MINIMUM = 8
const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']
const plural = (count, word) => `${count} ${word}${count === 1 ? '' : 's'}`

function resultChip(review) {
  if (review.status === 'pending' || review.status === 'processing') return { tone: 'brand', label: 'Checking…' }
  if (review.status === 'failed') return { tone: 'bad', label: 'Not checked' }
  if (review.outcome !== 'marked') return { tone: 'part', label: 'Not marked' }
  const tone = review.marks_awarded === review.marks_maximum ? 'good' : review.marks_awarded > 0 ? 'part' : 'bad'
  return { tone, label: `${review.marks_awarded} of ${review.marks_maximum}` }
}

// The learner model's estimate for a subtopic; it shows a level only once it is trusted.
function SkillLevel({ estimate, checked }) {
  // A subtopic can have marks before any of its own skills has an estimate.
  const level = SKILL_LEVELS[estimate?.level]
  if (!level) return <span className="db-muted">{estimate || checked ? 'Too early to tell' : 'Not checked yet'}</span>
  return <span className={`db-chip is-${level.tone}`}>{level.label}</span>
}

// The streak with the last four weeks, Monday first, so a missed day is easy to see.
function StreakCard({ streak }) {
  const weeks = calendarWeeks(streak.practised)
  const practised = weeks.flat().filter((day) => day.practised).length
  const thisWeek = recentDays(streak.practised).filter((day) => day.practised).length
  return <section className="db-card pg-streak" aria-labelledby="streak-heading">
    <div className={`pg-streak-top${streak.current ? ' is-on' : ''}`}>
      <span className="pg-streak-icon" aria-hidden="true"><Flame size={24} /></span>
      <div>
        <h2 id="streak-heading">{streak.current}-day streak</h2>
        <p>{streakMessage(streak)}{streak.best > 0 ? ` · Best ${plural(streak.best, 'day')} in recorded activity` : ''}</p>
      </div>
    </div>
    <div className="pg-calendar" role="img" aria-label={`Practised on ${plural(practised, 'day')} in the last 4 weeks`} aria-describedby="pg-activity-dates">
      <div className="pg-calendar-week is-head">{WEEKDAYS.map((name, index) => <span key={index}>{name}</span>)}</div>
      {weeks.map((week) => <div className="pg-calendar-week" key={week[0].date.toISOString()}>
        {week.map((day) => <span key={day.date.toISOString()} className={`pg-dot${day.practised ? ' is-on' : ''}${day.today ? ' is-today' : ''}${day.future ? ' is-future' : ''}`}
          title={day.date.toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short' })}>{day.practised && <CircleCheck size={14} aria-hidden="true" />}</span>)}
      </div>)}
    </div>
    <p id="pg-activity-dates" className="sr-only">{practised
      ? `Practised dates: ${weeks.flat().filter((day) => day.practised).map((day) => day.date.toLocaleDateString(undefined, { month: 'long', day: 'numeric' })).join(', ')}.`
      : 'No practice days in this period.'}</p>
    <p className="pg-week-total">{thisWeek} of the last 7 days practised</p>
    <p className="db-muted">A tick marks saved work or a check. An outline marks today.</p>
  </section>
}

function OverallCard({ totals, questionCount }) {
  const triedShare = questionCount ? Math.round((100 * totals.tried) / questionCount) : 0
  return <section className="db-card pg-overall" aria-labelledby="overall-heading">
    <h2 id="overall-heading">All topics</h2>
    <dl>
      <div>
        <dt>Questions tried</dt>
        <dd>{totals.tried}{questionCount > 0 && <span> of {questionCount}</span>}</dd>
        {questionCount > 0 && <dd className="pg-overall-bar"><span className="db-bar" aria-hidden="true">{totals.tried > 0 && <span style={{ width: `${Math.min(triedShare, 100)}%` }} />}</span></dd>}
      </div>
      <div>
        <dt>Average score</dt>
        <dd>{totals.average === null ? '–' : `${totals.average}%`}</dd>
        <dd className="pg-overall-note">{totals.checked ? `Across ${plural(totals.checked, 'checked answer')}` : 'No answers checked yet'}</dd>
      </div>
      <div>
        <dt>Marks earned</dt>
        <dd>{totals.maximum > 0 ? <>{totals.awarded}<span> of {totals.maximum}</span></> : '–'}</dd>
        <dd className="pg-overall-note">Marks available on checked parts</dd>
      </div>
      <div>
        <dt>Full marks without help</dt>
        <dd>{totals.independentFull}</dd>
        <dd className="pg-overall-note">Answers you got fully right on your own</dd>
      </div>
    </dl>
  </section>
}

function TopicPerformance({ overview, topics, current }) {
  return <section className="db-section" aria-labelledby="topic-performance">
    <h2 id="topic-performance" className="db-section-title">Topic performance</h2>
    <p className="db-muted">Scores use your latest marked work. Mastery levels appear when there is enough evidence.</p>
    {overview ? <ul className="pg-topic-grid">{topics.map(({ topic, count }) => {
      const item = topicSummary(overview, topic.number)
      const level = SKILL_LEVELS[item?.level]
      const body = <>
        <strong>{topic.title}</strong>
        <span>{item?.tried_questions ? plural(item.tried_questions, 'question') + ' tried' : count ? 'Not started' : 'Questions unavailable'}</span>
        {item && <span>{item.average === null ? 'Not checked yet' : `${item.average}% accuracy`}</span>}
        {level && <span className={`db-chip is-${level.tone}`}>{level.label}</span>}
      </>
      return <li key={topic.number}>{count
        ? <Link className="pg-topic-card" to={`/progress?topic=${topic.number}`} aria-current={current === topic.number ? 'true' : undefined}>{body}</Link>
        : <div className="pg-topic-card">{body}</div>}</li>
    })}</ul> : <p className="db-note">All-topic performance is unavailable. Open a topic to see its available details.</p>}
  </section>
}

function AccuracyTrend({ reviews }) {
  const weeks = weeklyAccuracy(reviews)
  const populated = weeks.filter((week) => week.average !== null).length
  return <section className="db-card pg-panel" aria-labelledby="accuracy-trend">
    <h2 id="accuracy-trend">Accuracy over time</h2>
    <p className="db-muted">Marks earned out of available marks across up to 20 recent checks in this topic, grouped by week of submission. Only marked attempts count.</p>
    {populated ? <>
      <ul className="pg-trend">{weeks.map(({ date, average, checked, awarded, maximum }) => {
        const label = `Week of ${date.toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}`
        return <li key={date.toISOString()}>
          <span>{label}</span>
          {average === null ? <span className="db-muted">No marked attempts in this sample</span> : <>
            <meter min="0" max="100" value={average} aria-label={`${label} accuracy`} aria-valuetext={`${average}% · ${awarded} of ${maximum} marks`} />
            <strong>{average}%</strong>
            <span className="db-muted pg-trend-sample">{awarded} of {maximum} marks · {plural(checked, 'attempt')}</span>
          </>}
        </li>
      })}</ul>
      {populated === 1 && <p className="db-muted">Only one week has marked work in this sample.</p>}
    </> : <p className="db-muted">No marked attempts in the last four weeks of this sample.</p>}
  </section>
}

function CompletionCard({ counts }) {
  const { independent, assisted, unknown } = counts
  return <section className="db-card pg-panel" aria-labelledby="completed-questions">
    <h2 id="completed-questions">Questions completed</h2>
    <p className="db-muted">A question counts when its latest result has full marks on every part. A question is assisted if any part records tutor help.</p>
    {independent + assisted + unknown > 0 ? <dl className="pg-completion">
      <div><dt>Independently</dt><dd>{independent}</dd></div>
      <div><dt>With tutor help</dt><dd>{assisted}</dd></div>
      {unknown > 0 && <div><dt>Help status unavailable</dt><dd>{unknown}</dd></div>}
    </dl> : <p className="db-muted">No questions have full marks on every part yet.</p>}
  </section>
}

function RevisionCard({ topic, focus, suggestion }) {
  return <section className="db-card pg-panel" aria-labelledby="revision-heading">
    <h2 id="revision-heading"><Target size={19} aria-hidden="true" />Recommended revision</h2>
    {focus ? <div>
      <strong>{focus.subtopic.code} {focus.subtopic.title}</strong>
      <p className="db-muted">{focus.skill ? focus.skill.text : `Your checked work here averages ${focus.average}%.`}</p>
      <div className="pg-revision-actions">
        <Link className="db-link" to={learnPath(topic.number, focus.subtopic.code)}>Review the syllabus objectives</Link>
        <Link className="db-link" to={`/topic/${topic.number}/${focus.subtopic.code}`}>Practise this focus area<ArrowRight size={15} aria-hidden="true" /></Link>
      </div>
    </div> : null}
    {suggestion && <div>
      <strong>{suggestion.question.title}</strong>
      <p className="db-muted">{suggestion.reason}</p>
      <Link className="db-link" to={workspacePath(topic.number, suggestion.question, suggestion.subtopic?.code)}>Retry this question<ArrowRight size={15} aria-hidden="true" /></Link>
    </div>}
    {!focus && !suggestion && <p className="db-muted">Check more answers to get a revision recommendation.</p>}
  </section>
}

// Mistakes the marker has seen and that have not been put right yet, most frequent first.
function MistakesCard({ mistakes }) {
  const { recurring, fixed } = mistakes
  return <section className="db-card pg-mistakes" aria-labelledby="mistakes-heading">
    <h2 id="mistakes-heading"><CircleAlert size={18} aria-hidden="true" />Mistakes to watch</h2>
    {recurring.length > 0 ? <ul>{recurring.map((mistake) => {
      const topic = syllabus.find((item) => item.number === mistake.subtopic?.split('.')[0])
      const subtopic = topic?.subtopics.find((item) => item.code === mistake.subtopic)
      return <li key={mistake.id}>
        <p>{mistake.description}</p>
        <span className="db-muted">Seen {plural(mistake.seen, 'time')}{subtopic ? <> · <Link className="db-link" to={`/topic/${topic.number}/${subtopic.code}`}>Practise {subtopic.code} {subtopic.title}</Link></> : null}</span>
      </li>
    })}</ul> : <p className="db-muted">No repeated mistakes right now.</p>}
    {fixed > 0 && <p className="pg-fixed"><CircleCheck size={17} aria-hidden="true" />{plural(fixed, 'mistake')} put right so far</p>}
  </section>
}

// While only a topic is loading, the summary and the tabs stay on screen and just the detail waits.
function ProgressSkeleton({ detailOnly }) {
  return <div className="pg-skeleton" role="status" aria-label="Loading your progress">
    {!detailOnly && <div className="pg-band"><span className="sk is-card" /><span className="sk is-card" /><span className="sk is-card" /></div>}
    {!detailOnly && <div className="pg-sk-tabs">{Array.from({ length: 5 }, (_, index) => <span key={index} className="sk" />)}</div>}
    <div className="pg-tiles"><span className="sk is-card" /><span className="sk is-card" /><span className="sk is-card" /></div>
    <span className="sk is-card pg-sk-table" />
  </div>
}

export default function ProgressPage() {
  const [searchParams] = useSearchParams()
  const available = useAvailableTopics()
  const { overview, loading: overviewLoading } = useOverview()
  const choices = available.topics.filter((item) => item.count > 0)
  const requested = choices.find((item) => item.topic.number === searchParams.get('topic'))?.topic
  // Without a topic in the address, open the one practised most recently; that needs the summary.
  const waiting = available.loading || (!requested && overviewLoading)
  const topic = requested || (waiting ? null : currentTopic(available.topics, overview))
  const { questions, loading, error } = useTopicQuestions(topic?.number)
  const progress = useLearnerProgress(topic?.number, questions, loading || waiting)
  const ready = Boolean(topic) && !loading && !progress.loading && !error
  const [openSkills, setOpenSkills] = useState({ topic: '', codes: [] })

  useEffect(() => {
    document.title = 'Your progress | Math Mate'
    window.scrollTo(0, 0)
  }, [])

  const summary = summariseProgress(questions, progress.responses, progress.reviews)
  const stats = topic ? subtopicStats(topic, questions, progress.responses, progress.reviews) : []
  const focus = focusArea(stats, progress.skills)
  const estimates = new Map(progress.subtopicSkills.map((item) => [item.code, item]))
  const partInfo = new Map(questions.flatMap((question) => question.parts.map((part) => [part.id, { question, part }])))
  const latest = [...partInfo.keys()].map((id) => progress.reviews.get(id))
  const independentFull = latest.filter((review) => isFullMarks(review) && review.independent === true).length
  const completion = fullQuestionsByHelp(questions, progress.reviews)
  const tried = stats.filter((item) => item.tried > 0)
    .sort((left, right) => (left.average ?? 101) - (right.average ?? 101) || right.checked - left.checked)
  const untried = stats.length - tried.length
  const recent = recentAssessments(progress.reviewList).filter((review) => partInfo.has(review.question_part_id)).slice(0, RECENT_LIMIT)
  const savedWork = progress.responseList.filter((response) => partInfo.has(response.question_part_id) && response.has_work
    && !response.submitted && Date.parse(response.updated_at) > (Date.parse(progress.reviews.get(response.question_part_id)?.created_at) || 0))
    .sort((left, right) => Date.parse(right.updated_at) - Date.parse(left.updated_at)).slice(0, 4)
  const revision = topic ? suggestQuestions(topic, questions, progress.responses, progress.reviews, { limit: 1, skills: progress.skills })
    .find((item) => item.kind === 'retry') : null
  const triedShare = questions.length ? Math.round((100 * summary.tried) / questions.length) : 0
  // Averages over a handful of answers would mislead, so the breakdown waits for a fair sample.
  const breakdown = summary.checked >= BREAKDOWN_MINIMUM ? marksBreakdown(questions, progress.reviews) : []

  const startedAnywhere = Boolean(overview?.topics.some((item) => item.tried_questions > 0))
  // A student with nothing anywhere sees one invitation; the summary also tells us when other topics have work.
  const nothingYet = summary.tried === 0 && !startedAnywhere
  const streak = overview ? streakFrom(overview.activity.map((item) => item.day)) : null
  const questionCount = available.topics.reduce((sum, item) => sum + item.count, 0)
  const expanded = openSkills.topic === topic?.number ? openSkills.codes : []
  const showBand = Boolean(overview)
  const showTabs = Boolean(topic) && choices.length > 1 && !overviewLoading
  const toggleSkills = (code) => setOpenSkills({ topic: topic.number, codes: expanded.includes(code) ? expanded.filter((item) => item !== code) : [...expanded, code] })

  return <main className="db-page" id="main-content" tabIndex="-1">
    <div className="db-inner">
      <div className="db-head">
        <div className="db-head-text">
          <h1>Progress</h1>
          <p>See what you’ve practised, how your checked work is scoring, and what to revise next.</p>
        </div>
      </div>

      {(available.error || error) && <div className="db-empty"><h2>Progress could not be loaded</h2><p>Check your connection and try again.</p><button type="button" className="db-button is-quiet" onClick={() => window.location.reload()}>Try again</button></div>}
      {!waiting && !available.error && !topic && <div className="db-empty"><h2>No questions yet</h2><p>Your progress will appear here when practice questions are added.</p></div>}
      {progress.error && <p className="db-note" role="status">Your progress could not be loaded right now. Please try again later.</p>}
      {!ready && !available.error && !error && !showBand && !showTabs && (waiting || topic) && <ProgressSkeleton />}

      {ready && !progress.error && nothingYet && <div className="db-empty rise">
        <h2>Your progress will appear here</h2>
        <p>Check your first answer and you will see your scores, the subtopics to focus on and your recent attempts.</p>
        <Link className="db-button" to={`/topic/${topic.number}`}>Start practising<ArrowRight size={18} aria-hidden="true" /></Link>
      </div>}

      {showBand && <div className="pg-band">
        <OverallCard totals={overallProgress(overview)} questionCount={questionCount} />
        <StreakCard streak={streak} />
        <MistakesCard mistakes={overview.mistakes} />
      </div>}

      {!overviewLoading && !overview && <p className="db-muted">All-topic totals and weekly activity are unavailable right now.</p>}
      {!waiting && <TopicPerformance overview={overview} topics={available.topics} current={topic?.number} />}

      {topic && !overviewLoading && <section className="db-section" aria-labelledby="by-topic">
        <h2 id="by-topic" className="db-section-title">By topic</h2>
        {showTabs && <TopicTabs topics={available.topics} current={topic.number} label="Topics" replace currentValue="true" to={(item) => `/progress?topic=${item.number}`} />}
        <p className="db-muted">Showing details for {topic.title}.</p>
      </section>}

      {!ready && !available.error && !error && (showBand || showTabs) && <ProgressSkeleton detailOnly />}

      {ready && !progress.error && !nothingYet && summary.tried === 0 && <div className="db-empty rise">
        <h2>You have not started {topic.title} yet</h2>
        <p>Try a question and your scores for this topic will appear here.</p>
        <Link className="db-button" to={`/topic/${topic.number}`}>Start practising<ArrowRight size={18} aria-hidden="true" /></Link>
      </div>}

      {ready && !progress.error && summary.tried > 0 && <>
        <div className="pg-tiles">
          <section className="db-card pg-tile rise" aria-labelledby="tile-tried">
            <span className="pg-tile-icon" aria-hidden="true"><ListChecks size={20} /></span>
            <h2 id="tile-tried">Questions tried</h2>
            <p className="pg-number">{summary.tried} <span>of {questions.length}</span></p>
            <span className="db-bar" aria-hidden="true"><span style={{ width: `${triedShare}%` }} /></span>
          </section>
          <section className="db-card pg-tile rise" style={{ '--i': 1 }} aria-labelledby="tile-average">
            <span className="pg-tile-icon is-good" aria-hidden="true"><Percent size={20} /></span>
            <h2 id="tile-average">Average score</h2>
            <p className="pg-number">{summary.average === null ? '–' : `${summary.average}%`}</p>
            <p className="db-muted">{summary.checked ? `Across ${plural(summary.checked, 'checked answer')}` : 'No answers checked yet'}</p>
            <p className="db-muted">{summary.maximum > 0 ? `${summary.awarded} of ${summary.maximum} available marks on checked parts` : 'Available marks will show after a marked check.'}</p>
          </section>
          <section className="db-card pg-tile rise" style={{ '--i': 2 }} aria-labelledby="tile-independent">
            <span className="pg-tile-icon is-flame" aria-hidden="true"><Award size={20} /></span>
            <h2 id="tile-independent">Full marks without help</h2>
            <p className="pg-number">{latest.some((review) => isMarked(review) && typeof review.independent === 'boolean') ? independentFull : '–'}</p>
            <p className="db-muted">Question parts with full marks and recorded independent work</p>
          </section>
        </div>
      </>}

      {ready && !progress.error && <div className="pg-analysis">
        <AccuracyTrend reviews={progress.reviewList} />
        <CompletionCard counts={completion} />
        <RevisionCard topic={topic} focus={focus} suggestion={revision} />
      </div>}

      {ready && !progress.error && summary.tried > 0 && <>
        <section className="pg-table-card rise" style={{ '--i': 3 }} aria-labelledby="by-subtopic">
          <div className="pg-table-head">
            <div>
              <h2 id="by-subtopic" className="db-section-title">By subtopic</h2>
              <p className="pg-table-note">Skill level is estimated from all your checked answers. It firms up with practice, and work done with help counts for less.</p>
            </div>
            <span className="db-muted">Lowest score first</span>
          </div>
          <div className="pg-table-scroll" tabIndex="0" role="region" aria-label="Subtopic performance table">
            <table className="pg-table">
              <thead><tr>
                <th scope="col">Subtopic</th><th scope="col">Tried</th><th scope="col">Average score</th>
                <th scope="col">Skill level</th><th scope="col">Last practised</th><th scope="col"><span className="sr-only">Action</span></th>
              </tr></thead>
              <tbody>{tried.map((item) => {
                const code = item.subtopic.code
                const isFocus = focus?.subtopic.code === code
                const skills = progress.skills.filter((skill) => skill.subtopic === code)
                const open = expanded.includes(code)
                return <Fragment key={code}>
                  <tr className={isFocus ? 'is-focus' : undefined}>
                    <td data-label="Subtopic"><span className="pg-subtopic"><span className="pg-code">{code}</span><strong>{item.subtopic.title}</strong>{isFocus && <span className="db-focus">Focus area</span>}
                      {isFocus && focus.skill && <span className="pg-skill-note">Weakest skill: {shortSkill(focus.skill.text)}</span>}</span></td>
                    <td data-label="Tried">{item.tried}</td>
                    <td data-label="Average score">{item.average === null ? <span className="db-muted">Not checked yet</span>
                      : <span className="pg-score"><span className="db-bar" aria-hidden="true"><span style={{ width: `${item.average}%` }} /></span><strong>{item.average}%</strong></span>}</td>
                    <td data-label="Skill level"><span className="pg-skill-cell"><SkillLevel estimate={estimates.get(code)} checked={item.checked > 0} />
                      {skills.length > 0 && <button type="button" className="pg-expand" aria-expanded={open} aria-controls={`skills-${code}`} onClick={() => toggleSkills(code)}>
                        {plural(skills.length, 'skill')}<span className="sr-only"> in {item.subtopic.title}</span><ChevronDown size={16} aria-hidden="true" />
                      </button>}</span></td>
                    <td data-label="Last practised" className="pg-when">{relativeDay(item.lastActivity)}</td>
                    <td className="pg-action"><Link className={isFocus ? 'db-button pg-practise' : 'db-button is-quiet pg-practise'} to={`/topic/${topic.number}/${code}`}>Practise<span className="sr-only"> {item.subtopic.title}</span></Link></td>
                  </tr>
                  {open && <tr className="pg-skills-row" id={`skills-${code}`}><td colSpan={6}>
                    <ul className="pg-skills" aria-label={`Skills in ${item.subtopic.title}`}>{skills.map((skill) => <li key={skill.code}>
                      <span>{skill.text}</span>
                      {skill.level ? <span className={`db-chip is-${SKILL_LEVELS[skill.level].tone}`}>{SKILL_LEVELS[skill.level].label}</span> : <span className="db-muted">Too early to tell</span>}
                    </li>)}</ul>
                  </td></tr>}
                </Fragment>
              })}</tbody>
            </table>
          </div>
          {untried > 0 && <div className="pg-table-foot"><span>{untried} {untried === 1 ? 'subtopic' : 'subtopics'} not started yet</span><Link className="db-link" to={`/topic/${topic.number}`}>See them in Practice</Link></div>}
        </section>

        {breakdown.length > 0 && <section className="db-card pg-break" aria-labelledby="marks-from">
          <div>
            <h2 id="marks-from" className="db-section-title">Where your marks come from</h2>
            <p className="pg-table-note">Your average score on checked answers in {topic.title}.</p>
          </div>
          <div className="pg-break-groups">{breakdown.map((group) => <div key={group.key}>
            <h3>{group.title}</h3>
            <ul>{group.rows.map((row) => <li key={row.key}>
              <span className="pg-break-label">{row.label}<span>{plural(row.checked, 'answer')}</span></span>
              <span className="db-bar" aria-hidden="true">{row.average > 0 && <span style={{ width: `${row.average}%` }} />}</span>
              <strong>{row.average === null ? '–' : `${row.average}%`}</strong>
            </li>)}</ul>
          </div>)}</div>
        </section>}

      </>}

      {ready && !progress.error && <section className="db-section" aria-labelledby="learning-history">
        <h2 id="learning-history" className="db-section-title">Learning history</h2>
        <section className="db-section" aria-labelledby="recent-attempts">
          <h3 id="recent-attempts">Recent attempts</h3>
          {recent.length ? <ul className="pg-recent">{recent.map((review) => {
            const { question, part } = partInfo.get(review.question_part_id)
            const subtopic = topic.subtopics.find((entry) => question.subtopicCodes?.includes(entry.code))
            const chip = resultChip(review)
            const helped = review.independent === false
            return <li key={review.id}><Link className="pg-attempt" to={workspacePath(topic.number, question, subtopic?.code)}>
              <span className="pg-attempt-when">{relativeDay(review.created_at)}<span>{new Date(review.created_at).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })}</span></span>
              <span className="pg-attempt-main"><strong>{question.title}{question.parts.length > 1 ? ` · ${part.label}` : ''}</strong>
                <span>{subtopic ? `${subtopic.code} ${subtopic.title} · ` : ''}Attempt {review.attempt_number}</span></span>
              {typeof review.independent === 'boolean' && <span className={`db-chip ${helped ? 'is-brand' : 'is-outline'}`}>{helped ? 'With help' : 'Without help'}</span>}
              <span className={`db-chip is-${chip.tone}`}>{chip.label}</span>
            </Link></li>
          })}</ul> : <p className="db-muted">Checked attempts will appear here.</p>}
        </section>
        {savedWork.length > 0 && <section className="db-section" aria-labelledby="saved-history">
          <h3 id="saved-history">Recently saved work</h3>
          <ul className="pg-recent">{savedWork.map((response) => {
            const { question, part } = partInfo.get(response.question_part_id)
            return <li key={part.id}><Link className="pg-attempt" to={workspacePath(topic.number, question)}>
              <span className="pg-attempt-when">{relativeDay(response.updated_at)}</span>
              <span className="pg-attempt-main"><strong>{question.title}{question.parts.length > 1 ? ` · ${part.label}` : ''}</strong><span>Working saved</span></span>
              <ArrowRight size={16} aria-hidden="true" />
            </Link></li>
          })}</ul>
        </section>}
      </section>}
    </div>
  </main>
}
