import { isMarked } from './progress.js'
import { calendarWeeks, dayKey } from './streak.js'
import { isFullMarks } from './workspace.js'

// The topic API includes the latest 20 assessments plus the latest check of
// every part. The extra older snapshots would bias a historical chart.
export function recentAssessments(reviews) {
  return reviews.filter((review) => Number.isFinite(Date.parse(review.created_at)))
    .sort((left, right) => Date.parse(right.created_at) - Date.parse(left.created_at))
    .slice(0, 20)
}

export function weeklyAccuracy(reviews, now = new Date()) {
  const recent = recentAssessments(reviews)
  return calendarWeeks(new Set(), now).map((week) => {
    const start = dayKey(week[0].date)
    const end = dayKey(week.filter((day) => !day.future).at(-1).date)
    let awarded = 0
    let maximum = 0
    let checked = 0
    for (const review of recent) {
      const date = dayKey(review.created_at)
      if (date < start || date > end || !isMarked(review) || !Number.isFinite(review.marks_awarded)
        || !Number.isFinite(review.marks_maximum) || review.marks_maximum <= 0
        || review.marks_awarded < 0 || review.marks_awarded > review.marks_maximum) continue
      awarded += review.marks_awarded
      maximum += review.marks_maximum
      checked += 1
    }
    return { date: week[0].date, checked, awarded, maximum, average: maximum > 0 ? Math.round(100 * awarded / maximum) : null }
  })
}

// A full question needs a full-mark result for each part in the current snapshot.
export function fullQuestionsByHelp(questions, reviews) {
  const counts = { independent: 0, assisted: 0, unknown: 0 }
  for (const question of questions) {
    const results = question.parts.map((part) => reviews.get(part.id))
    if (!results.length || !results.every(isFullMarks)) continue
    if (results.some((review) => review.independent === false)) counts.assisted += 1
    else if (results.every((review) => review.independent === true)) counts.independent += 1
    else counts.unknown += 1
  }
  return counts
}
