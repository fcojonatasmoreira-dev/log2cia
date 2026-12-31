import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { agruparFilaEscalante, alternarEstadoLinhaPermuta, atualizarStatusPermuta, formatarIdentificacaoPermuta, montarLinhaTempoPermuta, obterIdsMiniCalendariosAbertos, podeAtualizarControleEscala, podeRetificarServicoEscala, podeCancelarPermuta, podeConsultarCalendario, podeConsultarCalendarioProprio, podeDecidirPermuta, podeOperarFluxoPermuta, situacaoAtualPermuta } from "../src/utils/permutasUi.js";

const fontePermutas = readFileSync(new URL("../src/pages/Permutas.jsx", import.meta.url), "utf8");
const fonteDispensasEscala = readFileSync(new URL("../src/components/DispensasAutorizadasEscala.jsx", import.meta.url), "utf8");
const fonteSecaoControleEscala = readFileSync(new URL("../src/components/ControleEscalaSection.jsx", import.meta.url), "utf8");

test("identificação da Permuta usa somente posto, numeral e nome cadastrado", () => {
  assert.equal(formatarIdentificacaoPermuta({ posto_graduacao: "SD", numeral: "36854", nome_guerra: "SILVA NETO" }), "SD 36854 SILVA NETO");
  assert.equal(formatarIdentificacaoPermuta({ posto_graduacao: "CB", numeral: "30729", nome_guerra: "C NETO" }), "CB 30729 C NETO");
  assert.equal(formatarIdentificacaoPermuta({ numeral: "42" }), "42");
  assert.equal(formatarIdentificacaoPermuta({}), "");
});

test("linha do tempo usa somente criação e confirmações reais e marca a próxima confirmação", () => {
  const etapas = montarLinhaTempoPermuta({
    criada_em: "2026-11-27T14:04:00Z",
    status: "AGUARDANDO_CONFIRMACAO",
    solicitante_id: "p1",
    destinatario_id: "p2",
    solicitante: { posto_graduacao: "SD", numeral: "36854", nome_guerra: "ALFA" },
    destinatario: { posto_graduacao: "CB", numeral: "30729", nome_guerra: "BRAVO" },
    confirmacoes: [{ policial_id: "p1", confirmada_em: "2026-11-27T14:10:00Z" }],
    historico: [{ tipo_evento: "CONFIRMADA", ator_id: "p1", ator: { posto_graduacao: "SD", numeral: "36854", nome_guerra: "ALFA" } }],
  });
  assert.deepEqual(etapas.slice(0, 3).map(({ situacao }) => situacao), ["concluida", "concluida", "atual"]);
  assert.equal(etapas[1].responsavel, "SD 36854 ALFA");
  assert.equal(etapas[2].responsavel, "BRAVO");
  assert.equal(etapas[2].ocorrido_em, null);
  assert.equal(etapas[3].situacao, "futura");
});

test("linha do tempo representa decisão e cancelamento registrados sem inventar horários", () => {
  const etapas = montarLinhaTempoPermuta({
    status: "CANCELADA",
    solicitante_id: "p1",
    destinatario_id: "p2",
    confirmacoes: [],
    historico: [
      { id: "d1", tipo_evento: "DEFERIDA", ator: { nome_guerra: "OFICIAL" }, ocorrido_em: "2026-11-28T10:00:00Z" },
      { id: "c1", tipo_evento: "CANCELADA", ator_id: "p1", ocorrido_em: "2026-11-29T10:00:00Z" },
    ],
  });
  assert.equal(etapas.find((etapa) => etapa.tipo === "ANALISE").situacao, "concluida");
  assert.deepEqual(etapas.filter((etapa) => ["DEFERIDA", "CANCELADA"].includes(etapa.tipo)).map(({ situacao }) => situacao), ["concluida", "cancelada"]);
  assert.equal(etapas[0].ocorrido_em, null);
});

test("linha do tempo destaca indeferimento registrado em vermelho sem confundi-lo com cancelamento", () => {
  const etapas = montarLinhaTempoPermuta({
    status: "INDEFERIDA",
    historico: [],
    confirmacoes: [],
  });
  const indeferimento = etapas.find((etapa) => etapa.tipo === "INDEFERIDA");
  assert.equal(indeferimento?.situacao, "indeferida");
  assert.equal(indeferimento?.ocorrido_em, null);
});

test("fluxo 2 separa as cinco situações operacionais do painel do Escalante", () => {
  const permutas = [
    { id: "a", fluxo: 2, status: "AGUARDANDO_ESCALANTE" },
    { id: "b", fluxo: 2, status: "AGUARDANDO_ANALISE" },
    { id: "c", fluxo: 2, status: "DEFERIDA", controle_escala: [{ situacao: "PENDENTE_NA_ESCALA" }] },
    { id: "d", fluxo: 2, status: "INDEFERIDA" },
    { id: "e", fluxo: 2, status: "DEFERIDA", controle_escala: [{ situacao: "APLICADA_NA_ESCALA" }] },
  ];
  const filas = agruparFilaEscalante(permutas);
  assert.deepEqual(Object.values(filas).map((fila) => fila.length), [1, 1, 1, 1, 1]);
  assert.deepEqual(permutas.map(situacaoAtualPermuta), [
    "Aguardando Escalante", "Em análise pelo Oficial", "Deferida aguardando aplicação", "Indeferida", "Aplicada na escala",
  ]);
});

test("ações do Fluxo 2 ficam restritas ao P1, P1 escalante e Master na etapa do Escalante", () => {
  const aguardando = { fluxo: 2, status: "AGUARDANDO_ESCALANTE" };
  for (const usuario of [
    { role: "p1", modo_acesso: "administrativo" },
    { role: "p1_escalante_servico_ordinario", modo_acesso: "administrativo" },
    { role: "master", modo_acesso: "administrativo" },
  ]) {
    assert.equal(podeOperarFluxoPermuta(usuario, aguardando, "encaminhar"), true);
    assert.equal(podeOperarFluxoPermuta(usuario, aguardando, "aplicar"), true);
  }
  for (const [usuario, permuta] of [
    [{ role: "policial", modo_acesso: "policial" }, aguardando],
    [{ role: "oficial", modo_acesso: "administrativo" }, aguardando],
    [{ role: "p1", modo_acesso: "administrativo" }, { fluxo: 1, status: "AGUARDANDO_ESCALANTE" }],
    [{ role: "p1", modo_acesso: "administrativo" }, { fluxo: 2, status: "AGUARDANDO_ANALISE" }],
    [{ role: "p1", modo_acesso: "administrativo" }, { fluxo: 2, status: "INDEFERIDA" }],
  ]) assert.equal(podeOperarFluxoPermuta(usuario, permuta, "aplicar"), false);
});

test("linha do tempo do Fluxo 2 não cria análise do Oficial antes do encaminhamento", () => {
  const aguardandoEscalante = montarLinhaTempoPermuta({ fluxo: 2, status: "AGUARDANDO_ESCALANTE", historico: [], confirmacoes: [] });
  assert.ok(aguardandoEscalante.some((etapa) => etapa.titulo === "Análise do Escalante" && etapa.situacao === "atual"));
  assert.ok(!aguardandoEscalante.some((etapa) => etapa.titulo === "Análise do Oficial"));
  const encaminhada = montarLinhaTempoPermuta({ fluxo: 2, status: "AGUARDANDO_ANALISE", historico: [{ tipo_evento: "ENCAMINHADA_AO_OFICIAL", ator: { nome_guerra: "P1" }, ocorrido_em: "2027-01-01T10:00:00Z" }], confirmacoes: [] });
  assert.ok(encaminhada.some((etapa) => etapa.titulo === "Análise do Oficial" && etapa.situacao === "atual"));
});

test("diálogo de confirmação expõe erros e explica por que a confirmação está desabilitada", () => {
  const inicio = fontePermutas.indexOf("      {permutaConfirmando && (");
  const fim = fontePermutas.indexOf("      {acaoAdministrativa && (", inicio);
  assert.notEqual(inicio, -1);
  assert.notEqual(fim, -1);
  const dialogo = fontePermutas.slice(inicio, fim);
  assert.match(dialogo, /role="alert" aria-live="assertive"[\s\S]*?\{erro\}/);
  assert.match(dialogo, /Marque a caixa acima para habilitar a confirmação\./);
  assert.match(dialogo, /disabled=\{enviando \|\| !confirmacaoExplicita\}/);
  assert.match(fontePermutas, /\{erro && !permutaConfirmando && <div role="alert"/);
});

test("handler de confirmação bloqueia submits simultâneos no cliente", () => {
  const inicio = fontePermutas.indexOf("async function confirmarParticipacao(evento)");
  const fim = fontePermutas.indexOf("function fecharConfirmacao()", inicio);
  assert.notEqual(inicio, -1);
  assert.notEqual(fim, -1);
  const handler = fontePermutas.slice(inicio, fim);
  assert.match(handler, /confirmacaoEmAndamentoRef\.current\) return/);
  assert.match(handler, /confirmacaoEmAndamentoRef\.current = true/);
  assert.match(handler, /confirmacaoEmAndamentoRef\.current = false/);
});

test("somente P1, escalante P1, Oficial e Master consultam o calendário geral", () => {
  for (const usuario of [
    { role: "p1" }, { role: "p1_escalante_servico_ordinario" },
    { role: "oficial" }, { role: "master" }, { role: "policial", is_master: true },
  ]) assert.equal(podeConsultarCalendario(usuario), true);
  for (const usuario of [{ role: "policial" }, { role: "p4" }, { role: "armeiro" }, null]) {
    assert.equal(podeConsultarCalendario(usuario), false);
  }
  assert.equal(podeConsultarCalendario({ role: "master", modo_acesso: "policial" }), false);
  assert.equal(podeDecidirPermuta({ role: "master", modo_acesso: "policial" }, "AGUARDANDO_ANALISE"), false);
  assert.equal(podeCancelarPermuta({ role: "master", modo_acesso: "administrativo" }, { status: "AGUARDANDO_ANALISE", solicitante_id: "x" }), false);
  assert.equal(podeCancelarPermuta({ role: "policial", modo_acesso: "policial", id: "x" }, { status: "AGUARDANDO_ANALISE", solicitante_id: "x" }), true);
});

test("perfis com acesso ao módulo consultam o próprio calendário sem habilitar consulta geral", () => {
  for (const usuario of [
    { id: "1", role: "policial" }, { id: "2", role: "p1" },
    { id: "3", role: "p1_escalante_servico_ordinario" }, { id: "4", role: "oficial" },
    { id: "5", role: "master" },
  ]) assert.equal(podeConsultarCalendarioProprio(usuario), true);
  assert.equal(podeConsultarCalendarioProprio({ id: "6", role: "p4" }), false);
  assert.equal(podeConsultarCalendarioProprio(null), false);
  assert.equal(podeConsultarCalendario({ role: "policial" }), false);
});

test("mini calendários fechados não geram consulta e cada participante abre de forma independente", () => {
  const permutas = [
    { id: "permuta-1", solicitante_id: "A", destinatario_id: "B" },
    { id: "permuta-2", solicitante_id: "A", destinatario_id: "C" },
  ];
  assert.deepEqual(obterIdsMiniCalendariosAbertos(permutas, {}, { podeConsultarGeral: true }), []);
  assert.deepEqual(obterIdsMiniCalendariosAbertos(permutas, { "permuta-1:A": true }, { podeConsultarGeral: true }), ["A"]);
  assert.deepEqual(obterIdsMiniCalendariosAbertos(permutas, {
    "permuta-1:A": true, "permuta-1:B": true,
  }, { podeConsultarGeral: true }), ["A", "B"]);
  assert.deepEqual(obterIdsMiniCalendariosAbertos(permutas, {
    "permuta-1:B": true, "permuta-2:C": true,
  }, { usuarioId: "A", podeConsultarGeral: false }), []);
  assert.deepEqual(obterIdsMiniCalendariosAbertos(permutas, {
    "permuta-1:A": true, "permuta-1:B": true,
  }, { usuarioId: "A", podeConsultarGeral: false }), ["A"]);
});

test("linhas operacionais começam fechadas e expandem/recolhem por solicitação", () => {
  const fechado = {};
  const primeiraAberta = alternarEstadoLinhaPermuta(fechado, "permuta-1");
  assert.equal(primeiraAberta["permuta-1"], true);
  assert.equal(primeiraAberta["permuta-2"], undefined);
  const segundaAberta = alternarEstadoLinhaPermuta(primeiraAberta, "permuta-2");
  assert.equal(segundaAberta["permuta-1"], true);
  assert.equal(segundaAberta["permuta-2"], true);
  const recolhida = alternarEstadoLinhaPermuta(segundaAberta, "permuta-1");
  assert.equal(recolhida["permuta-1"], false);
  assert.equal(recolhida["permuta-2"], true);
});

test("cards de Permutas iniciam recolhidos por ID e resumem participantes, serviços e situação", () => {
  assert.match(fontePermutas, /const \[cartoesPermutaAbertos, setCartoesPermutaAbertos\] = useState\(\{\}\)/);
  assert.match(fontePermutas, /const cartaoExpandido = Boolean\(cartoesPermutaAbertos\[item\.id\]/);
  assert.match(fontePermutas, /aria-expanded=\{cartaoExpandido\}/);
  assert.match(fontePermutas, /onClick=\{\(\) => alternarCartaoPermuta\(item\.id\)\}/);
  assert.match(fontePermutas, /item\.solicitante\?\.nome_guerra/);
  assert.match(fontePermutas, /item\.destinatario\?\.nome_guerra/);
  assert.match(fontePermutas, /\{dataBrasileira\(manifestacao\.data_servico\)\} · Turno/);
  assert.match(fontePermutas, /\{estado\.label\}/);
  assert.match(fontePermutas, /\{cartaoExpandido && <div id=\{`detalhes-permuta-\$\{item\.id\}`\}/);
  assert.match(fontePermutas, /value=\{edicao\.motivo\}/);
  for (const marker of ["LinhaTempoPermuta", "motivo", "Confirmar minha participação", "abrirDecisao(item", "abrirCancelamento(item"]) {
    assert.ok(fontePermutas.includes(marker), `detalhe ou ação existente ausente: ${marker}`);
  }
  assert.match(fontePermutas, /Encaminhar para análise do Oficial/);
  assert.match(fontePermutas, /Aplicar na escala/);
  assert.match(fontePermutas, /podeOperarFluxoPermuta\(user, item, "encaminhar"\)/);
});

test("cards do Controle de Escala iniciam recolhidos e mantêm ações nos detalhes individuais", () => {
  assert.match(fontePermutas, /const \[escalasExpandidas, setEscalasExpandidas\] = useState\(\{\}\)/);
  assert.match(fontePermutas, /const escalaExpandida = Boolean\(escalasExpandidas\[item\.id\]\)/);
  assert.match(fontePermutas, /aria-expanded=\{escalaExpandida\}/);
  assert.match(fontePermutas, /aria-controls=\{escalaExpandida \? `detalhes-controle-escala-\$\{item\.id\}` : undefined\}/);
  assert.match(fontePermutas, /onClick=\{\(\) => setEscalasExpandidas\(\(atual\) => \(\{ \.\.\.atual, \[item\.id\]: !atual\[item\.id\] \}\)\)\}/);
  assert.ok(fontePermutas.includes("Retirar: {formatarIdentificacaoPolicial(item.policial)"));
  assert.ok(fontePermutas.includes("Colocar: {formatarIdentificacaoPolicial(item.substituto)"));
  assert.match(fontePermutas, /\{escalaExpandida && <div id=\{`detalhes-controle-escala-\$\{item\.id\}`\}/);
  for (const acao of ["Marcar como aplicada", "Reabrir", "Concluir revisão"]) {
    assert.ok(fontePermutas.includes(acao), `ação do Controle de Escala ausente: ${acao}`);
  }
});

test("Controle de Escala organiza seções semânticas, mantém cards recolhidos e centraliza a busca", () => {
  assert.ok(fontePermutas.includes("<DispensasAutorizadasEscala dispensas={dispensasEscalaArmazenadas}"));
  assert.ok(fontePermutas.includes("Indisponibilidade por dispensa autorizada"));
  assert.match(fontePermutas, /const alertasDispensa = dispensasEscalaArmazenadas\.filter/);
  assert.ok(fontePermutas.includes("A escala não foi alterada automaticamente."));
  assert.match(fontePermutas, /useState\(\{ dispensas: true, pendentes: true \}\)/);
  assert.match(fontePermutas, /aria-label="Buscar policial por nome de guerra, matrícula ou numeral"/);
  assert.match(fontePermutas, /Permutas pendentes em atraso/);
  assert.match(fontePermutas, /Revisão necessária/);
  assert.match(fonteSecaoControleEscala, /Mostrar.*serviços aplicados \(\$\{quantidade\}\)/);
  assert.match(fonteSecaoControleEscala, /aria-expanded=\{aberta\}/);
  assert.match(fonteSecaoControleEscala, /onClick=\{onToggle\}/);
  assert.match(fontePermutas, /bg-\[#DCFCE7\] text-\[#166534\]/);
  assert.match(fontePermutas, /bg-\[#DBEAFE\] text-\[#1E40AF\]/);
  assert.match(fontePermutas, /bg-\[#FEF3C7\] text-\[#92400E\]/);
  assert.match(fontePermutas, /indicadoresEscala\.revisao > 0 \? "border-rose-200 bg-rose-50 text-rose-900"/);
  assert.match(fontePermutas, /setSecoesControleEscalaAbertas\(\(atual\) => \(\{ \.\.\.atual, \[id\]: !atual\[id\] \}\)\)/);
  assert.match(fontePermutas, /listasEscalaVisiveis\.pendentesAtrasadas/);
  assert.match(fontePermutas, /listasEscalaVisiveis\.anterioresERevisoes\.filter\(\(item\) => item\.situacao === "REVISAO_NECESSARIA"\)/);
  assert.match(fontePermutas, /titulo: "Escalas aplicadas", itens: \[\.\.\.listasEscalaVisiveis\.aplicados, \.\.\.dispensasAplicadasVisiveis\]/);
  assert.match(fontePermutas, /policial\?\.matricula, policial\?\.numeral/);
  assert.ok(fonteDispensasEscala.includes("Dispensa em"));
  assert.ok(fonteDispensasEscala.includes("Autorizada por"));
  assert.ok(fonteDispensasEscala.includes("Responsável pela dispensa:"));
  assert.ok(fonteDispensasEscala.includes("Folga cadastrada por:"));
  assert.ok(fonteDispensasEscala.includes("Folga cadastrada em:"));
  assert.doesNotMatch(fonteDispensasEscala, /Copiar descrição para a escala/);
  assert.match(fonteDispensasEscala, /folga_indicada_por/);
  assert.match(fonteDispensasEscala, /Selecione a folga utilizada antes de confirmar a aplicação/);
  assert.ok(fonteDispensasEscala.includes("Aplicada por"));
  assert.ok(fonteDispensasEscala.includes("Utilização de ${dispensa.quantidade_folgas_utilizadas ?? 1}"));
  assert.ok(fonteDispensasEscala.includes("horas disponíveis no Banco de Horas"));
  assert.ok(fonteDispensasEscala.includes("Duração da dispensa:"));
  assert.ok(fontePermutas.indexOf("titulo: \"Dispensas de serviço autorizadas\"") < fontePermutas.indexOf("titulo: \"Escalas pendentes\"") && fontePermutas.indexOf("titulo: \"Escalas pendentes\"") < fontePermutas.indexOf("titulo: \"Permutas pendentes em atraso\"") && fontePermutas.indexOf("titulo: \"Permutas pendentes em atraso\"") < fontePermutas.indexOf("titulo: \"Revisão necessária\"") && fontePermutas.indexOf("titulo: \"Revisão necessária\"") < fontePermutas.indexOf("titulo: \"Escalas aplicadas\""));
  assert.ok(fonteDispensasEscala.includes("Marcar como aplicada na escala"));
  assert.ok(fonteDispensasEscala.includes("Aplicação pendente"));
  assert.ok(fontePermutas.includes("aplicacao_escala_status: resultado.aplicacao_escala_status"));
  assert.ok(fontePermutas.includes("setAtualizacaoEscala((atual) => atual + 1)"));
  assert.ok(fonteDispensasEscala.includes("aria-expanded={expandida}"));
  assert.ok(fonteDispensasEscala.includes("setExpandidas((atual)"));
  assert.ok(fontePermutas.includes("dataHojeFortaleza()"));
});

test("retificação administrativa conserva solicitação original e informa o serviço individual", () => {
  assert.match(fontePermutas, /podeRetificarServicoEscala && item\.situacao === "PENDENTE_NA_ESCALA"/);
  assert.match(fontePermutas, /Retificar serviço selecionado/);
  assert.match(fontePermutas, /Em troca recíproca, o outro serviço permanece como está/);
  assert.match(fontePermutas, /Histórico de retificações/);
  assert.match(fontePermutas, /valores_anteriores/);
  assert.match(fontePermutas, /valores_novos/);
});

test("retificação fica restrita a Master, Oficial e P1 no modo Administrativo", () => {
  for (const role of ["master", "oficial", "p1", "p1_escalante_servico_ordinario"]) {
    assert.equal(podeRetificarServicoEscala({ role, modo_acesso: "administrativo" }), true);
  }
  assert.equal(podeRetificarServicoEscala({ role: "policial", modo_acesso: "administrativo" }), false);
  assert.equal(podeRetificarServicoEscala({ role: "oficial", modo_acesso: "policial" }), false);
  assert.match(fontePermutas, /Retificar permuta/);
  assert.match(fontePermutas, /A alteração vale somente para este serviço/);
  assert.match(fontePermutas, /Justificativa/);
});

test("somente Oficial e Master podem decidir, e apenas enquanto aguardando análise", () => {
  for (const usuario of [{ role: "oficial" }, { role: "master" }, { role: "policial", is_master: true }]) {
    assert.equal(podeDecidirPermuta(usuario, "AGUARDANDO_ANALISE"), true);
    assert.equal(podeDecidirPermuta(usuario, "AGUARDANDO_CONFIRMACAO"), false);
    assert.equal(podeDecidirPermuta(usuario, "DEFERIDA"), false);
  }
  for (const usuario of [{ role: "p1" }, { role: "p1_escalante_servico_ordinario" }, { role: "policial" }]) {
    assert.equal(podeDecidirPermuta(usuario, "AGUARDANDO_ANALISE"), false);
  }
});

test("P1 e Master alteram o Controle de Escala; Oficial só consulta", () => {
  for (const usuario of [{ role: "p1" }, { role: "p1_escalante_servico_ordinario" }, { role: "master" }, { role: "policial", is_master: true }]) {
    assert.equal(podeAtualizarControleEscala(usuario), true);
  }
  for (const usuario of [{ role: "oficial" }, { role: "policial" }, { role: "p4" }, null]) {
    assert.equal(podeAtualizarControleEscala(usuario), false);
  }
});

test("somente Oficial e Master podem cancelar permuta deferida", () => {
  for (const usuario of [{ role: "oficial" }, { role: "master" }, { is_master: true }]) {
    assert.equal(podeCancelarPermuta(usuario, { status: "DEFERIDA" }), true);
    assert.equal(podeCancelarPermuta(usuario, { status: "AGUARDANDO_ANALISE", solicitante_id: "outro" }), false);
    assert.equal(podeCancelarPermuta(usuario, { status: "INDEFERIDA" }), false);
  }
  assert.equal(podeCancelarPermuta({ role: "p1" }, { status: "DEFERIDA" }), false);
  assert.equal(podeCancelarPermuta({ role: "policial", modo_acesso: "policial", id: "P1" }, { status: "AGUARDANDO_ANALISE", solicitante_id: "P1" }), true);
  assert.equal(podeCancelarPermuta({ role: "policial", id: "P2" }, { status: "AGUARDANDO_ANALISE", solicitante_id: "P1" }), false);
  assert.equal(podeCancelarPermuta({ role: "policial", id: "P1" }, { status: "DEFERIDA", solicitante_id: "P1" }), false);
});

test("atualiza imediatamente somente a permuta decidida na lista atual", () => {
  const lista = [{ id: "a", status: "AGUARDANDO_ANALISE" }, { id: "b", status: "DEFERIDA" }];
  const atualizada = atualizarStatusPermuta(lista, "a", "INDEFERIDA");
  assert.deepEqual(atualizada, [{ id: "a", status: "INDEFERIDA" }, { id: "b", status: "DEFERIDA" }]);
  assert.equal(lista[0].status, "AGUARDANDO_ANALISE", "mantém a lista anterior imutável");
});
