import { useMemo, useState } from "react";
import { CalendarClock, CarFront, CheckCircle2, ChevronDown, Clock3, MapPin, Plus, Search, ShieldCheck, UserRound, UsersRound, X } from "lucide-react";
import { calcularDuracaoServico, filtrarHistoricoServico, quilometragemPercorrida, textoBuscaEfetivo } from "../../utils/entradaSaidaServico.js";

const inputClass = "w-full min-h-11 rounded-xl border border-slate-300 bg-white px-3 py-2.5 text-sm text-slate-900 shadow-sm outline-none transition placeholder:text-slate-400 focus:border-blue-600 focus:ring-2 focus:ring-blue-100";
const identidade = (p) => p ? [p.posto_graduacao, p.numeral, p.nome_guerra || p.nome_completo, p.matricula].filter(Boolean).join(" · ") : "Não informado";
const dataHora = (valor) => valor ? new Date(valor).toLocaleString("pt-BR") : "Não informada";
const dataLocalInput = () => {
  const agora = new Date();
  const deslocamento = agora.getTimezoneOffset() * 60_000;
  return new Date(agora.getTime() - deslocamento).toISOString().slice(0, 16);
};

function Rotulo({ children }) { return <label className="grid gap-1.5 text-xs font-semibold text-slate-700">{children}</label>; }
function NomePolicial({ pessoa }) { return <span>{identidade(pessoa)}</span>; }
function SecaoFormulario({ numero, titulo, descricao, Icone, children }) {
  return <section className="space-y-3 rounded-2xl border border-slate-200 bg-white p-3.5 shadow-sm sm:p-4">
    <header className="flex items-start gap-3">
      <span className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-blue-50 text-blue-700"><Icone size={18}/></span>
      <div className="min-w-0"><p className="text-[10px] font-bold uppercase tracking-[0.16em] text-blue-700">Etapa {numero}</p><h3 className="text-sm font-extrabold text-slate-900 sm:text-base">{titulo}</h3><p className="mt-0.5 text-xs leading-relaxed text-slate-600">{descricao}</p></div>
    </header>
    {children}
  </section>;
}
function PolicialCard({ pessoa, funcao, remover }) {
  return <div className="flex min-w-0 items-center gap-2.5 rounded-xl border border-slate-200 bg-white p-2.5 shadow-sm">
    <span className={`grid h-9 w-9 shrink-0 place-items-center rounded-lg ${funcao === "Comandante" ? "bg-blue-100 text-blue-800" : funcao === "Motorista" ? "bg-cyan-50 text-cyan-800" : "bg-slate-100 text-slate-700"}`}><UserRound size={17}/></span>
    <span className="min-w-0 flex-1"><strong className="block truncate text-xs text-slate-900">{pessoa?.posto_graduacao || "Policial"} · {pessoa?.nome_guerra || pessoa?.nome_completo || "Identificação não disponível"}</strong><span className="mt-0.5 block truncate text-[10px] text-slate-600">Matrícula {pessoa?.matricula || "—"} <span className="px-1 text-slate-400">·</span> Numeral {pessoa?.numeral || "—"}</span></span>
    <span className="shrink-0 rounded-full bg-slate-100 px-2 py-1 text-[9px] font-bold text-slate-700">{funcao}</span>
    {remover && <button type="button" onClick={remover} aria-label={`Remover ${funcao.toLowerCase()}`} className="grid h-11 w-11 shrink-0 place-items-center rounded-lg text-slate-500 transition hover:bg-rose-50 hover:text-rose-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"><X size={16}/></button>}
  </div>;
}

export default function PainelEntradaSaidaServico({
  registros = [], viaturas = [], macroareas = [], usuario,
  buscarPoliciais = async () => [], aoRegistrar = async () => {},
  aoEncerrar = async () => {}, carregando = false,
}) {
  const [aba, setAba] = useState("em-servico");
  const [dataInicio, setDataInicio] = useState(dataLocalInput);
  const [viaturaId, setViaturaId] = useState("");
  const [motoristaId, setMotoristaId] = useState("");
  const [macroareaId, setMacroareaId] = useState("");
  const [kmInicial, setKmInicial] = useState("");
  const [observacoes, setObservacoes] = useState("");
  const [buscaMotorista, setBuscaMotorista] = useState("");
  const [buscaGuarnicao, setBuscaGuarnicao] = useState("");
  const [sugestoes, setSugestoes] = useState([]);
  const [destinoSugestoes, setDestinoSugestoes] = useState("");
  const [destinoFocado, setDestinoFocado] = useState("");
  const [pessoasSelecionadas, setPessoasSelecionadas] = useState({});
  const [integrantesIds, setIntegrantesIds] = useState([]);
  const [adicionandoIntegrante, setAdicionandoIntegrante] = useState(false);
  const [abertos, setAbertos] = useState(new Set());
  const [filtros, setFiltros] = useState({ de: "", ate: "", viatura: "", policial: "", macroarea: "" });
  const [kmFinais, setKmFinais] = useState({});
  const [observacoesFinais, setObservacoesFinais] = useState({});
  const [enviando, setEnviando] = useState(false);
  const [feedback, setFeedback] = useState("");

  const ativas = useMemo(() => registros.filter((item) => item.tipo_entrada === "inicio_servico" && item.ativo), [registros]);
  const historico = useMemo(() => filtrarHistoricoServico(
    registros.filter((item) => item.tipo_entrada === "inicio_servico" && !item.ativo), filtros,
  ), [registros, filtros]);

  async function pesquisar(valor, destino) {
    if (destino === "motorista") setBuscaMotorista(valor);
    else setBuscaGuarnicao(valor);
    if (textoBuscaEfetivo(valor).length < 2) { setSugestoes([]); setDestinoSugestoes(""); return; }
    try { setSugestoes(await buscarPoliciais(valor)); setDestinoSugestoes(destino); } catch { setSugestoes([]); setDestinoSugestoes(""); }
  }

  function alternarAberto(id) {
    setAbertos((anteriores) => {
      const proximos = new Set(anteriores);
      if (proximos.has(id)) proximos.delete(id);
      else proximos.add(id);
      return proximos;
    });
  }

  async function registrar(evento) {
    evento.preventDefault();
    setFeedback("");
    setEnviando(true);
    try {
      await aoRegistrar({
        viatura_id: viaturaId,
        data_hora_inicio: new Date(dataInicio).toISOString(),
        motorista_id: motoristaId,
        integrantes_ids: integrantesIds,
        macroarea_id: macroareaId,
        quilometragem: kmInicial,
        observacoes,
      });
      setFeedback("Entrada de serviço registrada.");
      setViaturaId(""); setMotoristaId(""); setMacroareaId(""); setKmInicial("");
      setObservacoes(""); setIntegrantesIds([]); setAdicionandoIntegrante(false); setBuscaMotorista(""); setBuscaGuarnicao(""); setSugestoes([]); setDestinoSugestoes(""); setDestinoFocado(""); setPessoasSelecionadas({});
      setDataInicio(dataLocalInput());
    } catch (error) { setFeedback(error.message || "Não foi possível registrar a entrada."); }
    finally { setEnviando(false); }
  }

  async function encerrar(registro) {
    const km = kmFinais[registro.id];
    if (km === undefined || km === "" || Number(km) < Number(registro.km_inicial)) {
      setFeedback("Informe uma quilometragem final igual ou superior à inicial.");
      return;
    }
    if (!window.confirm("Confirma o encerramento deste serviço? A data e a hora serão registradas pelo servidor.")) return;
    setEnviando(true); setFeedback("");
    try {
      await aoEncerrar(registro.id, { quilometragem: km, observacoes: observacoesFinais[registro.id] || "" });
      setFeedback("Serviço encerrado.");
    } catch (error) { setFeedback(error.message || "Não foi possível encerrar o serviço."); }
    finally { setEnviando(false); }
  }

  const selecionarSugestao = (pessoa, destino) => {
    if (destino === "motorista") {
      if (pessoa.id === usuario?.id) { setFeedback("O comandante da sessão não pode ser selecionado também como motorista."); return; }
      if (integrantesIds.includes(pessoa.id)) { setFeedback("Este policial já está na guarnição. Remova-o de lá antes de selecioná-lo como motorista."); return; }
      setPessoasSelecionadas((anteriores) => ({ ...anteriores, [pessoa.id]: pessoa }));
      setMotoristaId(pessoa.id); setBuscaMotorista(identidade(pessoa));
    } else {
      if (pessoa.id === motoristaId || pessoa.id === usuario?.id) { setFeedback("Comandante e motorista já fazem parte da composição."); return; }
      setPessoasSelecionadas((anteriores) => ({ ...anteriores, [pessoa.id]: pessoa }));
      setIntegrantesIds((anteriores) => anteriores.includes(pessoa.id) ? anteriores : [...anteriores, pessoa.id]);
      setBuscaGuarnicao(""); setAdicionandoIntegrante(false);
    }
    setSugestoes([]); setDestinoSugestoes(""); setDestinoFocado("");
  };

  const seletorPolicial = (destino) => {
    const busca = destino === "motorista" ? buscaMotorista : buscaGuarnicao;
    const jaSelecionados = destino === "motorista" ? [usuario?.id, ...integrantesIds] : [usuario?.id, motoristaId, ...integrantesIds];
    const opcoes = sugestoes.filter((pessoa) => !jaSelecionados.includes(pessoa.id));
    const mostrandoSugestoes = destinoFocado === destino && destinoSugestoes === destino && textoBuscaEfetivo(busca).length >= 2;
    return <div className="relative">
      <div className="relative"><input className={`${inputClass} pr-10`} value={busca} onFocus={() => setDestinoFocado(destino)} onBlur={() => setTimeout(() => { setDestinoFocado(""); setDestinoSugestoes(""); setSugestoes([]); }, 120)} onChange={(e) => pesquisar(e.target.value, destino)} placeholder="Matrícula, nome de guerra ou numeral" aria-label={destino === "motorista" ? "Buscar motorista" : "Buscar integrante da guarnição"} autoComplete="off" autoFocus={destino === "guarnicao" && adicionandoIntegrante}/><Search className="pointer-events-none absolute right-3 top-3.5 h-4 w-4 text-slate-400" aria-hidden="true"/></div>
      {mostrandoSugestoes && <div className="absolute inset-x-0 top-full z-30 mt-1 max-h-64 overflow-y-auto rounded-xl border border-slate-200 bg-white p-1.5 shadow-xl" role="listbox" aria-label="Sugestões de policiais">
        {opcoes.length ? opcoes.map((pessoa) => <button key={pessoa.id} type="button" role="option" aria-selected="false" onPointerDown={(evento) => { if (evento.pointerType === "mouse") evento.preventDefault(); }} onClick={() => selecionarSugestao(pessoa, destino)} className="flex min-h-14 w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left transition hover:bg-blue-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500">
          <span className="grid h-8 w-8 shrink-0 place-items-center rounded-lg bg-slate-100 text-slate-600"><UserRound size={15}/></span><span className="min-w-0 flex-1"><strong className="block truncate text-xs text-slate-900">{pessoa.posto_graduacao} · {pessoa.nome_guerra || pessoa.nome_completo}</strong><span className="block truncate text-[10px] text-slate-600">Matrícula {pessoa.matricula || "—"} · Numeral {pessoa.numeral || "—"}</span></span><span className="grid h-8 w-8 shrink-0 place-items-center rounded-lg bg-blue-700 text-white"><CheckCircle2 size={16}/></span>
        </button>) : <p className="px-3 py-3 text-xs text-slate-600">Nenhum policial disponível para este termo.</p>}
      </div>}
      {busca.length > 0 && textoBuscaEfetivo(busca).length < 2 && <p className="mt-1 text-[10px] text-slate-500">Digite ao menos 2 caracteres para buscar.</p>}
    </div>;
  };
  const pessoaPorId = (id) => pessoasSelecionadas[id] || registros.flatMap((registro) => [registro.responsavel, registro.motorista, ...(registro.integrantes || [])]).find((pessoa) => pessoa?.id === id);
  const integrantesSelecionados = integrantesIds.map(pessoaPorId).filter(Boolean);
  const totalGuarnicao = 1 + (motoristaId ? 1 : 0) + integrantesIds.length;
  function removerMotorista() { setMotoristaId(""); setBuscaMotorista(""); }

  const cards = (itens, tipo) => itens.map((registro) => {
    const aberto = abertos.has(registro.id);
    const pessoaPodeEncerrar = usuario?.id && usuario.id === registro.responsavel_id;
    return <article key={registro.id} className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm">
      <button type="button" aria-expanded={aberto} onClick={() => alternarAberto(registro.id)} className="flex w-full flex-wrap items-center justify-between gap-2 p-3 text-left sm:p-4">
        <span className="flex min-w-0 flex-1 items-center gap-2"><ChevronDown size={18} className={`shrink-0 text-blue-700 transition-transform ${aberto ? "rotate-180" : ""}`}/><strong className="truncate text-sm text-slate-900">{registro.viatura?.identificacao || "Viatura"} · {registro.viatura?.placa || "—"}</strong><span className="rounded-full bg-blue-50 px-2 py-1 text-xs font-semibold text-blue-800">{tipo === "ativo" ? "Em serviço" : "Encerrado"}</span></span>
        <span className="text-xs text-slate-600">{dataHora(registro.data_hora_inicio)} · {registro.km_inicial} km</span>
      </button>
      {aberto && <div className="grid gap-3 border-t border-slate-100 bg-slate-50/60 p-3 text-sm sm:grid-cols-2 sm:p-4">
        <p><span className="block text-xs font-semibold text-slate-500">Comandante</span><NomePolicial pessoa={registro.responsavel}/></p>
        <p><span className="block text-xs font-semibold text-slate-500">Motorista</span><NomePolicial pessoa={registro.motorista}/></p>
        <p><span className="block text-xs font-semibold text-slate-500">Macroárea</span>{registro.macroarea?.nome || "Não registrada"}</p>
        <p><span className="block text-xs font-semibold text-slate-500">Guarnição</span>{registro.integrantes?.length ? registro.integrantes.map(identidade).join("; ") : "Nenhum integrante adicional registrado"}</p>
        <p><span className="block text-xs font-semibold text-slate-500">Quilometragem inicial</span>{registro.km_inicial} km</p>
        {tipo === "encerrado" && <>
          <p><span className="block text-xs font-semibold text-slate-500">Saída</span>{dataHora(registro.data_hora_fim)}</p>
          <p><span className="block text-xs font-semibold text-slate-500">Quilometragem percorrida</span>{quilometragemPercorrida(registro.km_inicial, registro.km_final)} km</p>
          <p><span className="block text-xs font-semibold text-slate-500">Duração</span>{calcularDuracaoServico(registro.data_hora_inicio, registro.data_hora_fim)}</p>
        </>}
        <p className="sm:col-span-2"><span className="block text-xs font-semibold text-slate-500">Observações da entrada</span>{registro.observacoes_entrada || "Nenhuma"}</p>
        {registro.observacoes_saida && <p className="sm:col-span-2"><span className="block text-xs font-semibold text-slate-500">Observações finais</span>{registro.observacoes_saida}</p>}
        {tipo === "ativo" && pessoaPodeEncerrar && <div className="grid gap-2 border-t border-slate-200 pt-3 sm:col-span-2 sm:grid-cols-2">
          <Rotulo>Quilometragem final<input className={inputClass} type="number" min={registro.km_inicial} step="0.1" required value={kmFinais[registro.id] || ""} onChange={(e) => setKmFinais((anterior) => ({ ...anterior, [registro.id]: e.target.value }))}/></Rotulo>
          <Rotulo>Observações finais (opcional)<input className={inputClass} maxLength={3000} value={observacoesFinais[registro.id] || ""} onChange={(e) => setObservacoesFinais((anterior) => ({ ...anterior, [registro.id]: e.target.value }))}/></Rotulo>
          <button type="button" disabled={enviando} onClick={() => encerrar(registro)} className="min-h-11 rounded-lg bg-rose-700 px-4 py-2 text-sm font-semibold text-white disabled:opacity-50 sm:col-span-2">{enviando ? "Encerrando…" : "Encerrar meu serviço"}</button>
        </div>}
      </div>}
    </article>;
  });

  return <section className="space-y-4 rounded-2xl border border-blue-100 bg-gradient-to-br from-white to-[#f5f8ff] p-3 shadow-sm sm:p-5" aria-labelledby="servico-titulo">
    <header><h2 id="servico-titulo" className="text-lg font-extrabold text-[#101a43] sm:text-xl">Entrada e Saída de Serviço</h2><p className="text-sm text-slate-600">Registro do serviço vinculado à viatura e à composição informada.</p></header>
    <div className="flex gap-2 rounded-xl border border-slate-200 bg-white p-1" role="tablist" aria-label="Serviços de viatura">
      {["em-servico", "histórico"].map((valor) => <button key={valor} type="button" role="tab" aria-selected={aba === valor} onClick={() => setAba(valor)} className={`min-h-11 flex-1 rounded-lg px-3 py-2 text-sm font-bold ${aba === valor ? "bg-blue-700 text-white" : "text-slate-700 hover:bg-slate-50"}`}>{valor === "em-servico" ? "Em serviço" : "Serviços encerrados"}</button>)}
    </div>
    {feedback && <p role="status" className="rounded-lg border border-blue-100 bg-blue-50 p-3 text-sm text-blue-900">{feedback}</p>}
    {aba === "em-servico" ? <div className="space-y-4" role="tabpanel">
      <form onSubmit={registrar} className="space-y-3">
        <SecaoFormulario numero="01" titulo="Dados do serviço" descricao="Informe quando e onde a viatura inicia a atividade." Icone={CalendarClock}>
          <div className="grid gap-3 sm:grid-cols-2">
            <Rotulo>Data e horário inicial<input className={inputClass} type="datetime-local" required value={dataInicio} onChange={(e) => setDataInicio(e.target.value)}/></Rotulo>
            <Rotulo>Viatura<select className={inputClass} required value={viaturaId} onChange={(e) => { const id = e.target.value; setViaturaId(id); setKmInicial(viaturas.find((item) => item.id === id)?.quilometragem_atual ?? ""); }}><option value="">Selecione a viatura</option>{viaturas.filter((item) => item.ativo && !["baixada", "inativa", "manutencao"].includes(item.situacao) && !ativas.some((registro) => registro.viatura_id === item.id)).map((item) => <option key={item.id} value={item.id}>{item.identificacao} · {item.placa}</option>)}</select></Rotulo>
            <Rotulo>Macroárea<select className={inputClass} required value={macroareaId} onChange={(e) => setMacroareaId(e.target.value)}><option value="">Selecione a área de atuação</option>{macroareas.filter((area) => area.ativa).map((area) => <option key={area.id} value={area.id}>{area.nome}</option>)}</select></Rotulo>
            <Rotulo>Quilometragem inicial<input className={inputClass} type="number" min="0" step="0.1" required value={kmInicial} onChange={(e) => setKmInicial(e.target.value)}/></Rotulo>
          </div>
        </SecaoFormulario>

        <SecaoFormulario numero="02" titulo="Composição da guarnição" descricao="O comandante vem da sessão atual. Busque os demais policiais por matrícula, nome de guerra ou numeral." Icone={UsersRound}>
          <div className="space-y-3">
            <div className="flex items-center gap-2 text-[10px] font-bold uppercase tracking-wide text-blue-800"><ShieldCheck size={14}/>Comandante autenticado</div>
            <PolicialCard pessoa={usuario} funcao="Comandante"/>
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-2">
                <div className="space-y-1.5"><span className="block text-xs font-semibold text-slate-700">Motorista</span>{!motoristaId && seletorPolicial("motorista")}</div>
                {motoristaId && <PolicialCard pessoa={pessoaPorId(motoristaId)} funcao="Motorista" remover={removerMotorista} />}
              </div>
              <div className="flex items-start gap-2 rounded-xl border border-blue-100 bg-blue-50/70 p-3 sm:items-center">
                <UsersRound size={17} className="mt-0.5 shrink-0 text-blue-700 sm:mt-0"/>
                <div><span className="block text-xs font-bold text-slate-800">Total da guarnição</span><span className="text-xs text-slate-600">{totalGuarnicao} {totalGuarnicao === 1 ? "policial" : "policiais"}, incluindo comandante e motorista</span></div>
              </div>
            </div>
            <div className="space-y-2" aria-label="Integrantes adicionados"><p className="text-[10px] font-bold uppercase tracking-wide text-slate-600">Integrantes · {integrantesSelecionados.length}</p>{integrantesIds.map((id) => <PolicialCard key={id} pessoa={pessoaPorId(id)} funcao="Integrante" remover={() => setIntegrantesIds((ids) => ids.filter((item) => item !== id))}/>)}</div>
            {adicionandoIntegrante && <div className="space-y-1.5"><span className="block text-xs font-semibold text-slate-700">Buscar policial para adicionar</span>{seletorPolicial("guarnicao")}</div>}
            <button type="button" onClick={() => { setAdicionandoIntegrante(true); setFeedback(""); }} className="inline-flex min-h-11 w-full items-center justify-center gap-2 rounded-xl border border-blue-300 bg-white px-4 py-2.5 text-sm font-bold text-blue-800 transition hover:bg-blue-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 sm:w-auto"><Plus size={17}/>Adicionar policial</button>
            <p className="text-[10px] text-slate-500">Pesquise cada integrante individualmente. O mesmo policial não pode ocupar mais de uma posição na guarnição.</p>
          </div>
        </SecaoFormulario>

        <SecaoFormulario numero="03" titulo="Alterações e observações" descricao="Campo opcional para informações relevantes do início do serviço." Icone={MapPin}>
          <Rotulo>Observações (opcional)<textarea className={`${inputClass} min-h-24 resize-y`} rows="3" maxLength={3000} value={observacoes} onChange={(e) => setObservacoes(e.target.value)} placeholder="Registre alterações ou observações do serviço"/></Rotulo>
        </SecaoFormulario>

        <div className="sticky bottom-2 z-10 rounded-2xl border border-blue-100 bg-white/95 p-2 shadow-lg backdrop-blur sm:static sm:border-0 sm:bg-transparent sm:p-0 sm:shadow-none">
          <button disabled={enviando || carregando} className="flex min-h-12 w-full items-center justify-center gap-2 rounded-xl bg-blue-700 px-4 py-3 text-sm font-bold text-white shadow-sm transition hover:bg-blue-800 disabled:opacity-50"><CheckCircle2 size={18}/>{enviando ? "Registrando serviço…" : "Registrar entrada de serviço"}</button>
        </div>
      </form>
      <div className="space-y-2"><h3 className="flex items-center gap-2 font-bold text-slate-900"><CarFront size={18}/>Serviços em andamento <span className="rounded-full bg-blue-100 px-2 py-0.5 text-xs text-blue-900">{ativas.length}</span></h3>{carregando ? <p className="rounded-lg border bg-white p-3 text-sm text-slate-600">Carregando serviços…</p> : ativas.length ? cards(ativas, "ativo") : <p className="rounded-lg border border-dashed border-slate-300 bg-white p-4 text-sm text-slate-600">Não há serviços ativos para exibir.</p>}</div>
    </div> : <div className="space-y-3" role="tabpanel">
      <div className="grid gap-2 rounded-xl border border-slate-200 bg-white p-3 sm:grid-cols-2 lg:grid-cols-5">
        <Rotulo>De<input className={inputClass} type="date" value={filtros.de} onChange={(e) => setFiltros((anterior) => ({ ...anterior, de: e.target.value }))}/></Rotulo>
        <Rotulo>Até<input className={inputClass} type="date" value={filtros.ate} onChange={(e) => setFiltros((anterior) => ({ ...anterior, ate: e.target.value }))}/></Rotulo>
        <Rotulo>Viatura<select className={inputClass} value={filtros.viatura} onChange={(e) => setFiltros((anterior) => ({ ...anterior, viatura: e.target.value }))}><option value="">Todas</option>{viaturas.map((item) => <option key={item.id} value={item.id}>{item.identificacao} · {item.placa}</option>)}</select></Rotulo>
        <Rotulo>Macroárea<select className={inputClass} value={filtros.macroarea} onChange={(e) => setFiltros((anterior) => ({ ...anterior, macroarea: e.target.value }))}><option value="">Todas</option>{macroareas.map((area) => <option key={area.id} value={area.id}>{area.nome}</option>)}</select></Rotulo>
        <Rotulo>Policial<input className={inputClass} value={filtros.policial} onChange={(e) => setFiltros((anterior) => ({ ...anterior, policial: e.target.value }))} placeholder="Nome, matrícula ou numeral"/></Rotulo>
        <button type="button" onClick={() => setFiltros({ de: "", ate: "", viatura: "", policial: "", macroarea: "" })} className="min-h-11 self-end rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-semibold text-slate-700">Limpar filtros</button>
      </div>
      {historico.length ? <div className="space-y-2">{cards(historico, "encerrado")}</div> : <p role="status" className="rounded-lg border border-dashed border-slate-300 bg-white p-4 text-sm text-slate-600">Nenhum serviço encerrado corresponde aos filtros.</p>}
    </div>}
    <p className="flex items-start gap-2 text-[11px] text-slate-500"><Clock3 size={14} className="mt-0.5 shrink-0"/><span>O horário de saída é registrado pelo servidor. A quilometragem percorrida e a duração são calculadas a partir dos horários e valores persistidos.</span></p>
  </section>;
}
