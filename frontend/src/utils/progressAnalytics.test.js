import test from 'node:test'
import assert from 'node:assert/strict'
import { fullQuestionsByHelp, recentAssessments, weeklyAccuracy } from './progressAnalytics.js'

const at = (day, hour = 12) => new Date(2026, 9, day, hour).toISOString()
const marked = (day, marks_awarded, marks_maximum, extra = {}) => ({
  created_at: at(day), status: 'completed', outcome: 'marked', marks_awarded, marks_maximum, ...extra,
})

test('accuracy is weighted by available marks, with zero separate from missing weeks', () => {
  const weeks = weeklyAccuracy([
    marked(19, 1, 1), marked(20, 0, 3), marked(12, 0, 3),
    marked(13, 1, 1, { status: 'failed' }), marked(14, null, 1),
    marked(15, 0, 0), marked(26, 2, 2),
  ], new Date(at(21)))
  assert.deepEqual(weeks.map(({ average, checked }) => [average, checked]), [[null, 0], [null, 0], [0, 1], [25, 2]])
  assert.equal(weeks[3].maximum, 4)
})

test('the chart sample excludes older per-part snapshots even if those snapshots were marked', () => {
  const latest = Array.from({ length: 20 }, (_, index) => ({ ...marked(20, 0, 1, { status: 'pending' }), created_at: at(20, index) }))
  const reviews = [marked(19, 1, 1), ...latest]
  assert.equal(recentAssessments(reviews).length, 20)
  assert.equal(weeklyAccuracy(reviews, new Date(at(21))).at(-1).average, null)
  assert.equal(reviews.length, 21)
})

test('whole questions require full marks on every part and never assume independence', () => {
  const question = (...ids) => ({ parts: ids.map((id) => ({ id })) })
  const full = (independent) => marked(19, 2, 2, { independent })
  const reviews = new Map([
    ['a', full(true)], ['b', full(true)], ['c', full(false)], ['d', full(true)],
    ['e', full(null)], ['f', marked(19, 0, 2)], ['g', full(true)],
  ])
  assert.deepEqual(fullQuestionsByHelp([question('a', 'b'), question('c', 'd'), question('e'), question('f', 'g'), question('missing'), question()], reviews),
    { independent: 1, assisted: 1, unknown: 1 })
})
