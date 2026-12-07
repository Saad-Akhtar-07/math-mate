import { ArrowRight, BookOpen, ChevronRight } from 'lucide-react'
import { useEffect, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { useAuth } from '../auth/AuthContext.jsx'
import LessonMaterial from '../components/notes/LessonMaterial.jsx'
import MathText from '../components/question-renderer/MathText.jsx'
import TopicIcon from '../components/TopicIcon.jsx'
import { lessonMaterial } from '../data/lessonMaterial.js'
import { syllabus, syllabusMeta } from '../data/syllabus.js'
import useOverview from '../hooks/useOverview.js'
import { learnPath } from '../utils/paths.js'
import { SKILL_LEVELS } from '../utils/progress.js'
import { topicSummary } from '../utils/topics.js'
import NotFound from './NotFound.jsx'
import './Dashboard.css'
import './Learn.css'

const emptyProgress = { last: null, finished: {} }

function readProgress(key) {
  if (!key) return emptyProgress
  try {
    const saved = JSON.parse(localStorage.getItem(key))
    return {
      last: Object.hasOwn(lessonMaterial, saved?.last) ? saved.last : null,
      finished: saved?.finished && typeof saved.finished === 'object' ? saved.finished : {},
    }
  } catch {
    return emptyProgress
  }
}

function hasFinished(progress, code) {
  const kind = lessonMaterial[code]?.kind
  return Boolean(kind && Object.hasOwn(progress.finished, code) && progress.finished[code] === kind)
}

function SyllabusList({ items }) {
  return <ul className="ln-syllabus-list">{items.map((item, index) => <li key={index}><MathText>{item}</MathText></li>)}</ul>
}

function Breadcrumbs({ topic, subtopic }) {
  if (!topic) return null
  return <nav aria-label="Breadcrumb">
    <ol className="ln-breadcrumbs">
      <li><Link to={learnPath()}>Learn</Link></li>
      <li><ChevronRight size={15} aria-hidden="true" />{subtopic
        ? <Link to={learnPath(topic.number)}>{topic.title}</Link>
        : <span aria-current="page">{topic.title}</span>}</li>
      {subtopic && <li><ChevronRight size={15} aria-hidden="true" /><span aria-current="page">{subtopic.code} {subtopic.title}</span></li>}
    </ol>
  </nav>
}

function TopicCatalogue({ progress }) {
  const { overview, loading } = useOverview()
  const lastTopic = syllabus.find((topic) => topic.subtopics.some((item) => item.code === progress.last))
  const last = lastTopic?.subtopics.find((item) => item.code === progress.last)
  const lastWasPreview = last && lessonMaterial[last.code].kind === 'preview'
  return <>
    {last && <section className="db-card ln-resume" aria-labelledby="ln-resume-heading">
      <div><h2 id="ln-resume-heading">{hasFinished(progress, last.code) ? 'Revisit your last topic' : 'Resume learning'}</h2>
        <p>{last.code} {last.title}</p></div>
      <Link className="db-button" to={learnPath(lastTopic.number, last.code)}>
        {lastWasPreview ? 'Open preview' : 'Open lesson'}<ArrowRight size={16} aria-hidden="true" />
      </Link>
    </section>}
    <ul className="ln-catalogue" aria-label="Syllabus topics">
      {syllabus.map((topic) => {
        const summary = topicSummary(overview, topic.number)
        const level = SKILL_LEVELS[summary?.level]
        return <li key={topic.number}><Link className="db-card ln-topic" to={learnPath(topic.number)}>
          <div className="ln-topic-head"><TopicIcon number={topic.number} /><h2>{topic.title}</h2><ArrowRight size={17} aria-hidden="true" /></div>
          <p>{topic.subtopics.slice(0, 3).map((item) => item.title).join(' · ')}</p>
          <div className="ln-topic-foot">
            <span>{topic.subtopics.length} subtopics</span>
            {summary?.tried_questions > 0 && <span>{summary.tried_questions} questions attempted</span>}
            {level && <span className={`db-chip is-${level.tone}`}>{level.label}</span>}
          </div>
        </Link></li>
      })}
    </ul>
    {!loading && !overview && <p className="db-muted">Practice progress is unavailable. You can still browse all topics.</p>}
  </>
}

function SubtopicList({ topic, current, progress }) {
  return <ul className="ln-subtopics">
    {topic.subtopics.map((item) => {
      const material = lessonMaterial[item.code]
      const finished = hasFinished(progress, item.code)
      const label = material?.kind === 'lesson' ? (finished ? 'Lesson complete' : 'Lesson available')
        : material ? (finished ? 'Preview reviewed' : 'Syllabus preview') : 'Objectives only'
      return <li key={item.code}><Link to={learnPath(topic.number, item.code)} aria-current={current === item.code ? 'page' : undefined}>
        <span className="ln-code">{item.code}</span>
        <span className="ln-subtopic-title"><strong>{item.title}</strong><span>{label}</span></span>
        <ChevronRight size={16} aria-hidden="true" />
      </Link></li>
    })}
  </ul>
}

function TopicOverview({ topic, progress }) {
  return <div className="ln-reading-grid">
    <section className="db-card ln-card" aria-labelledby="ln-objectives">
      <h2 id="ln-objectives">Learning objectives</h2>
      <p className="db-muted">Open a subtopic to read its syllabus outcomes.</p>
      {topic.subtopics.map((item) => <details className="ln-objectives" key={item.code}>
        <summary>{item.code} {item.title}</summary><SyllabusList items={item.outcomes} />
      </details>)}
    </section>
    <nav className="db-card ln-card" aria-labelledby="ln-subtopics">
      <h2 id="ln-subtopics">Subtopics</h2>
      <SubtopicList topic={topic} progress={progress} />
    </nav>
  </div>
}

function LessonViewer({ topic, subtopic, material, progress, onComplete, feedback }) {
  return <div className="ln-reading-grid">
    <article className="ln-reading" aria-label={`${subtopic.title} lesson viewer`}>
      <section className="db-card ln-card" aria-labelledby="ln-objectives">
        <h2 id="ln-objectives">Learning objectives</h2>
        <SyllabusList items={subtopic.outcomes} />
        {subtopic.notes.length > 0 && <details className="ln-objectives">
          <summary>Syllabus notes</summary><SyllabusList items={subtopic.notes} />
        </details>}
      </section>
      {material && <LessonMaterial key={subtopic.code} material={material} complete={hasFinished(progress, subtopic.code)}
        onComplete={onComplete} feedback={feedback} />}
      {material?.kind !== 'lesson' && <section className="db-card ln-card ln-empty" aria-labelledby="ln-unavailable">
        <BookOpen size={24} aria-hidden="true" />
        <h2 id="ln-unavailable">Full lesson unavailable</h2>
        <p>Use the syllabus objectives to guide your study, or open the related practice questions.</p>
        <Link className="db-button is-quiet" to={`/topic/${topic.number}/${subtopic.code}`}>Find related questions<ArrowRight size={16} aria-hidden="true" /></Link>
      </section>}
    </article>
    <nav className="db-card ln-card" aria-labelledby="ln-in-topic">
      <h2 id="ln-in-topic">In this topic</h2>
      <SubtopicList topic={topic} current={subtopic.code} progress={progress} />
    </nav>
  </div>
}

function Learn({ userId }) {
  const { topicNumber, subtopicCode } = useParams()
  const topic = syllabus.find((item) => item.number === topicNumber)
  const subtopic = topic?.subtopics.find((item) => item.code === subtopicCode)
  const material = lessonMaterial[subtopic?.code]
  const storageKey = userId ? `math-mate-learn-v1:${userId}` : null
  const [progress, setProgress] = useState(() => readProgress(storageKey))
  const [feedback, setFeedback] = useState('')

  useEffect(() => {
    const title = subtopic?.title || topic?.title
    document.title = title ? `${title} | Learn | Math Mate` : 'Learn | Math Mate'
    window.scrollTo(0, 0)
    setFeedback('')
  }, [topic, subtopic])

  const code = subtopic?.code
  useEffect(() => {
    if (!storageKey || !material) return
    const current = readProgress(storageKey)
    const next = { ...current, last: code }
    try {
      localStorage.setItem(storageKey, JSON.stringify(next))
      setProgress(next)
    } catch {
      setFeedback('Resume is unavailable in this browser.')
    }
  }, [storageKey, code, material])

  function markComplete() {
    try {
      if (!storageKey) throw new Error('Account unavailable')
      const saved = readProgress(storageKey)
      const next = { last: code, finished: { ...saved.finished, [code]: material.kind } }
      localStorage.setItem(storageKey, JSON.stringify(next))
      setProgress(next)
      setFeedback('Progress saved on this device.')
    } catch {
      setFeedback('Progress could not be saved in this browser.')
    }
  }

  if ((topicNumber && !topic) || (subtopicCode && !subtopic)) return <NotFound />

  return <main className="db-page" id="main-content" tabIndex="-1">
    <div className="db-inner ln-inner">
      <Breadcrumbs topic={topic} subtopic={subtopic} />
      <header className="db-head">
        <div className="db-head-text">
          <p className="db-overline">{subtopic ? `${topic.title} · ${subtopic.code}` : topic ? `Topic ${topic.number}` : syllabusMeta.subtitle}</p>
          <h1>{subtopic?.title || topic?.title || 'Learn'}</h1>
          {!topic && <p>Explore the syllabus by topic, review the learning objectives, and find related practice.</p>}
          {topic && !subtopic && <p>{topic.subtopics.length} subtopics</p>}
        </div>
        {topic && <Link className="db-button is-quiet" to={subtopic ? `/topic/${topic.number}/${subtopic.code}` : `/topic/${topic.number}`}>
          {subtopic ? 'Practise this subtopic' : 'Practise this topic'}<ArrowRight size={16} aria-hidden="true" />
        </Link>}
      </header>
      {subtopic ? <LessonViewer topic={topic} subtopic={subtopic} material={material} progress={progress} onComplete={markComplete} feedback={feedback} />
        : topic ? <TopicOverview topic={topic} progress={progress} />
          : <TopicCatalogue progress={progress} />}
    </div>
  </main>
}

export default function LearnPage() {
  const { user } = useAuth()
  return <Learn key={user?.id} userId={user?.id} />
}
