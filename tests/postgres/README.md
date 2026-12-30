# Teste local das migrations em PostgreSQL 17.6

## Ciclo de auditoria do VAR DRSO

`bash tests/postgres/run-drso-var-lifecycle.sh` executa somente o ciclo
fechar–reabrir–editar–fechar novamente em um PostgreSQL 17.6 descartável,
isolado com `--network=none` e `PGDATA` em tmpfs. Reaplica a fixture DRSO e as
migrations de publicação/Pré-VAR necessárias, depois valida o preflight, a
migration aditiva de auditoria, o pós-check e as transições. Também comprova
que o fechamento anterior disponível é preservado ao reabrir, que a migration
não preenche eventos históricos e que campos antigos ausentes continuam nulos.
O runner remove o container temporário ao terminar e não conecta ao Supabase.
Na janela entre migration e deploy, a API antiga não consegue reabrir por
`UPDATE` direto: a trigger exige o ator GUC definido pelas RPCs auditadas e
rejeita a mutação sem alterar a escala. Fechamento continua usando a RPC
existente, com a assinatura preservada.

## Seleção única por dia de DRSO

`bash tests/postgres/run-drso-var-lifecycle.sh` também aplica, em PostgreSQL
17.6 descartável, a migration `20261230_drso_selecao_unica_dia.sql`, depois do
preflight de auditoria e antes dos pós-checks. A migration usa `lock_timeout`
de 5 segundos, bloqueia escritas em escalas/vínculos durante a verificação e o
backfill dos claims, e repete a checagem histórica dentro dessa janela. A tabela
privada de claims tem unicidade por tipo de efetivo, pessoa e data; ela arbitra
concorrência mesmo quando uma transação mantém snapshot anterior. O teste cobre
READ COMMITTED, REPEATABLE READ e SERIALIZABLE, além de timeout do cutover,
disponibilidade múltipla, horários diferentes, voluntário legado, inclusão
manual, efetivo interno/externo, edição de data, retirada, fechamento/reabertura
e duplicidade na mesma escala. Em cada corrida, a sessão perdedora é observada
aguardando o advisory lock e termina sem criar uma segunda seleção ativa.

## Sincronização de solicitação com comprovante

`bash tests/postgres/run-banco-horas-submission-sync.sh` cria um container
PostgreSQL 17.6 descartável, sem rede nem portas publicadas e com `PGDATA` em
tmpfs. Aplica apenas a fixture sintética e a migration candidata de submissão;
verifica elegibilidade imediata sem comprovante, bloqueio antes/depois da
reserva, confirmação transacional, retomada/skip e uma concorrência real entre
duas conexões. Também comprova que o cutover check rejeita solicitações ativas
e aprova um banco sintético vazio. O runner remove o container e os arquivos
locais temporários ao terminar. Não use o banco com dados reais.

## Eventos × Áreas de Operação e exclusão segura

`run-areas-operacao-exclusao.sh` aplica primeiro a migration de indicação de
macroárea em Eventos e depois a migration de exclusão segura. A fixture usa
somente dados sintéticos e configura `viaturas(macroarea_id)` com `ON DELETE
SET NULL`, como no caso que motivou a correção. O teste prova que uma área livre
pode ser excluída, que qualquer referência existente em microáreas, Viaturas,
DRSO, Eventos, histórico ou outra FK bloqueia a exclusão, e que a linha da
Viatura não é alterada. Também testa corridas de inserção para Viaturas e
Eventos, a recusa de snapshot `REPEATABLE READ`, a preservação dos grants
históricos da `service_role` com bloqueio do `DELETE` direto pelo trigger
interno, bloqueio de `TRUNCATE` mesmo com `CASCADE`, RLS e ACLs das RPCs. O arquivo
`supabase/manual/20261217_eventos_areas_exclusao_preflight.sql` é o preflight
catalog-only read-only para a sequência em produção.

Execute em container PostgreSQL 17.6 novo, com `--network=none`, sem portas
publicadas e `PGDATA=/dev/shm/pgdata` em tmpfs:

```bash
bash tests/postgres/run-areas-operacao-exclusao.sh NOME_DO_CONTAINER
```

Não reutilize o banco descartável depois de uma execução.

Os arquivos deste diretório contêm somente schema e IDs fictícios. O runner
exige um container já iniciado, verifica imagem/versão/porta loopback e recusa
autenticação TCP `trust`. Não inicia nem remove containers. Rode apenas em um
container novo e descartável: o runner cria bancos com nomes fixos e falha se
já existirem.

## Criar senha descartável e iniciar o banco

Com Podman disponível e após autorização explícita para iniciar o container:

```bash
umask 077
pg_passfile="$(mktemp /tmp/log2cia-pg176-password.XXXXXX)"
chmod 600 "$pg_passfile"
openssl rand -base64 36 > "$pg_passfile"
podman run --rm --name log2cia-pg176-test \
  --publish 127.0.0.1:55432:5432 \
  --volume "$pg_passfile:/run/secrets/pg-password:ro" \
  --env POSTGRES_PASSWORD_FILE=/run/secrets/pg-password \
  --env POSTGRES_DB=postgres \
  postgres:17.6
rm -f "$pg_passfile"
```

A senha é aleatória, local e temporária; não reutilize uma senha de serviço.
O bind limita a porta ao loopback. O runner usa `psql` pelo socket local do
container e exige autenticação por senha nas conexões TCP. A senha não é
impressa nem inserida nos arquivos do projeto.

## Rodar os testes

Em outro terminal, dentro deste snapshot:

```bash
bash tests/postgres/run-migration-tests.sh
```

O runner confirma a imagem/tag `postgres:17.6`, `server_version_num = 170006`, a
porta `127.0.0.1:55432` e ausência de regras TCP `trust`. Em seguida cria
`log2cia_migration_test` e `log2cia_migration_rollback_test`, sem apagar
bancos existentes, e executa fixture, migrations e assertions com
`ON_ERROR_STOP`. Nos dois cenários negativos, captura saída e código de saída,
exige a mensagem específica esperada e interrompe diante de qualquer erro
diferente; em seguida, as assertions verificam grants, RLS, sequences e objetos
que deveriam ter sido revertidos.

### Repetir após uma execução parcial ou concluída

Os bancos usam nomes fixos e não são reutilizados. Se o runner já criou algum
deles, não o execute novamente nesse container: o `createdb` deve falhar para
evitar reaproveitamento de estado. Para repetir com segurança, inicie um **novo
container descartável e vazio** com o procedimento acima, mantendo o bind
`127.0.0.1:55432`, imagem `postgres:17.6` e autenticação por senha. Execute o
runner apontando para esse container, por exemplo:

```bash
bash tests/postgres/run-migration-tests.sh log2cia-pg176-test-clean
```

Use um nome que identifique o container novo. Não apague bancos nem reutilize o
container anterior. Ao criar o container novo, use o mesmo nome novo em
`podman run --name` (por exemplo, `log2cia-pg176-test-clean`) e no argumento do
runner acima. Encerre o novo container descartável ao terminar para que `--rm`
descarte seus bancos. O runner não cria, para ou remove containers.
Se o container anterior ainda estiver em execução e ocupando a porta, não inicie
outro em paralelo; encerre o descartável anterior pelo terminal que o iniciou
antes de iniciar o novo.

Ao terminar, interrompa o container com `Ctrl-C`; `--rm` descarta seu banco.
O comando seguinte remove o arquivo de senha gerado por `mktemp`; ele não toca
arquivos do projeto.

## Cobertura SQL

- Compatibilidade com linhas antigas, default `FALSE` para inserts novos e
  trigger que força novos registros a não provisionados.
- Hash e troca administrativa via RPC, `auth_version`, primeiro acesso e
  `ator_id` em eventos.
- Reset DRSO, reset legado para senha nula e `credential_audit_latest`.
- Auditoria sem colunas de senha/hash/token e rollback atômico de mutação e
  evento.
- RLS/grants das quatro tabelas e sequences, negação a `anon` e
  `authenticated`, e acesso mantido para `service_role`.
- Falha de preflight da contenção sem alteração parcial.
- Atomicidade da migration de credenciais num fixture propositalmente
  incompatível.

Os testes SQL exercitam banco e permissões. A regra de que apenas Master inicia
provisionamento/reset e a invalidação efetiva de cookies são validadas pelos
testes Node existentes, não pela RPC isolada: `service_role` é a identidade
técnica e recebe o `ator_id` validado no backend.

## Validação local de Permutas

`run-permutas-validation.sh` aplica a fixture `fixture-permutas-schema.sql`, a
migration manual de Permutas e as assertions de `assert-permutas.sql` em um
banco novo. Também testa concorrência com duas conexões e rollback da migration
em outro banco vazio. Também aplica as migrations incrementais de motivo,
concordância, mensagens, notificações, edição, presença, cancelamento do
solicitante, Banco de Horas e Controle de Escala com suas assertions, incluindo
transições operacionais, cancelamento, revisão, notificações repetíveis,
isolamento e rollback de ações. O script exige uma imagem `postgres:17.6` em container
com `--network=none`, sem portas publicadas; executa tudo por `podman exec` e
recusa bancos com nomes já existentes.

Inicie um container descartável com a mesma credencial temporária descrita
acima, retirando `--publish` e acrescentando `--network=none`. Depois rode:

```bash
bash tests/postgres/run-permutas-validation.sh NOME_DO_CONTAINER
```

Não reutilize o container após a criação dos bancos de teste. Para repetir,
inicie outro PostgreSQL 17.6 vazio. Nenhuma instrução desta seção acessa o
Supabase.

## Validação local de notificações de Licenças

`run-licencas-notificacoes.sh` cria um schema central fictício compatível com
as extensões instaladas de Permutas, Banco de Horas e Controle de Escala,
aplica a migration de notificações e testa destinatários, unidade ausente,
privacidade, rollback, recursão, preservação de outros módulos e conflito
concorrente para a mesma chave de evento. Também aplica a RPC restrita de
marcação de leitura e verifica referências, destinatário, idempotência,
permissões diretas e chamadas simultâneas. Ele exige um container **novo** de
PostgreSQL 17.6 com rede desativada, sem portas publicadas, e não apaga nem
reutiliza bancos existentes.

Inicie um novo container como descrito acima, usando `--network=none` e sem
`--publish`, por exemplo `--name log2cia-lic-notif-pg-test`. Depois execute:

```bash
bash tests/postgres/run-licencas-notificacoes.sh log2cia-lic-notif-pg-test
```

O runner verifica tag, versão, isolamento de rede e ausência de portas antes
de criar o banco de fixtures. Ao terminar, interrompa o container para que
`--rm` descarte todo o ambiente fictício.

## Validação local de conclusão e reabertura de Licenças

`run-licencas-conclusao.sh` aplica a fixture sintética e as nove migrations
listadas em `docs/licencas-conclusao-reabertura-homologacao.md` em um banco com
nome único dentro de um PostgreSQL 17.6 já iniciado. Usa somente `podman exec`
e o socket Unix do container, cria roles sintéticas `anon`, `authenticated` e
`service_role`, e remove banco, roles e arquivos temporários ao terminar. Os
arquivos de migration são copiados para uma pasta temporária do container.
Antes de criar o banco, verifica a tag e versão exatas, `NetworkMode=none`,
ausência de portas, `AutoRemove=true`, além de recusar bancos ou roles
adicionais. A limpeza global dessas roles só é permitida depois dessas
verificações e após confirmar que os nomes não existiam no cluster.

Inicie um container novo com `--network=none`, sem portas publicadas e imagem
`postgres:17.6`. Depois execute:

```bash
bash tests/postgres/run-licencas-conclusao.sh
```

A sequência aplica base 30/11, correções 02/12 e duas RPC v1 de 03/12, integração
de notificações 04/12, insere uma linha legada sintética e aplica v2/v3 de 08/12,
RPC v4 de 16/12 e RPC v5 de 29/12 para CRM alfanumérico e conclusão automática
de atestados após recebimento físico.
A suíte verifica cadastro e recebimento explícito por P1/Master, idempotência,
auditoria, notificações, autorização, conclusão/reabertura, bloqueios de período,
anexo e perícia LTS, declarações pontuais, prorrogação, exclusão lógica, ACLs,
rollback atômico, chamada por `service_role` e corridas PostgreSQL concorrentes.
Assertions adicionais verificam normalização no cadastro e edição do CRM,
recebimento e responsável/data, conclusão idempotente sem alterar datas, dispensa
de perícia para Atestado e preservação do estado de LTS.
Não reutilize o container após uma execução interrompida.

A fixture de Storage simula as tabelas, colunas, RLS e policy que as migrations
inspecionam; não reproduz o serviço Supabase Storage, upload, signed URLs,
PostgREST nem os limites de paginação. A migration de 08/12 que altera colunas
geradas não define `lock_timeout` ou `statement_timeout`; o teste local não
avalia duração ou locks em volume de produção.

Os objetos de Permutas e Banco de Horas na fixture são stubs estruturais exigidos
pela integração da central de notificações; nenhuma migration ou dado operacional
desses módulos é aplicado. A migration Master é testada depois da correção de
perícias e antes da v2, posição necessária porque a v2 delega `receber` à v1.
