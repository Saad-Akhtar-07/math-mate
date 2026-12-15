// @vitest-environment jsdom
import { cleanup, configure, fireEvent, render, screen, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { getQuestionBank, getQuestionDetail, getQuestionPartSolution, getQuestionSummary } from '../api/content.js'
import { clearProgressCache } from '../api/progressCache.js'
import { getOverview, getTutorReviews, requestTutorReview } from '../api/submissions.js'
import App from '../App.jsx'

vi.mock('../api/content.js', () => ({
  getQuestionSummary: vi.fn(), getQuestionBank: vi.fn(),
  getQuestionDetail: vi.fn(), getQuestionPartSolution: vi.fn(),
}))
vi.mock('../api/submissions.js', () => ({ getOverview: vi.fn(), getTutorReviews: vi.fn(), requestTutorReview: vi.fn() }))
vi.mock('../auth/AuthContext.jsx', () => ({
  useAuth: () => ({ configured: true, loading: false, session: {}, user: { id: 'student', email: 'student@example.test' } }),
}))
vi.mock('../auth/supabase.js', () => ({ supabase: null }))

configure({ asyncUtilTimeout: 5000 })
const questions = [
  { id: '4024-example-1', title: 'Reading a graph', subtopicCodes: ['2.10'], number: 4, difficulty: { label: 'easy' }, parts: [{ id: 'example-1-b', label: '(b)' }] },
  { id: '4024-example-2', title: 'Rearranging equations', subtopicCodes: ['2.5'], number: 8, difficulty: { label: 'hard' }, parts: [{ id: 'example-2-a', label: '(a)' }] },
]
const review = (id, partId, earned, fields = {}) => ({
  id, question_part_id: partId, status: 'completed', outcome: 'marked', marks_awarded: earned, marks_maximum: 3,
  attempt_number: 1, created_at: '2026-12-05T12:00:00Z', ...fields,
})

function open(path) {
  render(<MemoryRouter initialEntries={[path]}><App /></MemoryRouter>)
}

beforeEach(() => {
  vi.resetAllMocks()
  clearProgressCache()
  vi.spyOn(window, 'scrollTo').mockImplementation(() => {})
  getQuestionSummary.mockResolvedValue({ topic_counts: { 2: 2 } })
  getQuestionBank.mockImplementation(async (topic) => ({ questions: topic === '2' ? questions : [] }))
  getTutorReviews.mockImplementation(async (topic) => topic === '2' ? [
    review('missed', 'example-2-a', 0),
    review('partial', 'example-1-b', 1, { what_i_read: 'Read: x = 8', feedback: 'Check the intercept.' }),
    review('complete', 'example-1-b', 3),
    review('unreadable', 'example-1-b', 0, { outcome: 'unreadable' }),
    review('pending', 'example-2-a', 0, { status: 'pending' }),
  ] : [])
  getOverview.mockResolvedValue({
    topics: [], activity: [], mistakes: { recurring: [{ id: 'recorded', description: 'Recorded misconception', subtopic: '2.5', seen: 3 }], fixed: 0 },
  })
  getQuestionDetail.mockResolvedValue({ prompt: [{ type: 'paragraph', content: 'Study the graph.' }],
    parts: [{ id: 'example-1-b', prompt: [{ type: 'paragraph', content: 'Find the intercept.' }] }] })
  getQuestionPartSolution.mockResolvedValue({ answer: 'Intercept: $2$', marking_points: [] })
})
afterEach(() => { cleanup(); vi.restoreAllMocks() })

test('the saved collection exposes its pending state instead of a fabricated collection', async () => {
  open('/saved-questions')
  expect(await screen.findByRole('heading', { name: 'Bookmarks are not available yet' })).toBeTruthy()
  expect(screen.getByRole('searchbox', { name: 'Search questions' }).closest('fieldset').disabled).toBe(true)
  expect(screen.getByRole('link', { name: 'Browse practice' }).getAttribute('href')).toBe('/practice')
  const nav = screen.getByRole('navigation', { name: 'Main' })
  expect(within(nav).getByRole('link', { name: 'Saved Questions' }).getAttribute('aria-current')).toBe('page')
  expect(getTutorReviews).not.toHaveBeenCalled()
})

test('the notebook filters actual below-full-mark attempts by metadata and topic', { timeout: 15000 }, async () => {
  open('/mistake-notebook')
  const list = await screen.findByRole('region', { name: 'Attempts to review' })
  expect(await within(list).findByText('2 matches')).toBeTruthy()
  expect(within(list).getByText('Partially correct · 1 / 3 marks')).toBeTruthy()
  expect(within(list).getByText('Incorrect · 0 / 3 marks')).toBeTruthy()
  expect(within(list).queryByText('Recorded misconception')).toBeNull()
  expect(screen.getByRole('region', { name: 'Recurring misconceptions' }).textContent).toContain('Recorded misconception')

  fireEvent.change(screen.getByRole('searchbox', { name: 'Search questions' }), { target: { value: 'graph' } })
  expect(within(list).getByText('1 match')).toBeTruthy()
  fireEvent.change(screen.getByRole('combobox', { name: 'Difficulty' }), { target: { value: 'hard' } })
  expect(within(list).getByText('No attempts match these filters')).toBeTruthy()
  fireEvent.click(within(list).getByRole('button', { name: 'Clear filters' }))
  expect(within(list).getByText('2 matches')).toBeTruthy()
  fireEvent.change(screen.getByRole('combobox', { name: 'Topic' }), { target: { value: '1' } })
  expect(await within(list).findByText('No mistakes to review in this topic')).toBeTruthy()
  expect(getTutorReviews).toHaveBeenCalledWith('1')
})

test('review loads the matching question and answer, labels marker transcription, and preserves original IDs', async () => {
  open('/mistake-notebook?topic=2&q=graph')
  const retry = await screen.findByRole('link', { name: 'Retry question' })
  expect(retry.getAttribute('href')).toBe('/topic/2/practice?subtopic=2.10&question=4024-example-1&part=example-1-b')
  expect(getQuestionPartSolution).not.toHaveBeenCalled()
  fireEvent.click(screen.getByRole('button', { name: 'Review attempt' }))
  expect(await screen.findByText('Find the intercept.')).toBeTruthy()
  expect(screen.getByText('Study the graph.')).toBeTruthy()
  expect(screen.getByText('Marker’s reading of this attempt')).toBeTruthy()
  expect(screen.getByText('Read: x = 8')).toBeTruthy()
  expect(screen.getByText('Check the intercept.')).toBeTruthy()
  expect(await screen.findByText('Intercept:', { exact: false })).toBeTruthy()
  expect(getQuestionDetail).toHaveBeenCalledWith('4024-example-1')
  expect(getQuestionPartSolution).toHaveBeenCalledWith('example-1-b')
  expect(requestTutorReview).not.toHaveBeenCalled()
})

test('an assessment error offers a retry and does not look like an empty notebook', async () => {
  getTutorReviews.mockRejectedValueOnce(new Error('Offline'))
  open('/mistake-notebook?topic=2')
  expect(await screen.findByText('Attempts could not be loaded')).toBeTruthy()
  expect(screen.queryByText('No mistakes to review in this topic')).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: 'Try again' }))
  expect(await screen.findByText('2 matches')).toBeTruthy()
})
