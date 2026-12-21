import { ChevronDown } from "lucide-react";

export default function ControleEscalaSection({ id, titulo, quantidade, Icone, estilo, aberta, onToggle, children }) {
  const rotulo = id === "aplicados"
    ? `${aberta ? "Ocultar" : "Mostrar"} serviços aplicados (${quantidade})`
    : `${aberta ? "Recolher" : "Expandir"} ${titulo}`;

  return <section className={`overflow-hidden rounded-xl border bg-white shadow-sm ${estilo.borda}`}>
    <button
      type="button"
      aria-expanded={aberta}
      aria-controls={`secao-controle-escala-${id}`}
      aria-label={`${rotulo}; ${quantidade} ${quantidade === 1 ? "registro" : "registros"}`}
      onClick={onToggle}
      className={`flex w-full items-center gap-3 px-3 py-3 text-left transition hover:brightness-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-blue-600 sm:px-4 ${estilo.cabecalho}`}
    >
      <Icone aria-hidden="true" className="h-5 w-5 shrink-0" />
      <span className="min-w-0 flex-1 text-sm font-bold sm:text-base">{titulo}</span>
      {id === "aplicados" && !aberta && <span className="inline-flex rounded-lg border border-slate-400 px-2 py-1 text-[10px] font-semibold leading-tight sm:px-2.5 sm:text-xs">{rotulo}</span>}
      <span className="rounded-full border border-current/20 bg-white/70 px-2.5 py-1 text-xs font-bold tabular-nums" aria-hidden="true">{quantidade}</span>
      <ChevronDown aria-hidden="true" className={`h-5 w-5 shrink-0 transition-transform ${aberta ? "rotate-180" : ""}`} />
    </button>
    {aberta && <div id={`secao-controle-escala-${id}`} className="space-y-2 border-t border-slate-200/80 p-2.5 sm:p-3">
      {children}
    </div>}
  </section>;
}
