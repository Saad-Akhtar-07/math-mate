import katex from 'katex'
import { splitTutorContent } from '../utils/tutorText.js'

const speechCache = new Map()
const MAX_CACHE_ENTRIES = 100
const MAX_SEGMENT_LENGTH = 260

function remember(key, value) {
  if (speechCache.size >= MAX_CACHE_ENTRIES) speechCache.delete(speechCache.keys().next().value)
  speechCache.set(key, value)
  return value
}

function mathMLFor(latex) {
  const rendered = katex.renderToString(latex.trim(), {
    output: 'mathml',
    throwOnError: true,
    strict: 'error',
    trust: false,
    maxExpand: 100,
  })
  const start = rendered.indexOf('<math')
  const end = rendered.indexOf('</math>')
  if (start < 0 || end < 0) throw new Error('KaTeX did not produce MathML.')
  return rendered.slice(start, end + '</math>'.length)
}

function cleanPlainText(text) {
  return text
    .replace(/https?:\/\/\S+/g, 'link')
    .replace(/[*_`#]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
}

function literalMath(latex) {
  return String(latex || '')
    .replace(/\\/g, ' backslash ')
    .replace(/\{/g, ' open brace ')
    .replace(/\}/g, ' close brace ')
    .replace(/\^/g, ' caret ')
    .replace(/_/g, ' subscript ')
    .replace(/\s+/g, ' ')
    .trim()
}

function splitLongText(text, maximum = MAX_SEGMENT_LENGTH) {
  if (text.length <= maximum) return [text]
  const words = text.split(/\s+/)
  const chunks = []
  let current = ''
  for (const word of words) {
    if (current && `${current} ${word}`.length > maximum) {
      chunks.push(current)
      current = word
    } else current = current ? `${current} ${word}` : word
  }
  if (current) chunks.push(current)
  return chunks
}

export function chunkSpeech(text) {
  const value = cleanPlainText(text)
  if (!value) return []
  const sentences = value.match(/[^.!?]+[.!?]+|[^.!?]+$/g) || [value]
  const chunks = []
  let current = ''
  for (const sentence of sentences.map((item) => item.trim()).filter(Boolean)) {
    if (sentence.length > MAX_SEGMENT_LENGTH) {
      if (current) chunks.push(current)
      chunks.push(...splitLongText(sentence))
      current = ''
    } else if (current && `${current} ${sentence}`.length > MAX_SEGMENT_LENGTH) {
      chunks.push(current)
      current = sentence
    } else current = current ? `${current} ${sentence}` : sentence
  }
  if (current) chunks.push(current)
  return chunks
}

async function buildTutorSpeech(text, domain) {
  const nodes = splitTutorContent(text)
  const spoken = []
  let failedMath = 0
  let engineModule
  for (const node of nodes) {
    if (node.type === 'text') {
      const plain = cleanPlainText(node.value)
      if (plain) spoken.push(plain)
      continue
    }
    try {
      engineModule ||= await import('./speechRuleEngine.js')
      spoken.push(await engineModule.speakMathML(mathMLFor(node.value), domain))
    } catch (_error) {
      failedMath++
      spoken.push(`This expression could not be interpreted reliably. Reading it literally: ${literalMath(node.value)}.`)
    }
  }

  return {
    segments: chunkSpeech(spoken.join(' ')),
    warning: failedMath
      ? `${failedMath} mathematical ${failedMath === 1 ? 'expression was' : 'expressions were'} read literally because the notation could not be interpreted safely.`
      : '',
  }
}

export function prepareTutorSpeech(text, domain = 'clearspeak') {
  const cacheKey = `${domain}\u0000${text}`
  if (speechCache.has(cacheKey)) return speechCache.get(cacheKey)
  const pending = buildTutorSpeech(text, domain).catch((error) => {
    speechCache.delete(cacheKey)
    throw error
  })
  return remember(cacheKey, pending)
}

export async function warmMathSpeech() {
  const engine = await import('./speechRuleEngine.js')
  await engine.warmSpeechEngine()
}

export function clearMathSpeechCacheForTests() {
  speechCache.clear()
}
