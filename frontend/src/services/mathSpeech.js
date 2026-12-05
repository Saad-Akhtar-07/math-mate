import katex from 'katex'
import { splitTutorContent } from '../utils/tutorText.js'

const speechCache = new Map()
const MAX_CACHE_ENTRIES = 100
// Chrome's network voices can stop silently after about 15 seconds of speech.
// Spoken maths is long, so segments stay well under that at 0.8x speed.
const MAX_SEGMENT_LENGTH = 160
// Marks a line break in the tutor text; it becomes a spoken pause.
const LINE_BREAK = Symbol('line-break')

function remember(key, value) {
  if (speechCache.size >= MAX_CACHE_ENTRIES) speechCache.delete(speechCache.keys().next().value)
  speechCache.set(key, value)
  return value
}

// Notation that renders correctly but that the speech rules read badly.
function speakableLatex(latex) {
  return latex.trim().replace(/\^\s*(?:\{\s*\\circ\s*\}|\\circ\b)/g, '°')
}

function mathMLFor(latex) {
  // Same tolerance as the on-screen renderer, so anything the student can see
  // rendered is also read structurally rather than falling back.
  const rendered = katex.renderToString(speakableLatex(latex), {
    output: 'mathml',
    throwOnError: true,
    strict: 'ignore',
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

const LATEX_WORDS = {
  times: 'times', cdot: 'times', div: 'divided by', pm: 'plus or minus', mp: 'minus or plus',
  le: 'is less than or equal to', leq: 'is less than or equal to', ge: 'is greater than or equal to',
  geq: 'is greater than or equal to', ne: 'is not equal to', neq: 'is not equal to', approx: 'is approximately',
  lt: 'is less than', gt: 'is greater than', infty: 'infinity', circ: 'degrees', degree: 'degrees',
  pi: 'pi', theta: 'theta', alpha: 'alpha', beta: 'beta', angle: 'angle', triangle: 'triangle', percent: 'percent',
}

// Best-effort reading for notation KaTeX cannot parse. It avoids reading
// markup characters such as backslashes and braces aloud.
function approximateMath(latex) {
  let value = String(latex || '')
  for (let pass = 0; pass < 4; pass++) {
    value = value
      .replace(/\\[dt]?frac\s*\{([^{}]*)\}\s*\{([^{}]*)\}/g, ' $1 over $2 ')
      .replace(/\\sqrt\s*\{([^{}]*)\}/g, ' the square root of $1 ')
  }
  return value
    .replace(/\^\s*\{?\s*2\s*\}?(?![\d])/g, ' squared ')
    .replace(/\^\s*\{?\s*3\s*\}?(?![\d])/g, ' cubed ')
    .replace(/\^/g, ' to the power ')
    .replace(/_/g, ' sub ')
    .replace(/\\%/g, ' percent ')
    .replace(/\\([a-zA-Z]+)/g, (_, name) => ` ${LATEX_WORDS[name] || ''} `)
    .replace(/<=|≤/g, ' is less than or equal to ')
    .replace(/>=|≥/g, ' is greater than or equal to ')
    .replace(/</g, ' is less than ')
    .replace(/>/g, ' is greater than ')
    .replace(/=/g, ' equals ')
    .replace(/\+/g, ' plus ')
    .replace(/-/g, ' minus ')
    .replace(/[{}&\\]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

// Split at clause boundaries first, then between words.
function splitLongText(text, maximum = MAX_SEGMENT_LENGTH) {
  const pieces = []
  for (const clause of text.split(/(?<=[,;:])\s+/)) {
    if (clause.length <= maximum) pieces.push(clause)
    else pieces.push(...clause.split(/\s+/))
  }
  const chunks = []
  let current = ''
  for (const piece of pieces) {
    if (current && `${current} ${piece}`.length > maximum) {
      chunks.push(current)
      current = piece
    } else current = current ? `${current} ${piece}` : piece
  }
  if (current) chunks.push(current)
  return chunks
}

export function chunkSpeech(text) {
  const value = cleanPlainText(text)
  if (!value) return []
  // A full stop only ends a sentence when whitespace follows, so decimals such
  // as 3.5 stay together.
  const sentences = value.split(/(?<=[.!?])\s+/)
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

// Join spoken pieces, turning each line break into the end of a sentence so
// separate lines of working are heard as separate lines.
function joinSpoken(pieces) {
  let output = ''
  for (const piece of pieces) {
    if (piece === LINE_BREAK) {
      output = output.trimEnd()
      if (output && !/[.!?:;,]$/.test(output)) output += '.'
    } else output = output ? `${output} ${piece}` : piece
  }
  return output.replace(/\s+([,.;:!?])(?=\s|$)/g, '$1')
}

async function buildTutorSpeech(text, domain) {
  const nodes = splitTutorContent(text)
  const spoken = []
  let failedMath = 0
  let engineModule
  for (const node of nodes) {
    if (node.type === 'text') {
      node.value.split('\n').forEach((line, index) => {
        if (index > 0) spoken.push(LINE_BREAK)
        const plain = cleanPlainText(line)
        if (plain) spoken.push(plain)
      })
      continue
    }
    try {
      engineModule ||= await import('./speechRuleEngine.js')
      spoken.push(await engineModule.speakMathML(mathMLFor(node.value), domain))
    } catch (_error) {
      failedMath++
      spoken.push(approximateMath(node.value) || 'an expression shown on screen')
    }
  }

  return {
    segments: chunkSpeech(joinSpoken(spoken)),
    warning: failedMath
      ? `${failedMath} mathematical ${failedMath === 1 ? 'expression was' : 'expressions were'} read approximately because the notation could not be interpreted. Check the reply on screen.`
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
