// @vitest-environment jsdom
import { cleanup, configure, fireEvent, render, screen, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import App from '../App.jsx'

vi.mock('../auth/AuthContext.jsx', () => ({
  useAuth: () => ({ configured: true, loading: false, session: {}, user: { id: 'student', email: 'student@example.test' } }),
}))
vi.mock('../auth/supabase.js', () => ({ supabase: null }))
vi.mock('../hooks/useOverview.js', () => ({ default: () => ({ overview: null, loading: false }) }))
configure({ asyncUtilTimeout: 5000 })

// JSDOM versions without dialog methods still track the native open attribute.
if (!HTMLDialogElement.prototype.showModal) {
  HTMLDialogElement.prototype.showModal = function () { this.setAttribute('open', '') }
  HTMLDialogElement.prototype.close = function () { this.removeAttribute('open') }
}

function open(path = '/mock-exams') {
  render(<MemoryRouter initialEntries={[path]}><App /></MemoryRouter>)
}

async function start() {
  const setup = await screen.findByRole('region', { name: 'Exam setup' })
  fireEvent.change(within(setup).getByRole('combobox', { name: 'Preview duration' }), { target: { value: '1' } })
  fireEvent.click(within(setup).getByRole('button', { name: 'Start timed preview' }))
}

beforeEach(() => {
  localStorage.clear()
  vi.spyOn(window, 'scrollTo').mockImplementation(() => {})
})
afterEach(() => { cleanup(); vi.restoreAllMocks() })

test('setup shows unavailable exam settings and offers a separately labelled preview', async () => {
  open()
  const setup = await screen.findByRole('region', { name: 'Exam setup' })
  expect(within(setup).getByText('Unavailable until exam configurations are supplied.')).toBeTruthy()
  expect(within(setup).getByRole('combobox', { name: 'Preview duration' }).value).toBe('5')
  expect(within(screen.getByRole('navigation', { name: 'Main' })).getByRole('link', { name: 'Mock Exams' }).getAttribute('aria-current')).toBe('page')
})

test('working and flags stay attached to samples and finishing requires confirmation', async () => {
  open()
  await start()
  expect(screen.getByRole('timer').textContent).toBe('1:00')
  const workspace = screen.getByRole('region', { name: 'Timed workspace preview' })
  expect(workspace.querySelector('.katex-mathml math')).toBeTruthy()
  const navigation = within(workspace).getByRole('navigation', { name: 'Question navigation' })
  const working = within(workspace).getByRole('textbox', { name: 'Your working' })
  fireEvent.change(working, { target: { value: 'Sample working' } })
  expect(screen.getByText('Working kept for this preview only.')).toBeTruthy()
  fireEvent.click(within(workspace).getByRole('button', { name: 'Mark for review' }))
  expect(within(navigation).getByRole('button', { name: 'Sample 1 Answered · Flagged' })).toBeTruthy()
  fireEvent.click(within(workspace).getByRole('button', { name: 'Next sample' }))
  expect(working.value).toBe('')
  fireEvent.click(within(navigation).getByRole('button', { name: 'Sample 1 Answered · Flagged' }))
  expect(working.value).toBe('Sample working')

  const reviewButton = within(workspace).getByRole('button', { name: 'Review and finish' })
  fireEvent.click(reviewButton)
  const dialog = screen.getByRole('dialog', { name: 'Finish this preview?' })
  expect(within(dialog).getByText(/2 samples have no answer/)).toBeTruthy()
  fireEvent.click(within(dialog).getByRole('button', { name: 'Keep working' }))
  expect(working.value).toBe('Sample working')
  fireEvent.click(reviewButton)
  fireEvent.click(screen.getByRole('button', { name: 'Finish preview' }))
  const review = screen.getByRole('region', { name: 'Preview review' })
  expect(within(review).getByText('Unavailable. This preview is ungraded.')).toBeTruthy()
  expect(within(review).getByText('Sample working')).toBeTruthy()
  expect(screen.queryByRole('textbox')).toBeNull()
  expect(localStorage.length).toBe(0)
})

test('the countdown expires an open confirmation and shows ungraded review', async () => {
  open()
  await screen.findByRole('region', { name: 'Exam setup' })
  const startTime = Date.now()
  const clock = vi.spyOn(Date, 'now').mockReturnValue(startTime)
  await start()
  clock.mockReturnValue(startTime + 1000)
  fireEvent(document, new Event('visibilitychange'))
  expect(screen.getByRole('timer').textContent).toBe('0:59')
  fireEvent.click(screen.getByRole('button', { name: 'Review and finish' }))
  expect(screen.getByRole('dialog')).toBeTruthy()
  clock.mockReturnValue(startTime + 60_000)
  fireEvent(document, new Event('visibilitychange'))
  expect(screen.getByText('Time expired. The preview ended automatically.')).toBeTruthy()
  expect(screen.queryByRole('dialog')).toBeNull()
})

test.each(['workspace', 'review'])('a reloaded %s URL reports the interrupted preview', async (stage) => {
  open(`/mock-exams?stage=${stage}`)
  expect(await screen.findByText(/This preview ended when the page was left or refreshed/)).toBeTruthy()
  expect(screen.queryByRole('textbox')).toBeNull()
})
