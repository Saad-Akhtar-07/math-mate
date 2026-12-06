// Practice streak: consecutive calendar days with any saved working or checked answer.
// Days are 'YYYY-MM-DD' strings in the student's own time zone.

const pad = (value) => String(value).padStart(2, '0')

/** The local calendar day of a date, as 'YYYY-MM-DD'. */
export function dayKey(value) {
  const date = new Date(value)
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`
}

const shiftDays = (date, days) => new Date(date.getFullYear(), date.getMonth(), date.getDate() + days)

/**
 * The current and best streak from a list of practised days.
 * A streak stays alive through today: practising yesterday but not yet today still counts,
 * and `practisedToday` says whether today is already done.
 */
export function streakFrom(days = [], now = new Date()) {
  const practised = new Set(days)
  const practisedToday = practised.has(dayKey(now))
  let current = 0
  for (let cursor = practisedToday ? now : shiftDays(now, -1); practised.has(dayKey(cursor)); cursor = shiftDays(cursor, -1)) current += 1

  let best = 0
  let run = 0
  let previous = null
  for (const key of [...practised].sort()) {
    const [year, month, day] = key.split('-').map(Number)
    const date = new Date(year, month - 1, day)
    run = previous && dayKey(shiftDays(previous, 1)) === key ? run + 1 : 1
    best = Math.max(best, run)
    previous = date
  }
  return { current, best: Math.max(best, current), practisedToday, practised }
}

/** The last `count` days, oldest first, for a week strip. */
export function recentDays(practised, now = new Date(), count = 7) {
  return Array.from({ length: count }, (_, index) => {
    const date = shiftDays(now, index - (count - 1))
    return { date, practised: practised.has(dayKey(date)), today: index === count - 1 }
  })
}

/**
 * Whole weeks, Monday first, ending with the current week. Days after today are
 * marked `future` so a calendar can leave them blank.
 */
export function calendarWeeks(practised, now = new Date(), weeks = 4) {
  const today = shiftDays(now, 0)
  const monday = shiftDays(today, -((today.getDay() + 6) % 7))
  return Array.from({ length: weeks }, (_, week) => Array.from({ length: 7 }, (_, weekday) => {
    const date = shiftDays(monday, (week - (weeks - 1)) * 7 + weekday)
    return { date, practised: practised.has(dayKey(date)), today: dayKey(date) === dayKey(today), future: date > today }
  }))
}

/** One short line saying what the streak needs next. */
export function streakMessage({ current, practisedToday }) {
  if (!current) return 'Practise today to start a streak'
  return practisedToday ? 'Done for today' : 'Practise today to keep it'
}
