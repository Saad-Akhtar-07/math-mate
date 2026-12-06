import assert from 'node:assert/strict'
import test from 'node:test'
import { calendarWeeks, dayKey, recentDays, streakFrom, streakMessage } from './streak.js'

// Wednesday 9 December 2026, mid-afternoon local time.
const now = new Date(2026, 11, 9, 15, 30)

test('a streak counts back from today and reports the best run', () => {
  const streak = streakFrom(['2026-11-20', '2026-11-21', '2026-11-22', '2026-11-23', '2026-12-07', '2026-12-08', '2026-12-09'], now)
  assert.equal(streak.current, 3)
  assert.equal(streak.best, 4)
  assert.equal(streak.practisedToday, true)
  assert.equal(streakMessage(streak), 'Done for today')
})

test('yesterday keeps a streak alive until today ends', () => {
  const streak = streakFrom(['2026-12-07', '2026-12-08'], now)
  assert.equal(streak.current, 2)
  assert.equal(streak.practisedToday, false)
  assert.equal(streakMessage(streak), 'Practise today to keep it')
})

test('a missed day ends the streak but keeps the best', () => {
  const streak = streakFrom(['2026-12-05', '2026-12-06', '2026-12-07'], now)
  assert.equal(streak.current, 0)
  assert.equal(streak.best, 3)
  assert.equal(streakMessage(streak), 'Practise today to start a streak')
  assert.deepEqual(streakFrom([], now), { current: 0, best: 0, practisedToday: false, practised: new Set() })
})

test('streaks cross month and year ends', () => {
  const newYear = new Date(2027, 0, 1, 9)
  assert.equal(streakFrom(['2026-12-30', '2026-12-31', '2027-01-01'], newYear).current, 3)
  assert.equal(dayKey(new Date(2027, 0, 1, 23, 59)), '2027-01-01')
})

test('the week strip ends today and the calendar runs Monday to Sunday', () => {
  const practised = new Set(['2026-12-09', '2026-12-07', '2026-11-30'])
  const week = recentDays(practised, now)
  assert.equal(week.length, 7)
  assert.equal(dayKey(week[0].date), '2026-12-03')
  assert.deepEqual(week.map((day) => day.practised), [false, false, false, false, true, false, true])
  assert.equal(week[6].today, true)

  const weeks = calendarWeeks(practised, now, 4)
  assert.equal(weeks.length, 4)
  assert.equal(dayKey(weeks[0][0].date), '2026-11-16')
  assert.equal(dayKey(weeks[3][0].date), '2026-12-07')
  assert.equal(weeks[3][0].date.getDay(), 1)
  assert.equal(weeks[3][2].today, true)
  assert.deepEqual(weeks[3].map((day) => day.future), [false, false, false, true, true, true, true])
  assert.equal(weeks[2][0].practised, true)
})
