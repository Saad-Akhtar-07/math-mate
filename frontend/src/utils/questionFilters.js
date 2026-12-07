const FILTER_KEYS = ['paper', 'difficulty', 'source', 'status', 'q']

export function questionListFilters(params) {
  return new URLSearchParams([...params].filter(([key, value]) => FILTER_KEYS.includes(key) && value && (key === 'q' || value !== 'all')))
}

export function readQuestionFilters(params) {
  return {
    paper: params.get('paper') || 'all',
    difficulty: params.get('difficulty') || 'all',
    source: params.get('source') || 'all',
    status: params.get('status') || 'all',
    query: (params.get('q') || '').trim().toLowerCase().split(/\s+/).filter(Boolean),
  }
}

export function paperSource(paper) {
  return paper?.year && paper.session && paper.component ? `${paper.year}/${paper.session}/${paper.component}` : ''
}

export function paperLabel(paper, includeCalculator = true) {
  if (!paper) return ''
  return [[paper.session, paper.year].filter(Boolean).join(' '), paper.component && `Paper ${paper.component}`,
    includeCalculator && typeof paper.calculatorAllowed === 'boolean' && (paper.calculatorAllowed ? 'Calculator' : 'Non-calculator')]
    .filter(Boolean).join(' · ')
}

export function matchesQuestionFilters(question, filters, subtopic = 'all') {
  if (subtopic !== 'all' && !question.subtopicCodes?.includes(subtopic)) return false
  if (filters.paper === 'calculator' && !question.paper?.calculatorAllowed) return false
  if (filters.paper === 'non-calculator' && question.paper?.calculatorAllowed) return false
  if (filters.difficulty !== 'all' && question.difficulty?.label !== filters.difficulty) return false
  if (filters.source !== 'all' && paperSource(question.paper) !== filters.source) return false
  if (!filters.query.length) return true
  const haystack = [question.title, question.id, question.number, `Q${question.number}`, paperLabel(question.paper), ...(question.subtopicCodes || [])].join(' ').toLowerCase()
  return filters.query.every((word) => haystack.includes(word))
}
