import assert from 'node:assert/strict'
import test from 'node:test'
import { checksInLastDays, currentTopic, overallProgress, topicStrand, topicSummary } from './topics.js'

const topics = [
  { topic: { number: '1', title: 'Number' }, count: 12 },
  { topic: { number: '2', title: 'Algebra and graphs' }, count: 9 },
  { topic: { number: '3', title: 'Coordinate geometry' }, count: 0 },
]
const row = (topic, lastActivity, extra = {}) => ({ topic, tried_questions: 2, checked_parts: 3, marks_awarded: 4, marks_maximum: 8,
  independent_full: 1, last_activity: lastActivity, ...extra })

test('home opens with the topic practised most recently', () => {
  const overview = { topics: [row('1', '2026-12-01T10:00:00Z'), row('2', '2026-12-05T10:00:00Z')] }
  assert.equal(currentTopic(topics, overview).number, '2')
})

test('home falls back to the first topic with questions', () => {
  assert.equal(currentTopic(topics, null).number, '1')
  assert.equal(currentTopic(topics, { topics: [] }).number, '1')
  // A topic whose questions were removed is never chosen, however recent.
  assert.equal(currentTopic(topics, { topics: [row('3', '2026-12-06T10:00:00Z')] }).number, '1')
  assert.equal(currentTopic([{ topic: { number: '1' }, count: 0 }], null), null)
})

test('totals add up every started topic', () => {
  const overview = { topics: [row('1', null), row('2', null, { marks_awarded: 8, independent_full: 3 })] }
  assert.deepEqual(overallProgress(overview), { tried: 4, checked: 6, awarded: 12, maximum: 16, independentFull: 4, average: 75 })
  assert.equal(overallProgress(null).average, null)
  assert.equal(topicSummary(overview, 2).marks_awarded, 8)
  assert.equal(topicSummary(overview, '9'), null)
})

test('checks are counted over calendar days ending today', () => {
  const now = new Date(2026, 11, 9, 15)
  const overview = { activity: [{ day: '2026-12-02', checks: 5 }, { day: '2026-12-03', checks: 2 }, { day: '2026-12-09', checks: 3 }] }
  assert.equal(checksInLastDays(overview, 7, now), 5)
  assert.equal(checksInLastDays(null), 0)
})

test('each topic belongs to one strand', () => {
  assert.deepEqual(['1', '2', '3', '4', '5', '6', '7', '8', '9'].map(topicStrand),
    ['number', 'algebra', 'algebra', 'shape', 'shape', 'shape', 'shape', 'data', 'data'])
})
