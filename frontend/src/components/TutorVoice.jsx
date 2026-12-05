import { LoaderCircle, Mic, Square, Volume2 } from 'lucide-react'
import './TutorVoice.css'

export function VoicePreferences({ speech, input }) {
  return <div className="tutor-voice-preferences">
    <label><input type="checkbox" checked={speech.autoRead} onChange={e => speech.setAutoRead(e.target.checked)} /> Read new replies</label>
    <label><span className="sr-only">Tutor voice</span><select aria-label="Tutor voice" value={speech.voice} onChange={e => { speech.stop(); speech.setVoice(e.target.value) }}>
      <option value="default">Default device voice</option>
      {speech.voices.map((voice) => <option key={voice.voiceURI} value={voice.voiceURI}>{voice.name} · {voice.lang}</option>)}
    </select></label>
    <label><span className="sr-only">Reading speed</span><select aria-label="Reading speed" value={speech.speed} onChange={e => speech.setSpeed(Number(e.target.value))}><option value="0.8">0.8× speed</option><option value="1">1× speed</option><option value="1.2">1.2× speed</option></select></label>
    <label><span className="sr-only">Maths reading style</span><select aria-label="Maths reading style" value={speech.mathStyle} onChange={e => { speech.stop(); speech.setMathStyle(e.target.value) }}><option value="clearspeak">Natural maths</option><option value="mathspeak">Detailed maths</option></select></label>
    {input?.offlineStatus === 'downloadable' && <button type="button" disabled={input.state !== 'idle'} onClick={input.installOffline}><Mic size={13} /> Enable offline microphone</button>}
    {input?.offlineStatus === 'installing' && <button type="button" disabled><LoaderCircle className="spin" size={13} /> Installing offline voice…</button>}
    {input?.offlineStatus === 'available' && <span className="voice-status">Offline microphone ready</span>}
    {speech.active && <button type="button" onClick={speech.stop}><Square size={13} /> Stop reading</button>}
    {input && <VoiceInfo input={input} />}
  </div>
}

export function VoiceStatus({ speech }) {
  if (!speech.status && !speech.notice) return null
  return <div className="voice-playback-status">
    {speech.status && <span className="voice-status" role="status">{speech.status}</span>}
    {speech.spoken && <p className="voice-spoken"><span>Reading now</span>{speech.spoken}</p>}
    {speech.notice && <p className="voice-notice" role="status">{speech.notice}</p>}
  </div>
}

export function ReadAloud({ speech, type, id, text, disabled }) {
  const playing = speech.active === `${type}:${id}`
  return <div className={`voice-reply-actions${playing ? ' is-reading' : ''}`}>
    <button type="button" disabled={disabled} onPointerEnter={() => speech.prepare(text).catch(() => {})} onFocus={() => speech.prepare(text).catch(() => {})}
      onClick={() => playing ? speech.stop() : speech.play(type, id, text)} aria-label={playing ? 'Stop reading this reply' : 'Read this reply aloud'}>
      {playing ? <Square size={13} /> : <Volume2 size={14} />}{playing ? 'Stop' : 'Read aloud'}
    </button>
  </div>
}

const VOICE_PRIVACY = 'MathMate does not upload or save recordings. Chrome uses on-device recognition when its English pack is available; otherwise Chrome may use its speech service. Your words go into the message box so you can check and edit them before sending.'

// The mic button that sits in the tutor composer.
export function VoiceMicButton({ input, disabled, onStart }) {
  const recording = input.state === 'listening'
  const label = recording ? `Stop recording, ${input.seconds} of ${input.maxSeconds} seconds`
    : input.state === 'checking' ? 'Checking voice input support' : 'Ask by voice'
  return <button type="button" className={`voice-mic-button${recording ? ' is-recording' : ''}`}
    disabled={!recording && (disabled || input.state !== 'idle')} onClick={recording ? input.stop : onStart}
    aria-label={label} title={recording ? label : `${label}. ${VOICE_PRIVACY}`}>
    {recording ? <><Square size={14} aria-hidden="true" /><span aria-hidden="true">{input.seconds}s</span></>
      : input.state === 'idle' ? <Mic size={19} aria-hidden="true" /> : <LoaderCircle className="spin" size={18} aria-hidden="true" />}
  </button>
}

// A slim status line above the composer. The words themselves go straight
// into the message box.
export function VoiceInputStatus({ input, onDiscard }) {
  const busy = input.state !== 'idle'
  if (!busy && !input.error && !input.warning) return null
  return <div className="tutor-voice-input">
    {busy && <div className="voice-input-actions">
      <span className="voice-listening" role="status">{input.state === 'listening'
        ? <><i aria-hidden="true" />Listening… {input.seconds}/{input.maxSeconds}s</>
        : 'Starting the microphone…'}</span>
      {input.state === 'listening' && <button type="button" onClick={input.stop}>Stop</button>}
      <button type="button" onClick={onDiscard}>Discard</button>
    </div>}
    {input.error && <p className="voice-notice" role="alert">{input.error}</p>}
    {!busy && input.warning && <p className="voice-hint">{input.warning}</p>}
  </div>
}

export function VoiceInfo({ input }) {
  return <details className="voice-input-info"><summary>About voice input</summary><small>English · up to {input.maxSeconds}s per recording. {VOICE_PRIVACY}{input.recognitionMode === 'on-device' ? ' Current mode: on-device.' : input.recognitionMode === 'browser-service' ? ' Current mode: Chrome speech service.' : ''}</small></details>
}
