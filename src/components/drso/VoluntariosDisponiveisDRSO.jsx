import { useEffect, useMemo, useState } from "react";
import { Search, UserCheck } from "lucide-react";
import { acaoDrso, consultarUltimoDrso } from "../../services/drsoService.js";
import { filtrarDisponibilidadesCompativeis, rotuloHorarioDisponibilidade } from "../../utils/drsoAvailability.js";

const horas = (escala) => {
  const [hi, mi] = String(escala.horario_inicio).slice(0, 5).split(":").map(Number);
  const [hf, mf] = String(escala.horario_fim).slice(0, 5).split(":").map(Number);
  let total = hf * 60 + mf - hi * 60 - mi;
  if (total <= 0) total += 1440;
  return total / 60;
};
const nome = (policial) => [policial?.posto_graduacao, policial?.numeral, policial?.nome_guerra || policial?.nome_completo].filter(Boolean).join(" ") || "Policial";
const buscar = (valor) => String(valor || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().trim();
const intervalo = (escala) => {
  const base = Date.parse(`${escala.data_servico}T00:00:00Z`);
  const minutos = (valor) => { const [h, m] = String(valor).slice(0, 5).split(":").map(Number); return h * 60 + m; };
  const inicio = minutos(escala.horario_inicio);
  let fim = minutos(escala.horario_fim);
  if (fim <= inicio) fim += 1440;
  return [base + inicio * 60_000, base + fim * 60_000];
};
const agoraFortaleza = () => {
  const partes = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Fortaleza", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23" }).formatToParts(new Date());
  return `${partes.find((item) => item.type === "year").value}-${partes.find((item) => item.type === "month").value}-${partes.find((item) => item.type === "day").value} ${partes.find((item) => item.type === "hour").value}:${partes.find((item) => item.type === "minute").value}:${partes.find((item) => item.type === "second").value}`;
};

export default function VoluntariosDisponiveisDRSO({ escalas = [], disponibilidades = [], policiais = [], vinculos = [], atualizar, escalaSelecionadaId = "", mostrarSeletor = true, gerenciar = false }) {
  const escalasAbertas = useMemo(() => escalas.filter((item) => item.status === "aberta"), [escalas]);
  const [escalaId, setEscalaId] = useState(escalasAbertas[0]?.id || "");
  const [busca, setBusca] = useState("");
  const [enviando, setEnviando] = useState("");
  const [erro, setErro] = useState("");
  const [ultimosDrso, setUltimosDrso] = useState({});
  const [erroHistorico, setErroHistorico] = useState("");
  useEffect(() => {
    if (!gerenciar) return undefined;
    let ativo = true;
    consultarUltimoDrso()
      .then((resultado) => { if (ativo) setUltimosDrso(resultado.por_policial || {}); })
      .catch((error) => { if (ativo) setErroHistorico(error.message || "Não foi possível consultar o último DRSO realizado."); });
    return () => { ativo = false; };
  }, [gerenciar]);
  const escalaIdAtual = escalaSelecionadaId || (escalasAbertas.some((item) => item.id === escalaId) ? escalaId : escalasAbertas[0]?.id || "");
  const escala = escalasAbertas.find((item) => item.id === escalaIdAtual);
  const pessoas = useMemo(() => new Map(policiais.map((item) => [`${item.origem_efetivo === "externo" ? "e" : "i"}:${item.id}`, item])), [policiais]);
  const criterios = useMemo(() => {
    const resultado = new Map();
    const agora = agoraFortaleza();
    for (const vinculo of vinculos) {
      const servico = escalas.find((item) => item.id === vinculo.escala_id);
      if (!servico || !["REALIZADO", "PROGRAMADO"].includes(vinculo.realizacao_status)) continue;
      if (vinculo.realizacao_status === "PROGRAMADO") {
        let dataFim = servico.data_servico;
        if (String(servico.horario_fim).slice(0, 5) <= String(servico.horario_inicio).slice(0, 5)) {
          const [ano, mes, dia] = dataFim.split("-").map(Number);
          dataFim = new Date(Date.UTC(ano, mes - 1, dia + 1)).toISOString().slice(0, 10);
        }
        if (`${dataFim} ${String(servico.horario_fim).slice(0, 5)}:00` > agora) continue;
      }
      const chave = `${vinculo.policial_externo_id ? "e" : "i"}:${vinculo.policial_externo_id || vinculo.policial_id}`;
      const item = resultado.get(chave) || { voluntarios: 0, horasVoluntarias: 0, compulsorios: 0, horasCompulsorias: 0, ultima: null };
      if (vinculo.modalidade_servico === "COMPULSORIA") { item.compulsorios += 1; item.horasCompulsorias += horas(servico); }
      else { item.voluntarios += 1; item.horasVoluntarias += horas(servico); item.ultima = !item.ultima || servico.data_servico > item.ultima ? servico.data_servico : item.ultima; }
      resultado.set(chave, item);
    }
    return resultado;
  }, [vinculos, escalas]);
  const candidatos = useMemo(() => {
    if (!escala) return [];
    const query = buscar(busca);
    const selecionadosNaEscala = new Set(vinculos
      .filter((item) => item.escala_id === escala.id && item.status === "selecionado")
      .map((item) => `${item.policial_externo_id ? "e" : "i"}:${item.policial_externo_id || item.policial_id}`));
    const porPolicial = new Map();
    for (const disponibilidade of filtrarDisponibilidadesCompativeis(disponibilidades.filter((item) => item.situacao === "DISPONIVEL"), escala)) {
      const chave = `${disponibilidade.policial_externo_id ? "e" : "i"}:${disponibilidade.policial_externo_id || disponibilidade.policial_id}`;
      if (selecionadosNaEscala.has(chave)) continue;
      const policial = pessoas.get(chave);
      if (query && !buscar(nome(policial)).includes(query)) continue;
      const candidato = porPolicial.get(chave) || { disponibilidade, disponibilidades: [], policial };
      candidato.disponibilidades.push(disponibilidade);
      porPolicial.set(chave, candidato);
    }
    return [...porPolicial.values()].sort((a, b) => nome(a.policial).localeCompare(nome(b.policial), "pt-BR"));
  }, [escala, disponibilidades, pessoas, busca, vinculos]);
  const selecionar = async (disponibilidade) => {
    setEnviando(disponibilidade.id); setErro("");
    try { await acaoDrso({ acao: "selecionar_disponibilidade", disponibilidade_id: disponibilidade.id, escala_id: escala.id }); await atualizar?.(); }
    catch (error) { setErro(error.message || "Não foi possível selecionar este voluntário."); }
    finally { setEnviando(""); }
  };
  if (!escala) return null;

  return <section aria-labelledby="titulo-voluntarios-disponiveis" className="rounded-xl border border-blue-200 bg-blue-50/50 p-3 drso-dark:border-blue-900 drso-dark:bg-blue-950/30 sm:p-4">
    <div className="mb-3 flex flex-wrap items-start justify-between gap-2"><div><h3 id="titulo-voluntarios-disponiveis" className="font-bold text-slate-900 drso-dark:text-slate-100">Voluntários disponíveis para a escala</h3><p className="mt-1 text-xs text-slate-600 drso-dark:text-slate-300">Seleção manual; vagas e conflitos são confirmados pelo controle transacional.</p></div>{mostrarSeletor && <label className="text-xs font-semibold text-slate-600 drso-dark:text-slate-300">Escala<select aria-label="Escala para seleção de voluntário" value={escala.id} onChange={(evento) => setEscalaId(evento.target.value)} className="mt-1 min-h-10 rounded-lg border border-slate-300 bg-white px-2 text-sm drso-dark:border-slate-600 drso-dark:bg-slate-800 drso-dark:text-slate-100">{escalasAbertas.map((item) => <option key={item.id} value={item.id}>{item.data_servico.split("-").reverse().join("/")} · {String(item.horario_inicio).slice(0, 5)}–{String(item.horario_fim).slice(0, 5)}</option>)}</select></label>}</div>
    <label className="relative block text-xs font-semibold text-slate-600 drso-dark:text-slate-300">Pesquisar policial<Search aria-hidden="true" className="pointer-events-none absolute bottom-3 left-3 h-4 w-4 text-slate-400" /><input type="search" value={busca} onChange={(evento) => setBusca(evento.target.value)} placeholder="Nome, posto ou numeral" className="mt-1 min-h-11 w-full rounded-lg border border-slate-300 bg-white py-2 pl-9 pr-3 text-sm drso-dark:border-slate-600 drso-dark:bg-slate-800 drso-dark:text-slate-100" /></label>
    {erro && <p role="alert" className="mt-3 rounded-lg bg-rose-50 p-3 text-sm text-rose-700">{erro}</p>}
    {erroHistorico && <p role="alert" className="mt-3 rounded-lg bg-amber-50 p-3 text-sm text-amber-900">{erroHistorico}</p>}
    {!candidatos.length ? <p className="py-5 text-center text-sm text-slate-500">Nenhuma disponibilidade compatível para esta escala.</p> : <ul className="mt-3 divide-y divide-blue-100 overflow-hidden rounded-xl border border-blue-100 bg-white drso-dark:divide-slate-700 drso-dark:border-slate-700 drso-dark:bg-slate-900">{candidatos.map(({ disponibilidade, disponibilidades: horariosDisponiveis, policial }) => {
      const chave = `${disponibilidade.policial_externo_id ? "e" : "i"}:${disponibilidade.policial_externo_id || disponibilidade.policial_id}`;
      const resumo = criterios.get(chave) || { voluntarios: 0, ultima: null };
      const alvo = intervalo(escala);
      const conflito = vinculos.some((vinculo) => {
        const chaveVinculoAtual = `${vinculo.policial_externo_id ? "e" : "i"}:${vinculo.policial_externo_id || vinculo.policial_id}`;
        if (vinculo.status !== "selecionado" || vinculo.escala_id === escala.id || chaveVinculoAtual !== chave) return false;
        const outra = escalas.find((item) => item.id === vinculo.escala_id);
        if (!outra) return false;
        const faixa = intervalo(outra);
        return faixa[0] < alvo[1] && faixa[1] > alvo[0];
      });
      const ultimoDrso = ultimosDrso[chave];
      return <li key={chave} className="flex flex-col gap-2 p-3 sm:flex-row sm:items-center sm:justify-between"><div className="min-w-0"><p className="text-sm font-semibold text-slate-900 drso-dark:text-slate-100">{nome(policial)}{disponibilidade.policial_externo_id && <span className="ml-2 rounded bg-violet-100 px-1.5 py-0.5 text-[10px] font-bold text-violet-700">Externo</span>}</p><p className="mt-1 text-xs text-slate-600 drso-dark:text-slate-300">{[...new Set(horariosDisponiveis.map(rotuloHorarioDisponibilidade))].join(" · ")}</p><p className="text-xs text-slate-500">DRSOs voluntários realizados no mês: {resumo.voluntarios} · Último DRSO: {ultimoDrso ? ultimoDrso.split("-").reverse().join("/") : "—"}</p>{conflito && <p className="text-xs font-semibold text-amber-700">Conflito conhecido com outro serviço selecionado; a seleção será bloqueada.</p>}</div><button type="button" disabled={Boolean(enviando)} onClick={() => selecionar(disponibilidade)} className="inline-flex min-h-11 shrink-0 items-center justify-center gap-1 rounded-lg bg-blue-700 px-3 py-2 text-sm font-semibold text-white disabled:opacity-60"><UserCheck aria-hidden="true" className="h-4 w-4" />{enviando === disponibilidade.id ? "Selecionando…" : "Selecionar"}</button></li>;
    })}</ul>}
  </section>;
}
