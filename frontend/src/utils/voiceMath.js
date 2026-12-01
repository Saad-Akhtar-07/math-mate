const GROUPING_WORDS = /\b(plus|minus|times|multiplied|divided|over)\b/i

export function mathDictationWarning(text) {
  const value = String(text || '').trim()
  if (!value) return ''
  if (/\b(over|divided by)\b.+\b(plus|minus)\b/i.test(value)) {
    return 'Check the fraction grouping. Say “open bracket” and “close bracket” when several terms belong together.'
  }
  if (/\bnegative\b.+\b(squared|cubed|power)\b/i.test(value)) {
    return 'Check whether the negative sign is inside or outside the power.'
  }
  if (/\b(open bracket|close bracket)\b/i.test(value) && !GROUPING_WORDS.test(value)) {
    return 'Check that Chrome captured every bracket correctly.'
  }
  return ''
}

