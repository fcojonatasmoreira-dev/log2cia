# Homologação PostgreSQL — conclusão e reabertura de Licenças

Estado: as sete migrations foram aplicadas e testadas em PostgreSQL 17.6 local
descartável, com fixture sintética; **nenhum banco remoto foi acessado**.

## Ambiente

- Usar somente uma instância PostgreSQL descartável, isolada e sem rede externa, seguindo `tests/postgres/README.md` (imagem PostgreSQL 17.6, container novo, sem porta publicada).
- Não apontar `DATABASE_URL`, `SUPABASE_URL` ou credenciais de homologação/produção para este teste.
- Criar fixture sintética com policiais fictícios para os papéis P1, Master, P1 escalante e usuário sem autorização, além de registros/anexos/perícias fictícios.
- Não reutilizar um banco de teste anterior. O runner deve falhar se o banco nomeado já existir.

## Ordem validada no banco descartável

1. `20261130_licencas_atestados_medicos.sql` — schema-base.
2. `20261202_licencas_master_policial_rpc.sql` — correção de autorização da RPC base.
3. `20261203_licencas_pericias_controle.sql` — períodos e cadeia de perícias.
4. `20261203_licencas_master_admin_acoes.sql` — substitui v1 preservando perícias e habilita operações administrativas Master.
5. `20261204_licencas_notificacoes.sql` — adiciona eventos/avisos à central preexistente; a fixture usa stubs estruturais para as FKs de outros módulos.
6. `20261208_licencas_comparecimento_exclusao_entrega.sql` — modelo e RPC v2.
7. `20261208_licencas_conclusao_reabertura.sql` — RPC v3 e auditoria das transições.

Interromper se qualquer pré-condição da migration falhar. A sequência é para fixture isolada; a ordem remota só poderá ser confirmada após inspeção autorizada do schema e do histórico de aplicação.

- Runner local reproduzível: `tests/postgres/run-licencas-conclusao.sh`.
- A migration de 03/12 precisa vir depois de `pericias_controle`: substitui a
  v1 com ações versionadas e amplia a autorização administrativa do Master. A
  API atual chama v3; a v3 de 08/12 delega recebimento à v2, que encaminha
  `receber` à v1. Sem esta migration, v2 permite Master administrativo no seu
  gate, mas a v1 anterior rejeita a operação.
- A integração de notificações de 04/12 depende da central e do índice único
  já existentes, além de `policiais.unidade`. Os stubs locais comprovam a
  integração SQL e os destinatários sintéticos, mas não validam o baseline
  remoto da central.

## Casos e resultados esperados

1. P1 e Master em modo Administrativo concluem um registro elegível; o evento contém ator, estado anterior/posterior e timestamp, na mesma transação da alteração.
2. Oficial, policial, P1 escalante e P1/Master fora do modo Administrativo recebem negação; o estado e a auditoria não mudam.
3. Conclusão é negada para registro excluído, estado diferente de `EM_ACOMPANHAMENTO`, entrega pendente, anexo `PENDENTE_VALIDACAO`, data final efetiva hoje/futura ou comparecimento futuro.
4. Para licença, validar `licencas_periodos` mais recente por `criado_em DESC, id DESC`; se não houver linha, validar o fallback `licencas_registros.data_fim`.
5. Para LTS, sem perícias ou com folha `AGENDADA`, `FALTA`, `CANCELADA` ou `REAGENDADA`, a conclusão é negada. Uma folha `REALIZADA` permite seguir; falha/cancelamento sucedido por nova cadeia realizada também permite.
6. Declaração de comparecimento vencida pode ser concluída sem criar afastamento. Data futura é bloqueada; entrega física e anexos continuam sendo validados.
7. Reabertura exige justificativa válida, só ocorre de `CONCLUIDO` e mantém eventos anteriores, períodos, anexos e entrega.
8. Repetir conclusão/reabertura e executar duas transições concorrentes: no máximo uma transição compatível com o estado atual deve ser persistida; a tentativa conflitante deve falhar sem evento parcial.
9. Após conclusão, tentar receber documento, acrescentar período, alterar perícia, reservar/validar/rejeitar anexo; cada mutação deve falhar. Reabrir permite seguir os fluxos autorizados.
10. Em `service_role`, testar UPDATE, DELETE e TRUNCATE em `licencas_eventos`: todos devem ser recusados pelo trigger. Confirmar também que `anon`/`authenticated` não receberam EXECUTE ou grants diretos. O owner/superuser permanece capaz de alterar schema/triggers e não é coberto como ator comum.
11. Falhar deliberadamente uma transição após a validação e confirmar rollback conjunto de estado e evento.
12. Criar ao menos 1.001 períodos para um registro e outro registro com período mais antigo; confirmar que listagem e Dashboard atravessam as páginas do PostgREST e usam o mais recente para cada um. A consulta usa contagem exata e avança pelo número efetivamente retornado, também cobrindo um limite configurado abaixo do tamanho solicitado.

## Concorrência e evidência

O runner executa conclusão e reabertura simultaneamente em duas sessões `psql`
contra registros sintéticos, com um trigger de atraso restrito ao banco
descartável para forçar overlap. Em ambos os casos houve uma transição aceita e
uma rejeitada com SQLSTATE `40001`, sem evento parcial. A cobertura de mais de
1.000 períodos permanece em testes Node com mocks; PostgreSQL puro não valida
PostgREST nem paginação real.

Na execução final, cadastro presencial via v2 por P1 e por Master iniciou com
entrega `PENDENTE` e sem evento de recebimento automático. P1 e Master receberam
depois registros pendentes via RPC; as repetições retornaram idempotência sem
duplicar evento. A integração transacional criou os avisos de entrega pendente
e recebida. A conclusão e reabertura de Master também passaram com as RPCs v3.

## Cobertura e limites da execução

- As sete migrations foram aplicadas na ordem acima. A migration de notificações
  foi testada contra uma central sintética compatível, não contra o estado real
  dessa central.
- O runner verificou imagem PostgreSQL 17.6, rede desativada, ausência de portas,
  container `--rm` e cluster novo. O container e os bancos/roles fictícios foram
  removidos ao final.
- O recebimento por P1 e Master foi exercitado pelo caminho da API v3→v2→v1 e
  repetido diretamente em v2 sem duplicar auditoria/notificações. O cadastro
  v2 por P1/Master manteve entrega pendente até a ação explícita.
- A verificação de acesso Storage usa tabelas e policies simuladas; não substitui
  teste do serviço Storage, upload ou signed URLs.
- A cobertura de mais de 1.000 períodos usa mocks Node; não é uma validação real
  de paginação PostgREST.

## Critério de aprovação

Aprovar a migration somente depois de: execução sem erro na instância descartável; todos os casos acima passarem; inspeção dos grants e triggers; teste de rollback; e revisão QA sobre os resultados. Não executar em produção ou homologação a partir deste roteiro.

## Atualização local — 29/12/2026

Foi preparada `supabase/manual/20261229_licencas_crm_atestado_conclusao.sql`, sem
aplicação remota. A migration amplia a validação do CRM para letras e números
antes da barra, preserva UF e comprimento, normaliza para maiúsculas e não
reescreve registros existentes. A API e a tela aplicam a mesma normalização no
cadastro e na edição administrativa; a edição mantém a autorização atual e
registra ator e data no histórico sem copiar valores médicos para o evento.

A RPC v5 confirma o recebimento físico e, na mesma transação, conclui somente
registros documentais `LICENCA_ATESTADO` de categoria `ATESTADO`. O recebimento
mantém seu responsável, timestamp e evento; a conclusão acrescenta um evento
idempotente, sem depender de perícia, laudo ou fim do período. Registros LTS e
declarações continuam pelo fluxo anterior. A migration requer a RPC v4 de
16/12; a API usa v5 para recebimento e edição que inclua CRM. A aplicação da SQL
manual precisa preceder a publicação desse backend.

Em PostgreSQL 17.6 local descartável, sem rede, o runner estendido aplicou as
nove migrations e passou assertions de cadastro/edição do CRM, conclusão após
recebimento, idempotência, preservação de período, ausência de perícia em
Atestado e continuidade do fluxo LTS, além das verificações anteriores de
conclusão, ACL e concorrência. Isso não confirma schema ou comportamento de
produção.
