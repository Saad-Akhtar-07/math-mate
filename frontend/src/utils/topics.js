// How syllabus topics are grouped for colour, and what the all-topics summary says about each.

// The four strands of the 4024 syllabus. A topic takes its strand's colour (see theme.css).
const STRANDS = { 1: 'number', 2: 'algebra', 3: 'algebra', 4: 'shape', 5: 'shape', 6: 'shape', 7: 'shape', 8: 'data', 9: 'data' }

export function topicStrand(topicNumber) {
  return STRANDS[topicNumber] || 'number'
}

/** The summary row for one topic, or null when the student has not started it. */
export function topicSummary(overview, topicNumber) {
  return overview?.topics.find((item) => item.topic === String(topicNumber)) || null
}

/**
 * The topic Home should open with: the one practised most recently, otherwise the
 * first topic that has questions. `topics` is the list from useAvailableTopics.
 */
export function currentTopic(topics, overview) {
  const withQuestions = topics.filter((item) => item.count > 0)
  const recent = [...(overview?.topics || [])].filter((item) => item.last_activity)
    .sort((left, right) => new Date(right.last_activity) - new Date(left.last_activity))
    .map((item) => withQuestions.find((entry) => entry.topic.number === item.topic)).find(Boolean)
  return (recent || withQuestions[0])?.topic || null
}

/** Totals across every topic the student has started. */
export function overallProgress(overview) {
  const totals = { tried: 0, checked: 0, awarded: 0, maximum: 0, independentFull: 0 }
  for (const item of overview?.topics || []) {
    totals.tried += item.tried_questions
    totals.checked += item.checked_parts
    totals.awarded += item.marks_awarded
    totals.maximum += item.marks_maximum
    totals.independentFull += item.independent_full
  }
  return { ...totals, average: totals.maximum > 0 ? Math.round((100 * totals.awarded) / totals.maximum) : null }
}

/** Answers checked on the last `days` calendar days, today included. */
export function checksInLastDays(overview, days = 7, now = new Date()) {
  const start = new Date(now.getFullYear(), now.getMonth(), now.getDate() - (days - 1))
  return (overview?.activity || []).reduce((sum, item) => {
    const [year, month, day] = item.day.split('-').map(Number)
    return new Date(year, month - 1, day) >= start ? sum + item.checks : sum
  }, 0)
}
