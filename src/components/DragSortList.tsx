import { useRef, type ReactNode } from 'react'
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

/**
 * A list whose rows can be reordered by press-and-hold, then drag: about 250 ms
 * with the mouse, 400 ms with a finger. A plain tap/click still opens the row and
 * a plain swipe still scrolls, because the drag only starts after the hold and
 * moving first cancels it. Keyboard: focus a row, Space to pick up, arrows, Space.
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
  // The click that ends a drag must not open the row it was dropped on
  const justDragged = useRef(false)

  if (!enabled) return <div>{items.map(i => <div key={i.id}>{renderItem(i)}</div>)}</div>

  function onDragEnd(e: DragEndEvent) {
    justDragged.current = true
    setTimeout(() => { justDragged.current = false }, 0)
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
      onDragStart={() => { justDragged.current = true }}
      onDragEnd={onDragEnd}
      onDragCancel={() => { setTimeout(() => { justDragged.current = false }, 0) }}
    >
      <SortableContext items={items.map(i => i.id)} strategy={verticalListSortingStrategy}>
        <div
          onClickCapture={e => { if (justDragged.current) { e.preventDefault(); e.stopPropagation() } }}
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
