// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, renderHook, screen } from '@testing-library/react'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import useVoiceInput from '../hooks/useVoiceInput.js'
import useTutorSpeech from '../hooks/useTutorSpeech.js'
import { ReadAloud, VoicePreferences } from '../components/TutorVoice.jsx'
import { prepareTutorSpeech } from '../services/mathSpeech.js'

vi.mock('../services/mathSpeech.js', () => ({ prepareTutorSpeech: vi.fn(), warmMathSpeech: vi.fn().mockResolvedValue() }))

let recognition
class Recognition {
  static available = vi.fn().mockResolvedValue('available')
  static install = vi.fn().mockResolvedValue(true)
  constructor() {
    recognition = this
    this.processLocally = false
    this.phrases = []
  }
  start() { this.onstart?.() }
  stop() { this.onend?.() }
  abort() { this.aborted = true; this.onend?.() }
  result(text, isFinal = true) {
    const item = [{ transcript: text, confidence: 0.9 }]
    item.isFinal = isFinal
    this.onresult?.({ resultIndex: 0, results: [item] })
  }
}

beforeEach(() => {
  vi.clearAllMocks()
  Recognition.available.mockResolvedValue('available')
  Recognition.install.mockResolvedValue(true)
  Object.defineProperty(window, 'isSecureContext', { configurable: true, value: true })
  Object.defineProperty(window, 'SpeechRecognition', { configurable: true, value: Recognition })
  Object.defineProperty(window, 'webkitSpeechRecognition', { configurable: true, value: undefined })
  vi.stubGlobal('speechSynthesis', {
    cancel: vi.fn(), getVoices: () => [], speak: vi.fn(),
    addEventListener: vi.fn(), removeEventListener: vi.fn(),
  })
  vi.stubGlobal('SpeechSynthesisUtterance', class { constructor(text) { this.text = text } })
  prepareTutorSpeech.mockResolvedValue({ segments: ['three fifths', 'Think about the denominator.'], warning: '' })
})

afterEach(() => { cleanup(); vi.useRealTimers(); vi.unstubAllGlobals() })

test('Chrome recognition creates an editable draft without uploading audio', async () => {
  const stopSpeech = vi.fn()
  const fetchSpy = vi.spyOn(globalThis, 'fetch')
  const { result } = renderHook(() => useVoiceInput('part-one', stopSpeech))
  await act(() => result.current.start())
  expect(stopSpeech).toHaveBeenCalledOnce()
  expect(result.current.state).toBe('listening')
  act(() => recognition.result('one over x plus two'))
  act(() => result.current.stop())
  expect(result.current.draft.text).toBe('one over x plus two')
  expect(result.current.draft.warning).toMatch(/fraction grouping/i)
  expect(result.current.recognitionMode).toBe('on-device')
  expect(fetchSpy).not.toHaveBeenCalled()
  fetchSpy.mockRestore()
})

test('a late optional Chrome error cannot replace a completed transcript', async () => {
  const { result } = renderHook(() => useVoiceInput('part-one', vi.fn()))
  await act(() => result.current.start())
  act(() => recognition.result('explain this in simpler words'))
  act(() => recognition.onerror?.({ error: 'phrases-not-supported' }))
  expect(result.current.draft.text).toBe('explain this in simpler words')
  expect(result.current.error).toBe('')
  expect(result.current.state).toBe('idle')
})

test('a downloadable language pack never delays the first microphone use', async () => {
  Recognition.available.mockResolvedValueOnce('downloadable')
  const { result } = renderHook(() => useVoiceInput('one', vi.fn()))
  await act(() => result.current.start())
  expect(Recognition.install).not.toHaveBeenCalled()
  expect(recognition.processLocally).toBe(false)
  expect(result.current.offlineStatus).toBe('downloadable')
  expect(result.current.state).toBe('listening')
})

test('offline recognition can be installed explicitly and is used next time', async () => {
  Recognition.available.mockResolvedValueOnce('downloadable')
  const { result } = renderHook(() => useVoiceInput('one', vi.fn()))
  await act(() => result.current.start())
  act(() => result.current.cancel())
  await act(() => result.current.installOffline())
  expect(Recognition.install).toHaveBeenCalledOnce()
  expect(result.current.offlineStatus).toBe('available')
  await act(() => result.current.start())
  expect(recognition.processLocally).toBe(true)
  expect(result.current.recognitionMode).toBe('on-device')
})

test('Chrome service remains a no-upload fallback when local recognition is unavailable', async () => {
  Recognition.available.mockResolvedValue('unavailable')
  const { result } = renderHook(() => useVoiceInput('one', vi.fn()))
  await act(() => result.current.start())
  expect(recognition.processLocally).toBe(false)
  expect(result.current.recognitionMode).toBe('browser-service')
})

test('question navigation aborts recognition and discards late results', async () => {
  const { result, rerender } = renderHook(({ part }) => useVoiceInput(part, vi.fn()), { initialProps: { part: 'one' } })
  await act(() => result.current.start())
  const oldRecognition = recognition
  rerender({ part: 'two' })
  act(() => oldRecognition.result('stale transcript'))
  expect(oldRecognition.aborted).toBe(true)
  expect(result.current.draft).toBeNull()
  expect(result.current.state).toBe('idle')
})

test('unsupported browsers leave typing available with a useful error', async () => {
  Object.defineProperty(window, 'SpeechRecognition', { configurable: true, value: undefined })
  const { result } = renderHook(() => useVoiceInput('one', vi.fn()))
  await act(() => result.current.start())
  expect(result.current.error).toMatch(/current Chrome browser/i)
  expect(result.current.state).toBe('idle')
})

test('recognition stops automatically at thirty seconds', async () => {
  vi.useFakeTimers()
  const { result } = renderHook(() => useVoiceInput('one', vi.fn()))
  await act(() => result.current.start())
  const stop = vi.spyOn(recognition, 'stop')
  await act(() => vi.advanceTimersByTimeAsync(30000))
  expect(stop).toHaveBeenCalled()
  expect(result.current.state).toBe('idle')
})

test('cancelled playback cannot speak after preparation finishes', async () => {
  let resolve
  prepareTutorSpeech.mockImplementation(() => new Promise((done) => { resolve = done }))
  const { result } = renderHook(() => useTutorSpeech('one'))
  let pending
  act(() => { pending = result.current.play('chat', 'id', 'Late text') })
  act(() => result.current.stop())
  await act(async () => { resolve({ segments: ['Late text'], warning: '' }); await pending })
  expect(speechSynthesis.speak).not.toHaveBeenCalled()
  expect(result.current.active).toBeNull()
})

test('read aloud uses prepared semantic speech and the device voice', async () => {
  speechSynthesis.speak.mockImplementation((utterance) => queueMicrotask(() => utterance.onend()))
  const { result } = renderHook(() => useTutorSpeech('one'))
  expect(result.current.voice).toBe('default')
  await act(() => result.current.play('chat', 'id', 'Read $\\frac{3}{5}$.'))
  expect(prepareTutorSpeech).toHaveBeenCalledWith('Read $\\frac{3}{5}$.', 'clearspeak')
  expect(speechSynthesis.speak.mock.calls.map(([utterance]) => utterance.text)).toEqual(['three fifths', 'Think about the denominator.'])
  expect(result.current.notice).toBe('')
})

test('voice controls expose real device voices and both maths reading styles', async () => {
  const deviceVoice = { voiceURI: 'english-one', name: 'English One', lang: 'en-GB' }
  speechSynthesis.getVoices = () => [deviceVoice]
  const { result } = renderHook(() => useTutorSpeech('one'))
  render(<><VoicePreferences speech={result.current} /><ReadAloud speech={result.current} type="chat" id="id" text="Hello" /></>)
  expect(screen.getByRole('combobox', { name: 'Tutor voice' }).value).toBe('default')
  expect(screen.getByRole('option', { name: /English One/ })).toBeTruthy()
  expect(screen.getByRole('combobox', { name: 'Maths reading style' }).value).toBe('clearspeak')
  fireEvent.pointerEnter(screen.getByRole('button', { name: 'Read this reply aloud' }))
  expect(prepareTutorSpeech).toHaveBeenCalledWith('Hello', 'clearspeak')
})

test('stopping device speech settles playback and cancels the utterance', async () => {
  prepareTutorSpeech.mockResolvedValue({ segments: ['First sentence', 'Second sentence'], warning: '' })
  const { result } = renderHook(() => useTutorSpeech('one'))
  let pending
  await act(async () => { pending = result.current.play('chat', 'id', 'Text'); await Promise.resolve() })
  act(() => result.current.stop())
  await act(() => pending)
  expect(speechSynthesis.speak).toHaveBeenCalledOnce()
  expect(speechSynthesis.cancel).toHaveBeenCalled()
})
