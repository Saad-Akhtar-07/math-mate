// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, renderHook, screen } from '@testing-library/react'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import useVoiceInput from '../hooks/useVoiceInput.js'
import useTutorSpeech, { pickVoice } from '../hooks/useTutorSpeech.js'
import { ReadAloud, VoicePreferences } from '../components/TutorVoice.jsx'
import TutorPanel from '../components/workspace/TutorPanel.jsx'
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
    this.results = []
  }
  start() { this.onstart?.() }
  stop() { this.onend?.() }
  abort() { this.aborted = true; this.onend?.() }
  // Chrome keeps one growing result list; an interim result is replaced
  // until it becomes final.
  result(text, isFinal = true) {
    const item = [{ transcript: text, confidence: 0.9 }]
    item.isFinal = isFinal
    const last = this.results.length - 1
    if (last >= 0 && !this.results[last].isFinal) this.results[last] = item
    else this.results.push(item)
    this.onresult?.({ resultIndex: this.results.length - 1, results: this.results })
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

test('Chrome recognition streams words to the caller without uploading audio', async () => {
  const stopSpeech = vi.fn()
  const onTranscript = vi.fn()
  const fetchSpy = vi.spyOn(globalThis, 'fetch')
  const { result } = renderHook(() => useVoiceInput('part-one', { beforeRecording: stopSpeech, onTranscript }))
  await act(() => result.current.start())
  expect(stopSpeech).toHaveBeenCalledOnce()
  expect(result.current.state).toBe('listening')
  expect(recognition.continuous).toBe(true)
  act(() => recognition.result('one over', false))
  expect(onTranscript).toHaveBeenLastCalledWith('one over', false)
  act(() => recognition.result('one over x plus two'))
  act(() => recognition.result('equals', false))
  expect(onTranscript).toHaveBeenLastCalledWith('one over x plus two equals', false)
  act(() => result.current.stop())
  expect(onTranscript).toHaveBeenLastCalledWith('one over x plus two', true)
  expect(result.current.warning).toMatch(/fraction grouping/i)
  expect(result.current.recognitionMode).toBe('on-device')
  expect(fetchSpy).not.toHaveBeenCalled()
  fetchSpy.mockRestore()
})

test('a late optional Chrome error cannot replace a completed transcript', async () => {
  const onTranscript = vi.fn()
  const { result } = renderHook(() => useVoiceInput('part-one', { onTranscript }))
  await act(() => result.current.start())
  act(() => recognition.result('explain this in simpler words'))
  act(() => recognition.onerror?.({ error: 'phrases-not-supported' }))
  act(() => recognition.onend?.())
  expect(onTranscript).toHaveBeenLastCalledWith('explain this in simpler words', true)
  expect(onTranscript.mock.calls.filter(([, done]) => done)).toHaveLength(1)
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
  const onTranscript = vi.fn()
  const { result, rerender } = renderHook(({ part }) => useVoiceInput(part, { onTranscript }), { initialProps: { part: 'one' } })
  await act(() => result.current.start())
  const oldRecognition = recognition
  rerender({ part: 'two' })
  act(() => oldRecognition.result('stale transcript'))
  expect(oldRecognition.aborted).toBe(true)
  expect(onTranscript).not.toHaveBeenCalled()
  expect(result.current.state).toBe('idle')
})

test('unsupported browsers leave typing available with a useful error', async () => {
  Object.defineProperty(window, 'SpeechRecognition', { configurable: true, value: undefined })
  const { result } = renderHook(() => useVoiceInput('one', vi.fn()))
  await act(() => result.current.start())
  expect(result.current.error).toMatch(/current Chrome browser/i)
  expect(result.current.state).toBe('idle')
})

test('recognition stops automatically at sixty seconds', async () => {
  vi.useFakeTimers()
  const { result } = renderHook(() => useVoiceInput('one'))
  await act(() => result.current.start())
  const stop = vi.spyOn(recognition, 'stop')
  await act(() => vi.advanceTimersByTimeAsync(59000))
  expect(stop).not.toHaveBeenCalled()
  await act(() => vi.advanceTimersByTimeAsync(1000))
  expect(stop).toHaveBeenCalled()
  expect(result.current.state).toBe('idle')
})

function renderTutor(onSendMessage = vi.fn()) {
  render(<TutorPanel availability="ready" topicTitle="Algebra" activePart={{ id: 'part-a', label: '(a)' }}
    reviews={[]} reviewState="idle" chatTurns={[]} chatState="idle" help={{ level: 0 }}
    onRequest={vi.fn()} onSendMessage={onSendMessage} onRetryMessage={vi.fn()} />)
  return screen.getByRole('textbox', { name: 'Message the tutor' })
}

test('dictation writes straight into the message box and stays editable', async () => {
  const onSendMessage = vi.fn()
  const composer = renderTutor(onSendMessage)
  fireEvent.change(composer, { target: { value: 'Is it' } })
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Ask by voice' })) })
  act(() => recognition.result('x squared', false))
  expect(composer.value).toBe('Is it x squared')
  expect(composer.readOnly).toBe(true)
  expect(screen.queryByRole('textbox', { name: /transcript/i })).toBeNull()
  act(() => recognition.result('x squared plus one'))
  fireEvent.click(screen.getByRole('button', { name: 'Stop' }))
  expect(composer.value).toBe('Is it x squared plus one')
  expect(composer.readOnly).toBe(false)
  fireEvent.change(composer, { target: { value: 'Is it x squared plus one?' } })
  fireEvent.click(screen.getByRole('button', { name: 'Send message' }))
  expect(onSendMessage).toHaveBeenCalledWith(expect.objectContaining({ id: 'part-a' }), 'Is it x squared plus one?')
})

test('discarding a dictation restores what was typed before it', async () => {
  const composer = renderTutor()
  fireEvent.change(composer, { target: { value: 'My working' } })
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Ask by voice' })) })
  act(() => recognition.result('something misheard'))
  expect(composer.value).toBe('My working something misheard')
  fireEvent.click(screen.getByRole('button', { name: 'Discard' }))
  expect(composer.value).toBe('My working')
  expect(recognition.aborted).toBe(true)
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Ask by voice' })) })
  act(() => recognition.result('again'))
  fireEvent.keyDown(composer, { key: 'Escape' })
  expect(composer.value).toBe('My working')
})

test('pressing Enter while listening sends exactly what is shown', async () => {
  const onSendMessage = vi.fn()
  const composer = renderTutor(onSendMessage)
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Ask by voice' })) })
  act(() => recognition.result('what is the gradient', false))
  fireEvent.keyDown(composer, { key: 'Enter' })
  expect(onSendMessage).toHaveBeenCalledWith(expect.anything(), 'what is the gradient')
  expect(composer.value).toBe('')
  act(() => recognition.result('late words'))
  expect(composer.value).toBe('')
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

test('a segment Chrome never finishes does not stop the rest of the reply', async () => {
  vi.useFakeTimers()
  prepareTutorSpeech.mockResolvedValue({ segments: ['Stuck segment', 'Next line'], warning: '' })
  speechSynthesis.speak.mockImplementation((utterance) => {
    if (utterance.text === 'Next line') queueMicrotask(() => utterance.onend())
  })
  const { result } = renderHook(() => useTutorSpeech('one'))
  let pending
  await act(async () => { pending = result.current.play('chat', 'id', 'Text') })
  await act(() => vi.advanceTimersByTimeAsync(10000))
  await act(() => pending)
  expect(speechSynthesis.speak.mock.calls.map(([utterance]) => utterance.text)).toEqual(['Stuck segment', 'Next line'])
  expect(result.current.active).toBeNull()
})

test('an utterance Chrome interrupts by itself is retried once', async () => {
  let calls = 0
  speechSynthesis.speak.mockImplementation((utterance) => queueMicrotask(() => {
    calls++
    if (calls === 1) utterance.onerror({ error: 'interrupted' })
    else utterance.onend()
  }))
  prepareTutorSpeech.mockResolvedValue({ segments: ['Only line'], warning: '' })
  const { result } = renderHook(() => useTutorSpeech('one'))
  await act(() => result.current.play('chat', 'id', 'Text'))
  expect(speechSynthesis.speak.mock.calls.map(([utterance]) => utterance.text)).toEqual(['Only line', 'Only line'])
  expect(result.current.notice).toBe('')
})

test('the default voice prefers an on-device English voice', () => {
  const online = { voiceURI: 'google', name: 'Google UK', lang: 'en-GB', localService: false }
  const local = { voiceURI: 'hazel', name: 'Hazel', lang: 'en-GB', localService: true }
  const french = { voiceURI: 'fr', name: 'Fr', lang: 'fr-FR', localService: true }
  expect(pickVoice([french, online, local], 'default')).toBe(local)
  expect(pickVoice([french, online, local], 'google')).toBe(online)
  expect(pickVoice([french, online], 'default')).toBe(online)
})
