import { Circle, Eraser, Magnet, MapPin, Maximize2, Minimize2, Minus, PaintBucket, Pencil, Tag, Trash2, Undo2, ZoomIn, ZoomOut } from 'lucide-react'
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { clamp, clampToArea, distance, fitsLimits, hitDistance, nearArea, roundToStep, simplifyStroke, snapStep } from '../../utils/visualAnswer.js'
import { StandardDiagramBlock, StandardGraphBlock } from '../question-renderer/StandardVisualBlocks.jsx'

// The plotting area of a graph inside its 560 x 365 drawing, as StandardGraphBlock lays it out.
const GRAPH_BOX = { left: 70, right: 510, top: 30, bottom: 310 }
const ink = '#1664c0'
const FULL_MESSAGE = 'This drawing is full. Undo or clear some marks to add more.'

const tools = [
  { id: 'pen', label: 'Draw', Icon: Pencil },
  { id: 'line', label: 'Line', Icon: Minus },
  { id: 'point', label: 'Point', Icon: MapPin },
  { id: 'circle', label: 'Circle', Icon: Circle },
  { id: 'shade', label: 'Shade', Icon: PaintBucket },
  { id: 'label', label: 'Label', Icon: Tag },
  { id: 'erase', label: 'Erase', Icon: Eraser },
]

// One short instruction for the chosen tool, shown under the drawing.
const HINTS = {
  pen: 'Draw freely with your finger, pen or mouse.',
  line: 'Drag from one end of the line to the other.',
  point: 'Tap to place a point.',
  circle: 'Drag from the centre outwards.',
  shade: 'Drag around the region you want to shade.',
  label: 'Tap where the label should go, then type it.',
  erase: 'Tap or drag over a mark to remove it.',
}
const MAX_ZOOM = 4
const ZOOM_STEP = 1.5
const HISTORY_LIMIT = 50

function blank(source = 'canvas') {
  return { version: 'visual-answer-v1', primary_source: source, objects: [] }
}

function viewport(block) {
  if (block.type === 'graph') return [0, 0, 560, 365]
  const value = block.display_view_box || block.view_box || [0, 0, 560, 365]
  return value.length === 2 ? [0, 0, ...value] : value
}

function screenPoint(svg, event, box) {
  const bounds = svg.getBoundingClientRect()
  return [
    box[0] + (event.clientX - bounds.left) * box[2] / bounds.width,
    box[1] + (event.clientY - bounds.top) * box[3] / bounds.height,
  ]
}

function graphValue(block, [x, y]) {
  const [xMin, xMax] = block.x_axis.range
  const [yMin, yMax] = block.y_axis.range
  return [
    xMin + (x - GRAPH_BOX.left) * (xMax - xMin) / (GRAPH_BOX.right - GRAPH_BOX.left),
    yMin + (GRAPH_BOX.bottom - y) * (yMax - yMin) / (GRAPH_BOX.bottom - GRAPH_BOX.top),
  ]
}

function graphPoint(block, point) {
  return graphValue(block, point).map((value) => Number(value.toFixed(4)))
}

// The inverse of graphValue: a graph coordinate back to drawing units.
function graphDrawing(block, [x, y]) {
  const [xMin, xMax] = block.x_axis.range
  const [yMin, yMax] = block.y_axis.range
  return [
    GRAPH_BOX.left + (x - xMin) * (GRAPH_BOX.right - GRAPH_BOX.left) / (xMax - xMin),
    GRAPH_BOX.bottom - (y - yMin) * (GRAPH_BOX.bottom - GRAPH_BOX.top) / (yMax - yMin),
  ]
}

function exportSvg(svg) {
  if (!svg) return Promise.resolve(null)
  const clone = svg.cloneNode(true)
  clone.setAttribute('xmlns', 'http://www.w3.org/2000/svg')
  const style = document.createElementNS('http://www.w3.org/2000/svg', 'style')
  style.textContent = `
    svg{--diagram-ink:#1a1c29;--diagram-muted:#747887;--diagram-grid:#cfd3dc;--diagram-paper:#fff;--accent:#315bd6;background:#fff}
    text{fill:#1a1c29;font:12px Arial,sans-serif}.standard-graph-grid line{stroke:#cfd3dc;stroke-width:1}.standard-minor-grid{opacity:.45}
    .standard-graph-border{stroke:#cfd3dc;fill:none}.standard-graph-axes line{stroke:#1a1c29;stroke-width:1.6}.student-visual-overlay>*{stroke-linecap:round;stroke-linejoin:round}
  `
  clone.insertBefore(style, clone.firstChild)
  const box = svg.viewBox.baseVal
  const width = 1120
  const height = Math.max(240, Math.round(width * box.height / box.width))
  clone.setAttribute('width', String(width))
  clone.setAttribute('height', String(height))
  const source = new Blob([new XMLSerializer().serializeToString(clone)], { type: 'image/svg+xml;charset=utf-8' })
  const url = URL.createObjectURL(source)
  return new Promise((resolve, reject) => {
    const image = new Image()
    image.onload = () => {
      const canvas = document.createElement('canvas')
      canvas.width = width
      canvas.height = height
      const context = canvas.getContext('2d')
      context.fillStyle = '#fff'
      context.fillRect(0, 0, width, height)
      context.drawImage(image, 0, 0, width, height)
      URL.revokeObjectURL(url)
      canvas.toBlob((blob) => blob ? resolve(blob) : reject(new Error('Could not prepare the drawing image.')), 'image/jpeg', 0.9)
    }
    image.onerror = () => { URL.revokeObjectURL(url); reject(new Error('Could not prepare the drawing image.')) }
    image.src = url
  })
}

export default function VisualResponseEditor({ block, value, ready, uploadsEnabled, onChange, onPickPhoto, onRemovePhoto, photoReady, registerExporter }) {
  const answer = value?.version === 'visual-answer-v1' ? value : blank()
  const [tool, setTool] = useState('pen')
  const [draft, setDraft] = useState(null)
  const [notice, setNotice] = useState('')
  const [justCleared, setJustCleared] = useState(false)
  const [snap, setSnap] = useState(true)
  const [labelDraft, setLabelDraft] = useState(null)
  const [zoom, setZoom] = useState(1)
  const [expanded, setExpanded] = useState(false)
  const [baseHeight, setBaseHeight] = useState(null)
  const [fitWidth, setFitWidth] = useState(null)
  // Earlier states of the drawing, newest last, so Undo also reverses Clear and Erase.
  const history = useRef([])
  const svgRef = useRef(null)
  const viewportRef = useRef(null)
  const stageRef = useRef(null)
  const drawing = useRef(null)
  const zoomRef = useRef(1)
  const pendingScroll = useRef(null)
  const touches = useRef(new Map())
  const gesture = useRef(null)
  const labelDone = useRef(false)
  const box = useMemo(() => viewport(block), [block])
  const isGraph = block.type === 'graph'
  // One drawing unit: graphs are always 560 wide; diagrams bring their own scale.
  const unit = isGraph ? 1 : Math.max(box[2], box[3]) / 560
  const markSize = isGraph ? 3 : Math.max(box[2], box[3]) / 180
  const pointRadius = isGraph ? 4 : Math.max(box[2], box[3]) / 150
  // Where marks may go: the plotting area of a graph, or the whole of a diagram.
  const area = isGraph ? GRAPH_BOX : { left: box[0], right: box[0] + box[2], top: box[1], bottom: box[1] + box[3] }
  const canvasMode = answer.primary_source !== 'photo'

  useEffect(() => {
    registerExporter?.(() => exportSvg(svgRef.current))
    return () => registerExporter?.(null)
  }, [registerExporter])

  // Keeps the same part of the drawing in view after the zoom changes.
  useLayoutEffect(() => {
    const el = viewportRef.current
    if (!el || !pendingScroll.current) return
    el.scrollLeft = pendingScroll.current[0]
    el.scrollTop = pendingScroll.current[1]
    pendingScroll.current = null
  }, [zoom, fitWidth])

  // Full screen: the drawing fills the screen, the page behind stops scrolling, Escape leaves.
  useEffect(() => {
    if (!expanded) return undefined
    const root = document.documentElement
    const previous = root.style.overflow
    root.style.overflow = 'hidden'
    const onKey = (event) => { if (event.key === 'Escape') toggleExpanded() }
    document.addEventListener('keydown', onKey)
    const measure = () => {
      const el = viewportRef.current
      if (el) setFitWidth(Math.max(200, Math.min(el.clientWidth - 16, (el.clientHeight - 16) * box[2] / box[3])))
    }
    measure()
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(measure)
    observer?.observe(viewportRef.current)
    return () => {
      root.style.overflow = previous
      document.removeEventListener('keydown', onKey)
      observer?.disconnect()
    }
  }, [expanded])

  // Sends a new state of the answer, unless it would be too large for the server to save.
  // While a photo is the answer, the drawing is kept aside in `canvas_draft` so choosing
  // "Draw here" again brings it back.
  const commit = (objects, source = answer.primary_source, kept = null, { record = true } = {}) => {
    const next = { version: 'visual-answer-v1', primary_source: source, objects, canvas: { block_type: block.type } }
    if (source === 'photo' && kept?.length) next.canvas_draft = kept
    if (!fitsLimits(next)) {
      setNotice(FULL_MESSAGE)
      return false
    }
    if (record && source === answer.primary_source) history.current = [...history.current, answer.objects].slice(-HISTORY_LIMIT)
    setNotice('')
    setJustCleared(false)
    onChange(next)
    return true
  }
  const add = (object) => commit([...answer.objects, { ...object, id: crypto.randomUUID() }])
  const toStored = (point) => isGraph ? graphPoint(block, point) : point.map((item) => Number(item.toFixed(2)))
  const toDrawing = (point) => isGraph ? graphDrawing(block, point) : point
  const pointerPlace = (event) => screenPoint(svgRef.current, event, box)
  // Screen pixels per drawing unit at the current size and zoom.
  const pixelsPerUnit = () => svgRef.current.getBoundingClientRect().width / box[2]

  // Points, line ends and circle centres land on the graph grid, at a spacing a finger can choose between.
  const snapped = (place) => {
    if (!snap || !isGraph) return place
    const scale = pixelsPerUnit()
    const [x, y] = graphValue(block, place)
    const xStep = snapStep(block.x_axis, scale * (GRAPH_BOX.right - GRAPH_BOX.left) / (block.x_axis.range[1] - block.x_axis.range[0]))
    const yStep = snapStep(block.y_axis, scale * (GRAPH_BOX.bottom - GRAPH_BOX.top) / (block.y_axis.range[1] - block.y_axis.range[0]))
    return clampToArea(graphDrawing(block, [roundToStep(x, xStep), roundToStep(y, yStep)]), area)
  }

  // Removes every mark within a fingertip of the pointer.
  const eraseAt = (event) => {
    const place = pointerPlace(event)
    const reach = 10 / pixelsPerUnit()
    const kept = answer.objects.filter((object) => hitDistance(object, place, toDrawing, unit) > reach)
    if (kept.length === answer.objects.length) return
    // One drag of the eraser is one step for Undo.
    commit(kept, answer.primary_source, null, { record: !drawing.current?.erased })
    if (drawing.current) drawing.current.erased = true
  }

  const finishLabel = (text) => {
    if (labelDone.current || !labelDraft) return
    labelDone.current = true
    const value = text.trim().slice(0, 40)
    if (value) add({ type: 'label', at: labelDraft.at, text: value, fill: ink })
    setLabelDraft(null)
  }

  // The shape being dragged out, or null while it is still too small to be meant.
  const shapeFor = (state, place) => {
    if (tool === 'line') {
      if (distance(state.origin, place) < 3 * unit) return null
      return { type: 'line', from: state.start, to: toStored(snapped(place)), stroke: ink, stroke_width: markSize }
    }
    if (tool === 'circle') {
      const radius = distance(state.origin, place)
      if (radius < 3 * unit) return null
      const circle = { type: 'circle', at: state.start, radius: Number(radius.toFixed(2)), stroke: ink, stroke_width: markSize, fill: 'none' }
      if (!isGraph) return circle
      // The centre of a circle on a graph is in axis units, so its size is recorded in axis units too.
      const [xMin, xMax] = block.x_axis.range
      const [yMin, yMax] = block.y_axis.range
      return { ...circle,
        radius_x: Number((radius * (xMax - xMin) / (GRAPH_BOX.right - GRAPH_BOX.left)).toFixed(4)),
        radius_y: Number((radius * (yMax - yMin) / (GRAPH_BOX.bottom - GRAPH_BOX.top)).toFixed(4)) }
    }
    if (state.trail.length < 2) return null
    return { type: tool === 'shade' ? 'polygon' : 'curve', points: state.trail.map(toStored), stroke: ink, stroke_width: markSize,
      fill: tool === 'shade' ? 'rgba(22,100,192,.22)' : 'none' }
  }
  const extend = (event) => {
    const state = drawing.current
    const place = clampToArea(pointerPlace(event), area)
    // Pointers report many positions; keep only those that move the stroke on.
    if ((tool === 'pen' || tool === 'shade') && distance(place, state.trail.at(-1)) >= unit) state.trail.push(place)
    state.object = shapeFor(state, place)
  }

  const pointerDown = (event) => {
    if (!ready || !canvasMode) return
    // Only the main button, and only the first finger: a right-click or a second touch is not a mark.
    if (event.button > 0 || event.isPrimary === false) return
    const raw = pointerPlace(event)
    // A press well outside the plotting area would leave a mark the student cannot see.
    if (!nearArea(raw, area, 12 * unit)) return
    event.preventDefault()
    if (tool === 'erase') {
      svgRef.current.setPointerCapture?.(event.pointerId)
      drawing.current = { pointerId: event.pointerId, erase: true, erased: false }
      eraseAt(event)
      return
    }
    const origin = tool === 'pen' || tool === 'shade' ? clampToArea(raw, area) : snapped(clampToArea(raw, area))
    const at = toStored(origin)
    if (tool === 'point') {
      add({ type: 'point', at, radius: pointRadius, stroke: ink, fill: ink })
      return
    }
    if (tool === 'label') {
      const stage = stageRef.current.getBoundingClientRect()
      labelDone.current = false
      setLabelDraft({ at, left: event.clientX - stage.left, top: event.clientY - stage.top })
      return
    }
    svgRef.current.setPointerCapture?.(event.pointerId)
    drawing.current = { pointerId: event.pointerId, start: at, origin, trail: [origin], object: null }
  }
  // A second finger resting on the screen must not pull the stroke towards it.
  const otherPointer = (event) => drawing.current.pointerId !== undefined && event.pointerId !== drawing.current.pointerId
  const pointerMove = (event) => {
    if (!drawing.current || otherPointer(event)) return
    if (drawing.current.erase) { eraseAt(event); return }
    extend(event)
    setDraft(drawing.current.object)
  }
  const pointerUp = (event) => {
    if (!drawing.current || otherPointer(event)) return
    if (drawing.current.erase) { drawing.current = null; return }
    // The release position is the true end of the mark, even if the last movement was not reported.
    if (event.type === 'pointerup') extend(event)
    const { object, trail } = drawing.current
    drawing.current = null
    setDraft(null)
    if (!object) return
    add(object.points ? { ...object, points: simplifyStroke(trail, 0.6 * unit).map(toStored) } : object)
  }
  const undo = () => {
    const previous = history.current.at(-1)
    if (!previous) return
    history.current = history.current.slice(0, -1)
    commit(previous, answer.primary_source, null, { record: false })
  }
  const clear = () => {
    if (commit([])) setJustCleared(true)
  }

  // ---- Zoom, two-finger pan and pinch ----
  const zoomTo = (value, anchor) => {
    const el = viewportRef.current
    const next = Number(clamp(value, 1, MAX_ZOOM).toFixed(3))
    if (!el || next === zoomRef.current) return
    if (zoomRef.current === 1 && !expanded) setBaseHeight(el.offsetHeight)
    const rect = el.getBoundingClientRect()
    const ax = anchor ? anchor[0] - rect.left : el.clientWidth / 2
    const ay = anchor ? anchor[1] - rect.top : el.clientHeight / 2
    const ratio = next / zoomRef.current
    pendingScroll.current = [(el.scrollLeft + ax) * ratio - ax, (el.scrollTop + ay) * ratio - ay]
    zoomRef.current = next
    setZoom(next)
  }
  const toggleExpanded = () => {
    zoomRef.current = 1
    setZoom(1)
    setExpanded((value) => !value)
  }
  const middle = () => {
    const [a, b] = [...touches.current.values()]
    return { at: [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2], span: Math.max(1, distance(a, b)) }
  }
  const onDown = (event) => {
    if (event.target.closest?.('.ws-label-input')) return
    if (labelDraft) finishLabel(stageRef.current.querySelector('.ws-label-input')?.value || '')
    if (event.pointerType === 'touch') {
      touches.current.set(event.pointerId, [event.clientX, event.clientY])
      if (touches.current.size >= 2) {
        // A second finger means "move the view", never a mark.
        drawing.current = null
        setDraft(null)
        if (touches.current.size === 2) {
          const el = viewportRef.current
          const rect = el.getBoundingClientRect()
          const { at, span } = middle()
          gesture.current = { span, zoom: zoomRef.current,
            content: [(el.scrollLeft + at[0] - rect.left) / zoomRef.current, (el.scrollTop + at[1] - rect.top) / zoomRef.current] }
        }
        return
      }
    }
    pointerDown(event)
  }
  const onMove = (event) => {
    if (event.pointerType === 'touch' && touches.current.has(event.pointerId)) touches.current.set(event.pointerId, [event.clientX, event.clientY])
    if (gesture.current && touches.current.size >= 2) {
      const el = viewportRef.current
      const rect = el.getBoundingClientRect()
      const { at, span } = middle()
      const next = Number(clamp(gesture.current.zoom * span / gesture.current.span, 1, MAX_ZOOM).toFixed(3))
      if (zoomRef.current === 1 && next > 1 && !expanded) setBaseHeight(el.offsetHeight)
      pendingScroll.current = [gesture.current.content[0] * next - (at[0] - rect.left), gesture.current.content[1] * next - (at[1] - rect.top)]
      if (next !== zoomRef.current) { zoomRef.current = next; setZoom(next) } else {
        el.scrollLeft = pendingScroll.current[0]
        el.scrollTop = pendingScroll.current[1]
        pendingScroll.current = null
      }
      return
    }
    pointerMove(event)
  }
  const onUp = (event) => {
    touches.current.delete(event.pointerId)
    if (gesture.current) {
      if (touches.current.size < 2) gesture.current = null
      return
    }
    pointerUp(event)
  }

  const selectSource = (source) => {
    if (!ready || source === answer.primary_source) return
    history.current = []
    if (source === 'photo') commit([], 'photo', answer.objects)
    else commit(answer.canvas_draft || [], 'canvas')
  }
  const pickPhoto = (files) => {
    commit([], 'photo', canvasMode ? answer.objects : answer.canvas_draft)
    onPickPhoto(files)
  }
  const overlay = draft ? [...answer.objects, draft] : answer.objects
  const Visual = isGraph ? StandardGraphBlock : StandardDiagramBlock

  return <div className={`ws-visual-answer${expanded ? ' is-expanded' : ''}`}>
    <div className="ws-visual-head">
      <div className="ws-visual-choice" role="group" aria-label="Visual answer method">
        <button type="button" className={canvasMode ? 'is-selected' : ''} aria-pressed={canvasMode} disabled={!ready} onClick={() => selectSource('canvas')}>Draw here</button>
        <button type="button" className={!canvasMode ? 'is-selected' : ''} aria-pressed={!canvasMode} disabled={!ready} onClick={() => selectSource('photo')}>Use a photo</button>
      </div>
      {canvasMode && <div className="ws-visual-actions">
        <button type="button" title="Undo" aria-label={justCleared ? 'Undo clear' : 'Undo last change'} disabled={!ready || !history.current.length} onClick={undo}><Undo2 size={18} /></button>
        <button type="button" title="Clear" aria-label="Clear drawing" disabled={!ready || !answer.objects.length} onClick={clear}><Trash2 size={18} /></button>
      </div>}
    </div>
    {canvasMode ? <>
      <div className="ws-drawing-tools" role="toolbar" aria-label="Drawing tools">
        {tools.map(({ id, label, Icon }) => <button type="button" key={id} title={label} aria-label={label} aria-pressed={tool === id}
          className={tool === id ? 'is-selected' : ''} disabled={!ready} onClick={() => setTool(id)}><Icon size={17} /><span>{label}</span></button>)}
      </div>
      <div ref={viewportRef} className={`ws-drawing-surface${zoom > 1 || expanded ? ' is-zoomable' : ''}${tool === 'erase' ? ' is-erasing' : ''}`}
        style={{ height: zoom > 1 && !expanded && baseHeight ? baseHeight : undefined }}
        onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onUp} onPointerCancel={onUp}
        onContextMenu={(event) => event.preventDefault()}>
        <div ref={stageRef} className="ws-drawing-stage"
          style={{ width: expanded && fitWidth ? `${fitWidth * zoom}px` : `${zoom * 100}%` }}>
          <Visual block={block} overlayElements={overlay} svgRef={svgRef} interactive />
          {labelDraft && <input className="ws-label-input" autoFocus maxLength={40} aria-label="Label text" placeholder="Type a label"
            style={{ left: labelDraft.left, top: labelDraft.top }}
            onKeyDown={(event) => {
              if (event.key === 'Enter') { event.preventDefault(); finishLabel(event.currentTarget.value) }
              if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); labelDone.current = true; setLabelDraft(null) }
            }}
            onBlur={(event) => finishLabel(event.currentTarget.value)} />}
        </div>
      </div>
      <div className="ws-visual-foot">
        {notice ? <p className="ws-visual-help is-warning" role="status">{notice}</p>
          : <p className="ws-visual-help">{justCleared ? 'Drawing cleared. Undo brings it back.' : HINTS[tool]}{zoom > 1 ? ' Use two fingers or the scroll bars to move around.' : ''}{expanded && window.innerHeight > window.innerWidth ? ' Turn your phone sideways for a bigger drawing.' : ''}</p>}
        <div className="ws-canvas-controls" role="group" aria-label="Canvas view">
          {isGraph && <button type="button" className={snap ? 'is-on' : ''} aria-pressed={snap} title="Snap to grid" disabled={!ready} onClick={() => setSnap(!snap)}>
            <Magnet size={16} aria-hidden="true" /><span>Snap</span></button>}
          <button type="button" title="Zoom out" aria-label="Zoom out" disabled={zoom <= 1} onClick={() => zoomTo(zoom / ZOOM_STEP)}><ZoomOut size={17} /></button>
          <button type="button" title="Zoom in" aria-label="Zoom in" disabled={zoom >= MAX_ZOOM} onClick={() => zoomTo(zoom * ZOOM_STEP)}><ZoomIn size={17} /></button>
          <button type="button" title={expanded ? 'Exit full screen' : 'Full screen'} aria-label={expanded ? 'Exit full screen' : 'Full screen'} onClick={toggleExpanded}>
            {expanded ? <Minimize2 size={17} /> : <Maximize2 size={17} />}</button>
        </div>
      </div>
    </> : <div className="ws-photo-primary">
      <p>{photoReady ? 'Your visual answer photo is ready.' : 'Upload one clear photo showing the complete graph or diagram.'}{answer.canvas_draft?.length ? ' Your drawing is kept if you go back to Draw here.' : ''}</p>
      <label className="ws-photo-button is-primary">
        {photoReady ? 'Replace photo' : 'Choose photo'}
        <input className="sr-only" type="file" accept="image/jpeg,image/png,image/webp" capture="environment" disabled={!ready || !uploadsEnabled} onChange={(event) => {
          const files = Array.from(event.target.files || []).slice(0, 1)
          if (files.length) pickPhoto(files)
          event.target.value = ''
        }} />
      </label>
      {photoReady && onRemovePhoto && <button type="button" className="ws-photo-button" disabled={!ready} onClick={onRemovePhoto}>
        <Trash2 size={17} aria-hidden="true" />Remove photo
      </button>}
    </div>}
  </div>
}
