// These previews format existing statements in syllabus.js for revision.
// Full lessons can use the same block types and kind: 'lesson' once reviewed.
const triangleArea = String.raw`\text{Area}=\frac{1}{2}ab\sin C`

export const lessonMaterial = {
  '5.4': {
    kind: 'preview',
    blocks: [{ type: 'definition', title: 'Prism', text: 'A solid with a uniform cross-section.' }],
    check: { prompt: 'What feature does the syllabus use to define a prism?', answer: 'A uniform cross-section.' },
  },
  '6.3': {
    kind: 'preview',
    blocks: [{ type: 'formula', title: 'Area of a triangle', latex: triangleArea }],
    check: {
      prompt: 'Recall the area formula listed in this subtopic.',
      answer: `$${triangleArea}$`,
    },
  },
}
