import { CalendarDays, Clock3, FileText, ShieldAlert, UsersRound } from "lucide-react";
import { FILTROS_INDICADORES_LICENCAS } from "./licencasIndicadores.js";

export function cartoesLicencasDashboard(metrics, modoPolicial = false) {
  const licencas = metrics?.licencas;
  if (!licencas) return [];
  const prefixo = modoPolicial ? "Meus " : "";
  return [
    { titulo: `${prefixo}afastamentos ativos`, valor: licencas.afastamentosAtivos, legenda: "Atestados e LTS em acompanhamento", icone: UsersRound, cor: "emerald", rota: "/licencas-atestados?estado=EM_ACOMPANHAMENTO" },
    { titulo: "Entrega física pendente", valor: licencas.aguardandoEntrega, legenda: "Documentos aguardando apresentação", icone: FileText, cor: "amber", rota: "/licencas-atestados?pendente=sim" },
    { titulo: "LTS aguardando perícia", valor: licencas.aguardandoPericia, legenda: "Sem perícia ativa ou realizada", icone: CalendarDays, cor: "violet", rota: `/licencas-atestados?indicador=${FILTROS_INDICADORES_LICENCAS.aguardandoPericia}` },
    { titulo: "Perícias agendadas", valor: licencas.periciasAgendadas, legenda: "Agendamentos ativos", icone: CalendarDays, cor: "blue", rota: `/licencas-atestados?indicador=${FILTROS_INDICADORES_LICENCAS.periciasAgendadas}` },
    { titulo: "Faltas sem novo agendamento", valor: licencas.faltasPendentesReagendamento, legenda: "Sem agendamento posterior", icone: ShieldAlert, cor: "rose", rota: `/licencas-atestados?indicador=${FILTROS_INDICADORES_LICENCAS.faltasPendentes}` },
    { titulo: "Retornos nos próximos 7 dias", valor: licencas.retornosProximos, legenda: "Previsões de retorno próximas", icone: Clock3, cor: "sky", rota: `/licencas-atestados?indicador=${FILTROS_INDICADORES_LICENCAS.retornosProximos}` },
  ];
}
