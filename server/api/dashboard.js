import { calcularDashboardMetrics } from "../../src/utils/dashboardMetrics.js";
import { normalizarRole, respostaErro, supabaseAdmin, usuarioAutenticado } from "./_server.js";
import { permissaoLicenca } from "../../src/utils/licencasAtestados.js";
import { calcularIndicadoresLicencas } from "../../src/utils/licencasIndicadores.js";
import { aplicarFiltroPoliciaisAtivos } from "../../src/utils/efetivoAtual.js";

const ROLES_DASHBOARD = ["master", "p4", "armeiro", "oficial", "p1", "p1_escalante_servico_ordinario", "policial", "permanente", "permanente da guarda", "user"];
const PERFIS_GESTAO_BANCO_HORAS = ["master", "p1", "oficial"];
const PERFIS_GESTAO_PERMUTAS = ["master", "oficial"];

function roleEfetivo(usuario) {
  return normalizarRole(usuario).normalize("NFD").replace(/[\u0300-\u036f]/g, "");
}

function contador(db, tabela, configurar = (query) => query) {
  let consulta = db.from(tabela).select("id", { count: "exact", head: true });
  consulta = configurar(consulta) || consulta;
  return consulta;
}

function assegurarSemErro(resultados) {
  for (const resultado of resultados) if (resultado?.error) throw resultado.error;
}

function dataLocal() {
  const partes = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Fortaleza", year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(new Date());
  const mapa = Object.fromEntries(partes.map(({ type, value }) => [type, value]));
  return `${mapa.year}-${mapa.month}-${mapa.day}`;
}

async function indicadoresLicencas(db, usuario, proprio) {
  const registros = [];
  for (let inicio = 0; ; inicio += 1000) {
    let consulta = db.from("licencas_registros").select("id,policial_id,categoria,estado,entrega_fisica_status,data_inicio,data_fim,retorno_previsto,tipo_documental,excluido_em")
      .is("excluido_em", null).range(inicio, inicio + 999);
    if (proprio) consulta = consulta.eq("policial_id", usuario.id);
    const { data, error } = await consulta;
    if (error) throw error;
    registros.push(...(data || []));
    if (!data || data.length < 1000) break;
  }
  const periodosPorRegistro = new Map();
  const idsLicencas = registros.filter((item) => item.tipo_documental === "LICENCA_ATESTADO").map((item) => item.id);
  for (let inicio = 0; inicio < idsLicencas.length; inicio += 200) {
    const ids = idsLicencas.slice(inicio, inicio + 200);
    if (!ids.length) continue;
    let offset = 0;
    for (;;) {
      const { data, error, count } = await db.from("licencas_periodos").select("id,registro_id,data_fim,retorno_previsto,criado_em", { count: "exact" })
        .in("registro_id", ids).order("criado_em", { ascending: false }).order("id", { ascending: false })
        .range(offset, offset + 499);
      if (error) throw error;
      if (!Number.isInteger(count) || (!(data || []).length && offset < count)) {
        throw new Error("Não foi possível confirmar o limite da consulta de períodos de Licenças.");
      }
      for (const periodo of data || []) if (!periodosPorRegistro.has(periodo.registro_id)) periodosPorRegistro.set(periodo.registro_id, periodo);
      offset += (data || []).length;
      if (offset >= count) break;
    }
  }
  for (const registro of registros) {
    const periodo = periodosPorRegistro.get(registro.id);
    registro.data_fim_efetiva = periodo?.data_fim || registro.data_fim;
    registro.retorno_previsto_efetivo = periodo?.retorno_previsto || registro.retorno_previsto;
  }
  const pericias = [];
  const idsLts = registros.filter((item) => item.categoria === "LTS").map((item) => item.id);
  for (let inicio = 0; inicio < idsLts.length; inicio += 200) {
    const ids = idsLts.slice(inicio, inicio + 200);
    const { data, error } = await db.from("licencas_pericias")
      .select("id,registro_id,data_hora,estado,substitui_pericia_id").in("registro_id", ids);
    if (error) throw error;
    pericias.push(...(data || []));
  }
  const indicadores = calcularIndicadoresLicencas(registros, pericias, { hoje: dataLocal(), proprio });
  const idsRetornos = [...new Set(indicadores.proximosRetornos.map((item) =>
    registros.find((registro) => registro.id === item.id)?.policial_id).filter(Boolean))];
  const policiaisPorId = new Map();
  for (let inicio = 0; inicio < idsRetornos.length; inicio += 200) {
    const { data, error } = await db.from("policiais").select("id,posto_graduacao,nome_guerra")
      .in("id", idsRetornos.slice(inicio, inicio + 200));
    if (error) throw error;
    for (const policial of data || []) policiaisPorId.set(policial.id, policial);
  }
  indicadores.proximosRetornos = indicadores.proximosRetornos.map((item) => {
    const policialId = registros.find((registro) => registro.id === item.id)?.policial_id;
    const policial = policiaisPorId.get(policialId);
    return { ...item, policial: policial ? { posto_graduacao: policial.posto_graduacao || "", nome_guerra: policial.nome_guerra || "" } : null };
  });
  return indicadores;
}

export default async function handler(req, res) {
  if (req.method !== "GET") return res.setHeader("Allow", "GET").status(405).json({ error: "Método não permitido." });
  try {
    const usuario = await usuarioAutenticado(req, res);
    if (!usuario) return;
    const role = roleEfetivo(usuario);
    const modoPolicial = usuario.modo_acesso === "policial";
    if (modoPolicial && role !== "policial" && !permissaoLicenca(usuario, "listar_proprios", { policial_id: usuario.id })) return respostaErro(res, 403, "O Dashboard pessoal está disponível somente no modo Policial.");
    if (!modoPolicial && !ROLES_DASHBOARD.includes(role) && usuario.is_master !== true) return respostaErro(res, 403, "Sem permissão para consultar o painel.");

    const db = supabaseAdmin();
    const metrics = { modo: modoPolicial ? "policial" : "administrativo" };
    if (modoPolicial) {
      const [banco, permutas, licencas] = await Promise.all([
        contador(db, "banco_horas_solicitacoes", (query) => query.eq("policial_id", usuario.id).eq("status", "pendente").eq("anexo_submissao_pendente", false)),
        contador(db, "permutas_servico", (query) => query.or(`solicitante_id.eq.${usuario.id},destinatario_id.eq.${usuario.id}`).in("status", ["AGUARDANDO_CONFIRMACAO", "AGUARDANDO_ANALISE"])),
        indicadoresLicencas(db, usuario, true),
      ]);
      assegurarSemErro([banco, permutas]);
      metrics.solicitacoesBancoHorasPessoais = banco.count || 0;
      metrics.permutasPessoaisPendentes = permutas.count || 0;
      metrics.licencas = licencas;
      return res.status(200).json({ metrics });
    }

    const master = role === "master" || usuario.is_master === true;
    const consultarEfetivo = master || ["p1", "p1_escalante_servico_ordinario", "p4", "oficial"].includes(role);
    const consultarFrota = master || ["p4", "oficial"].includes(role);
    const consultarBancoHoras = master || PERFIS_GESTAO_BANCO_HORAS.includes(role);
    const consultarAnalisePermutas = master || PERFIS_GESTAO_PERMUTAS.includes(role);
    const consultarEscala = master || ["p1", "p1_escalante_servico_ordinario"].includes(role);
    const consultarInventario = master || ["p4", "armeiro", "oficial"].includes(role);
    const consultarLicencas = permissaoLicenca(usuario, "listar_admin");

    if (consultarLicencas) metrics.licencas = await indicadoresLicencas(db, usuario, false);

    const tarefas = {};
    if (consultarEfetivo) tarefas.efetivo = aplicarFiltroPoliciaisAtivos(contador(db, "policiais"));
    if (consultarBancoHoras) tarefas.banco = contador(db, "banco_horas_solicitacoes", (query) => query.eq("status", "pendente").eq("anexo_submissao_pendente", false));
    if (consultarAnalisePermutas) tarefas.analise = contador(db, "permutas_servico", (query) => query.eq("status", "AGUARDANDO_ANALISE"));
    if (consultarEscala) {
      tarefas.escala = db.from("permutas_servico_escala")
        .select("id, permutas_servico!inner(status)", { count: "exact", head: true })
        .eq("situacao", "PENDENTE_NA_ESCALA")
        .is("encerrada_em", null)
        .eq("permutas_servico.status", "DEFERIDA");
      tarefas.revisao = contador(db, "permutas_servico_escala", (query) => query.eq("situacao", "REVISAO_NECESSARIA").is("revisao_concluida_em", null));
    }
    if (consultarFrota) {
      tarefas.frotaBaixadas = contador(db, "viaturas", (query) => query.eq("situacao", "baixada"));
      tarefas.frotaOperacionais = contador(db, "viaturas", (query) => query.eq("situacao", "operando").eq("ativo", true));
      tarefas.frotaManutencao = contador(db, "viaturas", (query) => query.eq("situacao", "manutencao"));
      tarefas.frotaTotal = contador(db, "viaturas");
    }
    if (consultarInventario) {
      tarefas.cautelas = db.from("cautelas").select("id, status, tipo_cautela, cautela_itens(equipamento_id)");
      tarefas.equipamentos = db.from("equipamentos").select("id, tipo, status, detalhes");
    }

    const chaves = Object.keys(tarefas);
    const resultados = await Promise.all(chaves.map((chave) => tarefas[chave]));
    const porChave = Object.fromEntries(chaves.map((chave, indice) => [chave, resultados[indice]]));
    assegurarSemErro(resultados);

    if (porChave.efetivo) metrics.efetivoAtivoCadastrado = porChave.efetivo.count || 0;
    if (porChave.banco) metrics.solicitacoesBancoHorasPendentes = porChave.banco.count || 0;
    if (porChave.analise) metrics.permutasAguardandoAnalise = porChave.analise.count || 0;
    if (porChave.escala) metrics.permutasAguardandoAplicacao = porChave.escala.count || 0;
    if (porChave.revisao) metrics.revisoesEscalaNecessarias = porChave.revisao.count || 0;
    if (porChave.frotaTotal) {
      metrics.situacaoViaturas = {
        baixadas: porChave.frotaBaixadas.count || 0,
        operacionais: porChave.frotaOperacionais.count || 0,
        manutencao: porChave.frotaManutencao.count || 0,
        total: porChave.frotaTotal.count || 0,
      };
    }
    if (porChave.cautelas && porChave.equipamentos) {
      metrics.inventario = calcularDashboardMetrics(porChave.cautelas.data || [], porChave.equipamentos.data || [], 0);
    }
    return res.status(200).json({ metrics });
  } catch (error) {
    console.error("Erro ao carregar resumo do Dashboard:", error.message);
    return respostaErro(res, 500, "Não foi possível carregar os dados do painel.");
  }
}
