// @vitest-environment jsdom
// Home, Practice, Progress and the navigation, with every API call mocked: no network and no AI requests.
import { cleanup, configure, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import App from '../App.jsx'
import { getQuestionBank, getQuestionSummary } from '../api/content.js'
import { clearProgressCache } from '../api/progressCache.js'
import { getDashboardProgress, getOverview } from '../api/submissions.js'
import { dayKey } from '../utils/streak.js'

// Route changes wait for lazy imports as well as the mocked progress requests.
configure({ asyncUtilTimeout: 5000 })

vi.mock('../api/content.js', () => ({ getQuestionBank: vi.fn(), getQuestionSummary: vi.fn(), getQuestionPartSolution: vi.fn() }))
vi.mock('../api/submissions.js', async (original) => ({
  ...await original(), getDashboardProgress: vi.fn(), getOverview: vi.fn(),
}))
vi.mock('../auth/AuthContext.jsx', () => ({ useAuth: () => ({ configured: true, loading: false, session: { user: { email: 'student@example.com' } }, user: { email: 'student@example.com' }, signOut: vi.fn() }) }))

const question = (id, code, title, difficulty, parts = ['(a)'], outcomeCodes = [`${code}.1`]) => ({
  id, title, number: 3, total_marks: parts.length * 2, subtopicCodes: [code], difficulty: { label: difficulty }, localDraftOnly: false,
  capabilities: { saveResponses: true, submitResponses: true, uploads: false, aiTutor: true },
  paper: { year: 2024, session: 'May/June', component: '12', calculatorAllowed: false }, prompt: [],
  parts: parts.map((label) => ({ id: `${id}-${label.replace(/\W/g, '')}`, label, marks: 2, prompt: [], outcomeCodes })),
})
const questions = [
  question('qa', '2.1', 'Writing an expression', 'easy', ['(a)', '(b)']),
  question('qb', '2.2', 'Expanding brackets', 'medium'),
  question('qc', '2.2', 'Factorising', 'medium'),
  question('qf', '2.2', 'Simplifying terms', 'easy'),
  question('qd', '2.3', 'Adding fractions', 'easy'),
  question('qe', '2.4', 'Using indices', 'easy'),
]
const now = Date.now()
const hoursAgo = (hours) => new Date(now - hours * 3600000).toISOString()
const review = (part, awarded, created, independent = true) => ({ id: `r-${part}`, question_part_id: part, status: 'completed', outcome: 'marked',
  marks_awarded: awarded, marks_maximum: 2, attempt_number: 1, created_at: created, independent })

function renderAt(path) {
  return render(<MemoryRouter initialEntries={[path]}><App /></MemoryRouter>)
}
function returningStudent(extra = {}) {
  getDashboardProgress.mockResolvedValue({
    responses: [{ question_part_id: 'qa-b', has_work: true, submitted: false, updated_at: hoursAgo(0.1) }],
    assessments: [review('qa-a', 2, hoursAgo(1), false), review('qb-a', 0, hoursAgo(30)), review('qc-a', 1, hoursAgo(2)), review('qd-a', 2, hoursAgo(3))],
    ...extra,
  })
}

beforeEach(() => {
  vi.clearAllMocks()
  clearProgressCache()
  localStorage.clear()
  vi.spyOn(window, 'scrollTo').mockImplementation(() => {})
  getQuestionSummary.mockResolvedValue({ topic_counts: { 2: questions.length }, subtopic_counts: {} })
  getQuestionBank.mockResolvedValue({ questions })
  getDashboardProgress.mockResolvedValue({ responses: [], assessments: [] })
  // By default the all-topics summary is unavailable, as with an older backend: screens must still work.
  getOverview.mockRejectedValue(new Error('Not found'))
})

const topicRow = (topic, fields) => ({ topic, tried_questions: 0, checked_parts: 0, marks_awarded: 0, marks_maximum: 0, average: null,
  independent_full: 0, last_activity: null, mastery: null, level: null, trusted_skills: 0, ...fields })
// Two topics with questions; Algebra was practised last, today and yesterday.
function withOverview() {
  getQuestionSummary.mockResolvedValue({ topic_counts: { 1: 3, 2: questions.length }, subtopic_counts: {} })
  getOverview.mockResolvedValue({
    topics: [
      topicRow('1', { tried_questions: 1, checked_parts: 1, marks_awarded: 1, marks_maximum: 2, average: 50, last_activity: hoursAgo(80) }),
      topicRow('2', { tried_questions: 4, checked_parts: 4, marks_awarded: 5, marks_maximum: 8, average: 63, independent_full: 1,
        last_activity: hoursAgo(0.1), mastery: 0.6, level: 'developing', trusted_skills: 2 }),
    ],
    activity: [{ day: dayKey(now - 24 * 3600000), checks: 3 }, { day: dayKey(now), checks: 2 }],
    mistakes: { recurring: [{ id: 'sign_error_moving_terms', description: 'Moves a term to the other side of an equation without changing its sign',
      seen: 4, subtopic: '2.5', last_seen: hoursAgo(20) }], fixed: 1 },
  })
}
afterEach(() => { cleanup(); vi.restoreAllMocks() })

test('a new signed-in student gets easy first questions', async () => {
  renderAt('/')
  expect(await screen.findByRole('heading', { level: 1, name: 'Welcome to Math Mate' })).toBeTruthy()
  const start = screen.getByRole('region', { name: 'Your Next Steps' })
  expect(within(start).getAllByRole('link').map((link) => link.getAttribute('href')).filter((href) => href.includes('question='))).toEqual([
    '/topic/2/practice?subtopic=2.1&question=qa', '/topic/2/practice?subtopic=2.2&question=qf', '/topic/2/practice?subtopic=2.3&question=qd',
  ])
  const first = screen.getByRole('region', { name: 'Continue Learning' })
  expect(within(first).getByRole('heading', { name: 'Try your first question' })).toBeTruthy()
  expect(within(first).getByRole('link', { name: 'Start practising' }).getAttribute('href')).toBe('/topic/2/practice?subtopic=2.1&question=qa')
  // Without the all-topics summary no streak is guessed, and the topics still open.
  expect(screen.queryByRole('link', { name: /streak/ })).toBeNull()
  expect(within(screen.getByRole('region', { name: 'Topic mastery' })).getByRole('link', { name: /Algebra and graphs/ }).getAttribute('href')).toBe('/topic/2')
  expect(screen.getByRole('progressbar', { name: 'Daily practice goal' }).value).toBe(0)
  expect(within(screen.getByRole('region', { name: 'Learning stats' })).getByText('Check an answer to see your accuracy.')).toBeTruthy()
  expect(within(screen.getByRole('region', { name: 'Recent learning activity' })).getByText(/Saved or checked work will appear/)).toBeTruthy()
  expect(getDashboardProgress).toHaveBeenCalled()
})

test('a returning student sees where to continue, suggestions with reasons and their week', async () => {
  returningStudent()
  renderAt('/')
  const resume = await screen.findByRole('region', { name: 'Continue Learning' })
  expect(within(resume).getByRole('heading', { name: 'Writing an expression' })).toBeTruthy()
  expect(within(resume).getByText('(a) 2 of 2')).toBeTruthy()
  expect(within(resume).getByText('(b) Working saved, not checked yet')).toBeTruthy()
  expect(within(resume).getByRole('link', { name: 'Continue part (b)' }).getAttribute('href')).toBe('/topic/2/practice?subtopic=2.1&question=qa')

  const suggested = screen.getByRole('region', { name: 'Your Next Steps' })
  const cards = within(suggested).getAllByRole('link').filter((link) => link.getAttribute('href').includes('question='))
  expect(cards.map((card) => card.getAttribute('href').split('question=')[1])).toEqual(['qc', 'qf', 'qe'])
  expect(cards[0].textContent).toContain('You scored 1 of 2 last time.')
  expect(cards[1].textContent).toContain('Algebraic manipulation is your lowest-scoring subtopic so far, at 25%.')

  const side = screen.getByRole('complementary', { name: 'Your progress' })
  expect(within(side).getByRole('listitem', { name: 'Today, practised' })).toBeTruthy()
  expect(within(side).getByText('Days practised')).toBeTruthy()
  // The number of answers checked needs the all-topics summary.
  expect(within(side).queryByText('Answers checked')).toBeNull()
  expect(screen.getByRole('progressbar', { name: 'Daily practice goal' }).value).toBe(1)
  const recent = screen.getByRole('region', { name: 'Recent learning activity' })
  expect(within(recent).getByRole('link', { name: /Writing an expression.*Working saved/ }).getAttribute('href')).toBe('/topic/2/practice?subtopic=2.1&question=qa')
})

test('home keeps practice available and labels unknown progress when both summaries fail', async () => {
  getDashboardProgress.mockRejectedValue(new Error('Progress unavailable'))
  renderAt('/')
  const next = await screen.findByRole('region', { name: 'Your Next Steps' })
  expect(within(next).getByRole('link', { name: 'Browse all questions' }).getAttribute('href')).toBe('/topic/2')
  expect(screen.queryByRole('progressbar', { name: 'Daily practice goal' })).toBeNull()
  expect(screen.getByText('Today’s progress is unavailable.')).toBeTruthy()
  expect(screen.getByText('Learning stats are unavailable right now.')).toBeTruthy()
  expect(screen.getByText('Recent activity is unavailable right now.')).toBeTruthy()
})

test('with the all-topics summary, home opens the latest topic and shows the streak, a mistake and the syllabus', async () => {
  withOverview()
  returningStudent()
  renderAt('/')
  await screen.findByRole('region', { name: 'Continue Learning' })
  expect(getQuestionBank).toHaveBeenCalledWith('2')
  expect(getQuestionBank).not.toHaveBeenCalledWith('1')
  expect(screen.getByRole('link', { name: '2-day streak. Done for today.' }).getAttribute('href')).toBe('/progress')

  const side = screen.getByRole('complementary', { name: 'Your progress' })
  expect(within(side).getByText('Answers checked').nextSibling.textContent).toBe('5')
  const mistake = within(side).getByRole('region', { name: 'Mistake to watch' })
  expect(mistake.textContent).toContain('Moves a term to the other side of an equation without changing its sign')
  expect(mistake.textContent).toContain('Seen 4 times in your checked answers · 2.5 Equations')
  expect(within(mistake).getByRole('link', { name: 'Practise this' }).getAttribute('href')).toBe('/topic/2/2.5')

  const stats = within(side).getByRole('region', { name: 'Learning stats' })
  expect(within(stats).getByText('Questions attempted').nextSibling.textContent).toBe('5')
  expect(within(stats).getByText('Accuracy').nextSibling.textContent).toBe('60%')
  const syllabusMap = screen.getByRole('region', { name: 'Topic mastery' })
  const algebra = within(syllabusMap).getByRole('link', { name: /Algebra and graphs/ })
  expect(algebra.textContent).toContain('Current')
  expect(algebra.textContent).toContain('4 of 6 tried')
  expect(algebra.textContent).toContain('Developing')
  // A topic with marks but no trusted skill estimate shows its average instead of a level.
  expect(within(syllabusMap).getByRole('link', { name: /Number/ }).textContent).toContain('1 of 3 tried50% average')
  expect(syllabusMap.querySelectorAll('.hm-tile[aria-disabled="true"]')).toHaveLength(7)
})

test('the navigation marks the current section and is hidden in the workspace', { timeout: 15000 }, async () => {
  renderAt('/topic/2')
  const nav = await screen.findByRole('navigation', { name: 'Main' })
  expect(within(nav).getByRole('link', { name: 'Practice' }).getAttribute('aria-current')).toBe('page')
  expect(within(nav).getByRole('link', { name: 'Dashboard' }).getAttribute('aria-current')).toBeNull()
  expect(within(nav).getByRole('link', { name: 'Learn' }).getAttribute('aria-current')).toBeNull()
  cleanup()
  renderAt('/progress')
  expect(within(await screen.findByRole('navigation', { name: 'Main' })).getByRole('link', { name: 'My Progress' }).getAttribute('aria-current')).toBe('page')
  cleanup()
  renderAt('/topic/2/practice?question=qa')
  // The workspace is a large lazy-loaded page; give its first load room on a busy machine.
  await screen.findByRole('navigation', { name: 'Question navigation' }, { timeout: 10000 })
  expect(screen.queryByRole('navigation', { name: 'Main' })).toBeNull()
})

test('/practice opens the first topic with questions', async () => {
  renderAt('/practice')
  expect(await screen.findByRole('heading', { level: 2, name: 'Algebra and graphs' })).toBeTruthy()
  expect(screen.getByRole('link', { name: '2 Algebra and graphs' }).getAttribute('aria-current')).toBe('page')
})

test('practice lists every subtopic with progress and the focus area', async () => {
  returningStudent()
  renderAt('/topic/2')
  const topicCard = await screen.findByRole('region', { name: 'Algebra and graphs' })
  await within(topicCard).findByText('6 questions · 12 subtopics · You have tried 4')
  const manipulation = within(topicCard).getByRole('link', { name: /2\.2 Algebraic manipulation/ })
  expect(manipulation.textContent).toContain('Focus area')
  expect(manipulation.textContent).toContain('2 tried · 25%')
  expect(manipulation.getAttribute('href')).toBe('/topic/2/2.2')
  expect(within(topicCard).getByRole('link', { name: /2\.5 Equations/ }).textContent).toContain('Questions coming soon')
  const soon = [...document.querySelectorAll('.pr-topic[aria-disabled="true"]')].map((item) => item.textContent)
  expect(soon).toContain('1Number (coming soon)')
  expect(screen.queryByRole('link', { name: /Number/ })).toBeNull()
  expect(screen.getByText('Other topics are coming soon.')).toBeTruthy()
})

test('progress shows totals, weakest subtopics first and help-free full marks', async () => {
  returningStudent()
  renderAt('/progress')
  const tiles = await screen.findAllByRole('region', { name: /Questions tried|Average score|Full marks without help/ })
  // Help-free marks wait for the tutor history rather than guessing.
  await waitFor(() => expect(tiles.map((tile) => tile.querySelector('.pg-number').textContent)).toEqual(['4 of 6', '63%', '1']))
  const trend = screen.getByRole('region', { name: 'Accuracy over time' })
  expect(within(trend).getAllByRole('meter').some((meter) => meter.getAttribute('aria-valuetext').includes('marks'))).toBe(true)
  expect(screen.getByRole('region', { name: 'Questions completed' }).textContent).toContain('Independently1With tutor help0')
  const revision = screen.getByRole('region', { name: 'Recommended revision' })
  expect(within(revision).getByRole('link', { name: 'Practise this focus area' }).getAttribute('href')).toBe('/topic/2/2.2')
  const rows = within(screen.getByRole('table')).getAllByRole('row').slice(1)
  expect(rows.map((row) => row.cells[0].textContent)).toEqual(['2.2Algebraic manipulationFocus area', '2.1Introduction to algebra', '2.3Algebraic fractions'])
  // Without skill estimates from the learner model, the focus falls back to marks.
  expect(rows.map((row) => row.cells[3].textContent)).toEqual(['Too early to tell', 'Too early to tell', 'Too early to tell'])
  const recent = screen.getByRole('region', { name: 'Recent attempts' })
  const attempts = within(recent).getAllByRole('link')
  expect(attempts).toHaveLength(4)
  expect(attempts[0].textContent).toContain('Writing an expression · (a)')
  expect(attempts[0].textContent).toContain('With help')
  expect(attempts[1].textContent).toContain('Factorising')
  expect(attempts[1].textContent).toContain('Without help')
})

test('trusted skill estimates choose the focus area, the suggestion and the skill levels', async () => {
  const skill = (code, mastery, level, text = `Skill ${code}`) => ({ code, subtopic: code.split('.').slice(0, 2).join('.'), text, mastery, confidence: level ? 0.5 : 0.333, level, attempts: 2 })
  const fractions = 'Manipulate algebraic fractions, including adding, subtracting, multiplying and dividing them, and simplifying the result'
  getQuestionBank.mockResolvedValue({ questions: [...questions, question('qg', '2.3', 'Dividing fractions', 'medium')] })
  returningStudent({
    skills: [skill('2.2.1', 0.2, null), skill('2.3.1', 0.31, 'weak', fractions), skill('2.1.1', 0.82, 'strong')],
    subtopic_skills: [
      { code: '2.1', mastery: 0.82, level: 'strong', trusted_skills: 1, skills: 1 },
      { code: '2.2', mastery: null, level: null, trusted_skills: 0, skills: 1 },
      { code: '2.3', mastery: 0.31, level: 'weak', trusted_skills: 1, skills: 1 },
    ],
  })

  renderAt('/')
  const suggested = await screen.findByRole('region', { name: 'Your Next Steps' })
  const cards = within(suggested).getAllByRole('link').filter((link) => link.getAttribute('href').includes('question='))
  // The retry stays first; the untrusted 2.2 estimate is ignored; the weak 2.3 skill picks a new question.
  expect(cards.map((card) => card.getAttribute('href').split('question=')[1]).slice(0, 2)).toEqual(['qc', 'qg'])
  expect(cards[1].textContent).toContain('Practises your weakest skill so far: Manipulate algebraic fractions, including adding, subtracting, multiplying and…')
  cleanup()

  renderAt('/progress')
  const table = await screen.findByRole('table')
  const rows = within(table).getAllByRole('row').slice(1)
  expect(rows.map((row) => row.cells[0].textContent)).toEqual([
    '2.2Algebraic manipulation', '2.1Introduction to algebra',
    '2.3Algebraic fractionsFocus areaWeakest skill: Manipulate algebraic fractions, including adding, subtracting, multiplying and…'])
  expect(rows.map((row) => row.cells[3].textContent)).toEqual(['Too early to tell1 skill in Algebraic manipulation',
    'Strong1 skill in Introduction to algebra', 'Needs work1 skill in Algebraic fractions'])
  // Each subtopic opens to show the skills behind its level.
  const toggle = within(table).getByRole('button', { name: '1 skill in Algebraic fractions' })
  expect(toggle.getAttribute('aria-expanded')).toBe('false')
  fireEvent.click(toggle)
  expect(toggle.getAttribute('aria-expanded')).toBe('true')
  const skillList = within(table).getByRole('list', { name: 'Skills in Algebraic fractions' })
  expect(skillList.textContent).toBe(`${fractions}Needs work`)
  fireEvent.click(toggle)
  expect(within(table).queryByRole('list', { name: 'Skills in Algebraic fractions' })).toBeNull()
  cleanup()

  renderAt('/topic/2')
  const topicCard = await screen.findByRole('region', { name: 'Algebra and graphs' })
  await within(topicCard).findByText(/You have tried 4/)
  expect(within(topicCard).getByRole('link', { name: /2\.3 Algebraic fractions/ }).textContent).toContain('Focus area')
  expect(within(topicCard).getByRole('link', { name: /2\.2 Algebraic manipulation/ }).textContent).not.toContain('Focus area')
})

test('progress invites a new student to start', async () => {
  renderAt('/progress')
  expect(await screen.findByRole('heading', { name: 'Your progress will appear here' })).toBeTruthy()
  expect(screen.getByRole('link', { name: 'Start practising' }).getAttribute('href')).toBe('/topic/2')
  expect(getDashboardProgress).toHaveBeenCalled()
  expect(within(screen.getByRole('region', { name: 'Accuracy over time' })).queryByRole('meter')).toBeNull()
  expect(screen.getByText('Checked attempts will appear here.')).toBeTruthy()
  expect(screen.getByText('All-topic totals and weekly activity are unavailable right now.')).toBeTruthy()
})

test('progress reports when its compact projection is unavailable', async () => {
  returningStudent()
  getDashboardProgress.mockRejectedValue(new Error('offline'))
  renderAt('/progress')
  await waitFor(() => expect(screen.getByText('Your progress could not be loaded right now. Please try again later.')).toBeTruthy())
  expect(screen.queryByRole('region', { name: 'Full marks without help' })).toBeNull()
})

test('progress shows the streak, all-topics totals and mistakes, and switches topic with the tabs', async () => {
  withOverview()
  returningStudent()
  renderAt('/progress')
  // Opens the topic practised most recently.
  const tabs = await screen.findByRole('navigation', { name: 'Topics' })
  expect(within(tabs).getByRole('link', { name: '2 Algebra and graphs' }).getAttribute('aria-current')).toBe('true')
  await waitFor(() => expect(getDashboardProgress).toHaveBeenCalledWith('2'))

  const streak = screen.getByRole('region', { name: '2-day streak' })
  expect(streak.textContent).toContain('Done for today · Best 2 days')
  expect(within(streak).getByRole('img', { name: 'Practised on 2 days in the last 4 weeks' })).toBeTruthy()
  const overall = screen.getByRole('region', { name: 'All topics' })
  expect([...overall.querySelectorAll('dt')].map((term) => `${term.textContent}: ${term.nextSibling.textContent}`))
    .toEqual(['Questions tried: 5 of 9', 'Average score: 60%', 'Marks earned: 6 of 10', 'Full marks without help: 1'])
  const performance = screen.getByRole('region', { name: 'Topic performance' })
  expect(within(performance).getByRole('link', { name: /Algebra and graphs/ }).textContent).toContain('Developing')
  const mistakes = screen.getByRole('region', { name: 'Mistakes to watch' })
  expect(within(mistakes).getByRole('link', { name: 'Practise 2.5 Equations' }).getAttribute('href')).toBe('/topic/2/2.5')
  expect(mistakes.textContent).toContain('1 mistake put right so far')
  expect((await screen.findByRole('region', { name: 'Questions tried' })).querySelector('.pg-number').textContent).toBe('4 of 6')

  // The summary and the tabs stay on screen while the next topic loads.
  let finishCatalogue
  getQuestionBank.mockImplementationOnce(() => new Promise((resolve) => { finishCatalogue = resolve }))
  fireEvent.click(within(tabs).getByRole('link', { name: '1 Number' }))
  expect(within(tabs).getByRole('link', { name: '1 Number' }).getAttribute('aria-current')).toBe('true')
  expect(screen.getByRole('region', { name: 'All topics' })).toBeTruthy()
  expect(screen.getByRole('status', { name: 'Loading your progress' })).toBeTruthy()
  expect(screen.queryByRole('region', { name: 'Accuracy over time' })).toBeNull()
  await waitFor(() => expect(finishCatalogue).toBeTypeOf('function'))
  finishCatalogue({ questions })
  await waitFor(() => expect(getDashboardProgress).toHaveBeenCalledWith('1'))
})

test('with work in another topic, an unstarted topic invites practice instead of the new-student message', async () => {
  withOverview()
  renderAt('/progress?topic=1')
  expect(await screen.findByRole('heading', { name: 'You have not started Number yet' })).toBeTruthy()
  expect(screen.getByRole('link', { name: 'Start practising' }).getAttribute('href')).toBe('/topic/1')
  expect(screen.queryByRole('heading', { name: 'Your progress will appear here' })).toBeNull()
  expect(screen.getByRole('region', { name: 'All topics' })).toBeTruthy()
})

test('the account menu holds the theme switch and sign out', async () => {
  renderAt('/topic/2')
  const account = await screen.findByRole('button', { name: 'Account' })
  expect(screen.queryByRole('menu')).toBeNull()
  fireEvent.click(account)
  const menu = screen.getByRole('menu', { name: 'Account' })
  expect(menu.textContent).toContain('student@example.com')
  expect(within(menu).getAllByRole('menuitem').map((item) => item.textContent)).toEqual(['Dark mode', 'Sign out'])
  fireEvent.click(within(menu).getByRole('menuitem', { name: 'Dark mode' }))
  expect(document.documentElement.dataset.theme).toBe('dark')
  expect(within(menu).getByRole('menuitem', { name: 'Light mode' })).toBeTruthy()
  fireEvent.keyDown(document, { key: 'Escape' })
  expect(screen.queryByRole('menu')).toBeNull()
  expect(account.getAttribute('aria-expanded')).toBe('false')
})

