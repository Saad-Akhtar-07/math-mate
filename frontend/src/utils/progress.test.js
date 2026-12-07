import assert from 'node:assert/strict'
import test from 'node:test'
import {
  continueQuestion, focusArea, focusSubtopic, latestReviewsByPart, marksBreakdown, practiceDays, questionProgress, relativeDay, responsesByPart,
  shortSkill, skillsToWorkOn, subtopicStats, suggestQuestions, summariseProgress,
} from './progress.js'

const question = { id: 'q', total_marks: 4, parts: [{ id: 'a', marks: 2 }, { id: 'b', marks: 2 }] }
const review = (part, awarded, fields = {}) => ({ question_part_id: part, status: 'completed', outcome: 'marked',
  marks_awarded: awarded, marks_maximum: 2, attempt_number: 1, created_at: '2026-10-19T10:00:00Z', ...fields })
const progress = (responses, reviews) => questionProgress(question, responsesByPart(responses), latestReviewsByPart(reviews))

test('the latest attempt wins for each part', () => {
  const latest = latestReviewsByPart([review('a', 2, { attempt_number: 2 }), review('a', 0), review('b', 1)])
  assert.equal(latest.get('a').marks_awarded, 2)
  assert.equal(latest.get('b').marks_awarded, 1)
})

test('a question is new until any work exists', () => {
  assert.deepEqual(progress([], []), { status: 'new', tone: 'neutral', label: '4 marks', earned: 0, total: 4 })
  assert.equal(progress([{ question_part_id: 'a', typed_work: '  ' }], []).status, 'new')
})

test('saved or submitted work is in progress', () => {
  assert.equal(progress([{ question_part_id: 'a', typed_work: 'x = 2' }], []).label, 'In progress')
  assert.equal(progress([{ question_part_id: 'b', typed_work: '', attachments: [{ id: 1 }] }], []).status, 'progress')
  assert.equal(progress([{ question_part_id: 'a', typed_work: '', submitted: true }], []).status, 'progress')
})

test('full marks on some parts stays in progress, with the marks so far', () => {
  assert.equal(progress([], [review('a', 2)]).label, 'In progress · 2 of 4')
})

test('a checked part below full marks asks for another try', () => {
  const result = progress([], [review('a', 2), review('b', 1)])
  assert.equal(result.status, 'retry')
  assert.equal(result.label, 'Try again · 3 of 4')
})

test('full marks on every part is done', () => {
  assert.deepEqual(progress([], [review('a', 2), review('b', 2)]), { status: 'done', tone: 'good', label: '4 of 4 marks', earned: 4, total: 4 })
})

test('unmarked or failed checks count as work but not as marks', () => {
  const result = progress([], [review('a', null, { outcome: 'unreadable' }), review('b', null, { status: 'failed' })])
  assert.equal(result.status, 'progress')
  assert.equal(result.label, 'In progress')
})

test('summary counts statuses and averages checked parts only', () => {
  const other = { id: 'r', total_marks: 2, parts: [{ id: 'c', marks: 2 }] }
  const fresh = { id: 's', total_marks: 3, parts: [{ id: 'd', marks: 3 }] }
  const summary = summariseProgress([question, other, fresh], responsesByPart([]), latestReviewsByPart([review('a', 2), review('b', 1), review('c', 0)]))
  assert.deepEqual(summary.counts, { new: 1, progress: 0, retry: 2, done: 0 })
  assert.equal(summary.checked, 3)
  assert.equal(summary.tried, 2)
  assert.equal(summary.average, 50)
  assert.equal(summary.awarded, 3)
  assert.equal(summary.maximum, 6)
  assert.equal(summariseProgress([fresh], responsesByPart([]), latestReviewsByPart([])).average, null)
})

const now = new Date(2026, 9, 19, 15, 0)
const at = (daysAgo, hour = 10) => new Date(2026, 9, 19 - daysAgo, hour).toISOString()

test('practice days mark activity in the last week, oldest first', () => {
  const days = practiceDays([{ updated_at: at(0) }, { updated_at: at(9) }], [{ created_at: at(2) }], now)
  assert.equal(days.length, 7)
  assert.deepEqual(days.map((day) => day.practised), [false, false, false, false, true, false, true])
  assert.equal(days[6].today, true)
  assert.equal(days[0].date.getDate(), 13)
})

test('relative days read naturally', () => {
  assert.equal(relativeDay(at(0, 1), now), 'Today')
  assert.equal(relativeDay(at(1, 23), now), 'Yesterday')
  assert.equal(relativeDay(at(4), now), '4 days ago')
  assert.equal(relativeDay(at(9), now), 'Last week')
  assert.equal(relativeDay(null, now), '')
})

// A small topic: three subtopics, two questions each, one part per question.
const topic = { number: '2', subtopics: [{ code: '2.1', title: 'Algebra' }, { code: '2.2', title: 'Manipulation' }, { code: '2.3', title: 'Fractions' }] }
const q = (id, code, difficulty = 'medium', fields = {}) => ({ id, subtopicCodes: [code], difficulty: { label: difficulty }, total_marks: 2,
  parts: [{ id: `${id}-a`, marks: 2 }], ...fields })
const bank = [q('a1', '2.1', 'hard'), q('a2', '2.1', 'easy'), q('b1', '2.2'), q('b2', '2.2'), q('c1', '2.3', 'medium', { parts: [{ id: 'c1-a', marks: 2, aiMarkable: false }] }), q('c2', '2.3')]

test('subtopic stats and the focus subtopic', () => {
  const reviews = latestReviewsByPart([review('b1-a', 0), review('b2-a', 1), review('a1-a', 2)])
  const stats = subtopicStats(topic, bank, responsesByPart([]), reviews)
  assert.deepEqual(stats.map((item) => [item.subtopic.code, item.tried, item.average]), [['2.1', 1, 100], ['2.2', 2, 25], ['2.3', 0, null]])
  assert.equal(focusSubtopic(stats).subtopic.code, '2.2')
  // One checked part is not enough evidence for a focus area.
  assert.equal(focusSubtopic(subtopicStats(topic, bank, responsesByPart([]), latestReviewsByPart([review('b1-a', 0)]))), null)
})

test('continue picks the unfinished question worked on most recently', () => {
  const responses = responsesByPart([{ question_part_id: 'a1-a', typed_work: 'x', updated_at: at(3) }, { question_part_id: 'b1-a', typed_work: 'y', updated_at: at(1) }])
  const result = continueQuestion(bank, responses, latestReviewsByPart([review('a2-a', 2, { created_at: at(0) })]))
  assert.equal(result.question.id, 'b1')
  assert.equal(result.progress.status, 'progress')
  assert.equal(continueQuestion(bank, responsesByPart([]), latestReviewsByPart([])), null)
})

test('a new student is offered an easy first question from each subtopic, skipping graph-only ones', () => {
  const picks = suggestQuestions(topic, bank, responsesByPart([]), latestReviewsByPart([]))
  assert.deepEqual(picks.map((item) => [item.question.id, item.kind]), [['a2', 'new'], ['b1', 'new'], ['c2', 'new']])
  assert.match(picks[0].reason, /You haven't tried Algebra yet/)
})

test('suggestions put a retry first, then the weakest subtopic, then something new', () => {
  const reviews = latestReviewsByPart([review('b1-a', 0, { created_at: at(1) }), review('b2-a', 1, { created_at: at(0) })])
  const picks = suggestQuestions({ ...topic, subtopics: [...topic.subtopics, { code: '2.4', title: 'Indices' }] },
    [...bank, q('b3', '2.2', 'easy'), q('d1', '2.4')], responsesByPart([]), reviews, { exclude: ['a2'] })
  assert.deepEqual(picks.map((item) => [item.question.id, item.kind]), [['b2', 'retry'], ['b3', 'focus'], ['a1', 'new']])
  assert.equal(picks[0].reason, 'You scored 1 of 2 last time. A fresh attempt usually goes better.')
  assert.equal(picks[1].reason, 'Manipulation is your lowest-scoring subtopic so far, at 25%.')
})

// ---- Skill estimates from the learner model ----
const skill = (code, mastery, level, text = `Skill ${code}`) => ({ code, subtopic: code.slice(0, 3), text, mastery, level })
const tagged = (id, code, outcome, fields = {}) => q(id, code, 'medium', { parts: [{ id: `${id}-a`, marks: 2, outcomeCodes: [outcome] }], ...fields })

test('only trusted skills that are not yet strong are worked on, weakest first', () => {
  const skills = [skill('2.1.1', 0.6, 'developing'), skill('2.2.1', 0.1, null), skill('2.3.1', 0.4, 'weak'), skill('2.1.2', 0.9, 'strong')]
  assert.deepEqual(skillsToWorkOn(skills).map((item) => item.code), ['2.3.1', '2.1.1'])
  assert.deepEqual(skillsToWorkOn(), [])
})

test('the focus area follows the weakest trusted skill, otherwise the lowest mark', () => {
  const reviews = latestReviewsByPart([review('b1-a', 0), review('b2-a', 1), review('a1-a', 2)])
  const stats = subtopicStats(topic, bank, responsesByPart([]), reviews)
  const focus = focusArea(stats, [skill('2.1.1', 0.45, 'weak'), skill('2.2.1', 0.2, null)])
  assert.equal(focus.subtopic.code, '2.1')
  assert.equal(focus.skill.code, '2.1.1')
  // Strong or untrusted estimates leave the marks-based rule in charge.
  assert.equal(focusArea(stats, [skill('2.1.1', 0.9, 'strong')]).subtopic.code, '2.2')
  assert.equal(focusArea(stats, []).skill, undefined)
})

test('the focus suggestion practises the weakest skill, preferring a new question', () => {
  const skilled = [tagged('s1', '2.1', '2.1.3'), tagged('s2', '2.1', '2.1.3', { difficulty: { label: 'easy' } }), tagged('t1', '2.2', '2.2.4')]
  const reviews = latestReviewsByPart([review('s1-a', 0, { created_at: at(2) }), review('b1-a', 0, { created_at: at(1) })])
  const skills = [skill('2.2.4', 0.3, 'weak'), skill('2.1.3', 0.2, 'weak', 'Use letters to represent numbers in expressions')]
  const picks = suggestQuestions(topic, [...bank, ...skilled], responsesByPart([]), reviews, { skills })
  assert.deepEqual(picks.slice(0, 2).map((item) => [item.question.id, item.kind, item.subtopic.code]), [['b1', 'retry', '2.2'], ['s2', 'focus', '2.1']])
  assert.equal(picks[1].reason, 'Practises your weakest skill so far: Use letters to represent numbers in expressions.')
  // With no new question left for that skill, an unfinished one is offered; finished ones never are.
  const finished = latestReviewsByPart([review('s1-a', 0), review('s2-a', 2), review('b1-a', 2)])
  assert.equal(suggestQuestions(topic, [...bank, ...skilled], responsesByPart([]), finished, { skills, exclude: ['s1'] })
    .find((item) => item.kind === 'focus').question.id, 't1')
})

test('long skill descriptions are shortened at a word boundary', () => {
  assert.equal(shortSkill('Short skill'), 'Short skill')
  assert.equal(shortSkill('Solve linear equations in one unknown, including those with fractions, brackets and negatives', 50),
    'Solve linear equations in one unknown, including…')
  assert.equal(shortSkill(undefined), '')
})

test('marks are broken down by help, difficulty and paper type', () => {
  const paper = (calculatorAllowed) => ({ paper: { calculatorAllowed } })
  const set = [
    { id: 'm1', subtopicCodes: ['2.1'], difficulty: { label: 'easy' }, ...paper(false), parts: [{ id: 'm1-a', marks: 2 }, { id: 'm1-b', marks: 2 }] },
    { id: 'm2', subtopicCodes: ['2.1'], difficulty: { label: 'hard' }, ...paper(true), parts: [{ id: 'm2-a', marks: 2 }] },
    { id: 'm3', subtopicCodes: ['2.1'], parts: [{ id: 'm3-a', marks: 2 }] },
  ]
  const reviews = latestReviewsByPart([review('m1-a', 2, { independent: true }), review('m1-b', 1, { independent: false }), review('m2-a', 0, { independent: true }),
    review('m3-a', 2, { status: 'failed' })])
  const [help, difficulty, byPaper] = marksBreakdown(set, reviews)
  assert.deepEqual(help.rows, [{ key: 'own', label: 'On your own', checked: 2, average: 50 }, { key: 'helped', label: 'With help', checked: 1, average: 50 }])
  // Only kinds with a checked answer are listed.
  assert.deepEqual(difficulty.rows.map((row) => [row.key, row.checked, row.average]), [['easy', 2, 75], ['hard', 1, 0]])
  assert.deepEqual(byPaper.rows.map((row) => [row.label, row.average]), [['No calculator', 75], ['Calculator', 0]])
  assert.deepEqual(marksBreakdown(set, new Map()), [])
  assert.deepEqual(marksBreakdown(set, latestReviewsByPart([review('m1-a', 2)])).map((group) => group.key), ['difficulty', 'paper'])
})

