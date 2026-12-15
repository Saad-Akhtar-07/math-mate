import assert from 'node:assert/strict'
import test from 'node:test'
import { formatPreviewTime, previewReducer, secondsRemaining } from './examPreview.js'

test('the countdown uses a deadline and clamps the display at zero', () => {
  assert.equal(secondsRemaining(65_000, 0), 65)
  assert.equal(secondsRemaining(65_000, 64_999), 1)
  assert.equal(secondsRemaining(65_000, 65_001), 0)
  assert.equal(formatPreviewTime(65), '1:05')
})

test('after a background pause, the next action expires the preview without accepting the late edit', () => {
  const started = previewReducer(null, { type: 'start', now: 0, minutes: 1 })
  const answered = previewReducer(started, { type: 'answer', now: 1000, id: 'sample', value: 'Early work' })
  const late = previewReducer(answered, { type: 'answer', now: 70_000, id: 'sample', value: 'Late work' })
  assert.equal(late.ended, 'timeout')
  assert.equal(late.answers.sample, 'Early work')
  assert.equal(secondsRemaining(late.deadline, late.now), 0)
  assert.equal(previewReducer(late, { type: 'finish', now: 75_000 }), late)
})

test('finishing locks the preview and returning to setup discards its state', () => {
  const started = previewReducer(null, { type: 'start', now: 5000, minutes: 5 })
  const flagged = previewReducer(started, { type: 'flag', now: 6000, id: 'sample' })
  const finished = previewReducer(flagged, { type: 'finish', now: 8000 })
  assert.equal(finished.flagged.sample, true)
  assert.equal(finished.ended, 'submitted')
  assert.equal(previewReducer(finished, { type: 'flag', now: 9000, id: 'sample' }), finished)
  assert.equal(previewReducer(finished, { type: 'reset', now: 9000 }), null)
})
