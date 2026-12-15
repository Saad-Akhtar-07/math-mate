// URLs shared by several screens.

export function learnPath(topicNumber, subtopicCode) {
  if (!topicNumber) return '/learn'
  return subtopicCode ? `/learn/${topicNumber}/${subtopicCode}` : `/learn/${topicNumber}`
}

/** The workspace for one question, stepping through its subtopic's questions. */
export function workspacePath(topicNumber, question, subtopicCode = question.subtopicCodes?.[0], partId) {
  const params = new URLSearchParams()
  if (subtopicCode) params.set('subtopic', subtopicCode)
  params.set('question', question.id)
  if (partId) params.set('part', partId)
  return `/topic/${topicNumber}/practice?${params}`
}
