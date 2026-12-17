import { ArrowUp, BookOpen, Check, Footprints, Lightbulb, MessagesSquare, PencilLine, Volume2, X } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import useTutorSpeech from '../../hooks/useTutorSpeech.js'
import useVoiceInput from '../../hooks/useVoiceInput.js'
import { MAX_ASSISTANCE, TEACHING_MOVE_LABELS } from '../../utils/workspace.js'
import TutorText from '../TutorText.jsx'
import { ReadAloud, VoiceInputStatus, VoiceMicButton, VoicePreferences, VoiceStatus } from '../TutorVoice.jsx'
import StreamingTutorText from './StreamingTutorText.jsx'
import TutorMark from './TutorMark.jsx'

const isPending = (status) => status === 'pending' || status === 'processing'
const MAX_MESSAGE_LENGTH = 1000
// Spoken words continue whatever the learner had already typed.
const appendDictation = (base, spoken) => !spoken ? base : !base ? spoken : /\s$/.test(base) ? `${base}${spoken}` : `${base} ${spoken}`
const speechText = (item) => item.kind === 'review'
  ? (item.value.feedback || item.value.error_message || 'This check did not complete.')
  : (item.value.tutor_message || '')

function ThinkingBubble({ text }) {
  const [slow, setSlow] = useState(false)
  useEffect(() => {
    const timer = setTimeout(() => setSlow(true), 10000)
    return () => clearTimeout(timer)
  }, [])
  return <div className="ws-msg is-tutor is-arriving">
    <TutorLabel>Thinking</TutorLabel>
    <div className="ws-bubble ws-thinking"><span className="dots" aria-hidden="true"><i /><i /><i /></span>
      {slow ? 'This is taking longer than usual. You can keep working while the tutor finishes.' : text}</div>
  </div>
}

// Who is speaking and what kind of help it is, above every tutor message.
function TutorLabel({ children }) {
  return <span className="ws-msg-label"><span className="ws-msg-avatar"><TutorMark size={17} /></span>{children}</span>
}

// Colours the "attempt checked" marker by the result, so a scroll back shows how each try went.
function attemptTone(review) {
  if (review.status !== 'completed' || review.outcome !== 'marked') return ''
  if (review.marks_awarded === review.marks_maximum) return ' is-good'
  return review.marks_awarded > 0 ? ' is-part' : ' is-bad'
}

function attemptLabel(review) {
  const name = `Attempt ${review.attempt_number}`
  if (isPending(review.status)) return `${name} · checking`
  if (review.status === 'failed') return `${name} · not checked`
  return review.outcome === 'marked' ? `${name} checked · ${review.marks_awarded} of ${review.marks_maximum}` : `${name} checked`
}

// One voice per attempt. A correct answer needs no comment, and a wrong one is answered by the tutor's
// opening message (its turn carries the attempt's id). The marker's own feedback is shown only when
// there is no such message: work that was not marked, or an opening message that failed or never ran.
function showsFeedback(review, turns) {
  if (review.status !== 'completed' || review.outcome !== 'marked') return true
  if (review.marks_awarded === review.marks_maximum) return false
  return !turns.some((turn) => turn.client_message_id === review.id)
}

function EmptyState({ availability, partLabel, topicTitle }) {
  const ready = availability === 'ready'
  return <div className="ws-tutor-empty">
    <span className="ws-tutor-avatar is-large"><TutorMark size={40} /></span>
    <h3>{ready ? 'Stuck? I’ll help you think it through.' : availability === 'empty' ? `Your ${topicTitle} tutor` : 'The tutor is not available yet.'}</h3>
    {ready ? <>
      <ol className="ws-tutor-steps">
        <li><PencilLine size={18} aria-hidden="true" /><span>Have a go at {partLabel === 'Answer' ? 'this question' : `part ${partLabel}`} first.</span></li>
        <li><Check size={18} aria-hidden="true" /><span>Press <strong>Check my work</strong> when you are ready.</span></li>
        <li><MessagesSquare size={18} aria-hidden="true" /><span>I’ll go through your working with you, one step at a time.</span></li>
      </ol>
      <p className="ws-tutor-tip">Not sure how to begin? Ask for a hint below.</p>
    </> : <p>{availability === 'empty' ? 'When a question is open, I will follow the part you are working on.'
      : 'You can still practise and your work is saved. Hints and feedback will appear here when the tutor is switched on.'}</p>}
  </div>
}

export default function TutorPanel({
  className = '', availability, topicTitle, activePart, reviews, reviewState, chatTurns, chatState, help,
  onRequest, onSendMessage, onRetryMessage, onClose,
}) {
  const [chatInput, setChatInput] = useState('')
  const [showVoiceSettings, setShowVoiceSettings] = useState(false)
  const settingsRef = useRef(null)
  const settingsButtonRef = useRef(null)
  const speech = useTutorSpeech(activePart.id)
  const composerRef = useRef(null)
  // The message text from before the current dictation; null when not dictating.
  const dictationBase = useRef(null)
  const voiceInput = useVoiceInput(activePart.id, {
    beforeRecording: speech.stop,
    onTranscript: (spoken, done) => {
      if (dictationBase.current === null) return
      const combined = appendDictation(dictationBase.current, spoken)
      setChatInput(combined.slice(0, MAX_MESSAGE_LENGTH))
      if (combined.length > MAX_MESSAGE_LENGTH) voiceInput.stop()
      if (!done) return
      dictationBase.current = null
      // Hand the box back for editing with the caret after the new words.
      requestAnimationFrame(() => {
        const box = composerRef.current
        if (!box || box.disabled) return
        box.focus()
        box.setSelectionRange(box.value.length, box.value.length)
      })
    },
  })
  const dictating = voiceInput.state !== 'idle'
  const startDictation = () => {
    dictationBase.current = chatInput
    voiceInput.start()
  }
  const discardDictation = () => {
    if (dictationBase.current !== null) setChatInput(dictationBase.current)
    dictationBase.current = null
    voiceInput.cancel()
  }
  const awaitingVoice = useRef(new Set())
  const messageEndRef = useRef(null)
  const ready = availability === 'ready'
  const partLabel = activePart.label || 'Answer'
  const partReviews = reviews.filter((review) => review.question_part_id === activePart.id)
  // The learner never asked for an automatic reply, so one that failed is left out: the marks and help buttons remain.
  const partTurns = chatTurns.filter((turn) => turn.question_part_id === activePart.id
    && !(turn.intent === 'auto' && turn.status === 'failed'))
  const isReviewing = reviewState === 'reviewing' || partReviews.some((review) => isPending(review.status))
  const isChatting = chatState === 'sending' || partTurns.some((turn) => isPending(turn.status))
  const isBusy = isReviewing || isChatting
  const timeline = [
    ...partReviews.map((review) => ({ kind: 'review', createdAt: review.created_at, value: review })),
    ...partTurns.map((turn) => ({ kind: 'chat', createdAt: turn.created_at, value: turn })),
  ].sort((left, right) => new Date(left.createdAt) - new Date(right.createdAt))

  useEffect(() => {
    if (!showVoiceSettings) return undefined
    const dismiss = (event) => {
      if (event.type === 'keydown') {
        if (event.key !== 'Escape') return
        settingsButtonRef.current?.focus()
      } else if (settingsRef.current?.contains(event.target) || settingsButtonRef.current?.contains(event.target)) return
      setShowVoiceSettings(false)
    }
    document.addEventListener('pointerdown', dismiss)
    document.addEventListener('keydown', dismiss)
    return () => {
      document.removeEventListener('pointerdown', dismiss)
      document.removeEventListener('keydown', dismiss)
    }
  }, [showVoiceSettings])

  useEffect(() => {
    setChatInput('')
    dictationBase.current = null
    awaitingVoice.current.clear()
  }, [activePart.id])

  // The message box starts as one line and grows with what is typed or dictated.
  useEffect(() => {
    const box = composerRef.current
    if (!box) return
    box.style.height = 'auto'
    if (box.scrollHeight) box.style.height = `${box.scrollHeight}px`
  }, [chatInput])

  // Read a reply aloud once it finishes, if the learner turned that on. When the tutor is about to speak
  // first, only that message is read; otherwise it would cut off the feedback halfway.
  useEffect(() => {
    for (const item of timeline) {
      const key = `${item.kind}:${item.value.client_message_id || item.value.id}`
      if (isPending(item.value.status)) awaitingVoice.current.add(key)
      else if (awaitingVoice.current.delete(key) && item.value.status === 'completed' && !item.value.guidance_due
        && (item.kind === 'chat' || showsFeedback(item.value, partTurns)) && speech.autoRead && voiceInput.state === 'idle') {
        speech.play(item.kind, item.value.id, speechText(item))
      }
    }
  }, [chatTurns, reviews, speech.autoRead, voiceInput.state])

  useEffect(() => {
    messageEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' })
  }, [partReviews.length, partTurns.length, isBusy])

  const submitMessage = (event) => {
    event.preventDefault()
    const message = chatInput.trim()
    if (!message || isBusy || !ready) return
    // Send exactly what is shown, including words still being recognised.
    dictationBase.current = null
    voiceInput.cancel()
    speech.stop()
    setChatInput('')
    onSendMessage(activePart, message)
  }

  const handleComposerKeyDown = (event) => {
    if (event.key === 'Escape' && dictating) {
      event.preventDefault()
      discardDictation()
      return
    }
    if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault()
      event.currentTarget.form?.requestSubmit()
    }
  }

  const subtitle = !ready ? (availability === 'empty' ? 'Waiting for a question' : 'Not available yet')
    : isReviewing ? 'Checking your work' : isChatting ? 'Thinking…' : partLabel === 'Answer' ? 'Helping with this question' : `Helping with part ${partLabel}`

  return <aside className={`ws-tutor ${className}`} id="ai-tutor-panel" aria-label="Tutor">
    <div className="ws-tutor-head">
      <span className={`ws-tutor-avatar${isBusy ? ' is-busy' : ''}`}><TutorMark size={26} busy={isBusy} /></span>
      <div className="ws-tutor-title"><h2>Tutor</h2><span>{subtitle}</span></div>
      <button ref={settingsButtonRef} type="button" className="ws-icon-button" aria-label="Voice settings" title="Voice settings"
        aria-expanded={showVoiceSettings} aria-controls="tutor-voice-settings" onClick={() => setShowVoiceSettings((value) => !value)}>
        <Volume2 size={19} aria-hidden="true" />
      </button>
      {onClose && <button type="button" className="ws-icon-button ws-tutor-close" aria-label="Hide tutor" title="Hide tutor" onClick={onClose}><X size={19} aria-hidden="true" /></button>}
    </div>
    {showVoiceSettings && <section ref={settingsRef} className="ws-voice-popover" id="tutor-voice-settings" aria-label="Voice settings">
      <div className="ws-voice-popover-head"><strong>Voice settings</strong>
        <button type="button" className="ws-icon-button" aria-label="Close voice settings" onClick={() => { setShowVoiceSettings(false); settingsButtonRef.current?.focus() }}><X size={16} aria-hidden="true" /></button>
      </div>
      <VoicePreferences speech={speech} input={voiceInput} />
    </section>}

    {ready && <div className="ws-help">
      <span className="ws-help-name">Help on {partLabel === 'Answer' ? 'this question' : partLabel}</span>
      <span className="ws-help-meter" aria-hidden="true">{Array.from({ length: MAX_ASSISTANCE }, (_, index) => <i key={index} className={index < help.level ? 'is-on' : ''} />)}</span>
      <span className="ws-help-text">{help.level ? `Level ${help.level} of ${MAX_ASSISTANCE} · ${TEACHING_MOVE_LABELS[help.move] || 'Tutor help'}` : 'None yet'}</span>
    </div>}

    <div className="ws-thread" aria-live="polite" aria-busy={isBusy}>
      {timeline.length === 0 && !isBusy ? <EmptyState availability={availability} partLabel={partLabel} topicTitle={topicTitle} />
        : <>
          {timeline.map((item) => item.kind === 'review' ? <div className="ws-review-item" key={`review-${item.value.id}`}>
            <p className={`ws-divider${attemptTone(item.value)}`}><span>{attemptLabel(item.value)}</span></p>
            {isPending(item.value.status) ? <ThinkingBubble text="Reading your working…" />
              : showsFeedback(item.value, partTurns) && <div className={`ws-msg is-tutor${item.value.status === 'failed' ? ' is-error' : ''}`}>
                <TutorLabel>{item.value.status === 'failed' ? 'Not checked' : 'Feedback'}</TutorLabel>
                <div className="ws-bubble"><TutorText text={item.value.feedback || item.value.error_message || 'This check did not complete.'} /></div>
                {item.value.status === 'completed' && <ReadAloud speech={speech} type="review" id={item.value.id} text={speechText(item)} disabled={voiceInput.state !== 'idle'} />}
              </div>}
          </div> : <div className="ws-turn" key={`chat-${item.value.client_message_id}`}>
            {item.value.intent !== 'auto' && <div className="ws-msg is-student is-arriving"><span className="sr-only">You</span><div className="ws-bubble">{item.value.learner_message}</div></div>}
            {item.value.status === 'completed' && <div className="ws-msg is-tutor">
              <TutorLabel>{TEACHING_MOVE_LABELS[item.value.teaching_move] || 'Tutor'}</TutorLabel>
              <div className="ws-bubble"><TutorText text={item.value.tutor_message} /></div>
              <ReadAloud speech={speech} type="chat" id={item.value.id} text={speechText(item)} disabled={voiceInput.state !== 'idle'} />
            </div>}
            {isPending(item.value.status) && (item.value.tutor_message
              ? <div className="ws-msg is-tutor"><TutorLabel>{TEACHING_MOVE_LABELS[item.value.teaching_move] || 'Tutor'}</TutorLabel><div className="ws-bubble"><StreamingTutorText text={item.value.tutor_message} /></div></div>
              : <ThinkingBubble text="Preparing useful guidance…" />)}
            {item.value.status === 'failed' && <div className="ws-msg is-tutor is-error" role="alert">
              <TutorLabel>Message saved</TutorLabel>
              <div className="ws-bubble">{item.value.error_message || 'I could not answer just now.'}</div>
              <button type="button" className="ws-small-button" disabled={isBusy} onClick={() => onRetryMessage(activePart, item.value)}>Retry</button>
            </div>}
          </div>)}
          {reviewState === 'reviewing' && !partReviews.some((review) => isPending(review.status)) && <ThinkingBubble text="Reading your working…" />}
          <VoiceStatus speech={speech} />
          <div ref={messageEndRef} />
        </>}
    </div>

    <div className="ws-composer">
      {ready && <div className="ws-chips" role="group" aria-label="Quick requests">
        <button type="button" disabled={isBusy} onClick={() => onRequest('hint', activePart)}><Lightbulb size={16} aria-hidden="true" />Give me a hint</button>
        <button type="button" disabled={isBusy} onClick={() => onSendMessage(activePart, 'Please explain the main concept behind this question briefly, without solving it for me.', undefined, 'explain')}><BookOpen size={16} aria-hidden="true" />Explain the idea</button>
        <button type="button" disabled={isBusy} onClick={() => onSendMessage(activePart, 'Please show me just the next step.', undefined, 'show_step')}><Footprints size={16} aria-hidden="true" />Show the next step</button>
      </div>}
      {ready && <VoiceInputStatus input={voiceInput} onDiscard={discardDictation} />}
      <form className="ws-message-form" onSubmit={submitMessage}>
        <label className="sr-only" htmlFor={`tutor-message-${activePart.id}`}>Message the tutor</label>
        <textarea ref={composerRef} id={`tutor-message-${activePart.id}`} rows="1" maxLength={MAX_MESSAGE_LENGTH} value={chatInput}
          className={dictating ? 'is-dictating' : undefined} readOnly={dictating}
          onChange={(event) => setChatInput(event.target.value)} onKeyDown={handleComposerKeyDown}
          placeholder={!ready ? 'The tutor is not available yet' : dictating ? 'Listening… speak your question'
            : partLabel === 'Answer' ? 'Ask about this question…' : `Ask about part ${partLabel}…`}
          disabled={!ready || isBusy} />
        {ready && <VoiceMicButton input={voiceInput} disabled={isBusy} onStart={startDictation} />}
        <button type="submit" className="ws-send" aria-label="Send message" title="Send message" disabled={!ready || isBusy || !chatInput.trim()}><ArrowUp size={19} aria-hidden="true" /></button>
      </form>
    </div>
  </aside>
}
