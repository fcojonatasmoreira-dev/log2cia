import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AlertCircle, Clock3, PlusCircle, RefreshCw, X } from "lucide-react";
import { Skeleton, SkeletonTable } from "../components/ui/Skeleton";
import ProcessamentoOverlay from "../components/ui/ProcessamentoOverlay.jsx";
import { createLatestRequestGuard } from "../utils/latestRequestGuard";
import { chaveContextoSessao } from "../utils/sessionContext";
import {
  montarPayloadSolicitacaoBancoHoras,
  textoOpcaoFolgaDispensa,
  validarSolicitacaoBancoHoras,
  valorHorasFormularioBancoHoras,
} from "../utils/bancoHorasSolicitacao";
import { CARGA_PADRAO_DISPENSA, textoTurnoDispensa } from "../utils/bancoHorasDispensa.js";
import { solicitarRevalidacaoSessao } from "../services/sessionService";
import AnexoSolicitacao from "../components/banco-horas/AnexoSolicitacao.jsx";
import { enviarAnexoSolicitacaoBancoHoras } from "../services/bancoHorasAnexos.js";
import { validarMetadadosAnexoBancoHoras } from "../utils/bancoHorasAnexos.js";
import { sha256ArquivoBancoHoras } from "../utils/bancoHorasAnexos.js";

const dataBR = (valor) => {
  if (!valor) return "—";
  const data = new Date(`${String(valor).slice(0, 10)}T00:00:00`);
  return Number.isNaN(data.getTime())
    ? valor
    : data.toLocaleDateString("pt-BR");
};
const dataHoraBR = (valor) => {
  if (!valor) return "Sem registro";
  const data = new Date(valor);
  return Number.isNaN(data.getTime()) ? "Sem registro" : data.toLocaleString("pt-BR", { timeZone: "America/Fortaleza" });
};
const horasBR = (valor) =>
  `${Number(valor || 0).toLocaleString("pt-BR", { maximumFractionDigits: 2 })} h`;
const statusInfo = {
  pendente: { label: "Pendente", classe: "bg-amber-100 text-amber-700" },
  deferida: { label: "Deferida", classe: "bg-emerald-100 text-emerald-700" },
  indeferida: { label: "Indeferida", classe: "bg-rose-100 text-rose-700" },
  cancelada: { label: "Cancelada", classe: "bg-slate-100 text-slate-700" },
};

const DADOS_VAZIOS = { saldo: 0, folgasDisponiveis: 0, unidadesFolgaDisponiveis: [], movimentacoes: [], solicitacoes: [] };

export default function BancoHorasPolicial({ user }) {
  const contextoAtual = chaveContextoSessao(user);
  const [consulta] = useState(() => createLatestRequestGuard());
  const [estadoDados, setEstadoDados] = useState({ contexto: "", valor: DADOS_VAZIOS });
  const [estadoErro, setEstadoErro] = useState({ contexto: "", mensagem: "" });
  const dadosCarregados = estadoDados.contexto === contextoAtual;
  const dados = dadosCarregados ? estadoDados.valor : DADOS_VAZIOS;
  const [carregando, setCarregando] = useState(true);
  const erroDados = estadoErro.contexto === contextoAtual ? estadoErro.mensagem : "";
  const carregandoContexto = carregando || (!dadosCarregados && !erroDados);
  const [erro, setErro] = useState("");
  const [sucesso, setSucesso] = useState("");
  const [formAberto, setFormAberto] = useState(false);
  const [enviando, setEnviando] = useState(false);
  const envioAtivoRef = useRef(false);
  const [tipo, setTipo] = useState("inclusao_horas");
  const [origemDispensa, setOrigemDispensa] = useState("banco_horas");
  const [cargaHorariaDispensa, setCargaHorariaDispensa] = useState(CARGA_PADRAO_DISPENSA);
  const [cancelandoId, setCancelandoId] = useState("");
  const [horas, setHoras] = useState("");
  const [quantidadeFolgas, setQuantidadeFolgas] = useState("1");
  const [dataFatoFolga, setDataFatoFolga] = useState("");
  const [dataServico, setDataServico] = useState("");
  const [turno, setTurno] = useState("A");
  const [turnoDescricao, setTurnoDescricao] = useState("");
  const [ocorrencia, setOcorrencia] = useState("");
  const [justificativa, setJustificativa] = useState("");
  const [arquivoComprovante, setArquivoComprovante] = useState(null);
  const [solicitacaoComAnexoPendente, setSolicitacaoComAnexoPendente] = useState("");

  const carregar = useCallback(async () => {
    return consulta.run(async () => {
      const response = await fetch("/api/banco-horas", { credentials: "include" });
      const json = await response.json().catch(() => ({}));
      if (!response.ok) {
        if (response.status === 401 || response.status === 403) solicitarRevalidacaoSessao();
        const error = new Error(json.error || "Não foi possível carregar seu Banco de Horas.");
        error.status = response.status;
        throw error;
      }
      return json;
    }, {
      onSuccess: (json) => {
        setEstadoErro({ contexto: contextoAtual, mensagem: "" });
        setEstadoDados({ contexto: contextoAtual, valor: {
          saldo: Number(json.saldo || 0),
          folgasDisponiveis: Number(json.folgas_disponiveis || 0),
          unidadesFolgaDisponiveis: json.folgas_disponiveis_lista || [],
          movimentacoes: json.movimentacoes || [],
          solicitacoes: json.solicitacoes || [],
        } });
      },
      onError: (error) => {
        setEstadoErro({ contexto: contextoAtual, mensagem: error.message || "Não foi possível carregar seu Banco de Horas." });
        if (error.status === 401 || error.status === 403) setEstadoDados({ contexto: "", valor: DADOS_VAZIOS });
      },
      onSettled: () => {
        setCarregando(false);
      },
    });
  }, [contextoAtual, consulta]);

  useEffect(() => {
    void carregar();
    return () => consulta.invalidate();
  }, [carregar, consulta]);


  const enviarSolicitacao = async (e) => {
    e.preventDefault();
    if (envioAtivoRef.current) return;
    setErro("");
    setSucesso("");
    const mensagemValidacao = validarSolicitacaoBancoHoras({
      tipo,
      dataFatoFolga,
      dataServico,
      turno,
      turnoDescricao,
      justificativa,
      ocorrencia,
      horas,
      origemDispensa,
    });
    if (mensagemValidacao) {
      setErro(mensagemValidacao);
      return;
    }
    envioAtivoRef.current = true;
    setEnviando(true);
    try {
      let solicitacaoId = solicitacaoComAnexoPendente;
      if (!solicitacaoId) {
        const payload = montarPayloadSolicitacaoBancoHoras({
          tipo, origemDispensa, horas, quantidadeFolgas, dataFatoFolga,
          dataServico, turno, turnoDescricao, ocorrencia, justificativa,
        });
        const anexoComprobatorio = arquivoComprovante && (tipo === "folga" || tipo === "inclusao_horas") ? {
          nome_arquivo: arquivoComprovante.name,
          mime_type: arquivoComprovante.type,
          tamanho_bytes: arquivoComprovante.size,
          sha256: await sha256ArquivoBancoHoras(arquivoComprovante),
        } : null;
        const hashRascunho = JSON.stringify({ ...payload, anexo_comprobatorio: anexoComprobatorio });
        const storageKey = `bh-solicitacao-idempotencia:${chaveContextoSessao() || "sessao"}`;
        let chaveIdempotencia;
        try {
          const salvo = JSON.parse(localStorage.getItem(storageKey) || "null");
          chaveIdempotencia = salvo?.hash === hashRascunho ? salvo.chave : "";
        } catch { chaveIdempotencia = ""; }
        if (!chaveIdempotencia) {
          chaveIdempotencia = globalThis.crypto?.randomUUID?.();
          if (!chaveIdempotencia) throw new Error("Este navegador não permite gerar uma chave segura para o envio.");
          localStorage.setItem(storageKey, JSON.stringify({ hash: hashRascunho, chave: chaveIdempotencia }));
        }
        const response = await fetch("/api/banco-horas", {
          method: "POST",
          credentials: "include",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ ...payload, protocolo_submissao: 2, chave_idempotencia: chaveIdempotencia, anexo_comprobatorio: anexoComprobatorio }),
        });
        const json = await response.json().catch(() => ({}));
        if (!response.ok) {
          if (response.status === 401 || response.status === 403) solicitarRevalidacaoSessao();
          const error = new Error(json.error || "Não foi possível enviar a solicitação.");
          error.status = response.status;
          throw error;
        }
        solicitacaoId = json.solicitacao?.id || "";
      if (arquivoComprovante && (tipo === "folga" || tipo === "inclusao_horas") && !solicitacaoId) {
          throw new Error("A solicitação foi recebida, mas não foi possível confirmar o identificador para enviar o comprovante. Atualize a tela antes de tentar novamente.");
        }
      if (arquivoComprovante && (tipo === "folga" || tipo === "inclusao_horas")) setSolicitacaoComAnexoPendente(solicitacaoId);
      }
      if (arquivoComprovante && (tipo === "folga" || tipo === "inclusao_horas")) await enviarAnexoSolicitacaoBancoHoras({ solicitacaoId, arquivo: arquivoComprovante });
      const atualizacao = await carregar();
      if (atualizacao?.status !== "success") {
        throw new Error(atualizacao?.error?.message || "O envio foi recebido, mas não foi possível atualizar as solicitações. Tente novamente; a chave idempotente evita duplicidade.");
      }
      setSucesso(
        arquivoComprovante && (tipo === "folga" || tipo === "inclusao_horas")
          ? "Solicitação e comprovante enviados. Ela ficará pendente até a análise do P1."
          : "Solicitação enviada com sucesso. Ela ficará pendente até a análise do P1.",
      );
      setSolicitacaoComAnexoPendente("");
      localStorage.removeItem(`bh-solicitacao-idempotencia:${chaveContextoSessao() || "sessao"}`);
      setArquivoComprovante(null);
      setFormAberto(false);
      setTipo("inclusao_horas");
      setOrigemDispensa("banco_horas");
      setHoras("");
      setCargaHorariaDispensa(CARGA_PADRAO_DISPENSA);
      setQuantidadeFolgas("1");
      setDataFatoFolga("");
      setDataServico("");
      setTurno("A");
      setTurnoDescricao("");
      setOcorrencia("");
      setJustificativa("");
    } catch (e2) {
      setErro(e2.message || "Não foi possível enviar a solicitação.");
    } finally {
      envioAtivoRef.current = false;
      setEnviando(false);
    }
  };

  const cancelarSolicitacao = async (solicitacao) => {
    if (!solicitacao?.id || !window.confirm("Cancelar esta solicitação pendente? A folga reservada será liberada.")) return;
    setErro("");
    setSucesso("");
    setCancelandoId(solicitacao.id);
    try {
      const response = await fetch("/api/banco-horas", {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ acao: "cancelar_solicitacao", solicitacao_id: solicitacao.id }),
      });
      const json = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(json.error || "Não foi possível cancelar a solicitação.");
      setSucesso("Solicitação cancelada. A folga, se reservada, foi liberada.");
      await carregar();
    } catch (error) {
      setErro(error.message || "Não foi possível cancelar a solicitação.");
    } finally {
      setCancelandoId("");
    }
  };

  const movimentacoes = useMemo(
    () => dados.movimentacoes || [],
    [dados.movimentacoes],
  );
  const solicitacoes = useMemo(
    () => dados.solicitacoes || [],
    [dados.solicitacoes],
  );

  return (
    <div className="relative">
      <div className="space-y-5" inert={enviando} aria-hidden={enviando}>
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-slate-800">
            Meu Banco de Horas
          </h1>
          <p className="text-sm text-slate-500">
            Consulte seu saldo, solicite horas ou dispensa e acompanhe suas
            solicitações.
          </p>
        </div>
        <div className="flex gap-2">
          <button
            onClick={() => {
              setFormAberto((v) => !v);
              setErro("");
              setSucesso("");
            }}
            className="inline-flex items-center gap-2 rounded-xl bg-blue-600 px-4 py-2 text-sm font-semibold text-white hover:bg-blue-700"
          >
            <PlusCircle className="w-4 h-4" />
            {formAberto ? "Fechar formulário" : "Nova solicitação"}
          </button>
          <button
            onClick={() => {
              setCarregando(true);
              setEstadoErro({ contexto: contextoAtual, mensagem: "" });
              void carregar();
            }}
            disabled={carregandoContexto}
            className="inline-flex items-center gap-2 rounded-xl border border-slate-200 bg-white px-4 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
          >
            <RefreshCw className="w-4 h-4" />
            Atualizar
          </button>
        </div>
      </div>
      {(erro || erroDados) && (
        <div className="flex items-start gap-2 rounded-xl border border-rose-200 bg-rose-50 p-3 text-sm text-rose-700">
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
          {erro || erroDados}
        </div>
      )}
      {sucesso && (
        <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-700">
          {sucesso}
        </div>
      )}
      <section className="rounded-2xl bg-slate-900 p-5 text-white shadow-sm">
        <div className="flex items-center gap-2 text-sm text-slate-300">
          <Clock3 className="h-5 w-5" />
          Saldo atual
        </div>
        <div className="mt-2 min-h-9 text-3xl font-extrabold" aria-busy={carregando && !dadosCarregados}>
          {!dadosCarregados ? carregandoContexto ? <Skeleton className="h-8 w-28 bg-white/15" /> : "Saldo indisponível" : horasBR(dados.saldo)}
        </div>
        <div className="mt-3 border-t border-slate-700 pt-3">
          <div className="text-xs text-slate-400">Folgas disponíveis</div>
          <div className="text-2xl font-extrabold">
            {!dadosCarregados ? carregandoContexto ? <Skeleton className="mt-2 h-7 w-12 bg-white/15" /> : "—" : Number(dados.folgasDisponiveis || 0)}
          </div>
        </div>
      </section>
      {formAberto && (
        <section className="space-y-4 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
          <div className="flex items-center justify-between">
            <h2 className="font-bold text-slate-800">Nova solicitação</h2>
            <button
              type="button"
              onClick={() => setFormAberto(false)}
              className="rounded-lg p-1 text-slate-500 hover:bg-slate-100"
              aria-label="Fechar"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
          <form
            onSubmit={enviarSolicitacao}
            className="grid grid-cols-1 gap-4 sm:grid-cols-2"
          >
            <div>
              <label className="mb-1 block text-xs font-bold uppercase text-slate-500">
                O que você deseja solicitar?
              </label>
              <select
                value={tipo}
                onChange={(e) => {
                  const v = e.target.value;
                  setTipo(v);
                  if (v === "dispensa") {
                    setHoras(CARGA_PADRAO_DISPENSA);
                    setCargaHorariaDispensa(CARGA_PADRAO_DISPENSA);
                  } else if (v === "folga") setHoras("");
                  setOrigemDispensa("banco_horas");
                  setTurno(v === "folga" ? "" : "A");
                  setTurnoDescricao("");
                  setQuantidadeFolgas("1");
                }}
                className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2.5 text-sm"
              >
                <option value="inclusao_horas">Solicitar inclusão de horas ao meu saldo</option>
                <option value="folga">Solicitar inclusão de folga ao meu saldo</option>
                <option value="dispensa">Solicitar dispensa de serviço</option>
              </select>
              <p className="mt-1 text-xs text-slate-500">
                {tipo === "folga"
                  ? "Use esta opção para pedir que uma ou mais folgas sejam incluídas no seu saldo."
                  : tipo === "dispensa"
                    ? "Use esta opção para pedir dispensa de um serviço informado abaixo."
                    : "Use esta opção para pedir que horas sejam incluídas no seu saldo."}
              </p>
            </div>
            {tipo === "folga" ? (
              <>
                <div>
                  <label className="mb-1 block text-xs font-bold uppercase text-slate-500">
                    Quantidade de folgas
                  </label>
                  <input
                    type="number"
                    min="1"
                    max="99"
                    step="1"
                    value={quantidadeFolgas}
                    onChange={(e) => setQuantidadeFolgas(e.target.value)}
                    required
                    className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2.5 text-sm"
                  />
                  <p className="mt-1 text-xs text-slate-500">
                    A folga é um direito separado do saldo de horas.
                  </p>
                </div>
                <div>
                  <label className="mb-1 block text-xs font-bold uppercase text-slate-500">
                    Data do fato gerador do benefício
                  </label>
                  <input
                    type="date"
                    value={dataFatoFolga}
                    onChange={(e) => setDataFatoFolga(e.target.value)}
                    required
                    className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2.5 text-sm"
                  />
                  <p className="mt-1 text-xs text-slate-500">
                    Informe o dia em que ocorreu o fato que gerou o direito à
                    folga.
                  </p>
                </div>
              </>
            ) : (
              <>
                <div>
                  <label className="mb-1 block text-xs font-bold uppercase text-slate-500">
                    {tipo === "dispensa"
                      ? "Carga horária da dispensa"
                      : "Quantidade de horas"}
                  </label>
                  {tipo === "dispensa" ? (
                    <>
                      <select
                        aria-label="Carga horária da dispensa"
                        value={cargaHorariaDispensa}
                        onChange={(event) => {
                          const valor = event.target.value;
                          setCargaHorariaDispensa(valor);
                          if (valor === "12") {
                            setHoras("12");
                            if (turno === "A+B") setTurno("A");
                          } else if (valor === "24") {
                            setHoras("24");
                            setTurno("A+B");
                            setTurnoDescricao("");
                          } else {
                            setHoras("");
                            if (turno !== "OUTRO") setTurno("OUTRO");
                            setTurnoDescricao("");
                          }
                        }}
                        className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2.5 text-sm"
                      >
                        <option value="12">12 horas</option>
                        {origemDispensa === "banco_horas" && <option value="24">24 horas</option>}
                        <option value="outro">Outro</option>
                      </select>
                      {cargaHorariaDispensa === "outro" && (
                        <input
                          aria-label="Carga horária personalizada da dispensa"
                          type="number"
                          min="0.01"
                          step="0.01"
                          value={horas}
                          onChange={(event) => setHoras(event.target.value)}
                          required
                          className="mt-2 w-full rounded-xl border border-slate-300 bg-white px-3 py-2.5 text-sm"
                          placeholder="Informe a duração efetiva do serviço"
                        />
                      )}
                    </>
                  ) : (
                    <input
                      type="number"
                      min="0.01"
                      max="9999"
                      step="0.01"
                      value={valorHorasFormularioBancoHoras(tipo, horas)}
                      onChange={(e) => setHoras(e.target.value)}
                      required
                      className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2.5 text-sm"
                      placeholder="Ex.: 8, 12 ou 24"
                    />
                  )}
                </div>
                {tipo === "dispensa" && (
                  <div>
                    <label className="mb-1 block text-xs font-bold uppercase text-slate-500">
                      Forma de compensação
                    </label>
                    <select
                      value={origemDispensa}
                      onChange={(e) => {
                        const origem = e.target.value;
                        setOrigemDispensa(origem);
                        if (origem === "folga" && (turno === "A+B" || Number(horas) === 24)) {
                          setHoras("12");
                          setCargaHorariaDispensa("12");
                          setTurno("A");
                          setTurnoDescricao("");
                        }
                      }}
                      className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2.5 text-sm"
                    >
                      <option value="banco_horas">
                        Abater do Banco de Horas
                      </option>
                      <option
                        value="folga"
                        disabled={Number(dados.folgasDisponiveis || 0) < 1}
                      >
                        {textoOpcaoFolgaDispensa(dados.folgasDisponiveis)}
                      </option>
                    </select>
                  </div>
                )}
                {tipo === "dispensa" && origemDispensa === "folga" && (
                  <p className="sm:col-span-2 rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-2 text-sm text-emerald-900">
                    Uma folga será reservada para esta solicitação. A unidade poderá ser definida pelo Oficial ou pelo escalante antes da aplicação na escala.
                  </p>
                )}
              </>
            )}
            {tipo !== "folga" && (
              <>
                <div>
                  <label className="mb-1 block text-xs font-bold uppercase text-slate-500">
                    Data do serviço
                  </label>
                  <input
                    type="date"
                    value={dataServico}
                    onChange={(e) => setDataServico(e.target.value)}
                    required
                    className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2.5 text-sm"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-bold uppercase text-slate-500">
                    Turno
                  </label>
                  <select
                    value={turno}
                    onChange={(e) => {
                      const valor = e.target.value;
                      setTurno(valor);
                      if (valor !== "OUTRO") setTurnoDescricao("");
                      if (tipo === "dispensa") {
                        if (valor === "A" || valor === "B") {
                          setHoras("12");
                          setCargaHorariaDispensa("12");
                        } else if (valor === "A+B") {
                          setHoras("24");
                          setCargaHorariaDispensa("24");
                        } else {
                          setHoras("");
                          setCargaHorariaDispensa("outro");
                        }
                      }
                    }}
                    required
                    className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2.5 text-sm"
                  >
                    <option value="A">A (06h às 18h)</option>
                    <option value="B">B (18h às 06h)</option>
                    {tipo === "dispensa" && origemDispensa === "banco_horas" && <option value="A+B">A + B (serviço de 24 horas)</option>}
                    <option value="OUTRO">Outros</option>
                  </select>
                </div>
                {turno === "OUTRO" && (
                  <div className="sm:col-span-2">
                    <label className="mb-1 block text-xs font-bold uppercase text-slate-500">
                      Descrição do outro turno
                    </label>
                    <input
                      value={turnoDescricao}
                      onChange={(e) => setTurnoDescricao(e.target.value)}
                      required
                      maxLength={200}
                      placeholder="Ex.: 08h às 16h, escala administrativa..."
                      className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2.5 text-sm"
                    />
                  </div>
                )}
              </>
            )}
            {(tipo === "inclusao_horas" || tipo === "folga") && (
              <div className="sm:col-span-2">
                <label className="mb-1 block text-xs font-bold uppercase text-slate-500">
                  Número / referência da ocorrência
                </label>
                <input
                  value={ocorrencia}
                  onChange={(e) => setOcorrencia(e.target.value)}
                  required
                  maxLength={200}
                  placeholder="Informe o número da ocorrência"
                  className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2.5 text-sm"
                />
              </div>
            )}
            {(tipo === "folga" || tipo === "inclusao_horas") && (
              <div className="sm:col-span-2">
                <label className="mb-1 block text-xs font-bold uppercase text-slate-500" htmlFor="comprovante-solicitacao">Comprovante (opcional)</label>
                <input
                  id="comprovante-solicitacao"
                  type="file"
                  accept=".pdf,.jpg,.jpeg,.png,application/pdf,image/jpeg,image/png"
                  onChange={(event) => {
                    const arquivo = event.target.files?.[0] || null;
                    const validacao = arquivo ? validarMetadadosAnexoBancoHoras({ nome: arquivo.name, mime: arquivo.type, tamanho: arquivo.size }) : null;
                    if (validacao) {
                      setArquivoComprovante(null);
                      setErro(validacao);
                    } else {
                      setArquivoComprovante(arquivo);
                      setErro("");
                    }
                  }}
                  className="block w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm"
                />
                {arquivoComprovante && <div className="mt-2 flex flex-wrap items-center justify-between gap-2 rounded-lg bg-slate-50 px-3 py-2 text-xs"><span className="break-all">{arquivoComprovante.name} · {(arquivoComprovante.size / (1024 * 1024)).toFixed(2)} MiB</span><button type="button" onClick={() => setArquivoComprovante(null)} className="font-semibold text-rose-700">Remover</button></div>}
                {solicitacaoComAnexoPendente && <p role="status" className="mt-1 text-xs text-amber-700">A solicitação já foi criada e permanece indisponível para análise. Reenvie o mesmo comprovante para concluir sem duplicidade.</p>}
                <p className="mt-1 text-xs text-slate-500">PDF ou imagem JPEG/PNG, até 5 MiB.</p>
              </div>
            )}
            <div className="sm:col-span-2">
              <label className="mb-1 block text-xs font-bold uppercase text-slate-500">
                Justificativa
              </label>
              <textarea
                value={justificativa}
                onChange={(e) => setJustificativa(e.target.value)}
                required
                maxLength={1000}
                rows={4}
                placeholder="Descreva o motivo da solicitação..."
                className="w-full resize-y rounded-xl border border-slate-300 px-3 py-2.5 text-sm"
              />
            </div>
            <div className="sm:col-span-2 flex justify-end">
              <button
                type="submit"
                disabled={enviando || carregando || Boolean(solicitacaoComAnexoPendente && !arquivoComprovante)}
                className="inline-flex items-center gap-2 rounded-xl bg-blue-600 px-5 py-2.5 text-sm font-bold text-white hover:bg-blue-700 disabled:opacity-50"
              >
                <PlusCircle className="h-4 w-4" />
                {enviando ? "Enviando..." : "Enviar solicitação"}
              </button>
            </div>
          </form>
        </section>
      )}
      <section className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
        <div className="border-b border-slate-100 p-4">
          <h2 className="font-bold text-slate-800">Minhas solicitações</h2>
        </div>
        {carregandoContexto && !dadosCarregados ? (
          <div className="space-y-3 p-4" aria-busy="true" aria-label="Carregando solicitações pessoais">
            <div className="space-y-3 rounded-xl border border-slate-100 p-4"><Skeleton className="h-4 w-2/3" /><Skeleton className="h-3 w-full" /><Skeleton className="h-12 w-full" /></div>
            <div className="space-y-3 rounded-xl border border-slate-100 p-4"><Skeleton className="h-4 w-1/2" /><Skeleton className="h-3 w-5/6" /><Skeleton className="h-12 w-full" /></div>
          </div>
        ) : erroDados && !dadosCarregados ? null : solicitacoes.length === 0 ? (
          <p className="p-5 text-sm text-slate-500">
            Você ainda não possui solicitações.
          </p>
        ) : (
          <div className="divide-y divide-slate-100">
            {solicitacoes.map((s) => (
              <article key={s.id} className="space-y-2 p-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <strong className="text-sm text-slate-800">
                    {s.tipo === "dispensa"
                      ? "Dispensa de serviço"
                      : s.tipo === "folga"
                        ? "Crédito de folga"
                        : "Inclusão de horas"}{" "}
                    ·{" "}
                    {s.tipo === "folga"
                      ? `${s.quantidade_folgas || 1} folga(s)`
                      : horasBR(s.horas_solicitadas)}
                  </strong>
                  <span
                    className={`rounded-lg px-2 py-1 text-xs font-bold ${statusInfo[s.status]?.classe || "bg-slate-100 text-slate-600"}`}
                  >
                    {statusInfo[s.status]?.label || s.status}
                  </span>
                </div>
                <p className="text-xs text-slate-500">
                  {s.tipo === "folga"
                    ? "Direito a folga de serviço"
                        : `Serviço: ${dataBR(s.data_servico)} · Turno ${textoTurnoDispensa(s.turno, s.turno_descricao)}`}
                  {s.tipo === "dispensa" && s.origem_dispensa
                    ? ` · Compensação: ${s.origem_dispensa === "folga" ? "Folga disponível" : "Banco de Horas"}`
                    : ""}
                  {s.numero_ocorrencia
                    ? ` · Ocorrência: ${s.numero_ocorrencia}`
                    : ""}
                </p>
                <p className="whitespace-pre-wrap text-sm text-slate-700">
                  {s.justificativa || "—"}
                </p>
                {s.parecer && (
                  <div className="rounded-lg bg-slate-50 p-3">
                    <p className="mb-1 text-xs font-bold uppercase text-slate-500">
                      Parecer do P1
                    </p>
                    <p className="whitespace-pre-wrap text-sm text-slate-700">
                      {s.parecer}
                    </p>
                  </div>
                )}
                {s.tipo === "dispensa" && s.origem_dispensa === "folga" && s.reserva_folga && (
                  <div className="rounded-lg border border-emerald-100 bg-emerald-50 p-3 text-sm text-emerald-950">
                    <p><span className="font-semibold">Folga vinculada:</span> {s.reserva_folga.origem_descricao || "Origem não registrada"}</p>
                    <p className="mt-1 text-xs">Concessão: {dataBR(s.reserva_folga.data_concessao)} · Situação: {s.reserva_folga.situacao_label}</p>
                    <p className="mt-1 text-xs">Folga cadastrada por: {s.reserva_folga.responsavel?.nome_guerra || "Responsável não registrado"}</p>
                  </div>
                )}
                {s.status === "pendente" && (
                  <button type="button" disabled={cancelandoId === s.id} onClick={() => cancelarSolicitacao(s)}
                    className="rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-60">
                    {cancelandoId === s.id ? "Cancelando…" : "Cancelar solicitação"}
                  </button>
                )}
                {(s.tipo === "inclusao_horas" || s.tipo === "folga") && (
                  <AnexoSolicitacao
                    anexo={s.anexo_comprobatorio}
                    solicitacaoId={s.id}
                    permitirEnvio={s.status === "pendente"}
                    submissaoAnexoPendente={s.anexo_submissao_pendente !== false}
                    aoAtualizar={carregar}
                    aoConcluirSemComprovante={() => {
                      setSolicitacaoComAnexoPendente("");
                      setArquivoComprovante(null);
                      setFormAberto(false);
                      setTipo("inclusao_horas");
                      setOrigemDispensa("banco_horas");
                      setHoras("");
                      setCargaHorariaDispensa(CARGA_PADRAO_DISPENSA);
                      setQuantidadeFolgas("1");
                      setDataFatoFolga("");
                      setDataServico("");
                      setTurno("A");
                      setTurnoDescricao("");
                      setOcorrencia("");
                      setJustificativa("");
                      localStorage.removeItem(`bh-solicitacao-idempotencia:${chaveContextoSessao() || "sessao"}`);
                    }}
                  />
                )}
              </article>
            ))}
          </div>
        )}
      </section>
      <section className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
        <div className="flex items-center gap-2 border-b border-slate-100 p-4">
          <Clock3 className="h-5 w-5 text-slate-500" />
          <h2 className="font-bold text-slate-800">
            Meu histórico de movimentações
          </h2>
        </div>
        {carregandoContexto && !dadosCarregados ? (
          <div className="p-4" aria-busy="true" aria-label="Carregando histórico pessoal"><SkeletonTable rows={5} columns={4} /></div>
        ) : erroDados && !dadosCarregados ? null : movimentacoes.length === 0 ? (
          <p className="p-5 text-sm text-slate-500">
            Nenhuma movimentação registrada.
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-slate-50 text-xs uppercase text-slate-500">
                <tr>
                  <th className="p-3 text-left">Data</th>
                  <th className="p-3 text-left">Tipo</th>
                  <th className="p-3 text-left">Descrição</th>
                  <th className="p-3 text-right">Horas</th>
                </tr>
              </thead>
              <tbody>
                {movimentacoes.map((m) => (
                  <tr key={m.id} className="border-t border-slate-100">
                    <td className="whitespace-nowrap p-3">
                      {m.data_referencia
                        ? dataBR(m.data_referencia)
                        : m.created_at
                          ? new Date(m.created_at).toLocaleDateString("pt-BR")
                          : "—"}
                    </td>
                    <td className="p-3">
                      <span
                        className={`rounded-lg px-2 py-1 text-xs font-bold ${m.tipo === "credito" || m.tipo === "concessao_folga" ? "bg-emerald-100 text-emerald-700" : "bg-rose-100 text-rose-700"}`}
                      >
                        {m.tipo === "credito"
                          ? "Crédito"
                          : m.tipo === "concessao_folga"
                            ? "Crédito de folga de serviço"
                            : m.tipo === "utilizacao_folga"
                              ? "Utilização de folga de serviço"
                              : m.tipo === "ajuste_zeragem"
                                ? "Ajuste"
                                : m.descricao
                                      ?.toLowerCase()
                                      .includes("dispensa")
                                  ? "Dispensa"
                                  : "Débito"}
                      </span>
                    </td>
                    <td className="min-w-64 p-3">
                      {m.descricao || "—"}
                      {(m.anexos_comprobatorios||[]).map(anexo=><a key={anexo.id} href={`/api/banco-horas?acao=movimentacao_anexo_arquivo&id=${encodeURIComponent(anexo.id)}`} target="_blank" rel="noreferrer" className="ml-2 inline-flex text-xs font-semibold text-blue-700 underline">Comprovante · {anexo.nome_arquivo}</a>)}
                      {m.tipo === "utilizacao_folga" && <p className="mt-1 text-xs text-slate-600">Folga: {m.folga_unidade?.origem_descricao || "Origem não registrada neste movimento histórico"}{m.folga_unidade?.data_concessao ? ` · Folga cadastrada em ${dataBR(m.folga_unidade.data_concessao)}` : ""}{m.folga_unidade?.responsavel?.nome_guerra ? ` · Folga cadastrada por ${m.folga_unidade.responsavel.nome_guerra}` : ""}</p>}
                      {m.estorno && <p className="mt-1 text-xs text-emerald-700">Estornado em {dataHoraBR(m.estorno.ocorrido_em)} por {m.estorno.responsavel?.nome_guerra || "Responsável não registrado"}. Justificativa: {m.estorno.justificativa}</p>}
                      {m.turno ? (
                        <span className="ml-2 text-xs text-slate-500">
                          Turno {textoTurnoDispensa(m.turno, m.turno_descricao)}
                        </span>
                      ) : null}
                    </td>
                    <td
                      className={`whitespace-nowrap p-3 text-right font-bold ${m.tipo === "credito" ? "text-emerald-700" : "text-rose-700"}`}
                    >
                      <span
                        className={
                          m.tipo === "credito" || m.tipo === "concessao_folga"
                            ? "text-emerald-700"
                            : "text-rose-700"
                        }
                      >
                        {m.tipo === "concessao_folga"
                          ? `+${m.quantidade_folgas || 0} folga(s)`
                          : m.tipo === "utilizacao_folga"
                            ? `−${m.quantidade_folgas || 1} folga • ${horasBR(m.horas_servico)}`
                            : `${m.tipo === "credito" ? "+" : "−"}${horasBR(m.horas)}`}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
      </div>
      <ProcessamentoOverlay aberto={enviando} mensagem="Enviando solicitação..." />
    </div>
  );
}
