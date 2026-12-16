import {
  respostaErro,
  supabaseAdmin,
  usuarioAutenticado,
  normalizarRole,
} from "../_server.js";
import { permissoesPermuta } from "../permutas/rules.js";

const PERFIS_GESTAO = ["master", "p1", "oficial"];
const TIPOS_SOLICITACAO = ["inclusao_horas", "dispensa", "folga"];
const UUID_VALIDO = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const DATA_ISO = /^\d{4}-\d{2}-\d{2}$/;

function texto(valor) {
  return typeof valor === "string" ? valor.trim() : "";
}

function numeroPositivo(valor) {
  const n = Number(valor);
  return Number.isFinite(n) && n > 0 ? n : null;
}

function dataValida(valor) {
  if (!DATA_ISO.test(valor || "")) return false;
  const [ano, mes, dia] = valor.split("-").map(Number);
  const data = new Date(Date.UTC(ano, mes - 1, dia));
  return data.getUTCFullYear() === ano && data.getUTCMonth() === mes - 1 && data.getUTCDate() === dia;
}

function rpcLinha(data) {
  return Array.isArray(data) ? data[0] || null : data || null;
}

async function listarAuditoriaMovimentacoes(db, req, res, usuario) {
  if (normalizarRole(usuario) !== "master") {
    return respostaErro(res, 403, "Somente Master pode consultar a auditoria do Banco de Horas.");
  }
  const pagina = Number(req.query?.pagina || 1);
  const limite = Number(req.query?.limite || 50);
  const policialId = texto(req.query?.policial_id);
  const operacao = texto(req.query?.operacao).toUpperCase();
  const inicio = texto(req.query?.de);
  const fim = texto(req.query?.ate);
  if (!Number.isInteger(pagina) || pagina < 1 || !Number.isInteger(limite) || limite < 1 || limite > 100
    || (policialId && !UUID_VALIDO.test(policialId))
    || (operacao && !["INSERT", "UPDATE", "DELETE"].includes(operacao))
    || (inicio && !dataValida(inicio)) || (fim && !dataValida(fim))
    || (inicio && fim && inicio > fim)) {
    return respostaErro(res, 400, "Filtros de auditoria inválidos.");
  }
  const offset = (pagina - 1) * limite;
  let consulta = db.from("banco_horas_movimentacoes_auditoria")
    .select("id,movimentacao_id,policial_id,operacao,ocorrido_em,ator_id,ator_tipo,ator_perfil,origem,justificativa,valores_anteriores,valores_posteriores", { count: "exact" })
    .order("ocorrido_em", { ascending: false }).order("id", { ascending: false })
    .range(offset, offset + limite - 1);
  if (policialId) consulta = consulta.eq("policial_id", policialId);
  if (operacao) consulta = consulta.eq("operacao", operacao);
  if (inicio) consulta = consulta.gte("ocorrido_em", `${inicio}T00:00:00-03:00`);
  if (fim) consulta = consulta.lt("ocorrido_em", new Date(Date.parse(`${fim}T00:00:00-03:00`) + 86400000).toISOString());
  const { data, error, count } = await consulta;
  if (error) throw error;
  return res.status(200).json({ eventos: data || [], total: count || 0, pagina, limite });
}

async function listarDispensasCalendario(db, usuario, res, query) {
  const permissoes = permissoesPermuta(usuario);
  if (!permissoes.consultar_proprias) {
    return respostaErro(res, 403, "Seu perfil não pode consultar dispensas neste calendário.");
  }

  const idsSolicitados = texto(query.policiais_ids)
    ? [...new Set(texto(query.policiais_ids).split(",").map((id) => id.trim()))]
    : [usuario.id];
  if (!idsSolicitados.length || idsSolicitados.length > 25 || idsSolicitados.some((id) => !UUID_VALIDO.test(id))) {
    return respostaErro(res, 400, "Informe até 25 policiais válidos para o calendário.");
  }
  if (!permissoes.consultar_geral && idsSolicitados.some((id) => id !== usuario.id)) {
    return respostaErro(res, 403, "Você só pode consultar suas próprias dispensas.");
  }

  const dataInicio = texto(query.data_inicio);
  const dataFim = texto(query.data_fim);
  if (!dataValida(dataInicio) || !dataValida(dataFim) || dataInicio > dataFim
    || (Date.parse(`${dataFim}T00:00:00Z`) - Date.parse(`${dataInicio}T00:00:00Z`)) / 86400000 > 44) {
    return respostaErro(res, 400, "Período inválido para o calendário de dispensas.");
  }

  const dispensas = [];
  for (let inicio = 0; ; inicio += 1000) {
    const { data, error } = await db.from("banco_horas_solicitacoes")
      .select("id,policial_id,data_servico,turno,turno_descricao,horas_solicitadas,origem_dispensa,status")
      .eq("tipo", "dispensa")
      .eq("status", "deferida")
      .in("policial_id", idsSolicitados)
      .gte("data_servico", dataInicio)
      .lte("data_servico", dataFim)
      .order("data_servico", { ascending: true })
      .order("id", { ascending: true })
      .range(inicio, inicio + 999);
    if (error) throw error;
    const pagina = data || [];
    dispensas.push(...pagina);
    if (pagina.length < 1000) break;
  }

  return res.status(200).json({ dispensas });
}

export default async function handler(req, res) {
  try {
    const usuario = await usuarioAutenticado(req, res);
    if (!usuario) return;

    const db = supabaseAdmin();
    const gestor = PERFIS_GESTAO.includes(normalizarRole(usuario));

    if (req.method === "GET") {
      if (texto(req.query?.acao) === "auditoria_movimentacoes") {
        return await listarAuditoriaMovimentacoes(db, req, res, usuario);
      }
      if (texto(req.query?.uso) === "permutas-calendario") {
        return await listarDispensasCalendario(db, usuario, res, req.query || {});
      }
      const solicitado = texto(req.query?.policial_id);

      if (!gestor && solicitado && solicitado !== usuario.id) {
        return respostaErro(
          res,
          403,
          "Você só pode consultar seu próprio banco de horas.",
        );
      }

      const policialId = gestor ? solicitado || null : usuario.id;

      let movQuery = db
        .from("banco_horas_movimentacoes")
        .select("*")
        .order("created_at", { ascending: false });

      let solQuery = db
        .from("banco_horas_solicitacoes")
        .select("*")
        .order("created_at", { ascending: false });

      if (policialId) {
        movQuery = movQuery.eq("policial_id", policialId);
        solQuery = solQuery.eq("policial_id", policialId);
      }

      const [
        { data: movimentacoes, error: erroMov },
        { data: solicitacoes, error: erroSol },
      ] = await Promise.all([movQuery, solQuery]);

      if (erroMov) throw erroMov;
      if (erroSol) throw erroSol;

      const movimentacoesAtivas = movimentacoes || [];

      const saldo = movimentacoesAtivas.reduce((total, item) => {
        const horas = Number(item.horas || 0);

        if (item.tipo === "credito") return total + horas;
        if (item.tipo === "debito") return total - horas;
        if (item.tipo === "ajuste_zeragem") return total + horas;

        return total;
      }, 0);

      const folgasDisponiveis = movimentacoesAtivas.reduce((total, item) => {
        if (item.tipo === "concessao_folga") {
          return total + Number(item.quantidade_folgas || 0);
        }

        if (item.tipo === "utilizacao_folga") {
          return total - Number(item.quantidade_folgas || 0);
        }

        return total;
      }, 0);

      return res.status(200).json({
        movimentacoes: movimentacoes || [],
        solicitacoes: solicitacoes || [],
        saldo: Number(saldo.toFixed(2)),
        folgas_disponiveis: Math.max(0, folgasDisponiveis),
        permissoes: {
          editar_movimentacao: ["master", "p1"].includes(
            normalizarRole(usuario),
          ),
          excluir_movimentacao: ["master", "p1", "oficial"].includes(
            normalizarRole(usuario),
          ),
          consultar_auditoria: normalizarRole(usuario) === "master",
        },
      });
    }

    if (req.method === "DELETE") {
      if (!["master", "p1", "oficial"].includes(normalizarRole(usuario))) {
        return respostaErro(
          res,
          403,
          "Apenas Master, P1 e Oficial podem excluir movimentações.",
        );
      }

      const body = req.body;

      const movimentacaoId = texto(
        body?.movimentacao_id || req.query?.movimentacao_id,
      );

      if (!movimentacaoId) {
        return respostaErro(res, 400, "Informe a movimentação a ser excluída.");
      }

      const justificativa = texto(body?.justificativa);
      if (justificativa.length > 2000) return respostaErro(res, 400, "A justificativa deve ter até 2.000 caracteres.");
      const { data, error } = await db.rpc("excluir_movimentacao_banco_horas_audit_v1", {
        p_actor_id: usuario.id,
        p_actor_role: normalizarRole(usuario),
        p_movimentacao_id: movimentacaoId,
        p_justificativa: justificativa || null,
      });

      if (error) throw error;

      if (!data) {
        return respostaErro(res, 404, "Movimentação não encontrada.");
      }

      return res.status(200).json({
        sucesso: true,
        movimentacao_id: typeof data === "string" ? data : data.id,
      });
    }

    if (req.method === "POST") {
      const body = req.body;

      if (!body || typeof body !== "object" || Array.isArray(body)) {
        return respostaErro(res, 400, "Dados inválidos.");
      }

      if (body.acao === "movimentar") {
        if (!["master", "p1"].includes(normalizarRole(usuario))) {
          return respostaErro(
            res,
            403,
            "Apenas P1 e Master podem registrar movimentações.",
          );
        }

        const policialId = texto(body.policial_id);
        const tipo = texto(body.tipo);
        const horas = numeroPositivo(body.horas);
        const descricao = texto(body.descricao);

        const turno =
          body.turno == null || body.turno === ""
            ? null
            : texto(body.turno).toUpperCase();

        const turnoDescricao = texto(body.turno_descricao);

        if (
          !policialId ||
          !["credito", "debito"].includes(tipo) ||
          !horas ||
          !descricao ||
          (turno !== null && !["A", "B", "OUTRO"].includes(turno)) ||
          (turno === "OUTRO" && !turnoDescricao)
        ) {
          return respostaErro(
            res,
            400,
            "Informe policial, tipo, quantidade positiva de horas e o turno. Se escolher Outros, descreva o turno.",
          );
        }

        const { data, error } = await db.rpc("registrar_movimentacao_banco_horas_audit_v1", {
          p_actor_id: usuario.id,
          p_actor_role: normalizarRole(usuario),
          p_payload: {
            policial_id: policialId, tipo, horas, quantidade_folgas: 0,
            descricao, data_referencia: texto(body.data_referencia) || null,
            turno, turno_descricao: turno === "OUTRO" ? turnoDescricao : null,
          },
        });

        if (error) throw error;

        return res.status(201).json({ movimentacao: rpcLinha(data) });
      }

      if (body.acao === "conceder_folga") {
        if (!["master", "p1"].includes(normalizarRole(usuario))) {
          return respostaErro(
            res,
            403,
            "Apenas P1 e Master podem conceder folgas.",
          );
        }

        const policialId = texto(body.policial_id);
        const quantidade = Number(body.quantidade_folgas);
        const descricao = texto(body.descricao);

        if (
          !policialId ||
          !Number.isInteger(quantidade) ||
          quantidade <= 0 ||
          quantidade > 99 ||
          !descricao
        ) {
          return respostaErro(
            res,
            400,
            "Informe policial, quantidade inteira de folgas e a justificativa.",
          );
        }

        const { data, error } = await db.rpc("conceder_folga_banco_horas_audit_v1", {
          p_actor_id: usuario.id,
          p_actor_role: normalizarRole(usuario),
          p_payload: { policial_id: policialId, quantidade_folgas: quantidade,
            descricao, data_referencia: texto(body.data_referencia) || null },
        });

        if (error) throw error;

        return res.status(201).json({ movimentacao: rpcLinha(data) });
      }

      if (body.acao === "utilizar_folga") {
        if (!["master", "p1"].includes(normalizarRole(usuario))) {
          return respostaErro(
            res,
            403,
            "Apenas P1 e Master podem registrar utilização de folga.",
          );
        }

        const policialId = texto(body.policial_id);

        const horasServico =
          body.horas_servico == null || body.horas_servico === ""
            ? null
            : numeroPositivo(body.horas_servico);

        const dataReferencia = texto(body.data_referencia);

        const turno =
          body.turno == null || body.turno === ""
            ? null
            : texto(body.turno).toUpperCase();

        const turnoDescricao = texto(body.turno_descricao);
        const descricao = texto(body.descricao);

        if (
          !policialId ||
          !/^\d{4}-\d{2}-\d{2}$/.test(dataReferencia) ||
          !descricao ||
          (turno !== null && !["A", "B", "OUTRO"].includes(turno)) ||
          (turno === "OUTRO" && !turnoDescricao)
        ) {
          return respostaErro(
            res,
            400,
            "Informe policial, data, justificativa e o turno. Se escolher Outros, descreva o turno.",
          );
        }

        const { data, error } = await db.rpc("utilizar_folga_banco_horas_audit_v1", {
          p_actor_id: usuario.id, p_actor_role: normalizarRole(usuario),
          p_policial_id: policialId, p_data_referencia: dataReferencia,
          p_horas_servico: horasServico, p_turno: turno,
          p_turno_descricao: turno === "OUTRO" ? turnoDescricao : null,
          p_descricao: descricao,
        });

        if (error) {
          if (error.message?.includes("FOLGA_INDISPONIVEL")) {
            return respostaErro(
              res,
              409,
              "O policial não possui folga de serviço disponível.",
            );
          }

          if (error.message?.includes("TURNO_DESCRICAO_OBRIGATORIA")) {
            return respostaErro(res, 400, "Descreva o outro turno.");
          }

          throw error;
        }

        return res.status(201).json({ movimentacao: rpcLinha(data) });
      }

      if (usuario.modo_acesso !== "policial") {
        return respostaErro(res, 403, "Solicitações pessoais do Banco de Horas estão disponíveis somente no modo Policial.");
      }

      const tipo = texto(body.tipo);

      const origemDispensa =
        tipo === "dispensa" ? texto(body.origem_dispensa) : null;

      const eFolga = tipo === "folga";
      const horas = eFolga ? 0 : numeroPositivo(body.horas_solicitadas);

      const quantidadeFolgas = eFolga ? Number(body.quantidade_folgas || 1) : 0;

      const dataFatoBeneficio = eFolga ? texto(body.data_fato_beneficio) : null;

      const dataServico = eFolga ? null : texto(body.data_servico);
      const turno = eFolga ? null : texto(body.turno).toUpperCase();
      const turnoDescricao = eFolga ? null : texto(body.turno_descricao);

      const justificativa = texto(body.justificativa);
      const ocorrencia = texto(body.numero_ocorrencia);

      const dadosValidos = eFolga
        ? TIPOS_SOLICITACAO.includes(tipo) &&
          Number.isInteger(quantidadeFolgas) &&
          quantidadeFolgas > 0 &&
          quantidadeFolgas <= 99 &&
          /^\d{4}-\d{2}-\d{2}$/.test(dataFatoBeneficio) &&
          !!justificativa &&
          !!ocorrencia
        : TIPOS_SOLICITACAO.includes(tipo) &&
          !!horas &&
          /^\d{4}-\d{2}-\d{2}$/.test(dataServico) &&
          ["A", "B", "OUTRO"].includes(turno) &&
          (turno !== "OUTRO" || !!turnoDescricao) &&
          !!justificativa;

      if (!dadosValidos) {
        return respostaErro(
          res,
          400,
          eFolga
            ? "Informe a quantidade de folgas, a data do fato gerador, a referência da ocorrência e a justificativa."
            : "Informe tipo, data do serviço, carga horária, turno e justificativa. Se escolher Outros, descreva o turno.",
        );
      }

      if (
        tipo === "dispensa" &&
        !["banco_horas", "folga"].includes(origemDispensa)
      ) {
        return respostaErro(
          res,
          400,
          "Informe se a dispensa será abatida do Banco de Horas ou de uma folga disponível.",
        );
      }

      if (tipo === "inclusao_horas" && !ocorrencia) {
        return respostaErro(
          res,
          400,
          "Informe a referência da ocorrência no livro.",
        );
      }

      if (tipo === "dispensa" && origemDispensa === "folga") {
        const { data: movimentos, error: erroMov } = await db
          .from("banco_horas_movimentacoes")
          .select("tipo, quantidade_folgas")
          .eq("policial_id", usuario.id);

        if (erroMov) throw erroMov;

        const disponiveis = (movimentos || []).reduce(
          (total, item) =>
            total +
            (item.tipo === "concessao_folga"
              ? Number(item.quantidade_folgas || 0)
              : item.tipo === "utilizacao_folga"
                ? -Number(item.quantidade_folgas || 0)
                : 0),
          0,
        );

        if (disponiveis < 1) {
          return respostaErro(
            res,
            409,
            "Você não possui folga de serviço disponível para solicitar esta dispensa.",
          );
        }
      }

      const { data, error } = await db
        .from("banco_horas_solicitacoes")
        .insert({
          policial_id: usuario.id,
          tipo,
          origem_dispensa: origemDispensa,
          horas_solicitadas: horas,
          quantidade_folgas: quantidadeFolgas,
          data_fato_beneficio: dataFatoBeneficio,
          data_servico: dataServico,
          turno,
          turno_descricao: turno === "OUTRO" ? turnoDescricao : null,
          numero_ocorrencia: ocorrencia || null,
          justificativa,
        })
        .select("*")
        .single();

      if (error) throw error;

      return res.status(201).json({ solicitacao: data });
    }

    if (req.method === "PATCH") {
      const body = req.body;

      if (body?.acao === "editar_movimentacao") {
        if (!["master", "p1"].includes(normalizarRole(usuario))) {
          return respostaErro(
            res,
            403,
            "Apenas P1 e Master podem editar movimentações.",
          );
        }

        const movimentacaoId = texto(body.movimentacao_id);
        const tipo = texto(body.tipo);
        const eConcessaoFolga = tipo === "concessao_folga";
        const horas = eConcessaoFolga ? 0 : numeroPositivo(body.horas);

        const quantidadeFolgas = eConcessaoFolga
          ? Number(body.quantidade_folgas)
          : 0;

        const descricao = texto(body.descricao);

        const dataReferencia =
          body.data_referencia == null || body.data_referencia === ""
            ? null
            : texto(body.data_referencia);

        const turno =
          body.turno == null || body.turno === ""
            ? null
            : texto(body.turno).toUpperCase();

        const turnoDescricao = texto(body.turno_descricao);

        const dadosValidos = eConcessaoFolga
          ? Number.isInteger(quantidadeFolgas) &&
            quantidadeFolgas > 0 &&
            quantidadeFolgas <= 99 &&
            !!descricao &&
            (turno === null || turno === "")
          : !!horas &&
            ["credito", "debito"].includes(tipo) &&
            !!descricao &&
            (turno === null || ["A", "B", "OUTRO"].includes(turno)) &&
            (turno !== "OUTRO" || !!turnoDescricao);

        if (!movimentacaoId || !dadosValidos) {
          return respostaErro(
            res,
            400,
            eConcessaoFolga
              ? "Informe a quantidade de folgas e a descrição da concessão."
              : "Informe tipo, quantidade positiva de horas, descrição e turno válido.",
          );
        }

        const justificativa = texto(body.justificativa);
        if (justificativa.length > 2000) return respostaErro(res, 400, "A justificativa deve ter até 2.000 caracteres.");
        const { data, error } = await db.rpc("editar_movimentacao_banco_horas_audit_v1", {
          p_actor_id: usuario.id, p_actor_role: normalizarRole(usuario),
          p_movimentacao_id: movimentacaoId,
          p_payload: {
            tipo, horas, quantidade_folgas: eConcessaoFolga ? quantidadeFolgas : 0,
            descricao, data_referencia: dataReferencia,
            turno: eConcessaoFolga ? null : turno,
            turno_descricao: eConcessaoFolga ? null : turno === "OUTRO" ? turnoDescricao : null,
          },
          p_justificativa: justificativa || null,
        });

        if (error) throw error;

        const movimentacaoAtualizada = rpcLinha(data);
        if (!movimentacaoAtualizada) {
          return respostaErro(res, 404, "Movimentação não encontrada.");
        }

        return res.status(200).json({
          sucesso: true,
          movimentacao: movimentacaoAtualizada,
        });
      }

      if (!gestor) {
        return respostaErro(
          res,
          403,
          "Apenas P1 e Master podem analisar solicitações.",
        );
      }

      const solicitacaoId = texto(body?.solicitacao_id);
      const status = texto(body?.status);
      const parecer = texto(body?.parecer);

      if (!solicitacaoId || !["deferida", "indeferida"].includes(status)) {
        return respostaErro(
          res,
          400,
          "Informe a solicitação e o resultado da análise.",
        );
      }

      if (status === "indeferida" && !parecer) {
        return respostaErro(res, 400, "Informe o motivo do indeferimento.");
      }

      const { data, error } = await db.rpc(
        "analisar_solicitacao_banco_horas_v3",
        {
          p_solicitacao_id: solicitacaoId,
          p_status: status,
          p_parecer: parecer || null,
          p_analisada_por: usuario.id,
        },
      );

      if (error) {
        if (error.message?.includes("SOLICITACAO_NAO_PENDENTE")) {
          return respostaErro(
            res,
            409,
            "Esta solicitação já foi analisada ou não está pendente.",
          );
        }

        if (error.message?.includes("SOLICITACAO_NAO_ENCONTRADA")) {
          return respostaErro(res, 404, "Solicitação não encontrada.");
        }

        if (error.message?.includes("PARECER_OBRIGATORIO")) {
          return respostaErro(res, 400, "Informe o motivo do indeferimento.");
        }

        if (error.message?.includes("FOLGA_INDISPONIVEL")) {
          return respostaErro(
            res,
            409,
            "A folga disponível já foi utilizada ou não está mais disponível.",
          );
        }

        throw error;
      }

      return res.status(200).json({ solicitacao: data });
    }

    res.setHeader("Allow", "GET, POST, PATCH, DELETE");

    return respostaErro(res, 405, "Método não permitido.");
  } catch (error) {
    console.error("Erro na API do Banco de Horas:", error);

    return respostaErro(
      res,
      500,
      "Não foi possível concluir a operação do Banco de Horas.",
    );
  }
}
