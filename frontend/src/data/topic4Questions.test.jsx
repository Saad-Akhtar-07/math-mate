import { renderToStaticMarkup } from 'react-dom/server'
import { readFileSync, readdirSync } from 'node:fs'
import { expect, test } from 'vitest'
import ContentBlockRenderer from '../components/question-renderer/ContentBlockRenderer.jsx'
import { getPaperCounts, getSubtopicQuestions, getTopicQuestions } from './questionBanks.js'
import { syllabus } from './syllabus.js'

const topic4Directory = new URL('../../../data/topic-4-geometry/', import.meta.url)

function sourcePapers() {
  return readdirSync(topic4Directory)
    .filter((name) => name.endsWith('_geometry.json'))
    .map((name) => JSON.parse(readFileSync(new URL(name, topic4Directory), 'utf8')))
}

test('the complete Topic 4 bank is organised and browsable by subtopic and paper type', () => {
  const papers = sourcePapers()
  const calculatorPapers = papers.filter((paper) => paper.collection.source.calculator_allowed)
  const nonCalculatorPapers = papers.filter((paper) => !paper.collection.source.calculator_allowed)
  const questions = getTopicQuestions('4')
  const expectedCount = papers.reduce((sum, paper) => sum + paper.questions.length, 0)
  const subtopics = syllabus.find((topic) => topic.number === '4').subtopics

  expect(papers).toHaveLength(32)
  expect(calculatorPapers).toHaveLength(16)
  expect(nonCalculatorPapers).toHaveLength(16)
  expect(questions).toHaveLength(expectedCount)
  expect(new Set(questions.map((question) => question.id)).size).toBe(expectedCount)
  expect(questions.every((question) => question.id.includes('-t4-'))).toBe(true)
  expect(getPaperCounts('4').calculator).toBe(calculatorPapers.reduce((sum, paper) => sum + paper.questions.length, 0))
  expect(getPaperCounts('4').nonCalculator).toBe(nonCalculatorPapers.reduce((sum, paper) => sum + paper.questions.length, 0))

  for (const question of questions) {
    expect(question.parts.length, question.id).toBeGreaterThan(0)
    expect(question.subtopicCodes.length, question.id).toBeGreaterThan(0)
    for (const code of question.subtopicCodes) {
      expect(subtopics.some((subtopic) => subtopic.code === code), question.id).toBe(true)
      expect(getSubtopicQuestions(code).some((item) => item.id === question.id)).toBe(true)
    }
  }
})

test('every Topic 4 question content block renders cleanly', () => {
  for (const question of getTopicQuestions('4')) {
    const blocks = [...question.prompt, ...question.parts.flatMap((part) => part.prompt)]
    expect(blocks.length, `${question.id} has no question content`).toBeGreaterThan(0)
    for (const block of blocks) {
      const markup = renderToStaticMarkup(<ContentBlockRenderer block={block} />)
      expect(markup, `${question.id}: ${block.type}`).not.toContain('unsupported-block')
      expect(markup, `${question.id}: ${block.type} contains invalid maths`).not.toContain('class="math-error"')
      expect(markup, `${question.id}: ${block.type} contains invalid coordinates`).not.toContain('NaN')
      expect(markup, `${question.id}: ${block.type} contains broken characters`).not.toMatch(/Ã|Â|â€|âˆ|ðŸ|�/)
    }
  }
})

test('the October/November 2023 scale drawing keeps its north label inside the diagram', () => {
  const question = getTopicQuestions('4').find((item) => item.id === '4024-w23-11-t4-q12')
  const diagram = question.prompt.find((block) => block.id === 'q12-scale-drawing')
  const northLabels = diagram.elements.filter((element) => element.type === 'label' && element.text === 'North')

  expect(northLabels).toHaveLength(2)
  expect(Math.min(...northLabels.map((label) => label.at[1]))).toBeGreaterThanOrEqual(12)
  expect(diagram.elements.find((element) => element.type === 'label' && element.text.startsWith('Scale')).at[1]).toBeLessThan(diagram.view_box[3])
})
