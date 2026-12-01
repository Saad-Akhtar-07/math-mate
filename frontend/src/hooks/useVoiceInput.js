import { useEffect, useRef, useState } from 'react'
import { mathDictationWarning } from '../utils/voiceMath.js'

const MAX_SECONDS = 30
const LANGUAGE_CANDIDATES = ['en-GB', 'en-US']

function recognitionClass() {
  return window.SpeechRecognition || window.webkitSpeechRecognition || null
}

function errorMessage(code) {
  const messages = {
    'not-allowed': 'Microphone permission was denied. Allow it in Chrome settings or keep typing.',
    'service-not-allowed': 'Chrome could not start its speech service. You can keep typing.',
    'audio-capture': 'Chrome could not access a microphone. Check the selected input device.',
    'no-speech': 'No speech was detected. Try again or keep typing.',
    network: 'Chrome speech recognition could not connect. Try again or keep typing.',
    'language-not-supported': 'English speech recognition is not available on this device.',
  }
  return messages[code] || 'Voice input stopped unexpectedly. Try again or keep typing.'
}

async function availability(Recognition, options) {
  try {
    return await Recognition.available({ ...options, quality: 'dictation' })
  } catch (_error) {
    return Recognition.available(options)
  }
}

async function installLanguage(Recognition, options) {
  try {
    return await Recognition.install({ ...options, quality: 'dictation' })
  } catch (_error) {
    return Recognition.install(options)
  }
}

async function selectRecognitionMode(Recognition, setOfflineStatus) {
  if (typeof Recognition.available !== 'function') {
    setOfflineStatus('unsupported')
    return { local: false, language: 'en-GB' }
  }
  for (const language of LANGUAGE_CANDIDATES) {
    const options = { langs: [language], processLocally: true }
    let status
    try {
      status = await availability(Recognition, options)
    } catch (_error) {
      continue
    }
    if (status === 'available') {
      setOfflineStatus('available')
      return { local: true, language }
    }
    if (status === 'downloadable' || status === 'downloading') {
      setOfflineStatus('downloadable')
      return { local: false, language: 'en-GB', downloadableLanguage: language }
    }
  }
  setOfflineStatus('unavailable')
  return { local: false, language: 'en-GB' }
}

export default function useVoiceInput(partId, beforeRecording) {
  const [state, setState] = useState('idle')
  const [seconds, setSeconds] = useState(0)
  const [error, setError] = useState('')
  const [draft, setDraft] = useState(null)
  const [interim, setInterim] = useState('')
  const [canRetry, setCanRetry] = useState(false)
  const [recognitionMode, setRecognitionMode] = useState('unknown')
  const [offlineStatus, setOfflineStatus] = useState('unknown')
  const generation = useRef(0)
  const recognition = useRef(null)
  const timer = useRef(null)
  const finalText = useRef('')
  const localLanguage = useRef('')
  const downloadableLanguage = useRef('en-GB')

  function release() {
    clearInterval(timer.current)
    timer.current = null
    recognition.current = null
  }

  function cancel() {
    generation.current++
    const active = recognition.current
    recognition.current = null
    active?.abort()
    release()
    finalText.current = ''
    setCanRetry(false)
    setState('idle')
    setSeconds(0)
    setInterim('')
    setDraft(null)
    setError('')
  }

  useEffect(() => { cancel(); return cancel }, [partId])

  async function start() {
    if (state !== 'idle') return
    cancel()
    beforeRecording()
    const version = generation.current
    setError('')
    setState('checking')
    if (!window.isSecureContext) {
      setState('idle')
      setError('Voice input needs HTTPS or localhost. You can keep typing.')
      return
    }
    const Recognition = recognitionClass()
    if (!Recognition) {
      setState('idle')
      setError('Voice input is not supported here. Open MathMate in a current Chrome browser or keep typing.')
      return
    }

    let mode
    try {
      mode = localLanguage.current
        ? { local: true, language: localLanguage.current }
        : await selectRecognitionMode(Recognition, setOfflineStatus)
      if (mode.local) localLanguage.current = mode.language
      if (mode.downloadableLanguage) downloadableLanguage.current = mode.downloadableLanguage
    } catch (_error) {
      mode = { local: false, language: 'en-GB' }
    }
    if (version !== generation.current) return

    const instance = new Recognition()
    recognition.current = instance
    finalText.current = ''
    instance.lang = mode.language
    instance.continuous = false
    instance.interimResults = true
    instance.maxAlternatives = 3
    if (mode.local && 'processLocally' in instance) instance.processLocally = true
    instance.onstart = () => {
      if (version !== generation.current) return
      setRecognitionMode(mode.local ? 'on-device' : 'browser-service')
      setState('listening')
      setSeconds(0)
      const started = Date.now()
      timer.current = setInterval(() => {
        const elapsed = Math.floor((Date.now() - started) / 1000)
        setSeconds(elapsed)
        if (elapsed >= MAX_SECONDS) instance.stop()
      }, 200)
    }
    instance.onresult = (event) => {
      if (version !== generation.current) return
      let pending = ''
      for (let index = event.resultIndex; index < event.results.length; index++) {
        const transcript = event.results[index][0]?.transcript || ''
        if (event.results[index].isFinal) finalText.current += `${transcript} `
        else pending += `${transcript} `
      }
      const completed = finalText.current.trim()
      setInterim(pending.trim())
      if (completed) setDraft({ text: completed, warning: mathDictationWarning(completed) })
    }
    instance.onerror = (event) => {
      if (version !== generation.current || event.error === 'aborted') return
      const completed = finalText.current.trim()
      release()
      if (completed) {
        setDraft({ text: completed, warning: mathDictationWarning(completed) })
        setError('')
        setInterim('')
        setState('idle')
        setCanRetry(true)
        return
      }
      setError(errorMessage(event.error))
      setState('idle')
      setCanRetry(true)
    }
    instance.onend = () => {
      if (version !== generation.current) return
      release()
      const completed = finalText.current.trim()
      if (completed) {
        setDraft({ text: completed, warning: mathDictationWarning(completed) })
        setError('')
        setCanRetry(true)
      }
      setInterim('')
      setState('idle')
    }

    try {
      instance.start()
    } catch (failure) {
      if (version !== generation.current) return
      release()
      setState('idle')
      setError(failure.name === 'NotAllowedError' ? errorMessage('not-allowed') : errorMessage('service-not-allowed'))
    }
  }

  function stop() {
    if (recognition.current && state === 'listening') recognition.current.stop()
  }

  async function installOffline() {
    const Recognition = recognitionClass()
    if (!Recognition || typeof Recognition.install !== 'function') {
      setOfflineStatus('unsupported')
      return false
    }
    setOfflineStatus('installing')
    const language = downloadableLanguage.current || 'en-GB'
    const options = { langs: [language], processLocally: true }
    try {
      const installed = await installLanguage(Recognition, options)
      if (installed) {
        localLanguage.current = language
        setOfflineStatus('available')
        return true
      }
    } catch (_error) {
      // Normal Chrome recognition remains available if installation fails.
    }
    setOfflineStatus('downloadable')
    return false
  }

  return {
    state, seconds, error, draft, interim, recognitionMode, offlineStatus, setDraft, canRetry,
    start, cancel, retry: start, stop, installOffline,
  }
}
