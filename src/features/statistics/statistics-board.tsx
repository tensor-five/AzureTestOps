import * as React from 'react';
import type { StatisticsLayout, StatisticsWidgetId } from '../../application/use-cases/compute-statistics-view.use-case.js';
import { WIDGET_CATALOG } from './widgets/widget-catalog.js';
import type { WidgetContext } from './widgets/widget-context.js';

/** Drag-and-drop state shared by the board and the customize panel. */
export function useWidgetDrag(onMove: (id: StatisticsWidgetId, targetId: StatisticsWidgetId) => void) {
  const [dragId, setDragId] = React.useState<StatisticsWidgetId | null>(null);
  const [overId, setOverId] = React.useState<StatisticsWidgetId | null>(null);
  // Drag events can arrive before React re-renders, so the handlers read the dragged id from a ref.
  const dragRef = React.useRef<StatisticsWidgetId | null>(null);
  const reset = () => { dragRef.current = null; setDragId(null); setOverId(null); };
  return {
    dragId,
    overId,
    handleProps: (id: StatisticsWidgetId) => ({
      draggable: true,
      onDragStart: (event: React.DragEvent) => {
        // Firefox only starts a drag when data is set.
        event.dataTransfer.setData('text/plain', id);
        event.dataTransfer.effectAllowed = 'move';
        dragRef.current = id;
        setDragId(id);
      },
      onDragEnd: reset
    }),
    targetProps: (id: StatisticsWidgetId) => ({
      onDragOver: (event: React.DragEvent) => {
        if (dragRef.current === null) return;
        event.preventDefault();
        event.dataTransfer.dropEffect = 'move';
        if (overId !== id) setOverId(id);
      },
      onDrop: (event: React.DragEvent) => {
        const dragged = dragRef.current;
        if (dragged === null) return;
        event.preventDefault();
        if (dragged !== id) onMove(dragged, id);
        reset();
      }
    })
  };
}

export function StatisticsBoard({ layout, context, onMove }: {
  layout: StatisticsLayout;
  context: WidgetContext;
  onMove(id: StatisticsWidgetId, targetId: StatisticsWidgetId): void;
}): React.ReactElement {
  const drag = useWidgetDrag(onMove);
  const visible = layout.widgets.filter(widget => widget.visible);
  if (visible.length === 0) return <div className="statistics-empty">Alle Widgets sind ausgeblendet. Über „Widgets anpassen“ blendest du sie wieder ein.</div>;
  return (
    <div className="statistics-board-frame">
      <div className="statistics-board">
        {visible.map(placement => {
          const definition = WIDGET_CATALOG[placement.id];
          const Body = definition.Body;
          const aside = definition.aside?.(context);
          const state = drag.dragId === placement.id ? ' statistics-widget-dragging' : drag.overId === placement.id ? ' statistics-widget-drop' : '';
          return (
            <article key={placement.id} className={`statistics-card statistics-widget${state}`} data-widget={placement.id}
              style={{ '--statistics-span': placement.width } as React.CSSProperties} {...drag.targetProps(placement.id)}>
              <header>
                <span className="statistics-widget-title">
                  {/* Chromium never starts a native drag on <button>; keyboard users reorder through the customize panel. */}
                  <span className="statistics-drag-handle" aria-hidden="true" title={`${definition.title} verschieben`}
                    {...drag.handleProps(placement.id)}>⠿</span>
                  <h3>{definition.title}</h3>
                </span>
                {aside !== undefined && aside !== null && <span>{aside}</span>}
              </header>
              <Body context={context} />
            </article>
          );
        })}
      </div>
    </div>
  );
}
