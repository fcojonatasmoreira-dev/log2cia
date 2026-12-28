import { useEffect, useRef } from "react";
import { LoaderCircle } from "lucide-react";

export default function ProcessamentoOverlay({ aberto, mensagem }) {
  const dialogRef = useRef(null);

  useEffect(() => {
    if (aberto) dialogRef.current?.focus();
  }, [aberto]);

  if (!aberto) return null;

  return (
    <div className="fixed inset-0 z-[120] flex items-center justify-center bg-slate-950/45 p-4 backdrop-blur-md">
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="banco-horas-processando-titulo"
        aria-busy="true"
        tabIndex={-1}
        onKeyDown={(event) => {
          event.preventDefault();
          event.stopPropagation();
        }}
        className="flex w-full max-w-sm flex-col items-center gap-4 rounded-2xl border border-blue-100 bg-white p-7 text-center shadow-2xl outline-none dark:border-slate-600 dark:bg-slate-800"
      >
        <LoaderCircle aria-hidden="true" className="h-10 w-10 animate-spin text-blue-600 dark:text-blue-400" />
        <h2 id="banco-horas-processando-titulo" className="text-base font-bold text-blue-800 dark:text-blue-100">
          {mensagem}
        </h2>
        <span className="sr-only" role="status" aria-live="assertive">{mensagem}</span>
      </div>
    </div>
  );
}
