import { Link } from 'react-router-dom'

/**
 * The syllabus topics as a row of tabs, shared by Practice and Progress so choosing a
 * topic works the same way on both. Topics without questions are shown but cannot be opened.
 * `to` turns a topic into its link; `current` is the open topic's number.
 */
export default function TopicTabs({ topics, current, loading = false, label, to, replace = false, currentValue = 'page' }) {
  return <nav className="pr-topics" aria-label={label}>
    {topics.map(({ topic, count }) => topic.number === current
      ? <Link key={topic.number} className="pr-topic is-current" to={to(topic)} replace={replace} aria-current={currentValue}><span>{topic.number}</span>{topic.title}</Link>
      : count > 0 || loading
        ? <Link key={topic.number} className="pr-topic" to={to(topic)} replace={replace}><span>{topic.number}</span>{topic.title}</Link>
        : <span key={topic.number} className="pr-topic is-soon" aria-disabled="true"><span>{topic.number}</span>{topic.title}<span className="sr-only"> (coming soon)</span></span>)}
  </nav>
}
