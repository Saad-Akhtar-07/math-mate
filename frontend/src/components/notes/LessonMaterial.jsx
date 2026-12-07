import { CircleAlert } from 'lucide-react'
import { useState } from 'react'
import ContentBlockRenderer from '../question-renderer/ContentBlockRenderer.jsx'
import MathText from '../question-renderer/MathText.jsx'
import MathRenderer from './MathRenderer.jsx'

function LessonBlock({ block }) {
  switch (block.type) {
    case 'definition':
      return <dl className="ln-callout"><dt><MathText>{block.title}</MathText></dt><dd><MathText>{block.text}</MathText></dd></dl>
    case 'formula':
      return <div className="ln-callout"><h3>{block.title}</h3><MathRenderer latex={block.latex} display /></div>
    case 'example':
      return <section className="ln-example">
        <h3>{block.title || 'Worked example'}</h3>
        <p><MathText>{block.prompt}</MathText></p>
        <ol>{block.steps.map((step, index) => <li key={index}><MathText>{step}</MathText></li>)}</ol>
      </section>
    case 'mistake':
      return <aside className="ln-callout is-warning">
        <h3><CircleAlert size={18} aria-hidden="true" />{block.title || 'Common mistake'}</h3>
        <p><MathText>{block.text}</MathText></p>
      </aside>
    case 'visual':
      return <div className="practice-shell ln-visual"><ContentBlockRenderer block={block.content} /></div>
    default:
      return <p><MathText>{block.text}</MathText></p>
  }
}

export default function LessonMaterial({ material, complete, onComplete, feedback }) {
  const [revealed, setRevealed] = useState(false)
  const preview = material.kind === 'preview'
  return <section className="db-card ln-card" aria-labelledby="ln-material-heading">
    <h2 id="ln-material-heading">{preview ? 'Syllabus preview' : 'Lesson'}</h2>
    {preview && <p className="db-muted">A short revision aid based on the syllabus notes.</p>}
    {material.blocks.map((block, index) => <LessonBlock key={index} block={block} />)}
    {material.check && <section className="ln-check" aria-labelledby="ln-check-heading">
      <h3 id="ln-check-heading">Concept check</h3>
      <p><MathText>{material.check.prompt}</MathText></p>
      <button className="db-button is-quiet" type="button" aria-expanded={revealed} aria-controls="ln-check-answer" onClick={() => setRevealed(!revealed)}>
        {revealed ? 'Hide answer' : 'Reveal answer'}
      </button>
      <div id="ln-check-answer" hidden={!revealed}><p><MathText>{material.check.answer}</MathText></p></div>
    </section>}
    <div className="ln-completion">
      {complete ? <p className="db-chip is-good">{preview ? 'Preview reviewed' : 'Lesson complete'}</p>
        : <button className="db-button" type="button" onClick={onComplete}>{preview ? 'Mark preview reviewed' : 'Mark lesson complete'}</button>}
      {feedback && <p className="db-muted" role="status">{feedback}</p>}
    </div>
  </section>
}
