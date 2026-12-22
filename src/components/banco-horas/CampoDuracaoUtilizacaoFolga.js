import { createElement } from "react";

export default function CampoDuracaoUtilizacaoFolga({
  tipo,
  turno,
  horasServico,
  onChange,
}) {
  if (tipo !== "utilizacao_folga" || turno !== "OUTRO") return null;

  return createElement(
    "div",
    null,
    createElement(
      "label",
      {
        htmlFor: "duracao-servico-folga",
        className: "block text-xs font-bold uppercase text-slate-500 mb-1",
      },
      "Duração do serviço (h)",
    ),
    createElement("input", {
      id: "duracao-servico-folga",
      type: "number",
      min: "0.01",
      step: "0.01",
      max: "9999",
      value: horasServico,
      onChange,
      required: true,
      className: "w-full rounded-xl border border-slate-300 px-3 py-2.5 text-sm bg-white",
      placeholder: "Ex.: 8",
    }),
  );
}
