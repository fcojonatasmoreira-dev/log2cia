import { useId, useState } from "react";
import { ChevronDown, ListFilter } from "lucide-react";

export default function FilterPanel({ children, activeCount = 0, className = "" }) {
  const [open, setOpen] = useState(false);
  const generatedId = useId();
  const panelId = `filter-panel-${generatedId.replaceAll(":", "")}`;

  return (
    <section className={`filter-panel ${className}`.trim()}>
      <button
        type="button"
        className="filter-panel-toggle"
        data-active={activeCount > 0}
        aria-expanded={open}
        aria-controls={panelId}
        aria-label={`Filtros${activeCount > 0 ? `, ${activeCount} ativos` : ""}`}
        onClick={() => setOpen((atual) => !atual)}
      >
        <ListFilter className="h-4 w-4" aria-hidden="true" />
        <span>Filtros</span>
        {activeCount > 0 && <span className="filter-panel-count" aria-hidden="true">{activeCount}</span>}
        <ChevronDown className={`ml-auto h-4 w-4 transition-transform duration-200 ${open ? "rotate-180" : ""}`} aria-hidden="true" />
      </button>
      <div
        id={panelId}
        className="filter-panel-clip"
        data-open={open}
        aria-hidden={!open}
        inert={!open}
      >
        <div className="filter-panel-content" role="region" aria-label="Opções de filtro">
          {children}
        </div>
      </div>
    </section>
  );
}
