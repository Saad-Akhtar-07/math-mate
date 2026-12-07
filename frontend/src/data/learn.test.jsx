// @vitest-environment jsdom
import { cleanup, configure, fireEvent, render, screen, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import App from '../App.jsx'
import LessonMaterial from '../components/notes/LessonMaterial.jsx'
import { syllabus } from './syllabus.js'
import { lessonMaterial } from './lessonMaterial.js'

configure({ asyncUtilTimeout: 5000 })

const account = vi.hoisted(() => ({ id: 'learn-student' }))
vi.mock('../auth/AuthContext.jsx', () => ({
  useAuth: () => ({
    configured: true,
    loading: false,
    session: account.id ? { user: { id: account.id } } : null,
    user: account.id ? { id: account.id, email: 'student@example.test' } : null,
  }),
}))
vi.mock('../auth/supabase.js', () => ({ supabase: null, getAccessToken: vi.fn() }))
vi.mock('../hooks/useOverview.js', () => ({ default: () => ({
  overview: { topics: [{ topic: '6', tried_questions: 3, level: 'developing' }], activity: [] },
  loading: false,
}) }))

function open(path) {
  render(<MemoryRouter initialEntries={[path]}><App /></MemoryRouter>)
}

beforeEach(() => {
  account.id = 'learn-student'
  localStorage.clear()
  vi.spyOn(window, 'scrollTo').mockImplementation(() => {})
})
afterEach(() => { cleanup(); vi.restoreAllMocks() })

test('catalogue leads to official objectives, a lesson preview, and the matching practice list', { timeout: 15000 }, async () => {
  open('/learn')
  await screen.findByRole('heading', { name: 'Learn', level: 1 })
  const nav = screen.getByRole('navigation', { name: 'Main' })
  expect(within(nav).getByRole('link', { name: 'Learn' }).getAttribute('aria-current')).toBe('page')
  expect(within(nav).getByRole('link', { name: 'Practice' }).getAttribute('aria-current')).toBeNull()
  const catalogue = screen.getByRole('list', { name: 'Syllabus topics' })
  expect(within(catalogue).getAllByRole('link')).toHaveLength(syllabus.length)
  const trigonometry = within(catalogue).getByRole('link', { name: /Trigonometry.*4 subtopics/ })
  expect(trigonometry.textContent).toContain('3 questions attempted')
  fireEvent.click(trigonometry)
  const objectives = await screen.findByRole('region', { name: 'Learning objectives' })
  const nonRight = syllabus.find((topic) => topic.number === '6').subtopics.find((item) => item.code === '6.3')
  expect(within(objectives).getByText(nonRight.outcomes[1])).toBeTruthy()
  fireEvent.click(within(screen.getByRole('navigation', { name: 'Subtopics' })).getByRole('link', { name: /6.3 Non-right-angled triangles/ }))
  expect(await screen.findByRole('heading', { name: nonRight.title, level: 1 })).toBeTruthy()
  expect(screen.getByRole('link', { name: 'Practise this subtopic' }).getAttribute('href')).toBe('/topic/6/6.3')
  expect(screen.getByRole('region', { name: 'Syllabus preview' }).querySelector('.math-display-wrapper .katex')).toBeTruthy()
})

test('a preview can be resumed, checked, and reviewed for the current account only', { timeout: 15000 }, async () => {
  open('/learn/5/5.4')
  await screen.findByRole('heading', { name: 'Surface area and volume', level: 1 })
  cleanup()
  open('/learn')
  const resume = await screen.findByRole('region', { name: 'Resume learning' })
  fireEvent.click(within(resume).getByRole('link', { name: 'Open preview' }))
  const check = await screen.findByRole('region', { name: 'Concept check' })
  const reveal = within(check).getByRole('button', { name: 'Reveal answer' })
  const answer = document.getElementById(reveal.getAttribute('aria-controls'))
  expect(answer.hidden).toBe(true)
  fireEvent.click(reveal)
  expect(answer.hidden).toBe(false)
  expect(answer.textContent).toBe('A uniform cross-section.')
  fireEvent.click(within(check).getByRole('button', { name: 'Hide answer' }))
  expect(answer.hidden).toBe(true)
  fireEvent.click(screen.getByRole('button', { name: 'Mark preview reviewed' }))
  expect(screen.getByRole('status').textContent).toBe('Progress saved on this device.')
  cleanup()
  open('/learn/5/5.4')
  const preview = await screen.findByRole('region', { name: 'Syllabus preview' })
  expect(within(preview).getByText('Preview reviewed')).toBeTruthy()
  expect(within(preview).queryByText('Lesson complete')).toBeNull()
  cleanup()
  account.id = 'another-student'
  open('/learn/5/5.4')
  expect(await screen.findByRole('button', { name: 'Mark preview reviewed' })).toBeTruthy()
})

test('an unavailable lesson still shows syllabus objectives and does not create progress', async () => {
  open('/learn/1/1.1')
  expect(await screen.findByRole('heading', { name: 'Full lesson unavailable' })).toBeTruthy()
  expect(screen.getByRole('heading', { name: 'Learning objectives' })).toBeTruthy()
  expect(screen.queryByRole('button', { name: /Mark .* (complete|reviewed)/ })).toBeNull()
  expect(localStorage.getItem('math-mate-learn-v1:learn-student')).toBeNull()
})

test('a mismatched topic and subtopic is a 404', async () => {
  open('/learn/1/5.4')
  expect(await screen.findByRole('heading', { name: 'This page could not be found.' })).toBeTruthy()
})

test('a signed-out lesson deep link goes through the existing sign-in gate', async () => {
  account.id = null
  open('/learn/6/6.3')
  expect(await screen.findByLabelText('Email address')).toBeTruthy()
  expect(screen.queryByRole('heading', { name: 'Non-right-angled triangles' })).toBeNull()
})

test('reviewed lesson templates can render ordered steps and preserve an explicit completion action', () => {
  const onComplete = vi.fn()
  render(<LessonMaterial material={{ kind: 'lesson', blocks: [
    lessonMaterial['5.4'].blocks[0],
    { type: 'example', title: 'Template test example', prompt: 'Fixture prompt', steps: ['First fixture step', 'Second fixture step'] },
    { type: 'visual', content: { type: 'coordinate_axes', grid: true } },
    { type: 'mistake', text: 'Fixture callout' },
  ] }} complete={false} onComplete={onComplete} />)
  const example = screen.getByRole('heading', { name: 'Template test example' }).closest('section')
  expect(within(example).getAllByRole('listitem').map((item) => item.textContent)).toEqual(['First fixture step', 'Second fixture step'])
  expect(screen.getByRole('img', { name: 'Coordinate axes for sketch response' })).toBeTruthy()
  expect(screen.getByRole('heading', { name: 'Common mistake' })).toBeTruthy()
  expect(onComplete).not.toHaveBeenCalled()
  fireEvent.click(screen.getByRole('button', { name: 'Mark lesson complete' }))
  expect(onComplete).toHaveBeenCalledOnce()
})
