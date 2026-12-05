// Model text marks maths with $...$; models sometimes use $$...$$, \(...\) or \[...\] instead.
export function normaliseMath(text) {
  return text
    .replace(/\$\$([^$]+)\$\$/g, (_, math) => `$${math}$`)
    .replace(/\\\(([\s\S]+?)\\\)/g, (_, math) => `$${math}$`)
    .replace(/\\\[([\s\S]+?)\\\]/g, (_, math) => `$${math}$`)
}

// Keep visual rendering and read-aloud on the same interpretation of mixed
// tutor text. A math node contains only the LaTeX between its delimiters.
export function splitTutorContent(text) {
  if (!text || typeof text !== 'string') return []
  return normaliseMath(text)
    .split(/(\$[^$]+\$)/g)
    .filter(Boolean)
    .map((value) => value.startsWith('$') && value.endsWith('$') && value.length > 2
      ? { type: 'math', value: value.slice(1, -1) }
      : { type: 'text', value })
}

export function hasMathContent(text) {
  return splitTutorContent(text).some((node) => node.type === 'math')
}
