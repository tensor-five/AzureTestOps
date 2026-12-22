import * as React from 'react';
import {
  WIDGET_WIDTHS,
  type StatisticsLayout,
  type StatisticsWidgetId,
  type WidgetPlacement,
  type WidgetWidth
} from '../../application/use-cases/compute-statistics-view.use-case.js';
import { useWidgetDrag } from './statistics-board.js';
import { WIDGET_CATALOG } from './widgets/widget-catalog.js';

const WIDTH_LABELS: Record<WidgetWidth, string> = { 3: '¼', 4: '⅓', 6: '½', 8: '⅔', 12: 'Voll' };
const WIDTH_NAMES: Record<WidgetWidth, string> = { 3: 'ein Viertel', 4: 'ein Drittel', 6: 'halbe Breite', 8: 'zwei Drittel', 12: 'volle Breite' };

/** Side panel to show, hide, size and reorder dashboard widgets. */
export function WidgetCustomizer({ layout, onChange, onMove, onReset, onClose }: {
  layout: StatisticsLayout;
  onChange(id: StatisticsWidgetId, patch: Partial<Omit<WidgetPlacement, 'id'>>): void;
  onMove(id: StatisticsWidgetId, targetId: StatisticsWidgetId): void;
  onReset(): void;
  onClose(): void;
}): React.ReactElement {
  const drag = useWidgetDrag(onMove);
  const visibleCount = layout.widgets.filter(widget => widget.visible).length;
  return (
    <aside className="statistics-customizer" aria-label="Widgets anpassen">
      <header>
        <h3>Widgets anpassen</h3>
        <span className="statistics-hint">{`${visibleCount} von ${layout.widgets.length} sichtbar`}</span>
      </header>
      <p className="statistics-hint">Breite auf dem 12er-Raster wählen, Reihenfolge per Pfeil oder Ziehen ändern.</p>
      <ol className="statistics-customizer-list">
        {layout.widgets.map((placement, index) => {
          const definition = WIDGET_CATALOG[placement.id];
          const state = drag.dragId === placement.id ? ' statistics-widget-dragging' : drag.overId === placement.id ? ' statistics-widget-drop' : '';
          return (
            <li key={placement.id} className={`statistics-customizer-row${placement.visible ? '' : ' statistics-customizer-row-hidden'}${state}`}
              {...drag.targetProps(placement.id)}>
              <span className="statistics-drag-handle" aria-hidden="true" {...drag.handleProps(placement.id)}>⠿</span>
              <label className="statistics-customizer-name" title={definition.description}>
                <input type="checkbox" checked={placement.visible} onChange={event => onChange(placement.id, { visible: event.target.checked })} />
                <span>
                  {definition.title}
                  <small>{definition.group}</small>
                </span>
              </label>
              <select aria-label={`Breite ${definition.title}`} value={placement.width}
                onChange={event => onChange(placement.id, { width: Number(event.target.value) as WidgetWidth })}>
                {WIDGET_WIDTHS.map(width => <option key={width} value={width} title={WIDTH_NAMES[width]}>{WIDTH_LABELS[width]}</option>)}
              </select>
              <button type="button" aria-label={`${definition.title} nach oben`} disabled={index === 0}
                onClick={() => onMove(placement.id, layout.widgets[index - 1].id)}>↑</button>
              <button type="button" aria-label={`${definition.title} nach unten`} disabled={index === layout.widgets.length - 1}
                onClick={() => onMove(placement.id, layout.widgets[index + 1].id)}>↓</button>
            </li>
          );
        })}
      </ol>
      <footer>
        <button type="button" onClick={onReset}>Standard wiederherstellen</button>
        <button type="button" className="statistics-primary-button" onClick={onClose}>Fertig</button>
      </footer>
    </aside>
  );
}
