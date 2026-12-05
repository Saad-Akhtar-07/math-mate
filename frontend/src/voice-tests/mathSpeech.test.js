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

test('unparseable LaTeX is read approximately without reading markup aloud', async () => {
  const prepared = await prepareTutorSpeech(String.raw`Look at $\frac{1}{2} \notARealCommand{x}$.`)
  const speech = prepared.segments.join(' ')
  expect(speech).toMatch(/1 over 2/)
  expect(speech).not.toMatch(/backslash|brace|caret/i)
  expect(prepared.warning).toMatch(/read approximately/i)
})

test('each line of working is spoken as its own sentence', async () => {
  const prepared = await prepareTutorSpeech('Start here:\n$2x + 3 = 11$\n$2x = 8$\nNow divide by 2')
  const speech = prepared.segments.join(' ')
  expect(speech).toMatch(/Start here: 2 x plus 3 equals 11\. 2 x equals 8\. Now divide by 2/)
})

test('decimals are never split into separate sentences', async () => {
  const prepared = await prepareTutorSpeech(String.raw`The area is 3.5 cm. Then $3.5 \times 2 = 7$.`)
  const speech = prepared.segments.join(' ')
  expect(speech).not.toMatch(/3\. 5/)
  expect(speech.match(/3\.5/g)).toHaveLength(2)
})

test('degree signs and display delimiters are read as maths', async () => {
  const prepared = await prepareTutorSpeech(String.raw`Angle $x = 90^\circ$ and $y = 30^{\circ}$, then \[2x = 8\].`)
  const speech = prepared.segments.join(' ')
  expect(speech.match(/degrees/g)).toHaveLength(2)
  expect(speech).not.toMatch(/composed|ring|\\\[/)
  expect(speech).toMatch(/2 x equals 8/)
  expect(prepared.warning).toBe('')
})

test('rendering-tolerated notation such as unicode in maths is not treated as a failure', async () => {
  const prepared = await prepareTutorSpeech(String.raw`It costs $\text{£}5$ and $x ≤ 7$.`)
  expect(prepared.warning).toBe('')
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
  expect(chunks.every((chunk) => chunk.length <= 160)).toBe(true)
  const source = `${'word '.repeat(30)}, then ${'more '.repeat(30)}`
  const longClause = chunkSpeech(source)
  expect(longClause.every((chunk) => chunk.length <= 160)).toBe(true)
  expect(longClause.join(' ')).toBe(source.replace(/\s+/g, ' ').trim())
})
