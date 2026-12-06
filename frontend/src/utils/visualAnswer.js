// Pure rules for the drawing canvas: keeping strokes small enough to save, and keeping
// marks inside the area the student can see.

// The server accepts at most 120 objects and 100,000 characters for one visual answer.
// The canvas stops a little earlier, so a drawing it accepts can always be saved.
export const VISUAL_LIMITS = { objects: 120, characters: 90000, strokePoints: 160 }

export const clamp = (value, min, max) => Math.min(max, Math.max(min, value))

export const distance = ([x1, y1], [x2, y2]) => Math.hypot(x2 - x1, y2 - y1)

function distanceToSegment(point, start, end) {
  const dx = end[0] - start[0]
  const dy = end[1] - start[1]
  const length = dx * dx + dy * dy
  if (!length) return distance(point, start)
  const along = clamp(((point[0] - start[0]) * dx + (point[1] - start[1]) * dy) / length, 0, 1)
  return distance(point, [start[0] + along * dx, start[1] + along * dy])
}

/**
 * A freehand stroke with the points that carry no shape removed (Ramer-Douglas-Peucker).
 * A pointer reports hundreds of positions for one stroke; a straight run needs two.
 * `tolerance` is how far, in the same units as the points, the result may stray from the
 * original. The ends are always kept, and at most `maxPoints` points are returned.
 */
export function simplifyStroke(points, tolerance = 0.6, maxPoints = VISUAL_LIMITS.strokePoints) {
  if (points.length <= 2) return points.slice()
  const keep = new Uint8Array(points.length)
  keep[0] = 1
  keep[points.length - 1] = 1
  const ranges = [[0, points.length - 1]]
  while (ranges.length) {
    const [start, end] = ranges.pop()
    let furthest = 0
    let index = -1
    for (let i = start + 1; i < end; i += 1) {
      const gap = distanceToSegment(points[i], points[start], points[end])
      if (gap > furthest) { furthest = gap; index = i }
    }
    if (index > 0 && furthest > tolerance) {
      keep[index] = 1
      ranges.push([start, index], [index, end])
    }
  }
  const kept = points.filter((_, index) => keep[index])
  if (kept.length <= maxPoints) return kept
  // Still too detailed: take evenly spaced points, always ending on the last one.
  return Array.from({ length: maxPoints }, (_, index) => kept[Math.round(index * (kept.length - 1) / (maxPoints - 1))])
}

/** Whether a visual answer is small enough for the server to accept. */
export function fitsLimits(answer) {
  return (answer.objects?.length || 0) <= VISUAL_LIMITS.objects && JSON.stringify(answer).length <= VISUAL_LIMITS.characters
}

/** A point moved to the nearest place inside a rectangle given as { left, right, top, bottom }. */
export function clampToArea([x, y], area) {
  return [clamp(x, area.left, area.right), clamp(y, area.top, area.bottom)]
}

/** Whether a point is inside a rectangle, allowing `slack` beyond each edge for an imprecise tap. */
export function nearArea([x, y], area, slack = 0) {
  return x >= area.left - slack && x <= area.right + slack && y >= area.top - slack && y <= area.bottom + slack
}

// ---- Snap to grid ----

function niceAbove(value) {
  const power = 10 ** Math.floor(Math.log10(value))
  return [1, 2, 5, 10].map((factor) => factor * power).find((step) => step >= value)
}

/**
 * The grid step a point snaps to on one axis: the finest of the graph's own grid lines
 * (or simple multiples of them) that is at least `minPixels` apart on screen, so a finger
 * can choose between neighbours. Zooming in makes the step finer.
 * `pixelsPerValue` is how many screen pixels one axis unit currently takes.
 */
export function snapStep(axis, pixelsPerValue, minPixels = 10) {
  const [min, max] = axis.range
  const base = axis.minor_step || axis.major_step || niceAbove((max - min) / 100)
  let step = base
  for (const factor of [1, 2, 5, 10, 20, 50, 100]) {
    step = base * factor
    if (axis.major_step && step >= axis.major_step) return axis.major_step
    if (step * pixelsPerValue >= minPixels) return step
  }
  return step
}

/** A value rounded to a multiple of `step`, without floating-point dust such as 0.30000000000000004. */
export const roundToStep = (value, step) => Number((Math.round(value / step) * step).toFixed(8))

// ---- Eraser ----

function insidePolygon([x, y], points) {
  let inside = false
  for (let i = 0, j = points.length - 1; i < points.length; j = i, i += 1) {
    const [xi, yi] = points[i]
    const [xj, yj] = points[j]
    if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside
  }
  return inside
}

function pathDistance(point, points, closed = false) {
  if (points.length === 1) return distance(point, points[0])
  let best = Infinity
  for (let i = 1; i < points.length; i += 1) best = Math.min(best, distanceToSegment(point, points[i - 1], points[i]))
  if (closed && points.length > 2) best = Math.min(best, distanceToSegment(point, points.at(-1), points[0]))
  return best
}

/**
 * How far a point is from a drawn mark, in drawing units, for the eraser.
 * `toDrawing` turns a stored coordinate into drawing units; `unit` scales label widths.
 */
export function hitDistance(object, point, toDrawing, unit = 1) {
  switch (object.type) {
    case 'point': return Math.max(0, distance(point, toDrawing(object.at)) - (object.radius || 0))
    case 'label': {
      const [x, y] = toDrawing(object.at)
      const half = Math.max(6, String(object.text || '').length * 3.5) * unit
      return distanceToSegment(point, [x - half, y - 4 * unit], [x + half, y - 4 * unit])
    }
    case 'line': return distanceToSegment(point, toDrawing(object.from), toDrawing(object.to))
    case 'circle': return Math.abs(distance(point, toDrawing(object.at)) - (object.radius || 0))
    case 'polygon': {
      const points = (object.points || []).map(toDrawing)
      return insidePolygon(point, points) ? 0 : pathDistance(point, points, true)
    }
    case 'curve': case 'polyline': return pathDistance(point, (object.points || []).map(toDrawing))
    default: return Infinity
  }
}
