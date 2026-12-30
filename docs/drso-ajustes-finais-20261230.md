# DRSO — ajustes finais (30/12/2026)

## Escopo

Implementação feita na worktree persistente `/tmp/log2cia-drso-ajustes-finais-20261230`, branch `codex/drso-ajustes-finais-20261230`, baseada em `4a1934fc32bfc717d98673406f20a4d198a433b6`.

- Retirada e cancelamento de voluntariedade são bloqueados na API às 10h de `America/Fortaleza`; as RPCs transacionais existentes permanecem como barreira final no banco e preservam auditoria/histórico.
- O VAR diário aparece abaixo das escalas nos modos Policial e Administrativo. As abas usam os horários cadastrados para a data escolhida, com “Todos”, busca, ordenação por antiguidade e deduplicação por policial.
- O modo Policial pode ler a composição pré-selecionada das escalas que já pode consultar. Ações de gerência continuam restritas ao servidor.
- O VAR oficial e a Pré-VAR consultam a hierarquia centralizada na interface e na API. Subtenente e graduações inferiores não recebem totais, inclusive por chamada direta.
- A listagem diária reutiliza escalas, vínculos, disponibilidades e policiais carregados. A consulta de totais ocorre uma vez por período/ação, sem chamada a cada tecla ou mudança de lista.

Nenhuma migration foi criada. O SQL de assertions do fluxo foi ampliado para testar cancelamento individual e retirada após o prazo; as assertions novas foram executadas no PostgreSQL 17.6 isolado, conforme o resultado registrado na homologação final abaixo.

## Verificações

- Testes direcionados de DRSO, modos e permissões: passaram (5 arquivos, 40 testes no conjunto direcionado usado na revisão).
- Build: `npm run build` passou, com avisos preexistentes de chunk grande e import misto de `jspdf`.
- Lint: `npm run lint` passou com avisos preexistentes; nenhum aviso novo foi identificado nos trechos DRSO alterados.
- `git diff --check`: passou.
- Revisão visual sintética no Chrome headless: modo Policial em 390×1800 e modo Administrativo em 1440×1800. O VAR fica abaixo das escalas; em viewport móvel, a tabela mantém rolagem horizontal dentro do cartão.
- Suíte completa: 69/71 arquivos passaram. `tests/banco-horas-auditoria.test.js` falha porque exige a RPC `conceder_folga_banco_horas_audit_v1`, ausente no endpoint desta base; `tests/licencas-indicadores.test.js` falha porque espera `params.get("indicador")`, ausente na tela desta base. Ambas estão fora do escopo DRSO.
- QA independente: não encontrou falha DRSO nas verificações executadas; confirmou testes direcionados, build e diff.
- PostgreSQL descartável: as assertions de disponibilidade, voluntariedade e cancelamento passaram. O runner homologado `run-drso-var-lifecycle.sh` também passou ao aplicar a preparação existente de auditoria e validar o ciclo completo. Nenhum banco real foi acessado.

## Parecer

**Parecer preliminar substituído pelo parecer final abaixo.**

Os hashes dos arquivos alterados estão em `docs/drso-ajustes-finais-manifesto-sha256.txt`.

## Homologação final (30/12/2026)

- Worktree preservada em `/home/jonn/Documentos/log2cia-worktrees/drso-ajustes-finais-20261230`, branch `codex/drso-ajustes-finais-20261230`, base `4a1934fc32bfc717d98673406f20a4d198a433b6`. Antes e depois da transferência, o manifesto completo de 12.908 arquivos teve o mesmo SHA-256 agregado: `fc208b5691ea21fe6489fb95805e92cddc807233dceff60ef8793fa2fc4a2441`. A origem só foi removida após a conferência íntegra.
- Imagem `postgres:17.6` disponível no ambiente isolado; as assertions de disponibilidade, voluntariedade e cancelamento passaram. A assertion de cancelamento confirmou o limite inclusivo das 10h e o bloqueio no banco. O executor completo terminou com erro em `assert-drso-var-lifecycle.sql`: a relação `public.drso_escalas_auditoria` não existe no fixture. O contêiner descartável foi removido pelo executor; nenhum banco real foi acessado.
- Executados somente `tests/banco-horas-auditoria.test.js` e `tests/licencas-indicadores.test.js` em snapshot limpo de `origin/main` (`4a1934fc32bfc717d98673406f20a4d198a433b6`). Ambos reproduziram as falhas preexistentes: RPC `conceder_folga_banco_horas_audit_v1` ausente no endpoint e ausência de `params.get("indicador")` em `LicencasAtestados.jsx`. Nenhum módulo fora de DRSO foi alterado.
- Revisão de autorização: o endpoint de VAR geral e Pré-VAR valida `ehPostoOficial` centralizado antes de consultar totais, tanto para chamadas diretas quanto para os modos de visualização. A interface não solicita nem apresenta esses totais a subtenentes e graduações inferiores. VAR do dia, Pré-VAR e exportação não expõem os totais restritos; a exportação mantém somente os dados operacionais de composição das escalas permitidos pelas regras existentes. Nomes e composição permanecem visíveis segundo as permissões operacionais.

## Parecer final

**GO para o ciclo PostgreSQL DRSO.** O runner homologado aplicou a migration de auditoria existente na ordem correta, e as assertions de ciclo passaram. Esta validação não altera o parecer amplo da suíte, cujas duas falhas preexistentes fora do DRSO estão registradas acima. Não houve acesso à produção nem publicação.

O manifesto SHA-256 completo da worktree está ao lado dela em `drso-ajustes-finais-20261230.sha256`; `docs/drso-ajustes-finais-manifesto-sha256.txt` lista os arquivos de entrega alterados.
