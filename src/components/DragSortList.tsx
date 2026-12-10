import { useEffect, useRef, type ReactNode } from 'react'
import {
  DndContext, closestCenter, KeyboardSensor, MouseSensor, TouchSensor,
  useSensor, useSensors, type DragEndEvent,
} from '@dnd-kit/core'
import {
  SortableContext, arrayMove, sortableKeyboardCoordinates, useSortable,
  verticalListSortingStrategy,
} from '@dnd-kit/sortable'
import { restrictToVerticalAxis, restrictToParentElement } from '@dnd-kit/modifiers'
import { CSS } from '@dnd-kit/utilities'
import { dragLog, initDragDebug } from '../lib/dragDebug'

const MOVE_PX = 6          // movement that turns a press into a drag attempt
const HOLD_MS = 250        // the mouse hold that picks a row up (touch: 400)
const AFTER_DRAG_MS = 500  // clicks this soon after a drop are part of the drag

/**
 * A list whose rows can be reordered by press-and-hold, then drag: about 250 ms
 * with the mouse, 400 ms with a finger. A plain tap/click still opens the row and
 * a plain swipe still scrolls, because the drag only starts after the hold and
 * moving first cancels it. Any press that moved or was held never opens the row:
 * opening after sorting needs a new click. Keyboard: focus a row, Space to pick up, arrows, Space.
 *
 * `enabled` false renders the rows as an ordinary list. `onReorder` gets every id
 * in the new order after a drop; the caller saves it.
 *
 * Used by Customers and Partners (Custom sort, each user's own order, db/89).
 */
export default function DragSortList<T extends { id: string }>({ items, enabled, onReorder, renderItem }: {
  items: T[]
  enabled: boolean
  onReorder: (ids: string[]) => void
  renderItem: (item: T) => ReactNode
}) {
  const sensors = useSensors(
    useSensor(MouseSensor, { activationConstraint: { delay: 250, tolerance: 5 } }),
    useSensor(TouchSensor, { activationConstraint: { delay: 400, tolerance: 8 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  )
  // Only a short, still tap/click opens a row. A press that moved, was held long
  // enough to pick the row up, or ended a drag is a sorting gesture, so the click
  // the browser fires after it is swallowed and opening needs a new click.
  const press = useRef({ x: 0, y: 0, at: 0, moved: false })
  const lastDragEnd = useRef(0)
  const listRef = useRef<HTMLDivElement | null>(null)
  useEffect(() => { initDragDebug() }, [])

  // The guard is a native listener on window, capture phase: the first thing a
  // click meets. It cannot be a React handler: during a drag @dnd-kit stops click
  // propagation at the document (without preventDefault), so React never sees that
  // click, and a click landing on the <a> itself was followed by the browser as a
  // plain link (a full page load to the row). Seen on a Mac touchpad in Chrome.
  useEffect(() => {
    if (!enabled) return
    const onClick = (e: MouseEvent) => {
      const list = listRef.current
      if (!list || !(e.target instanceof Node) || !list.contains(e.target)) return
      if (e.detail === 0) return // keyboard activation (Enter on a focused row)
      const p = press.current
      const sortingGesture =
        Date.now() - lastDragEnd.current < AFTER_DRAG_MS ||
        p.moved ||
        (p.at > 0 && Date.now() - p.at >= HOLD_MS)
      dragLog(`guard: sinceDrop=${Date.now() - lastDragEnd.current}ms moved=${p.moved} held=${p.at ? Date.now() - p.at : -1}ms -> ${sortingGesture ? 'BLOCK' : 'allow'}`)
      press.current = { x: 0, y: 0, at: 0, moved: false }
      if (sortingGesture) { e.preventDefault(); e.stopPropagation() }
    }
    window.addEventListener('click', onClick, true)
    return () => window.removeEventListener('click', onClick, true)
  }, [enabled])

  if (!enabled) return <div>{items.map(i => <div key={i.id}>{renderItem(i)}</div>)}</div>

  function onDragEnd(e: DragEndEvent) {
    lastDragEnd.current = Date.now()
    dragLog(`dnd onDragEnd over=${e.over ? 'yes' : 'no'}`)
    const { active, over } = e
    if (!over || active.id === over.id) return
    const ids = items.map(i => i.id)
    const from = ids.indexOf(String(active.id))
    const to = ids.indexOf(String(over.id))
    if (from < 0 || to < 0) return
    onReorder(arrayMove(ids, from, to))
  }

  return (
    <DndContext
      sensors={sensors}
      collisionDetection={closestCenter}
      modifiers={[restrictToVerticalAxis, restrictToParentElement]}
      onDragStart={() => dragLog('dnd onDragStart (row lifted)')}
      onDragEnd={onDragEnd}
      onDragCancel={() => { lastDragEnd.current = Date.now(); dragLog('dnd onDragCancel') }}
    >
      <SortableContext items={items.map(i => i.id)} strategy={verticalListSortingStrategy}>
        <div
          ref={listRef}
          onPointerDownCapture={e => { press.current = { x: e.clientX, y: e.clientY, at: Date.now(), moved: false } }}
          onPointerMoveCapture={e => {
            const p = press.current
            if (p.at && Math.hypot(e.clientX - p.x, e.clientY - p.y) > MOVE_PX) p.moved = true
          }}
        >
          {items.map(i => <SortableRow key={i.id} id={i.id}>{renderItem(i)}</SortableRow>)}
        </div>
      </SortableContext>
    </DndContext>
  )
}

function SortableRow({ id, children }: { id: string; children: ReactNode }) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id })
  return (
    <div
      ref={setNodeRef}
      className={`drag-row${isDragging ? ' drag-row--active' : ''}`}
      style={{ transform: CSS.Transform.toString(transform), transition }}
      {...attributes}
      {...listeners}
    >
      {children}
    </div>
  )
}
