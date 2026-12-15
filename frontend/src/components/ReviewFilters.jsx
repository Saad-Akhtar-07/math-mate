import { Search } from 'lucide-react'
import { syllabus } from '../data/syllabus.js'

export default function ReviewFilters({ disabled = false, search = '', topic = '', difficulty = '', onChange }) {
  return <fieldset className="db-card rv-filters" disabled={disabled}>
    <legend className="sr-only">Review filters</legend>
    <label className="rv-search">Search questions
      <span><Search size={17} aria-hidden="true" /><input type="search" className="ui-input" value={search} placeholder="Title or question number" onChange={(event) => onChange?.('q', event.target.value)} /></span>
    </label>
    <label>Topic
      <select className="ui-input" value={topic} onChange={(event) => onChange?.('topic', event.target.value)}>
        <option value="">Choose a topic</option>
        {syllabus.map((item) => <option key={item.number} value={item.number}>{item.title}</option>)}
      </select>
    </label>
    <label>Difficulty
      <select className="ui-input" value={difficulty} onChange={(event) => onChange?.('difficulty', event.target.value)}>
        <option value="">Any difficulty</option>
        <option value="easy">Easy</option>
        <option value="medium">Medium</option>
        <option value="hard">Hard</option>
      </select>
    </label>
  </fieldset>
}
