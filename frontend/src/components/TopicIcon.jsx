import { ChartColumn, Dices, Grid3x3, Hash, Move, Ruler, Triangle, TriangleRight, Variable } from 'lucide-react'
import { topicStrand } from '../utils/topics.js'

const ICONS = { 1: Hash, 2: Variable, 3: Grid3x3, 4: Triangle, 5: Ruler, 6: TriangleRight, 7: Move, 8: Dices, 9: ChartColumn }

/** A topic's picture on a tile in its strand colour (see .topic-icon in Dashboard.css). */
export default function TopicIcon({ number, size = 20 }) {
  const Icon = ICONS[number] || Hash
  return <span className={`topic-icon is-${topicStrand(number)}`} aria-hidden="true"><Icon size={size} /></span>
}
