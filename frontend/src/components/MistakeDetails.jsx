import { useEffect, useState } from 'react'
import { getQuestionDetail, getQuestionPartSolution } from '../api/content.js'
import InlineContent from './notes/InlineContent.jsx'
import TutorText from './TutorText.jsx'
import QuestionBlock from './workspace/QuestionBlock.jsx'

const pending = { loading: true, data: null, error: false }

export default function MistakeDetails({ questionId, partId, review }) {
  const [original, setOriginal] = useState(pending)
  const [scheme, setScheme] = useState(pending)

  useEffect(() => {
    let active = true
    const read = (request, setResult) => request.then((data) => {
      if (active) setResult({ loading: false, data, error: false })
    }).catch(() => {
      if (active) setResult({ loading: false, data: null, error: true })
    })
    if (questionId) read(getQuestionDetail(questionId), setOriginal)
    read(getQuestionPartSolution(partId), setScheme)
    return () => { active = false }
  }, [questionId, partId])

  const part = original.data?.parts?.find((item) => item.id === partId)
  const prompt = [...(original.data?.prompt || []), ...(part?.prompt || [])]
  const markingPoints = scheme.data?.marking_points || []
  const answer = scheme.data?.answer
  const hasAnswer = answer && (answer !== 'See the marking points below.' || markingPoints.length > 0)
  return <div className="rv-details">
    <section>
      <h4>Original question</h4>
      {!questionId ? <p className="db-muted">This question is unavailable in the current catalogue.</p>
        : original.loading ? <p className="db-muted" role="status">Loading question…</p>
          : prompt.length ? <div className="practice-shell rv-maths">{prompt.map((block, index) => <QuestionBlock block={block} key={index} />)}</div>
            : <p className="db-muted">{original.error ? 'The question could not be loaded.' : 'The question text is unavailable.'}</p>}
    </section>
    <section>
      <h4>Submitted work</h4>
      {review.what_i_read ? <>
        <p className="db-muted">Marker’s reading of this attempt</p>
        <div className="rv-working"><TutorText text={review.what_i_read} /></div>
      </> : <p className="db-muted">No reading of the submitted work is available for this check.</p>}
      <p className="db-muted">The original submission can be viewed under Earlier attempts in Practice when available.</p>
    </section>
    <section>
      <h4>Expected answer</h4>
      {scheme.loading ? <p className="db-muted" role="status">Loading mark scheme…</p>
        : hasAnswer || markingPoints.length > 0 ? <>
          {hasAnswer && <div className="rv-working"><InlineContent content={answer} /></div>}
          {markingPoints.length > 0 && <details>
            <summary>Marking points</summary>
            <ul>{markingPoints.map((point, index) => <li key={index}>
              {point.code && <strong>{point.code} </strong>}<InlineContent content={point.text} />
            </li>)}</ul>
          </details>}
        </> : <p className="db-muted">{scheme.error ? 'The mark scheme could not be loaded.' : 'The expected answer is unavailable.'}</p>}
    </section>
    <section>
      <h4>Feedback</h4>
      {review.feedback ? <div className="rv-working"><TutorText text={review.feedback} /></div>
        : <p className="db-muted">No feedback was recorded for this check.</p>}
    </section>
  </div>
}
