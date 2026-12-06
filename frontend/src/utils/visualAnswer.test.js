import assert from 'node:assert/strict'
import test from 'node:test'
import { clampToArea, fitsLimits, nearArea, simplifyStroke, VISUAL_LIMITS } from './visualAnswer.js'

const area = { left: 70, right: 510, top: 30, bottom: 310 }

test('a straight run of pointer positions becomes its two ends', () => {
  const line = Array.from({ length: 300 }, (_, index) => [index, index * 2])
  assert.deepEqual(simplifyStroke(line), [[0, 0], [299, 598]])
})

test('a curve keeps its shape within the tolerance and always keeps both ends', () => {
  const wave = Array.from({ length: 600 }, (_, index) => [index, 100 * Math.sin(index / 599 * Math.PI * 2)])
  const simple = simplifyStroke(wave, 0.6)
  assert.ok(simple.length < 80, `expected far fewer than 600 points, got ${simple.length}`)
  assert.deepEqual(simple[0], wave[0])
  assert.deepEqual(simple.at(-1), wave.at(-1))
  // Every original point stays close to the simplified path.
  const near = (point) => simple.slice(1).some((end, index) => {
    const start = simple[index]
    const dx = end[0] - start[0]; const dy = end[1] - start[1]
    const along = Math.min(1, Math.max(0, ((point[0] - start[0]) * dx + (point[1] - start[1]) * dy) / (dx * dx + dy * dy)))
    return Math.hypot(point[0] - (start[0] + along * dx), point[1] - (start[1] + along * dy)) <= 0.6 + 1e-9
  })
  assert.ok(wave.every(near))
})

test('a very detailed stroke is capped at the point limit', () => {
  let seed = 7
  const noise = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647 }
  const scribble = Array.from({ length: 5000 }, (_, index) => [index / 10, noise() * 200])
  const simple = simplifyStroke(scribble, 0.01)
  assert.equal(simple.length, VISUAL_LIMITS.strokePoints)
  assert.deepEqual(simple[0], scribble[0])
  assert.deepEqual(simple.at(-1), scribble.at(-1))
  assert.deepEqual(simplifyStroke([[1, 2]]), [[1, 2]])
  assert.deepEqual(simplifyStroke([]), [])
})

test('a drawing must stay within the object and size limits', () => {
  const object = (index) => ({ id: `o${index}`, type: 'point', at: [index, index] })
  const answer = (count) => ({ version: 'visual-answer-v1', primary_source: 'canvas', objects: Array.from({ length: count }, (_, index) => object(index)) })
  assert.equal(fitsLimits(answer(120)), true)
  assert.equal(fitsLimits(answer(121)), false)
  const heavy = { ...answer(1), objects: [{ id: 'big', type: 'curve', points: Array.from({ length: 9000 }, (_, index) => [index + 0.1234, index + 0.5678]) }] }
  assert.equal(fitsLimits(heavy), false)
  // A drawing kept aside while a photo is the answer still counts towards the size.
  assert.equal(fitsLimits({ ...answer(0), primary_source: 'photo', canvas_draft: heavy.objects }), false)
})

test('marks are kept to the plotting area, with a little slack for an imprecise tap', () => {
  assert.equal(nearArea([60, 150], area, 12), true)
  assert.equal(nearArea([20, 150], area, 12), false)
  assert.equal(nearArea([300, 330], area, 12), false)
  assert.deepEqual(clampToArea([60, 150], area), [70, 150])
  assert.deepEqual(clampToArea([600, -5], area), [510, 30])
  assert.deepEqual(clampToArea([300, 200], area), [300, 200])
})

test('snapping uses the graph grid, coarser when lines would be too close for a finger', async () => {
  const { snapStep, roundToStep } = await import('./visualAnswer.js')
  const axis = { range: [-4, 4], minor_step: 0.1, major_step: 1 }
  assert.equal(snapStep(axis, 100), 0.1)   // 10 px apart: the minor grid
  assert.equal(snapStep(axis, 40), 0.5)    // 4 px apart: every fifth line
  assert.equal(snapStep(axis, 4), 1)       // never coarser than the major grid
  assert.equal(snapStep({ range: [0, 50] }, 20), 0.5)
  assert.equal(roundToStep(0.29, 0.1), 0.3)
  assert.equal(roundToStep(-1.26, 0.5), -1.5)
})

test('the eraser finds the mark under the pointer', async () => {
  const { hitDistance } = await import('./visualAnswer.js')
  const same = (point) => point
  assert.equal(hitDistance({ type: 'line', from: [0, 0], to: [10, 0] }, [5, 3], same), 3)
  assert.equal(hitDistance({ type: 'point', at: [0, 0], radius: 4 }, [0, 2], same), 0)
  assert.equal(hitDistance({ type: 'circle', at: [0, 0], radius: 10 }, [0, 7], same), 3)
  assert.equal(hitDistance({ type: 'polygon', points: [[0, 0], [10, 0], [10, 10], [0, 10]] }, [5, 5], same), 0)
  assert.equal(hitDistance({ type: 'curve', points: [[0, 0], [10, 0], [10, 10]] }, [12, 5], same), 2)
  assert.ok(hitDistance({ type: 'label', at: [50, 50], text: 'A' }, [50, 46], same) < 1)
})
