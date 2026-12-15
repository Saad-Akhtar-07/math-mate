import { ArrowLeft, ArrowRight, Clock3, Flag } from 'lucide-react'
import { useEffect, useReducer, useRef, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { useAuth } from '../auth/AuthContext.jsx'
import QuestionBlock from '../components/workspace/QuestionBlock.jsx'
import { examPreviewItems, previewDurations } from '../data/examPreview.js'
import { syllabus } from '../data/syllabus.js'
import { formatPreviewTime, previewReducer, secondsRemaining } from '../utils/examPreview.js'
import './Dashboard.css'
import './MockExams.css'

function Setup({ interrupted, onStart }) {
  const [minutes, setMinutes] = useState(5)
  return <section className="db-card mx-card" aria-labelledby="mx-setup">
    <h2 id="mx-setup">Exam setup</h2>
    {interrupted && <p className="db-note" role="status">This preview ended when the page was left or refreshed. Start a new preview to continue.</p>}
    <dl className="mx-settings">
      <div><dt>Exam types</dt><dd>Unavailable. The timed workspace preview is available below.</dd></div>
      <div><dt>Topics and calculator settings</dt><dd>Unavailable until exam configurations are supplied.</dd></div>
    </dl>
    <form className="mx-setup-form" onSubmit={(event) => { event.preventDefault(); onStart(minutes) }}>
      <label>Preview duration
        <select className="ui-input" value={minutes} onChange={(event) => setMinutes(Number(event.target.value))}>
          {previewDurations.map((option) => <option key={option} value={option}>{option} {option === 1 ? 'minute' : 'minutes'}</option>)}
        </select>
      </label>
      <button type="submit" className="db-button">Start timed preview<ArrowRight size={17} aria-hidden="true" /></button>
    </form>
  </section>
}

function ConfirmFinish({ blank, onCancel, onFinish }) {
  const ref = useRef(null)
  useEffect(() => {
    const dialog = ref.current
    dialog.showModal()
    return () => { if (dialog.open) dialog.close() }
  }, [])

  return <dialog ref={ref} className="mx-dialog" aria-labelledby="mx-confirm-title" aria-describedby="mx-confirm-note"
    onCancel={(event) => { event.preventDefault(); onCancel() }}>
    <h2 id="mx-confirm-title">Finish this preview?</h2>
    <p id="mx-confirm-note">{blank > 0 ? `${blank} ${blank === 1 ? 'sample has' : 'samples have'} no answer. ` : ''}Ending the preview opens a read-only review. There is no grading or upload.</p>
    <div className="mx-actions">
      <button type="button" className="db-button is-quiet" onClick={onCancel}>Keep working</button>
      <button type="button" className="db-button" onClick={onFinish}>Finish preview</button>
    </div>
  </dialog>
}

function responseStatus(session, item) {
  return session.answers[item.id]?.trim() ? 'Answered' : 'Unanswered'
}

function Workspace({ session, send }) {
  const [confirm, setConfirm] = useState(false)
  const questionHeading = useRef(null)
  const active = examPreviewItems[session.index]
  const remaining = secondsRemaining(session.deadline, session.now)
  const answered = examPreviewItems.filter((item) => responseStatus(session, item) === 'Answered').length
  const total = examPreviewItems.length
  const flagged = Boolean(session.flagged[active.id])
  const working = session.answers[active.id] || ''
  useEffect(() => { questionHeading.current?.focus({ preventScroll: true }) }, [active.id])

  return <section className="mx-workspace" aria-labelledby="mx-workspace-title">
    <header className="db-card mx-workspace-head">
      <div><h2 id="mx-workspace-title">Timed workspace preview</h2><p className="db-muted">{answered} of {total} answered</p></div>
      <div className={`mx-clock${remaining <= 60 ? ' is-low' : ''}`}>
        <Clock3 size={20} aria-hidden="true" /><div><span>Time remaining</span>
          <span role="timer" aria-label="Time remaining">{formatPreviewTime(remaining)}</span></div>
      </div>
      <button type="button" className="db-button" onClick={() => setConfirm(true)}>Review and finish</button>
    </header>
    <div className="mx-workspace-grid">
      <nav className="db-card mx-card" aria-labelledby="mx-navigator">
        <h3 id="mx-navigator">Question navigation</h3>
        <ol className="mx-navigator">{examPreviewItems.map((item, index) => <li key={item.id}>
          <button type="button" aria-current={index === session.index ? 'step' : undefined} onClick={() => send('navigate', { index })}>
            <strong>Sample {index + 1}</strong><span>{responseStatus(session, item)}{session.flagged[item.id] ? ' · Flagged' : ''}</span>
          </button>
        </li>)}</ol>
      </nav>
      <article className="db-card mx-card" aria-labelledby="mx-question-title">
        <header className="mx-question-head">
          <div><p className="db-overline">Sample {session.index + 1} of {total}</p><h3 id="mx-question-title" ref={questionHeading} tabIndex="-1">{active.title}</h3></div>
          <button type="button" className="db-button is-quiet mx-flag" aria-pressed={flagged} onClick={() => send('flag', { id: active.id })}>
            <Flag size={16} aria-hidden="true" />Mark for review
          </button>
        </header>
        <p className="db-muted">This notation sample lets you try the response field.</p>
        <div className="practice-shell mx-notation">{active.blocks.map((block, index) => <QuestionBlock key={index} block={block} />)}</div>
        <label className="mx-answer" htmlFor="mx-working">Your working</label>
        <textarea id="mx-working" className="ui-input" aria-describedby="mx-save-status" value={working} autoComplete="off" onChange={(event) => send('answer', { id: active.id, value: event.target.value })} />
        <p id="mx-save-status" className="db-muted" role="status">{working.trim() ? 'Working kept for this preview only.' : 'No answer entered.'}</p>
        <div className="mx-question-controls">
          <button type="button" className="db-button is-quiet" disabled={session.index === 0} onClick={() => send('navigate', { index: session.index - 1 })}><ArrowLeft size={16} aria-hidden="true" />Previous sample</button>
          <button type="button" className="db-button is-quiet" disabled={session.index === total - 1} onClick={() => send('navigate', { index: session.index + 1 })}>Next sample<ArrowRight size={16} aria-hidden="true" /></button>
        </div>
      </article>
    </div>
    {confirm && <ConfirmFinish blank={total - answered} onCancel={() => setConfirm(false)} onFinish={() => send('finish')} />}
  </section>
}

function Review({ session, onRestart }) {
  return <section className="db-section" aria-labelledby="mx-review-heading">
    <div className="db-card mx-card">
      <h2 id="mx-review-heading">Preview review</h2>
      <p role="status">{session.ended === 'timeout' ? 'Time expired. The preview ended automatically.' : 'You ended the preview.'}</p>
      <dl className="mx-settings">
        <div><dt>Marks and percentage</dt><dd>Unavailable. This preview is ungraded.</dd></div>
        <div><dt>Question feedback and topic analysis</dt><dd>Unavailable until the exam service supplies results.</dd></div>
      </dl>
    </div>
    <h3 className="db-section-title">Your responses</h3>
    <ol className="mx-review-list">{examPreviewItems.map((item, index) => {
      const topic = syllabus.find((entry) => entry.number === item.subtopic.split('.')[0])
      return <li className="db-card mx-card" key={item.id}>
        <h3>Sample {index + 1} · {item.title}</h3>
        <p className="db-muted">{topic.title} · {responseStatus(session, item)}{session.flagged[item.id] ? ' · Flagged for review' : ''}</p>
        {session.answers[item.id]?.trim() && <pre>{session.answers[item.id]}</pre>}
      </li>
    })}</ol>
    <button type="button" className="db-button mx-restart" onClick={onRestart}>Return to setup<ArrowRight size={16} aria-hidden="true" /></button>
  </section>
}

function ExamPreview() {
  const [session, dispatch] = useReducer(previewReducer, null)
  const [params, setParams] = useSearchParams()
  const active = Boolean(session && !session.ended)
  const stage = params.get('stage')
  const nextStage = session ? (session.ended ? 'review' : 'workspace') : null

  useEffect(() => {
    if (!active) return
    const tick = () => dispatch({ type: 'tick', now: Date.now() })
    const interval = window.setInterval(tick, 250)
    document.addEventListener('visibilitychange', tick)
    return () => {
      window.clearInterval(interval)
      document.removeEventListener('visibilitychange', tick)
    }
  }, [active])

  useEffect(() => {
    if (nextStage && nextStage !== stage) setParams({ stage: nextStage }, { replace: true })
  }, [nextStage, stage, setParams])

  useEffect(() => {
    document.title = 'Mock Exams | Math Mate'
    window.scrollTo(0, 0)
  }, [nextStage])

  function send(type, fields = {}) {
    dispatch({ type, ...fields, now: Date.now() })
  }

  return <main className="db-page" id="main-content" tabIndex="-1">
    <div className="db-inner mx-inner">
      <header className="db-head"><div className="db-head-text">
        <h1>Mock Exams</h1>
        <p>Try the timed exam interface with sample content.</p>
      </div></header>
      <p className="db-note mx-notice"><strong>Interface preview.</strong> Responses and flags stay in this page while it’s open. No exam paper, saved session or grade is created.</p>
      {!session ? <Setup interrupted={stage === 'workspace' || stage === 'review'} onStart={(minutes) => send('start', { minutes })} />
        : session.ended ? <Review session={session} onRestart={() => { send('reset'); setParams({}, { replace: true }) }} />
          : <Workspace session={session} send={send} />}
    </div>
  </main>
}

export default function MockExamsPage() {
  const { user } = useAuth()
  return <ExamPreview key={user?.id} />
}
