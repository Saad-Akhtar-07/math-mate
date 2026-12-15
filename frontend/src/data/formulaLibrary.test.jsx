// @vitest-environment jsdom
import { cleanup, configure, fireEvent, render, screen, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import App from '../App.jsx'
import { formulas, triangleArea } from './formulas.js'
import { lessonMaterial } from './lessonMaterial.js'
import { syllabus } from './syllabus.js'

vi.mock('../auth/AuthContext.jsx', () => ({
  useAuth: () => ({ configured: true, loading: false, session: {}, user: { id: 'student', email: 'student@example.test' } }),
}))
vi.mock('../auth/supabase.js', () => ({ supabase: null }))
vi.mock('../hooks/useOverview.js', () => ({ default: () => ({ overview: null, loading: false }) }))

configure({ asyncUtilTimeout: 5000 })

function open(path = '/formula-library') {
  render(<MemoryRouter initialEntries={[path]}><App /></MemoryRouter>)
}

beforeEach(() => {
  localStorage.clear()
  vi.spyOn(window, 'scrollTo').mockImplementation(() => {})
})
afterEach(() => { cleanup(); vi.restoreAllMocks() })

test('each card cites an explicit statement in its syllabus subtopic', () => {
  const subtopics = new Map(syllabus.flatMap((topic) => topic.subtopics.map((item) => [item.code, item])))
  expect(new Set(formulas.map((card) => card.id)).size).toBe(formulas.length)
  for (const card of formulas) {
    const { notes, outcomes } = subtopics.get(card.subtopic)
    expect([...notes, ...outcomes].some((line) => line.includes(card.source)), card.id).toBe(true)
  }
  expect(lessonMaterial['6.3'].blocks[0].latex).toBe(triangleArea)
})

test('the library uses KaTeX for every equation and links cards to the syllabus', async () => {
  open()
  const list = await screen.findByRole('region', { name: 'Formula cards' })
  const items = within(list).getAllByRole('listitem')
  expect(items).toHaveLength(formulas.length)
  for (const item of items) {
    expect(item.querySelector('.fl-equation .katex-mathml math')).toBeTruthy()
    expect(item.querySelectorAll('.fl-variables .katex-mathml math').length).toBeGreaterThan(0)
    expect(item.querySelector('.katex-error')).toBeNull()
  }
  const triangle = within(list).getByRole('heading', { name: 'Area of a triangle' }).closest('li')
  expect(within(triangle).getByRole('link').getAttribute('href')).toBe('/learn/6/6.3')
  expect(within(triangle).getByText(/angle between those sides/)).toBeTruthy()
  const nav = screen.getByRole('navigation', { name: 'Main' })
  expect(within(nav).getByRole('link', { name: 'Formula Library' }).getAttribute('aria-current')).toBe('page')
})

test('search and category narrow the deck and distinguish unavailable formulas', async () => {
  open()
  await screen.findByRole('region', { name: 'Formula cards' })
  fireEvent.change(screen.getByRole('searchbox', { name: 'Search formulas' }), { target: { value: 'density' } })
  expect(screen.getByRole('status').textContent).toBe('1 formula found')
  fireEvent.change(screen.getByRole('combobox', { name: 'Topic' }), { target: { value: '5' } })
  expect(screen.getByRole('heading', { name: 'No formulas available for this topic yet' })).toBeTruthy()
  expect(screen.getByRole('button', { name: 'Study flashcards' }).disabled).toBe(true)
  fireEvent.click(screen.getByRole('button', { name: 'Clear filters' }))
  fireEvent.change(screen.getByRole('combobox', { name: 'Topic' }), { target: { value: '9' } })
  fireEvent.click(screen.getByRole('button', { name: 'Study flashcards' }))
  const study = screen.getByRole('region', { name: 'Flashcard study' })
  expect(within(study).getByRole('heading', { name: 'Frequency density' })).toBeTruthy()
  expect(within(study).getByRole('button', { name: 'Shuffle' }).disabled).toBe(true)
  expect(within(study).getByRole('button', { name: 'Next card' }).disabled).toBe(true)
  fireEvent.click(within(study).getByRole('button', { name: 'Back to library' }))
  expect(screen.getByRole('combobox', { name: 'Topic' }).value).toBe('9')
})

test('flashcards reveal maths, navigate, retain ratings through shuffle, and reset on exit', { timeout: 15000 }, async () => {
  vi.spyOn(Math, 'random').mockReturnValue(.99)
  open('/formula-library?mode=study')
  const study = await screen.findByRole('region', { name: 'Flashcard study' })
  const button = (name) => within(study).getByRole('button', { name })
  expect(within(study).getByRole('heading', { name: formulas[0].title })).toBeTruthy()
  expect(button('Previous card').disabled).toBe(true)
  expect(study.querySelector('.katex')).toBeNull()
  expect(within(study).queryByRole('button', { name: 'Know this' })).toBeNull()
  fireEvent.click(button('Reveal answer'))
  expect(button('Hide answer').getAttribute('aria-expanded')).toBe('true')
  expect(study.querySelector('.fl-equation .katex-mathml math')).toBeTruthy()
  fireEvent.click(button('Hide answer'))
  expect(study.querySelector('.katex')).toBeNull()
  fireEvent.click(button('Reveal answer'))
  fireEvent.click(button('Still learning'))
  expect(within(study).getByRole('heading', { name: formulas[1].title })).toBeTruthy()
  expect(study.querySelector('.katex')).toBeNull()
  fireEvent.click(button('Previous card'))
  fireEvent.click(button('Reveal answer'))
  expect(button('Still learning').getAttribute('aria-pressed')).toBe('true')
  fireEvent.click(button('Know this'))
  expect(within(study).getByRole('status').textContent).toContain('1 know this · 0 still learning')
  const beforeShuffle = within(study).getByRole('heading', { level: 3 }).textContent
  vi.spyOn(Math, 'random').mockReturnValue(0)
  fireEvent.click(button('Shuffle'))
  expect(within(study).getByRole('heading', { level: 3 }).textContent).not.toBe(beforeShuffle)
  expect(within(study).getByRole('status').textContent).toContain('1 know this')
  fireEvent.click(button('Next card'))
  expect(within(study).getByText(`Card 2 of ${formulas.length}`)).toBeTruthy()
  fireEvent.click(button('Back to library'))
  fireEvent.click(screen.getByRole('button', { name: 'Study flashcards' }))
  expect(screen.getByRole('status').textContent).toContain('0 know this · 0 still learning')
  expect(localStorage.length).toBe(0)
})
