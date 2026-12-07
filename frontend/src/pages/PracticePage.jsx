import { ArrowRight, ChevronRight, Search } from 'lucide-react'
import { useEffect } from 'react'
import { Link, useParams } from 'react-router-dom'
import TopicTabs from '../components/TopicTabs.jsx'
import { syllabus } from '../data/syllabus.js'
import useLearnerProgress from '../hooks/useLearnerProgress.js'
import { useAvailableTopics, useTopicQuestions } from '../hooks/useQuestionContent.js'
import { learnPath, workspacePath } from '../utils/paths.js'
import { focusArea, subtopicStats, suggestQuestions, summariseProgress } from '../utils/progress.js'
import NotFound from './NotFound.jsx'
import './Dashboard.css'
import './Practice.css'

export default function PracticePage() {
  const { topicNumber } = useParams()
  const topic = syllabus.find((item) => item.number === topicNumber)
  const available = useAvailableTopics()
  const { questions, loading, error } = useTopicQuestions(topic?.number)
  const progress = useLearnerProgress(topic?.number, questions, loading)

  useEffect(() => {
    if (topic) document.title = `${topic.title} practice | Math Mate`
    window.scrollTo(0, 0)
  }, [topic])

  if (!topic) return <NotFound />

  const stats = subtopicStats(topic, questions, progress.responses, progress.reviews)
  const summary = summariseProgress(questions, progress.responses, progress.reviews)
  const focus = focusArea(stats, progress.skills)
  const suggestion = suggestQuestions(topic, questions, progress.responses, progress.reviews, { limit: 1, skills: progress.skills })[0]
  const facts = [`${questions.length} questions`, `${topic.subtopics.length} subtopics`]
  if (summary.tried) facts.push(`You have tried ${summary.tried}`)
  const comingSoon = available.topics.some((item) => !item.count && item.topic.number !== topic.number)

  return <main className="db-page" id="main-content" tabIndex="-1">
    <div className="db-inner">
      <div className="db-head">
        <div className="db-head-text">
          <h1>Practice</h1>
          <p>Real Cambridge 4024 past-paper questions, sorted by syllabus subtopic.</p>
          <Link className="db-link" to={learnPath(topic.number)}>Learn {topic.title}<ArrowRight size={16} aria-hidden="true" /></Link>
        </div>
        <div className="pr-head-actions">
          <Link className="db-button" to={`/topic/${topic.number}/questions`}><Search size={17} aria-hidden="true" />Browse question bank</Link>
          {suggestion && <Link className="db-button is-quiet" to={workspacePath(topic.number, suggestion.question, suggestion.subtopic?.code)}>
            Start a suggested question<ArrowRight size={18} aria-hidden="true" />
          </Link>}
        </div>
      </div>

      <div className="pr-topics-wrap">
        <TopicTabs topics={available.topics} current={topic.number} loading={available.loading} label="Syllabus topics" to={(item) => `/topic/${item.number}`} />
        {comingSoon && !available.loading && <p className="db-muted">Other topics are coming soon.</p>}
      </div>

      {progress.error && <p className="db-note" role="status">Your progress could not be loaded. You can still practise every question.</p>}

      <section className="pr-topic-card" aria-labelledby="topic-heading">
        <div className="pr-topic-card-head">
          <div>
            <h2 id="topic-heading">{topic.title}</h2>
            <p className="db-muted" role={loading ? 'status' : undefined}>{loading ? 'Loading questions…' : error ? 'Questions could not be loaded.' : questions.length ? facts.join(' · ') : 'Questions for this topic are coming soon.'}</p>
          </div>
          {summary.checked > 0 && <span className="pr-legend"><i aria-hidden="true" />Score on checked answers</span>}
        </div>
        <ul className="pr-subtopics">
          {stats.map(({ subtopic, questions: own, tried, average, checked }) => <li key={subtopic.code} className={focus?.subtopic.code === subtopic.code ? 'is-focus' : undefined}>
            <Link className="pr-subtopic" to={`/topic/${topic.number}/${subtopic.code}`}>
              <span className="pr-code">{subtopic.code}</span>
              <span className="pr-subtopic-main">
                <span className="pr-subtopic-title"><strong>{subtopic.title}</strong>{focus?.subtopic.code === subtopic.code && <span className="db-focus">Focus area</span>}</span>
                {loading ? <span className="sk is-line pr-sk-count" role="presentation" /> : <span>{own.length ? `${own.length} ${own.length === 1 ? 'question' : 'questions'}` : 'Questions coming soon'}</span>}
              </span>
              <span className="pr-subtopic-progress">
                <span className="db-bar" aria-hidden="true">{checked > 0 && <span style={{ width: `${average}%` }} />}</span>
                <span className="pr-subtopic-score">{tried ? `${tried} tried${average !== null ? ` · ${average}%` : ''}` : 'Not started'}</span>
              </span>
              <ChevronRight size={18} aria-hidden="true" className="pr-chevron" />
            </Link>
          </li>)}
        </ul>
      </section>
    </div>
  </main>
}
