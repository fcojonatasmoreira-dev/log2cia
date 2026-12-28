# Sincronização da submissão com comprovante

## Estado

Implementação candidata baseada na `main` pós-PR #30. A migration não foi
aplicada em produção e a alteração não foi publicada.

## Contrato

`banco_horas_solicitacoes.anexo_submissao_pendente` é gravada no próprio INSERT
da solicitação, junto com `anexo_submissao_sha256`. O protocolo HTTP 2 é
obrigatório: a API retorna 426 e não cria registro quando o campo está ausente
ou incompatível. O código novo envia `false` quando o policial não selecionou
comprovante e `true` com o hash quando selecionou. Um trigger converte inserts
de instâncias antigas sem intenção explícita em `true` (bloqueado); a assinatura
antiga da RPC de dispensa retorna erro e a nova RPC exige protocolo 2 e intenção
booleana explícita sem anexo (a RPC só serve à dispensa sem comprovante). Assim,
ausência do campo nunca significa envio sem arquivo.

Clientes antigos que inserem diretamente sem a coluna nova ficam bloqueados e
não geram notificação nem decisão. A migration também classifica como bloqueada
qualquer solicitação legada pendente de horas/folga que não tenha comprovante
`DISPONIVEL`, inclusive registro sem reserva de anexo e estado cancelado/rejeitado.
Quando o hash antigo não existe, a retomada pode reservar novo arquivo com a
propriedade validada do policial; quando existe, o SHA original continua exigido.
A RPC idempotente existente de concessão de folga, que não aceita arquivo, foi
atualizada na migration para gravar `false` explicitamente na mesma transação.
Assim, não há exceção por tipo que converta silenciosamente um protocolo antigo
em submissão sem comprovante.

Quando o valor é `true` ou `NULL`, as consultas administrativas e o contador de
pendências excluem a solicitação. O trigger de decisão também rejeita `deferida` e
`indeferida`, inclusive por chamada direta à API/RPC. As notificações de nova
solicitação só são criadas na inserção sem comprovante ou quando a submissão
passa de bloqueada para concluída.

O backend valida o arquivo privado por tamanho, assinatura e SHA-256. Uma RPC
`SECURITY DEFINER`, com `search_path` fixo sem `public` e `EXECUTE` apenas para
`service_role`, bloqueia a linha da solicitação e, numa única transação, muda
o anexo para `DISPONIVEL` e libera a solicitação. A liberação usa autorização
transacional numa tabela interna sem acesso para `service_role`; o trigger
consome a autorização na mesma transação. Variáveis de sessão não liberam a
solicitação. A decisão administrativa usa o mesmo lock
da linha; portanto, uma corrida é serializada: a decisão falha enquanto o gate
está ativo ou só prossegue depois da confirmação integral.

Se o envio falhar, o policial pode reenviar o arquivo de mesmo SHA-256 pela
solicitação já listada no próprio histórico, sem criar outra solicitação. A
interface também permite confirmar expressamente que deseja concluir sem
comprovante. Essa ação transacional grava o anexo reservado como `CANCELADO`
(sem excluir registro) e libera a solicitação. Uma autorização de upload já
emitida pode ainda enviar um objeto privado órfão até expirar; ele continua
inacessível pela aplicação e segue o procedimento operacional existente de
conciliação de órfãos.

## Implantação

O corte usa a pausa total já existente da Vercel, pois o projeto não tem pausa
write-only. Ela torna o site e as APIs indisponíveis (503), bloqueia deployments
novos e não cancela invocações já iniciadas. O gateway de produção inspecionado
tem timeout máximo de 300 segundos. Após a pausa, aguarde ao menos 300 segundos
e confira nos logs do deployment antigo que não houve invocação depois do
cutoff. Se aparecer uma, reinicie a espera.

Procedimento do corte (janela com produção indisponível por cerca de cinco
minutos mais migration/validação):

1. Gerar e restaurar o backup atualizado antes da janela; executar nele os
   quatro checks operacionais existentes, este preflight e o check agregado
   `20261230_banco_horas_submissao_comprovante_sync_cutover_check.sql`.
2. Confirmar que o PR e o build de preview estão prontos e registrar o
   deployment atual. Em terminal interativo, executar
   `vercel project pause log2cia`; páginas/APIs de produção retornam 503.
   A pausa também bloqueia novos deployments, por isso a retomada precede o
   merge/deploy final.
3. Registrar cutoff UTC, esperar 300 segundos completos e verificar Logs para
   o deployment antigo e deployments prévios que possam receber requests
   skew-pinned. Se uma função iniciou depois do cutoff, reinicie a espera.
4. Executar novamente `20261230_banco_horas_submissao_comprovante_sync_cutover_check.sql`
   por conexão read-only/TLS verify-full. Ele mostra somente contagens por
   status e aborta se houver `pendente` ou `em_analise`. O backfill também
   bloqueia uma pendência ambígua que surgir.
5. Aplicar a migration em uma única transação. Ela toma lock exclusivo da tabela
   antes do precheck/backfill; lock acima de três segundos aborta sem commit.
   Executar o pós-check read-only. Se qualquer comando falhar, não retome
   submissões.
6. Após o pós-check aprovado, executar `vercel project resume log2cia` e então
   fazer o merge aprovado para disparar o deployment da main. Até o alias mudar,
   qualquer instância antiga fica protegida pelo gate do banco: inserts sem
   intenção ficam bloqueados e decisões falham. Se o deployment falhar, o gate
   permanece; corrija ou reverta a aplicação sem remover a migration.
7. Confirmar o protocolo 2 no deployment de produção e realizar o teste funcional controlado
   autorizado antes de encerrar a janela.

Não alterar policies, bucket, roles, grants de tabela, regras contábeis ou
migrations anteriores. A migration é aditiva. Em caso de falha durante a
migration, a transação faz rollback. Se o commit da migration ocorreu e a
publicação falhar, mantenha o gate fechado e a pausa até corrigir/publicar o
cliente compatível. Se a pausa tiver de ser removida, `NULL` e o trigger de
decisão continuam bloqueando clientes antigos. Não remova colunas/triggers sem
plano de rollback revisado.

## Teste local

`bash tests/postgres/run-banco-horas-submission-sync.sh` cria um PostgreSQL
17.6 descartável com rede `none`, sem portas publicadas e `PGDATA` em tmpfs.
O teste verifica o intervalo antes da reserva, envio sem comprovante,
confirmação, hash divergente, recuperação sem duplicidade, tombstone do skip,
bloqueio de decisão e uma corrida real entre confirmação e análise usando duas
conexões PostgreSQL.
