// @vitest-environment jsdom
import { beforeEach, expect, test, vi } from 'vitest'
import { chunkSpeech, clearMathSpeechCacheForTests, prepareTutorSpeech } from '../services/mathSpeech.js'

beforeEach(() => clearMathSpeechCacheForTests())

test('plain tutor text is prepared without loading mathematical rules', async () => {
  await expect(prepareTutorSpeech('Think about the denominator.')).resolves.toEqual({
    segments: ['Think about the denominator.'],
    warning: '',
  })
})

test('nested LaTeX is converted into semantic English speech', async () => {
  const network = vi.spyOn(XMLHttpRequest.prototype, 'open')
  const prepared = await prepareTutorSpeech('Consider $125^{\\frac{1}{3}}$ and $\\frac{x+1}{x-1}$.')
  const speech = prepared.segments.join(' ')
  expect(speech).toMatch(/125/)
  expect(speech).toMatch(/third|fraction|power/i)
  expect(speech).toMatch(/numerator x plus 1/i)
  expect(speech).toMatch(/denominator x minus 1/i)
  expect(prepared.warning).toBe('')
  expect(network).not.toHaveBeenCalled()
  network.mockRestore()
})

test('invalid LaTeX is explicitly read literally instead of guessed', async () => {
  const prepared = await prepareTutorSpeech('Look at $\\notARealCommand{x}$.')
  expect(prepared.segments.join(' ')).toMatch(/could not be interpreted reliably/i)
  expect(prepared.warning).toMatch(/read literally/i)
})

test('roots, sums, integrals and matrices are handled as structured mathematics', async () => {
  const expressions = [
    String.raw`\sqrt[3]{x^2+4}`,
    String.raw`\sum_{i=1}^{n} i^2`,
    String.raw`\int_0^\infty e^{-x}\,dx`,
    String.raw`\begin{pmatrix}a & b \\ c & d\end{pmatrix}`,
  ]
  for (const expression of expressions) {
    const prepared = await prepareTutorSpeech(`$${expression}$`, 'mathspeak')
    expect(prepared.warning).toBe('')
    expect(prepared.segments.join(' ').length).toBeGreaterThan(2)
  }
})

test('long speech is divided into responsive device-sized chunks', () => {
  const chunks = chunkSpeech(`${'A useful sentence. '.repeat(40)}Finish.`)
  expect(chunks.length).toBeGreaterThan(1)
  expect(chunks.every((chunk) => chunk.length <= 260)).toBe(true)
})
