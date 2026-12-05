import { useEffect, useRef, useState } from 'react'
import { prepareTutorSpeech, warmMathSpeech } from '../services/mathSpeech.js'
import { hasMathContent } from '../utils/tutorText.js'

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

// Generous upper bound for one segment: about 12 characters per second at 1x.
const expectedDuration = (text, rate) => Math.round((text.length / 12 / (rate || 1)) * 2000) + 5000

// The learner's choice first. Otherwise prefer voices installed on the device:
// they work offline and do not have Chrome's online-voice cut-off.
export function pickVoice(available, selected) {
  const english = available.filter((item) => item.lang?.toLowerCase().startsWith('en'))
  return available.find((item) => item.voiceURI === selected)
    || english.find((item) => item.localService && item.lang === 'en-GB')
    || english.find((item) => item.localService)
    || english.find((item) => item.lang === 'en-GB')
    || english[0]
    || null
}

export default function useTutorSpeech(partId) {
  const [active, setActive] = useState(null)
  const [status, setStatus] = useState('')
  const [spoken, setSpoken] = useState('')
  const [notice, setNotice] = useState('')
  const [voice, setVoice] = useState('default')
  const [voices, setVoices] = useState([])
  const [speed, setSpeed] = useState(1)
  const [mathStyle, setMathStyle] = useState('clearspeak')
  const [autoRead, setAutoRead] = useState(false)
  const run = useRef(0)
  const resolvePlayback = useRef(null)
  const currentUtterance = useRef(null)
  const rate = useRef(speed)
  const selectedVoice = useRef(voice)
  rate.current = speed
  selectedVoice.current = voice

  function stop() {
    run.current++
    window.speechSynthesis?.cancel()
    currentUtterance.current = null
    resolvePlayback.current?.()
    resolvePlayback.current = null
    setActive(null)
    setStatus('')
    setSpoken('')
  }

  useEffect(() => { stop(); setNotice(''); return stop }, [partId])
  useEffect(() => {
    const synthesis = window.speechSynthesis
    if (!synthesis) return undefined
    const loadVoices = () => setVoices(synthesis.getVoices().filter((item) => item.lang?.toLowerCase().startsWith('en')))
    loadVoices()
    synthesis.addEventListener?.('voiceschanged', loadVoices)
    return () => synthesis.removeEventListener?.('voiceschanged', loadVoices)
  }, [])

  function speakOnce(text, version) {
    return new Promise((resolve, reject) => {
      const synthesis = window.speechSynthesis
      if (!synthesis || !window.SpeechSynthesisUtterance) return reject(new Error('Device speech is unavailable in this browser.'))
      if (version !== run.current) return resolve()
      const utterance = new SpeechSynthesisUtterance(text)
      utterance.rate = rate.current
      utterance.voice = pickVoice(synthesis.getVoices(), selectedVoice.current)
      utterance.lang = utterance.voice?.lang || 'en-GB'
      let settled = false
      let keepAlive = null
      let watchdog = null
      const settle = (callback) => {
        if (settled) return
        settled = true
        clearInterval(keepAlive)
        clearTimeout(watchdog)
        currentUtterance.current = null
        resolvePlayback.current = null
        callback()
      }
      const finish = () => settle(resolve)
      utterance.onend = finish
      utterance.onerror = (event) => settle(() => {
        const failure = new Error('Device speech could not start. Press Read aloud again.')
        failure.code = event?.error
        reject(failure)
      })
      resolvePlayback.current = finish
      currentUtterance.current = utterance
      // Chrome can stay paused after a tab was hidden; speech then never starts.
      if (synthesis.paused) synthesis.resume?.()
      synthesis.speak(utterance)
      // Chrome's online voices stop after about 15 seconds of continuous
      // speech. Pausing and resuming resets that limit.
      if (utterance.voice && !utterance.voice.localService) {
        keepAlive = setInterval(() => {
          if (!synthesis.speaking) return
          synthesis.pause?.()
          synthesis.resume?.()
        }, 10000)
      }
      // If Chrome never reports the end of a segment, move on instead of
      // leaving the rest of the reply unread.
      watchdog = setTimeout(() => {
        if (settled || version !== run.current) return
        synthesis.cancel()
        finish()
      }, expectedDuration(text, rate.current))
    })
  }

  async function deviceSpeak(text, version) {
    try {
      await speakOnce(text, version)
    } catch (failure) {
      // Chrome sometimes drops an utterance queued just after cancel(). Retry
      // once, but only if this playback was not stopped on purpose.
      if (version !== run.current || !['interrupted', 'canceled'].includes(failure.code)) throw failure
      await wait(150)
      await speakOnce(text, version)
    }
  }

  const prepare = (text) => prepareTutorSpeech(text, mathStyle)
  const updateAutoRead = (value) => {
    setAutoRead(value)
    if (value) warmMathSpeech().catch(() => {})
  }

  async function play(sourceType, sourceId, text) {
    const wasSpeaking = Boolean(window.speechSynthesis?.speaking || window.speechSynthesis?.pending)
    stop()
    const version = run.current
    setActive(`${sourceType}:${sourceId}`)
    setStatus(hasMathContent(text) ? 'Preparing maths for speech…' : 'Preparing voice…')
    setNotice('')
    try {
      const prepared = await prepareTutorSpeech(text, mathStyle)
      // Chrome can silently drop speech queued immediately after cancel().
      if (wasSpeaking) await wait(150)
      if (version !== run.current) return
      setNotice(prepared.warning || '')
      for (const segment of prepared.segments) {
        if (version !== run.current) return
        setStatus('Reading aloud')
        setSpoken(segment)
        await deviceSpeak(segment, version)
      }
    } catch (failure) {
      if (version === run.current) setNotice(failure.message || 'Read-aloud is unavailable. The reply is still shown on screen.')
    } finally {
      if (version === run.current) stop()
    }
  }

  return {
    active, status, spoken, notice, voice, voices, setVoice, speed, setSpeed,
    mathStyle, setMathStyle, autoRead, setAutoRead: updateAutoRead, prepare, play, stop,
  }
}
