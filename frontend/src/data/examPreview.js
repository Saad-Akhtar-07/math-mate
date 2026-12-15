import { formulas } from './formulas.js'

// Fixed UI samples, with notation from the existing syllabus reference.
// These are not questions selected for, or scored as, an examination.
export const examPreviewItems = ['standard-form', 'straight-line', 'triangle-area'].map((id) => {
  const formula = formulas.find((item) => item.id === id)
  return { id, title: formula.title, subtopic: formula.subtopic, blocks: [{ type: 'formula', content: formula.latex }] }
})

export const previewDurations = [1, 5, 10]
