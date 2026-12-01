import { useEffect, useRef, useState } from 'react'
import { prepareTutorSpeech, warmMathSpeech } from '../services/mathSpeech.js'
import { hasMathContent } from '../utils/tutorText.js'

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

  function deviceSpeak(text, version) {
    return new Promise((resolve, reject) => {
      if (!window.speechSynthesis || !window.SpeechSynthesisUtterance) return reject(new Error('Device speech is unavailable in this browser.'))
      if (version !== run.current) return resolve()
      const utterance = new SpeechSynthesisUtterance(text)
      utterance.lang = 'en-GB'
      utterance.rate = rate.current
      const available = window.speechSynthesis.getVoices()
      utterance.voice = available.find((item) => item.voiceURI === selectedVoice.current)
        || available.find((item) => item.lang === 'en-GB')
        || available.find((item) => item.lang?.startsWith('en'))
        || null
      let settled = false
      const finish = () => {
        if (settled) return
        settled = true
        currentUtterance.current = null
        resolvePlayback.current = null
        resolve()
      }
      utterance.onend = finish
      utterance.onerror = () => {
        if (settled) return
        settled = true
        currentUtterance.current = null
        resolvePlayback.current = null
        reject(new Error('Device speech could not start. Press Read aloud again.'))
      }
      resolvePlayback.current = finish
      currentUtterance.current = utterance
      window.speechSynthesis.speak(utterance)
    })
  }

  const prepare = (text) => prepareTutorSpeech(text, mathStyle)
  const updateAutoRead = (value) => {
    setAutoRead(value)
    if (value) warmMathSpeech().catch(() => {})
  }

  async function play(sourceType, sourceId, text) {
    stop()
    const version = run.current
    setActive(`${sourceType}:${sourceId}`)
    setStatus(hasMathContent(text) ? 'Preparing maths for speech…' : 'Preparing voice…')
    setNotice('')
    try {
      const prepared = await prepareTutorSpeech(text, mathStyle)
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
