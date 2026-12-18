import { useEffect, useRef, useState } from 'react'
import { Camera, Download, Eraser, ImagePlus, Pencil, Redo2, RotateCcw, Undo2, Upload, X } from 'lucide-react'

type Pearl = 'empty' | 'white' | 'black'
type EdgeState = 'none' | 'line' | 'cross'
type Mode = 'setup' | 'solve'
type SolveTool = 'draw' | 'erase'
type TouchGestureMode = 'zoom' | 'pan' | 'both'

type Snapshot = { rows: number; cols: number; cells: Pearl[][]; h: EdgeState[][]; v: EdgeState[][] }

const STORAGE_KEY = 'masyu-scratchpad-v1'

function blankCells(rows: number, cols: number): Pearl[][] { return Array.from({ length: rows }, () => Array(cols).fill('empty')) }
function blankEdges(rows: number, cols: number): [EdgeState[][], EdgeState[][]] {
  return [Array.from({ length: rows }, () => Array(cols - 1).fill('none')), Array.from({ length: rows - 1 }, () => Array(cols).fill('none'))]
}
function cloneSnapshot(s: Snapshot): Snapshot { return JSON.parse(JSON.stringify(s)) }

export default function App() {
  const [rows, setRows] = useState(10)
  const [cols, setCols] = useState(10)
  const [cells, setCells] = useState<Pearl[][]>(() => blankCells(10, 10))
  const [h, setH] = useState<EdgeState[][]>(() => blankEdges(10, 10)[0])
  const [v, setV] = useState<EdgeState[][]>(() => blankEdges(10, 10)[1])
  const [mode, setMode] = useState<Mode>('setup')
  const [solveTool, setSolveTool] = useState<SolveTool>('draw')
  const [zoom, setZoom] = useState(1)
  const [pan, setPan] = useState({ x: 0, y: 0 })
  const [touchGestureMode, setTouchGestureMode] = useState<TouchGestureMode>('both')
  const [undoStack, setUndoStack] = useState<Snapshot[]>([])
  const [redoStack, setRedoStack] = useState<Snapshot[]>([])
  const [scanOpen, setScanOpen] = useState(false)
  const [scanPreview, setScanPreview] = useState<string | null>(null)
  const svgRef = useRef<SVGSVGElement>(null)
  const activeTouchPointers = useRef(new Map<number, [number, number]>())
  const touchGestureStart = useRef<{ distance: number; zoom: number; midpoint: [number, number]; pan: { x: number; y: number } } | null>(null)
  const pinching = useRef(false)
  const dragging = useRef(false)
  const lastCell = useRef<[number, number] | null>(null)
  const pendingSetupTap = useRef<[number, number] | null>(null)
  const lastErasePoint = useRef<[number, number] | null>(null)
  const gestureSnapshot = useRef<Snapshot | null>(null)
  const gestureHasChange = useRef(false)
  const gestureTouchedEdges = useRef(new Set<string>())

  useEffect(() => {
    const raw = localStorage.getItem(STORAGE_KEY)
    if (!raw) return
    try {
      const s = JSON.parse(raw)
      if (s.rows && s.cols && s.cells) {
        setRows(s.rows); setCols(s.cols); setCells(s.cells); setH(s.h); setV(s.v); setMode(s.mode || 'setup')
        setUndoStack(Array.isArray(s.undo) ? s.undo : [])
        setRedoStack(Array.isArray(s.redo) ? s.redo : [])
      }
    } catch { /* ignore invalid saved data */ }
  }, [])

  useEffect(() => {
    const s = { rows, cols, cells, h, v, mode, undo: undoStack, redo: redoStack }
    localStorage.setItem(STORAGE_KEY, JSON.stringify(s))
  }, [rows, cols, cells, h, v, mode, undoStack, redoStack])

  const snapshot = (): Snapshot => cloneSnapshot({ rows, cols, cells, h, v })
  const pushHistory = (previous: Snapshot = snapshot()) => { setUndoStack(p => [...p.slice(-49), previous]); setRedoStack([]) }

  const resizeGrid = (n: number) => {
    pushHistory()
    setRows(n); setCols(n)
    setCells(blankCells(n, n)); setH(blankEdges(n, n)[0]); setV(blankEdges(n, n)[1])
  }

  const undo = () => {
    if (!undoStack.length) return
    setRedoStack(p => [snapshot(), ...p].slice(0, 50))
    const prev = undoStack[undoStack.length - 1]
    setUndoStack(p => p.slice(0, -1)); setRows(prev.rows); setCols(prev.cols); setCells(prev.cells); setH(prev.h); setV(prev.v)
  }
  const redo = () => {
    if (!redoStack.length) return
    setUndoStack(p => [...p, snapshot()].slice(-50))
    const next = redoStack[0]
    setRedoStack(p => p.slice(1)); setRows(next.rows); setCols(next.cols); setCells(next.cells); setH(next.h); setV(next.v)
  }

  const clearBoard = () => {
    if (!confirm('Clear the entire board?')) return
    pushHistory(); setCells(blankCells(rows, cols)); setH(blankEdges(rows, cols)[0]); setV(blankEdges(rows, cols)[1])
  }
  const resetLines = () => { pushHistory(); setH(blankEdges(rows, cols)[0]); setV(blankEdges(rows, cols)[1]) }

  const pointToCell = (clientX: number, clientY: number): [number, number] | null => {
    const rect = svgRef.current!.getBoundingClientRect()
    const x = (clientX - rect.left) / rect.width * 100
    const y = (clientY - rect.top) / rect.height * 100
    const cw = 96 / cols
    const rh = 96 / rows
    const c = Math.floor((x - 2) / cw)
    const r = Math.floor((y - 2) / rh)
    if (r < 0 || r >= rows || c < 0 || c >= cols) return null
    const centerX = 2 + c * cw + cw / 2
    const centerY = 2 + r * rh + rh / 2
    if (Math.max(Math.abs(x - centerX) / cw, Math.abs(y - centerY) / rh) > 0.42) return null
    return [r, c]
  }

  const edgeAtPoint = (clientX: number, clientY: number): { kind: 'h' | 'v'; r: number; c: number } | null => {
    const rect = svgRef.current!.getBoundingClientRect()
    const x = (clientX - rect.left) / rect.width * 100
    const y = (clientY - rect.top) / rect.height * 100
    let best: { kind: 'h' | 'v'; r: number; c: number; d: number } | null = null
    for (let r = 0; r < rows; r++) for (let c = 0; c < cols - 1; c++) {
      const ex = 2 + (c + 1) * (96 / cols)
      const cy = 2 + r * (96 / rows) + (96 / rows) / 2
      const d = Math.abs(x - ex) + Math.abs(y - cy) * 0.15
      if (!best || d < best.d) best = { kind: 'h', r, c, d }
    }
    for (let r = 0; r < rows - 1; r++) for (let c = 0; c < cols; c++) {
      const ey = 2 + (r + 1) * (96 / rows)
      const cx = 2 + c * (96 / cols) + (96 / cols) / 2
      const d = Math.abs(y - ey) + Math.abs(x - cx) * 0.15
      if (!best || d < best.d) best = { kind: 'v', r, c, d }
    }
    return best && best.d < 7 ? { kind: best.kind, r: best.r, c: best.c } : null
  }

  const pointInGrid = (clientX: number, clientY: number): [number, number] => {
    const rect = svgRef.current!.getBoundingClientRect()
    return [(clientX - rect.left) / rect.width * 100, (clientY - rect.top) / rect.height * 100]
  }

  const getPinchDistance = () => {
    const [a, b] = Array.from(activeTouchPointers.current.values())
    return a && b ? Math.hypot(b[0] - a[0], b[1] - a[1]) : 0
  }

  const getTouchMidpoint = (): [number, number] => {
    const [a, b] = Array.from(activeTouchPointers.current.values())
    return [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2]
  }

  const clampPan = (candidate: { x: number; y: number }, scale: number) => {
    const stage = svgRef.current?.closest('.board-stage')
    const frame = svgRef.current?.parentElement
    if (!stage || !frame) return candidate
    const stageRect = stage.getBoundingClientRect()
    const maxX = Math.max(0, (frame.offsetWidth * scale - stageRect.width) / 2)
    const maxY = Math.max(0, (frame.offsetHeight * scale - stageRect.height) / 2)
    return {
      x: Math.max(-maxX, Math.min(maxX, candidate.x)),
      y: Math.max(-maxY, Math.min(maxY, candidate.y)),
    }
  }

  const onTouchPointerDown = (e: React.PointerEvent<SVGSVGElement>) => {
    if (e.pointerType !== 'touch') return false
    activeTouchPointers.current.set(e.pointerId, [e.clientX, e.clientY])
    if (activeTouchPointers.current.size < 2) return false

    e.preventDefault()
    pinching.current = true
    pendingSetupTap.current = null
    dragging.current = false
    lastCell.current = null
    lastErasePoint.current = null
    gestureSnapshot.current = null
    gestureHasChange.current = false
    gestureTouchedEdges.current.clear()
    const midpoint = getTouchMidpoint()
    touchGestureStart.current = { distance: getPinchDistance(), zoom, midpoint, pan: { ...pan } }
    return true
  }

  const onTouchPointerMove = (e: React.PointerEvent<SVGSVGElement>) => {
    if (e.pointerType !== 'touch' || !activeTouchPointers.current.has(e.pointerId)) return false
    activeTouchPointers.current.set(e.pointerId, [e.clientX, e.clientY])
    if (!pinching.current || !touchGestureStart.current) return false

    e.preventDefault()
    const distance = getPinchDistance()
    const gesture = touchGestureStart.current
    const midpoint = getTouchMidpoint()
    const nextZoom = touchGestureMode === 'pan' || gesture.distance <= 0
      ? gesture.zoom
      : Math.max(1, Math.min(3, gesture.zoom * distance / gesture.distance))
    const nextPan = touchGestureMode === 'zoom'
      ? gesture.pan
      : clampPan({ x: gesture.pan.x + midpoint[0] - gesture.midpoint[0], y: gesture.pan.y + midpoint[1] - gesture.midpoint[1] }, nextZoom)
    setZoom(nextZoom)
    setPan(nextPan)
    return true
  }

  const onTouchPointerEnd = (e: React.PointerEvent<SVGSVGElement>) => {
    if (e.pointerType !== 'touch' || !activeTouchPointers.current.has(e.pointerId)) return false
    activeTouchPointers.current.delete(e.pointerId)
    if (pinching.current) {
      pinching.current = false
      touchGestureStart.current = null
      dragging.current = false
      lastCell.current = null
      lastErasePoint.current = null
      gestureSnapshot.current = null
      gestureHasChange.current = false
      gestureTouchedEdges.current.clear()
      return true
    }
    return false
  }

  const setEdge = (kind: 'h' | 'v', r: number, c: number, state: EdgeState) => {
    if (kind === 'h') setH(p => p.map((row, rr) => row.map((v, cc) => rr === r && cc === c ? state : v)))
    else setV(p => p.map((row, rr) => row.map((v, cc) => rr === r && cc === c ? state : v)))
  }

  const applyToolToEdge = (kind: 'h' | 'v', r: number, c: number, isDrag = false) => {
    const key = `${kind}-${r}-${c}`
    if (isDrag && gestureTouchedEdges.current.has(key)) return
    const current = kind === 'h' ? h[r][c] : v[r][c]
    const next = solveTool === 'erase' ? 'none' : 'line'
    if (current === next) return

    if (isDrag) {
      if (!gestureHasChange.current && gestureSnapshot.current) {
        pushHistory(gestureSnapshot.current)
        gestureHasChange.current = true
      }
      gestureTouchedEdges.current.add(key)
    } else {
      pushHistory()
    }
    setEdge(kind, r, c, next)
  }

  const distanceToSegment = (point: [number, number], a: [number, number], b: [number, number]) => {
    const [px, py] = point
    const [ax, ay] = a
    const [bx, by] = b
    const dx = bx - ax, dy = by - ay
    const lengthSquared = dx * dx + dy * dy
    const t = lengthSquared === 0 ? 0 : Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / lengthSquared))
    return Math.hypot(px - (ax + t * dx), py - (ay + t * dy))
  }

  const eraseNearPoint = (point: [number, number]) => {
    const tolerance = Math.min(96 / cols, 96 / rows) * 0.32
    for (let r = 0; r < rows; r++) for (let c = 0; c < cols - 1; c++) {
      if (h[r][c] !== 'line') continue
      const y = 2 + r * (96 / rows) + (96 / rows) / 2
      const x1 = 2 + c * (96 / cols) + (96 / cols) / 2
      const x2 = 2 + (c + 1) * (96 / cols) + (96 / cols) / 2
      if (distanceToSegment(point, [x1, y], [x2, y]) <= tolerance) applyToolToEdge('h', r, c, true)
    }
    for (let r = 0; r < rows - 1; r++) for (let c = 0; c < cols; c++) {
      if (v[r][c] !== 'line') continue
      const x = 2 + c * (96 / cols) + (96 / cols) / 2
      const y1 = 2 + r * (96 / rows) + (96 / rows) / 2
      const y2 = 2 + (r + 1) * (96 / rows) + (96 / rows) / 2
      if (distanceToSegment(point, [x, y1], [x, y2]) <= tolerance) applyToolToEdge('v', r, c, true)
    }
  }

  const eraseAlongStroke = (from: [number, number], to: [number, number]) => {
    const spacing = Math.min(96 / cols, 96 / rows) * 0.2
    const steps = Math.max(1, Math.ceil(Math.hypot(to[0] - from[0], to[1] - from[1]) / spacing))
    for (let i = 1; i <= steps; i++) {
      const t = i / steps
      eraseNearPoint([from[0] + (to[0] - from[0]) * t, from[1] + (to[1] - from[1]) * t])
    }
  }

  const connect = (a: [number, number], b: [number, number]) => {
    const dr = b[0] - a[0], dc = b[1] - a[1]
    if (Math.abs(dr) + Math.abs(dc) !== 1) return
    const kind = dr === 0 ? 'h' : 'v'
    const r = dr === 0 ? a[0] : Math.min(a[0], b[0])
    const c = dr === 0 ? Math.min(a[1], b[1]) : a[1]
    applyToolToEdge(kind, r, c, true)
  }

  const onPointerDown = (e: React.PointerEvent<SVGSVGElement>) => {
    e.preventDefault()
    ;(e.currentTarget as SVGSVGElement).setPointerCapture(e.pointerId)
    if (onTouchPointerDown(e)) return
    if (mode === 'setup') {
      const cell = pointToCell(e.clientX, e.clientY)
      if (cell) {
        if (e.pointerType === 'touch') {
          pendingSetupTap.current = cell
          return
        }
        pushHistory(); const [r, c] = cell
        setCells(p => p.map((row, rr) => row.map((v, cc) => rr === r && cc === c ? (v === 'empty' ? 'white' : v === 'white' ? 'black' : 'empty') : v)))
      }
      return
    }
    if (solveTool === 'erase') {
      dragging.current = true
      gestureSnapshot.current = snapshot()
      gestureHasChange.current = false
      gestureTouchedEdges.current.clear()
      lastErasePoint.current = pointInGrid(e.clientX, e.clientY)
      eraseNearPoint(lastErasePoint.current)
      return
    }
    const cell = pointToCell(e.clientX, e.clientY)
    if (cell) {
      dragging.current = true
      lastCell.current = cell
      gestureSnapshot.current = snapshot()
      gestureHasChange.current = false
      gestureTouchedEdges.current.clear()
      return
    }
    const edge = edgeAtPoint(e.clientX, e.clientY)
    if (edge) {
      applyToolToEdge(edge.kind, edge.r, edge.c)
    }
  }

  const onPointerMove = (e: React.PointerEvent<SVGSVGElement>) => {
    if (onTouchPointerMove(e)) return
    if (!dragging.current || mode !== 'solve') return
    if (solveTool === 'erase') {
      const point = pointInGrid(e.clientX, e.clientY)
      if (lastErasePoint.current) eraseAlongStroke(lastErasePoint.current, point)
      lastErasePoint.current = point
      return
    }
    const cell = pointToCell(e.clientX, e.clientY)
    if (!cell || (lastCell.current && cell[0] === lastCell.current[0] && cell[1] === lastCell.current[1])) return
    if (lastCell.current) connect(lastCell.current, cell)
    lastCell.current = cell
  }

  const finishPointerGesture = (e: React.PointerEvent<SVGSVGElement>, canceled = false) => {
    const endedPinch = onTouchPointerEnd(e)
    if (endedPinch) pendingSetupTap.current = null

    if (!canceled && e.pointerType === 'touch' && pendingSetupTap.current && !pinching.current) {
      const [r, c] = pendingSetupTap.current
      pushHistory()
      setCells(p => p.map((row, rr) => row.map((value, cc) => rr === r && cc === c ? (value === 'empty' ? 'white' : value === 'white' ? 'black' : 'empty') : value)))
    }
    pendingSetupTap.current = null
    dragging.current = false
    lastCell.current = null
    lastErasePoint.current = null
    gestureSnapshot.current = null
    gestureHasChange.current = false
    gestureTouchedEdges.current.clear()
  }

  const exportJson = () => {
    const blob = new Blob([JSON.stringify({ rows, cols, cells, h, v }, null, 2)], { type: 'application/json' })
    const url = URL.createObjectURL(blob); const a = document.createElement('a'); a.href = url; a.download = `masyu-${rows}x${cols}.json`; a.click(); URL.revokeObjectURL(url)
  }
  const importJson = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]; if (!file) return
    try {
      const data = JSON.parse(await file.text())
      if (!data.rows || !data.cols || !data.cells) throw new Error('Invalid puzzle')
      pushHistory(); setRows(data.rows); setCols(data.cols); setCells(data.cells); setH(data.h || blankEdges(data.rows, data.cols)[0]); setV(data.v || blankEdges(data.rows, data.cols)[1])
    } catch { alert('That JSON file is not a valid Masyu puzzle.') }
  }

  const cw = 96 / cols, rh = 96 / rows
  const gridLines = () => {
    const items = []
    for (let c = 0; c <= cols; c++) items.push(<line key={`v${c}`} x1={2 + c * cw} y1={2} x2={2 + c * cw} y2={98} stroke="#aab3aa" strokeWidth="0.42" />)
    for (let r = 0; r <= rows; r++) items.push(<line key={`h${r}`} x1={2} y1={2 + r * rh} x2={98} y2={2 + r * rh} stroke="#aab3aa" strokeWidth="0.42" />)
    return items
  }

  return (
    <main className="h-dvh bg-cream text-ink flex flex-col safe-top safe-bottom overflow-hidden">
      <header className="px-3 pt-2 pb-1.5 flex items-center justify-between gap-2">
        <div><h1 className="text-[17px] font-semibold tracking-tight">Masyu Scratchpad</h1></div>
        <button onClick={() => setScanOpen(true)} className="h-11 px-3 rounded-full border border-[#d8ddd5] bg-white flex items-center gap-2 text-sm font-medium active:scale-95"><Camera size={18}/> Scan</button>
      </header>

      <div className="px-3 pb-2 flex items-center gap-2">
        <div className="flex-1 h-11 p-1 rounded-full bg-[#e8ece5] grid grid-cols-2">
          <button onClick={() => setMode('setup')} className={`rounded-full text-sm font-semibold transition ${mode === 'setup' ? 'bg-white shadow-sm' : 'text-sage'}`}>Setup Pearls</button>
          <button onClick={() => setMode('solve')} className={`rounded-full text-sm font-semibold transition ${mode === 'solve' ? 'bg-white shadow-sm' : 'text-sage'}`}>Solve Loop</button>
        </div>
      </div>

      <div className="px-3 pb-2 grid grid-cols-3 gap-1.5" role="toolbar" aria-label="Two-finger gesture mode">
        {([
          ['zoom', 'Zoom'],
          ['pan', 'Pan'],
          ['both', 'Zoom + Pan'],
        ] as const).map(([gestureMode, label]) => (
          <button
            key={gestureMode}
            type="button"
            aria-pressed={touchGestureMode === gestureMode}
            onClick={() => setTouchGestureMode(gestureMode)}
            className={`h-11 rounded-xl border text-xs font-semibold transition ${touchGestureMode === gestureMode ? 'bg-[#dfe8de] border-[#9aab9a] text-ink' : 'bg-white border-[#d8ddd5] text-sage'}`}
          >{label}</button>
        ))}
      </div>

      {mode === 'solve' && (
        <div className="px-3 pb-2 grid grid-cols-2 gap-2" role="toolbar" aria-label="Solve tools">
          <button
            type="button"
            aria-pressed={solveTool === 'draw'}
            onClick={() => setSolveTool('draw')}
            className={`h-11 rounded-xl border flex items-center justify-center gap-2 text-sm font-semibold transition ${solveTool === 'draw' ? 'bg-ink text-white border-ink shadow-sm' : 'bg-white border-[#d8ddd5] text-sage'}`}
          ><Pencil size={17} /> Draw lines</button>
          <button
            type="button"
            aria-pressed={solveTool === 'erase'}
            onClick={() => setSolveTool('erase')}
            className={`h-11 rounded-xl border flex items-center justify-center gap-2 text-sm font-semibold transition ${solveTool === 'erase' ? 'bg-ink text-white border-ink shadow-sm' : 'bg-white border-[#d8ddd5] text-sage'}`}
          ><Eraser size={17} /> Erase lines</button>
        </div>
      )}

      {mode === 'setup' && (
        <div className="px-3 pb-2 flex gap-2 items-center">
          <label className="h-11 flex-1 rounded-xl bg-white border border-[#d8ddd5] px-3 flex items-center justify-between text-sm"><span>Grid size</span>
            <select value={rows} onChange={e => resizeGrid(Number(e.target.value))} className="h-10 bg-transparent font-semibold outline-none">
              {[5,6,7,8,9,10,11,12,13,14,15,16,17,18,19,20].map(n => <option key={n} value={n}>{n} × {n}</option>)}
            </select>
          </label>
          <button onClick={clearBoard} className="h-11 w-11 rounded-xl bg-white border border-[#d8ddd5] grid place-items-center" aria-label="Clear board"><Eraser size={18}/></button>
        </div>
      )}

      <section className="board-stage flex-1 min-h-0 px-3 pb-2 flex items-center justify-center">
        <div className="board-frame aspect-square rounded-[18px] bg-white shadow-[0_8px_30px_rgba(40,60,45,.08)] border border-[#dfe4dc] p-2" style={{ transform: `translate(${pan.x}px, ${pan.y}px) scale(${zoom})`, transformOrigin: 'center' }}>
          <svg ref={svgRef} viewBox="0 0 100 100" className="block w-full h-full select-none" onPointerDown={onPointerDown} onPointerMove={onPointerMove} onPointerUp={finishPointerGesture} onPointerCancel={e => finishPointerGesture(e, true)}>
            <rect x="2" y="2" width="96" height="96" fill="#fff" rx="1" />
            {gridLines()}
            {h.map((row, r) => row.map((s, c) => s !== 'none' && (() => { const y = 2 + r * rh + rh / 2; const x1 = 2 + c * cw + cw / 2; const x2 = 2 + (c + 1) * cw + cw / 2; const mx=(x1+x2)/2; return <g key={`h${r}-${c}`}>{s === 'line' && <line x1={x1} y1={y} x2={x2} y2={y} stroke="#15211b" strokeWidth="2.2" strokeLinecap="round" />}{s === 'cross' && <path d={`M${mx-cw*.12} ${y-rh*.12}l${cw*.24} ${rh*.24}m0-${rh*.24}l-${cw*.24} ${rh*.24}`} stroke="#9b514a" strokeWidth="1.2"/>}</g> })()))}
            {v.map((row, r) => row.map((s, c) => s !== 'none' && (() => { const x = 2 + c * cw + cw / 2; const y1 = 2 + r * rh + rh / 2; const y2 = 2 + (r + 1) * rh + rh / 2; const my=(y1+y2)/2; return <g key={`v${r}-${c}`}>{s === 'line' && <line x1={x} y1={y1} x2={x} y2={y2} stroke="#15211b" strokeWidth="2.2" strokeLinecap="round" />}{s === 'cross' && <path d={`M${x-cw*.12} ${my-rh*.12}l${cw*.24} ${rh*.24}m0-${rh*.24}l-${cw*.24} ${rh*.24}`} stroke="#9b514a" strokeWidth="1.2"/>}</g> })()))}
            {cells.map((row, r) => row.map((pearl, c) => {
              const x = 2 + c * cw + cw/2, y = 2 + r * rh + rh/2
              const radius = Math.min(cw, rh) * .30
              return pearl !== 'empty' ? <g key={`p${r}-${c}`}><circle cx={x} cy={y} r={radius} fill={pearl === 'black' ? '#15211b' : '#fff'} stroke="#15211b" strokeWidth="1.2" /></g> : null
            }))}
          </svg>
        </div>
      </section>

      <footer className="px-3 pb-2 grid grid-cols-5 gap-1.5">
        <button onClick={undo} disabled={!undoStack.length} className="h-12 rounded-xl bg-white border border-[#d8ddd5] flex flex-col items-center justify-center disabled:opacity-35"><Undo2 size={18}/><span className="text-[10px] mt-0.5">Undo</span></button>
        <button onClick={redo} disabled={!redoStack.length} className="h-12 rounded-xl bg-white border border-[#d8ddd5] flex flex-col items-center justify-center disabled:opacity-35"><Redo2 size={18}/><span className="text-[10px] mt-0.5">Redo</span></button>
        <button onClick={resetLines} className="h-12 rounded-xl bg-white border border-[#d8ddd5] flex flex-col items-center justify-center"><RotateCcw size={18}/><span className="text-[10px] mt-0.5">Reset</span></button>
        <button onClick={exportJson} className="h-12 rounded-xl bg-white border border-[#d8ddd5] flex flex-col items-center justify-center"><Download size={18}/><span className="text-[10px] mt-0.5">Export</span></button>
        <label className="h-12 rounded-xl bg-white border border-[#d8ddd5] flex flex-col items-center justify-center cursor-pointer"><Upload size={18}/><span className="text-[10px] mt-0.5">Import</span><input type="file" accept="application/json" onChange={importJson} className="hidden"/></label>
      </footer>

      {scanOpen && (
        <div className="fixed inset-0 z-50 bg-[#15211b]/55 flex items-end sm:items-center justify-center p-3">
          <div className="w-full max-w-md rounded-[24px] bg-cream p-4 safe-bottom">
            <div className="flex items-center justify-between mb-3"><div><p className="text-xs text-sage font-semibold">PHASE 2</p><h2 className="text-lg font-semibold">Scan Puzzle</h2></div><button onClick={() => setScanOpen(false)} className="h-11 w-11 rounded-full bg-white grid place-items-center"><X size={19}/></button></div>
            {scanPreview ? <img src={scanPreview} alt="Captured puzzle" className="w-full max-h-72 object-contain rounded-2xl bg-white"/> : <div className="h-48 rounded-2xl border-2 border-dashed border-[#bcc7bc] grid place-items-center text-sage"><ImagePlus size={32}/></div>}
            <label className="mt-3 h-12 rounded-full bg-ink text-white flex items-center justify-center gap-2 font-semibold cursor-pointer"><Camera size={19}/> Take or choose photo<input type="file" accept="image/*" capture="environment" className="hidden" onChange={e => { const f=e.target.files?.[0]; if(f) setScanPreview(URL.createObjectURL(f)) }}/></label>
            <p className="text-xs text-sage text-center mt-3">Image detection is scaffolded for a future update. Use Setup Pearls to enter the board.</p>
          </div>
        </div>
      )}
    </main>
  )
}
