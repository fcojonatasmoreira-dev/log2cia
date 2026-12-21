import { CalendarDays, Gift, UserRound } from "lucide-react";

function dataPt(valor) {
  if (!valor) return "Data não registrada";
  const data = new Date(valor);
  return Number.isNaN(data.getTime())
    ? "Data não registrada"
    : data.toLocaleDateString("pt-BR", { timeZone: "America/Fortaleza" });
}

function responsavelLabel(responsavel) {
  if (!responsavel) return "Responsável não registrado";
  const nome = responsavel.nome_guerra || responsavel.nome_completo || "Policial";
  return [responsavel.posto_graduacao, nome].filter(Boolean).join(" — ");
}

export default function SelecaoFolgaDispensa({ unidades = [], valor = "", onChange, disabled = false }) {
  if (!unidades.length) {
    return <p className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">
      Nenhuma folga disponível para seleção. Folgas reservadas, utilizadas ou revogadas não aparecem nesta lista.
    </p>;
  }

  return <fieldset className="space-y-2">
    <legend className="mb-2 block text-xs font-bold uppercase text-slate-600">Escolha a folga que deseja utilizar</legend>
    {unidades.map((unidade) => {
      const selecionada = valor === unidade.id;
      const origem = unidade.origem_descricao || "Saldo anterior — origem não identificada";
      return <label key={unidade.id} className={`block cursor-pointer rounded-xl border p-3 transition ${selecionada ? "border-blue-500 bg-blue-50 ring-1 ring-blue-500" : "border-slate-200 bg-white hover:border-blue-300"}`}>
        <input type="radio" name="folga_unidade_id" value={unidade.id} checked={selecionada} disabled={disabled}
          onChange={() => onChange?.(unidade.id)} className="sr-only" />
        <span className="flex items-start gap-3">
          <Gift className="mt-0.5 h-4 w-4 shrink-0 text-emerald-700" aria-hidden="true" />
          <span className="min-w-0 flex-1">
            <span className="block font-semibold text-slate-900">{origem}</span>
            <span className="mt-1 flex flex-wrap gap-x-4 gap-y-1 text-xs text-slate-600">
              <span className="inline-flex items-center gap-1"><CalendarDays className="h-3.5 w-3.5" aria-hidden="true" />Concedida em {dataPt(unidade.data_concessao)}</span>
              <span className="inline-flex items-center gap-1"><UserRound className="h-3.5 w-3.5" aria-hidden="true" />{responsavelLabel(unidade.responsavel)}</span>
            </span>
            <span className="mt-2 inline-flex rounded-full border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-xs font-bold text-emerald-800">Disponível para esta solicitação</span>
          </span>
        </span>
      </label>;
    })}
  </fieldset>;
}
