# Licenças e Atestados — Etapa 4

Estado local: preparado para revisão. A integração depende da aplicação manual
de `supabase/manual/20261204_licencas_notificacoes.sql`; nenhuma migration foi
executada neste trabalho.

## Notificações imediatas

A migration proposta acrescenta referências de licença à central existente e
um trigger `AFTER INSERT` em `licencas_eventos`. Cada aviso usa chave estável
por evento, destinatário e tipo e conflito apenas no índice de evento. O aviso
é gravado na mesma transação do evento da licença: se a persistência falhar, a operação que
gerou o evento também é revertida; o servidor não responde sucesso. O conteúdo
do evento não é copiado para a notificação. A central apresenta textos
administrativos fixos.

O titular recebe eventos dos próprios registros. Pendências físicas e de
perícia são encaminhadas aos P1 da unidade; eventos administrativos relevantes
de LTS/falta/cancelamento também podem chegar a Oficial e Master segundo os
perfis já reconhecidos. No modo Policial, o servidor consulta primeiro os IDs
de registros do titular e restringe a busca e a marcação de leitura a esses
IDs. Abrir o aviso navega ao detalhe, cuja API verifica novamente titularidade
e perfil antes de retornar dados.

Ainda não há operações de domínio para solicitação de correção nem registro de
resultado/homologação de licença; esses avisos não foram inventados. O evento
`PERICIA_REALIZADA` representa comparecimento, não homologação.

## Dashboards

O Dashboard administrativo usa a política `listar_admin` do módulo e exibe
contadores de entrega física, atestados/LTS ativos, perícias, faltas sem evento
posterior e retornos próximos. O modo Policial, inclusive P1/Master quando
estão nesse modo, filtra registros no servidor pelo ID da sessão. Os resumos
não incluem CID, dados clínicos, nome/CRM do médico, anexos ou observações.

“Registros aguardando conferência” não tem estado ou operação correspondente
no schema e por isso não possui contador. A filtragem de perícia exata também
não existe no módulo de lista atual; os atalhos usam apenas categoria e estado
quando disponíveis.

## Dependências e lembretes

O responsável confirmou em 02/12/2026 que `public.notificacoes_internas` tem
RLS habilitado, as colunas de referência usadas pela migration, e o índice
único parcial `notificacoes_internas_evento_uidx` em
`(destinatario_id, evento_chave)` quando `evento_chave IS NOT NULL`. Também
confirmou na RPC instalada as ações `pericia_agendar_v2` e
`pericia_evento_v2`, `SECURITY DEFINER`, `search_path` restrito e EXECUTE para
`service_role` e `postgres`, sem EXECUTE para `anon` ou `authenticated`.
O acesso confirmado para `service_role` na central é `SELECT`, sem privilégios
de tabela para `INSERT`, `UPDATE` ou `DELETE`, e com `UPDATE` apenas na coluna
`lida_em`; a migration de leitura preserva todos esses grants. A inserção é
responsabilidade do trigger `SECURITY DEFINER`, cujo dono deve ter bypass de
RLS conforme o preflight. A API local usa a RPC restrita de
`supabase/manual/20261202_notificacoes_marcar_lidas.sql`; até sua aplicação
manual, a API atualizada não encontrará a RPC. A ACL informada também permite
atualizar `lida_em` diretamente, mas a API mantém a RPC como único caminho de
marcação, com destinatário derivado da sessão e validado no servidor.

Essas informações são confirmação fornecida pelo responsável; não foram
consultadas remotamente nesta revisão. Os nomes/expressões das constraints de
referência e tipo, FKs e grants da tabela não foram incluídos nessa confirmação.
A fixture PostgreSQL local reproduz as constraints e grants das migrations
locais conhecidas; confira os objetos restantes no ambiente antes da aplicação.
O preflight da migration interrompe a transação se faltar algum objeto esperado.

## Recortes dos indicadores do Dashboard — 02/12/2026

Os indicadores de LTS aguardando perícia, perícias agendadas, faltas sem
agendamento posterior e retornos nos próximos sete dias usam os seletores
compartilhados em `src/utils/licencasIndicadores.js` tanto para contar quanto
para montar a listagem. O endpoint da listagem recalcula o recorte na consulta
atual, depois de aplicar escopo de perfil/modo e filtros existentes; não envia
IDs de registros pelo navegador. Assim, critérios permanecem equivalentes
entre consultas, e contagens podem naturalmente mudar se os registros forem
atualizados nesse intervalo. Os quatro contadores representam registros
distintos, alinhados às linhas da listagem.

O projeto tem um agendamento do GitHub Actions para keep-alive, mas não há
worker de domínio, cron Vercel ou scheduler que gere lembretes de retorno. O
Dashboard apenas apresenta as datas futuras no momento da consulta. Um envio
programado de lembretes exige proposta separada de scheduler, idempotência,
destinatários e política de reprocessamento.
