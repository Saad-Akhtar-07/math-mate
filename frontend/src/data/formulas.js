// A revision reference drawn from explicit relationships in syllabus.js.
// Each source identifies an exact syllabus statement, not exam-sheet coverage.
export const triangleArea = String.raw`\text{Area}=\frac{1}{2}ab\sin C`

export const formulas = [
  {
    id: 'standard-form', subtopic: '1.8', title: 'Standard form',
    source: 'Use the standard form A × 10ⁿ',
    latex: String.raw`A\times10^n,\qquad 1\le A<10`,
    variables: [['A', 'The number at the front, at least 1 and less than 10.'], ['n', 'The integer power of 10.']],
    description: 'Write a number as a coefficient multiplied by an integer power of 10.',
    application: 'Convert numbers into or out of standard form, or calculate with numbers already in this form.',
  },
  {
    id: 'composite-functions', subtopic: '2.12', title: 'Composite functions',
    source: 'Form composite functions as defined by gf(x) = g(f(x))',
    latex: 'gf(x)=g(f(x))',
    variables: [['x', 'The input.'], ['f', 'The first function applied to the input.'], ['g', 'The function applied to the result.']],
    description: 'Apply the function on the right first, then pass its output into the function on the left.',
    application: 'Form a composite function from two given functions. A mapping diagram can show the order.',
  },
  {
    id: 'straight-line', subtopic: '3.2', title: 'Straight-line equation',
    source: 'y = mx + c',
    latex: 'y=mx+c',
    variables: [['x,y', 'The coordinates of a point on the line.'], ['m', 'The gradient.'], ['c', 'The y-intercept.']],
    description: 'This form shows the gradient and where the line crosses the y-axis.',
    application: 'Draw a straight-line graph from its equation.',
  },
  {
    id: 'triangle-area', subtopic: '6.3', title: 'Area of a triangle',
    source: 'Use the formula area of triangle = ½ab sin C',
    latex: triangleArea,
    variables: [['a,b', 'The lengths of two sides of the triangle.'], ['C', 'The angle between those sides.']],
    description: 'Use two sides and their included angle to calculate area.',
    application: 'Calculate a triangle’s area when the included angle is obtuse.',
  },
  {
    id: 'complement', subtopic: '8.1', title: 'Complementary probability',
    source: 'Understand that the probability of an event not occurring',
    latex: "P(A')=1-P(A)",
    variables: [['A', 'The event.'], ["A'", 'The event that A does not occur.'], ['P(A)', 'The probability that A occurs.']],
    description: 'Subtract an event’s probability from 1 to find the probability that it does not occur.',
    application: 'Use a probability given in a table to find the probability of the event not occurring.',
  },
  {
    id: 'frequency-density', subtopic: '9.7', title: 'Frequency density',
    source: 'frequency density = frequency ÷ class width',
    latex: String.raw`\text{Frequency density}=\frac{\text{frequency}}{\text{class width}}`,
    variables: [[String.raw`\text{frequency}`, 'The number of observations in the class.'], [String.raw`\text{class width}`, 'The difference between the class boundaries.']],
    description: 'Divide a class frequency by its width.',
    application: 'Calculate the height of a bar when drawing a histogram with frequency density on the vertical axis.',
  },
]
