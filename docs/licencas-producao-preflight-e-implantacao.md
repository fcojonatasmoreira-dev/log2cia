# Licenças e Atestados — preparação de implantação em produção

**Estado:** preparação local; nenhuma consulta remota, migration, alteração de dados, publicação ou deploy foi executado nesta etapa.

## 1. Estado conhecido no repositório

O histórico Git local contém cinco migrations médicas:

- `20261130_licencas_atestados_medicos.sql`
- `20261202_licencas_master_policial_rpc.sql`
- `20261203_licencas_pericias_controle.sql`
- `20261203_licencas_master_admin_acoes.sql`
- `20261204_licencas_notificacoes.sql`

Os quatro primeiros objetos da sequência (base, correção Master/Policial, perícias e notificações, além da correção Master administrativa) aparecem em commits locais `faa1d78` e `96dac3e`. Isso prova presença no histórico local, **não prova push, deploy ou aplicação no banco**. As duas migrations de 08/12 ainda estão apenas no workspace local e sem rastreamento Git:

- `20261208_licencas_comparecimento_exclusao_entrega.sql`
- `20261208_licencas_conclusao_reabertura.sql`

As migrations são arquivos SQL manuais, sem um ledger de aplicação que possa ser presumido. O estado real deve ser reconstruído por catálogo, definição/ACL de funções, constraints, triggers, policies, objetos de Storage e histórico fornecido pelo operador do projeto. **Não aplicar a lista inteira por padrão.**

## 2. Dependências e ordem candidata

A ordem local validada em fixture é:

1. `20261130_licencas_atestados_medicos.sql` — instala tabelas, RLS, bucket privado e RPC v1 inicial. Requer `public.policiais`, `storage.buckets`, `storage.objects`, RLS em `storage.objects` e `service_role` com `BYPASSRLS`; falha se os objetos médicos ou bucket/policy colidirem.
2. `20261202_licencas_master_policial_rpc.sql` — substitui v1; requer a v1 existente, `SECURITY DEFINER`, `search_path=pg_catalog, pg_temp` e ACL restrita ao `service_role`.
3. `20261203_licencas_pericias_controle.sql` — substitui v1 para preservar histórico e ações versionadas de perícia; tem as mesmas dependências de segurança.
4. `20261203_licencas_master_admin_acoes.sql` — substitui v1 após a correção de perícias, preservando ações versionadas e liberando operações administrativas autorizadas do Master.
5. `20261204_licencas_notificacoes.sql` — modifica a central `notificacoes_internas`, amplia constraints de referência/tipo, cria FKs/índice e trigger. Requer constraints e índice exatos da central, `policiais.role/unidade`, owner da função de notificação apto a inserir com RLS e nenhum tipo histórico fora da whitelist.
6. `20261208_licencas_comparecimento_exclusao_entrega.sql` — adiciona modelo de comparecimento, exclusão lógica e anexos/entrega, substitui v1 por v2. **Remove e recria** `data_fim`, `retorno_previsto` e `categoria` como colunas geradas; adiciona constraints validadas e tabela de exclusões. Exige inspeção de dados, dependências das colunas, índices, locks e versão do PostgreSQL.
7. `20261208_licencas_conclusao_reabertura.sql` — adiciona índice, triggers append-only e RPC v3 que delega ações anteriores à v2; requer v2 e `ESTADO_ALTERADO` na constraint de eventos.

Uma migration só entra no plano efetivo se a inspeção provar que está ausente e que suas pré-condições correspondem exatamente ao banco. Se o objeto existir em estado parcial, inesperado ou com outra definição, parar e revisar; não reaplicar `CREATE OR REPLACE` nem DDL de forma especulativa.

## 3. Frontend, API e compatibilidade publicada

O código local contém `/licencas-atestados`, serviço `/api/licencas`, handler `server/api/licencas/index.js` e gateway Vercel. Há divergência entre o `HEAD` e o workspace: o `HEAD` local é `96dac3e`, cuja API chama v1; as alterações não commitadas no workspace chamam v3 para operações gerais/validação de anexos e v2 para a auditoria da emissão de URL. O Dashboard local consulta colunas como `categoria`, `data_fim`, `retorno_previsto` e períodos. Essa divergência torna essencial confirmar o SHA publicado antes de fixar uma ordem operacional.

Isso descreve estados locais, não o deployment. Nenhuma versão publicada foi consultada nesta tarefa. Antes da janela, o operador deve confirmar na Vercel o deployment de produção ativo, seu SHA Git e os arquivos da API incluídos nele; confirmar também o build frontend/alias associado. Se a API publicada chama v3, a função precisa existir antes de a versão que a invoca atender tráfego. Fazer a migration v3 antes de qualquer deploy que passe a depender dela; se o deployment atual já usa v3 e o banco não a tem, registrar incompatibilidade existente e priorizar um plano coordenado de correção. Não concluir que frontend/API e schema estão sincronizados pelo estado local.

## 4. Preflight remoto preparado (não executado)

O arquivo [licencas-producao-preflight-somente-leitura.sql](licencas-producao-preflight-somente-leitura.sql) contém consultas de catálogo, privilégios e contagens agregadas. Ele começa uma transação `READ ONLY`, aplica `lock_timeout=1s` e `statement_timeout=5s`, e termina em `ROLLBACK`. Saídas de integridade não mostram nomes, matrículas, IDs de registros, CID, dados médicos, paths de anexos, expressões de policies/constraints/funções ou SQL de sessão. Definições são representadas por fingerprints e flags de forma. Um fingerprint desconhecido, policy fora do padrão esperado ou resultado que não prove a pré-condição é bloqueio: a definição completa só pode ser revisada em sessão administrativa de leitura, sem salvar/copiar seu conteúdo e com autorização própria.

O hostname/projeto precisa ser verificado **antes da conexão**, comparando o project-ref de produção previamente identificado como `vlzfnyrktboyzicnnndy` com o serviço de conexão efetivamente selecionado. Essa identificação ainda precisa ser reconfirmada pelo operador antes de um futuro acesso. O script informa banco/usuário/versão/endereço do servidor como confirmação adicional; PostgreSQL não oferece uma prova universal do project-ref em catálogo. Usar credencial temporária com privilégios de leitura efetivamente comprovados, sem `BYPASSRLS`/superuser, apenas se os agregados cobrirem todas as linhas. Com RLS que possa filtrar registros, resultado zero é inconclusivo: não elevar privilégio nem contornar policy automaticamente. Se não houver leitor completo e seguro, parar e solicitar procedimento administrativo de leitura aprovado; nenhuma credencial administrativa deve ser usada por conveniência.

O script usa psql, não recebe URL em argumento de linha de comando e não contém senha. Procedimento futuro, somente após autorização específica:

1. Desbloquear cofre/credencial aprovada localmente, sem copiá-la a logs, chat ou repositório. Preferir autenticação temporária e arquivo de senha restrito, ou prompt interativo; não usar `PGPASSWORD` em comandos gravados.
2. Confirmar project-ref/hostname aprovado fora do SQL e selecionar conexão de leitura; não usar variáveis de `.env` de homologação.
3. Executar localmente: `psql -X --set=ON_ERROR_STOP=1 --file=docs/licencas-producao-preflight-somente-leitura.sql` usando o mecanismo de credencial já aprovado. Não redirecionar saída para pasta compartilhada; revisar apenas os agregados sanitizados.
4. Se faltar acesso de leitura ou qualquer timeout/erro, parar. Não repetir sem diagnosticar o motivo nem trocar para role privilegiada sem autorização.

Os `\if` do arquivo evitam executar consultas de dados quando a tabela/colunas opcionais não existem. A sequência de saída deve ser interpretada com a matriz abaixo, nunca como autorização automática de migration.

## 5. Critérios e interrupções

**Interromper antes de qualquer DDL** quando ocorrer qualquer um destes casos:

- identidade do projeto, branch/deployment ativo ou credencial de leitura não puder ser comprovada;
- RLS puder esconder linhas dos agregados ou a role precisar de bypass não aprovado;
- migration presente parcialmente, histórico inconsistente ou definição de RPC divergente;
- valores históricos que seriam removidos/recalculados divergirem das fórmulas da v2;
- constraints da central, tipos, FKs, índice parcial, policies, owner/SECURITY DEFINER ou grants divergirem;
- bucket/policy/objetos `licencas-medicas` já existirem ou Storage não corresponder às pré-condições;
- dependência externa das colunas a remover, lock ativo, timeout, replicação/latência anormal ou janela insuficiente;
- backup restaurável e cópia/recuperação de Storage não estiverem confirmados.

O script lista dependências do catálogo, mas não prova automaticamente a ausência de relações lógicas guardadas em JSON/texto. Revisar qualquer FK, view, trigger ou uso de coluna que aparecer; não inferir que o catálogo cobre integrações externas.

## 6. Plano operacional quando houver nova autorização

### Antes da janela

- Fechar o mapa de estado: inventário de migrations aplicadas, assinatura/definição/owner/ACL de v1-v3, RLS/policies e objetos de Storage; obter aprovação para cada diferença.
- Verificar integridade e dados históricos pelos resultados agregados. Para a v2, `data_fim` deve coincidir com `data_inicio + dias_prescritos - 1`, `retorno_previsto` com `data_inicio + dias_prescritos`, e `categoria` com `ATESTADO` para até 3 dias ou `LTS` acima disso. Qualquer divergência exige plano explícito de preservação/correção, sem modificar dados no preflight.
- Confirmar backup PostgreSQL em formato restaurável e teste de restauração recente; fazer inventário/cópia de Storage por mecanismo próprio. Backup lógico PostgreSQL não contém bytes dos objetos.
- Estimar locks e duração; aplicar uma migration por vez. Proposta inicial de proteção de sessão para as migrations 1–6: `lock_timeout=5s`, `statement_timeout=90s`; a v2 já define esses valores localmente. A v3 define `5s`/`60s`. Para migrations sem limites internos, o operador deve estabelecer `SET lock_timeout`/`SET statement_timeout` antes do `BEGIN` na mesma sessão; não editar SQLs aprovados. Esses limites fazem a etapa falhar/abortar se excedidos, mas não garantem que uma execução longa seja inofensiva; confirmar janela e duração aceitável antes.
- Confirmar deployment atual e agendar ordem compatível com a API; preparar observabilidade e responsável para rollback.

### Execução controlada

1. Registrar timestamp, SHA das migrations aprovadas e estado prévio sem dados pessoais.
2. Aplicar apenas a primeira migration comprovadamente ausente, em transação e sessão controlada. Não executar um lote que continue após erro.
3. Após cada commit, comparar catálogo/assinaturas/ACL com o resultado esperado daquela migration, verificar que constraints estão validadas, RLS e policies estão corretas e inspecionar locks/erros. Só então decidir a próxima.
4. Depois da v1 Master/perícias, conferir a definição e testar que ações de perícia continuam disponíveis; depois de notificações, conferir trigger e destinatários por teste sintético aprovado; depois da v2, validar colunas geradas e RPC v2; depois da v3, confirmar append-only, ACL e RPC v3.
5. Deploy de API/frontend só no fluxo de produção aprovado e após compatibilidade de schema. Este documento não autoriza deploy.

### Verificações finais

- API responde sem erros nas leituras e operações não destrutivas autorizadas; conferir logs sem payloads clínicos.
- Perfil pessoal e administrativo veem somente o escopo permitido; usuário comum não acessa tabelas/RPC médicas diretamente.
- Anexos continuam em bucket privado, signed upload/download por endpoint autorizado, sem policy pública.
- Criação/recebimento/perícia gera apenas notificações esperadas, sem duplicidade; dashboard/listagem tratam períodos, comparecimentos e registros antigos.
- Confirmar `SECURITY DEFINER`, `search_path=pg_catalog, pg_temp`, owner previsto, ACL somente `service_role` (mais owner inerente) e RLS/append-only conforme migration.

## 7. Recuperação e risco de perda

As migrations executam DDL em transação; uma falha da migration corrente deve abortar essa transação. Após qualquer falha, parar a sequência, registrar SQLSTATE sem conteúdo clínico e confirmar catálogo antes de tentar novamente. Não presumir reaplicação idempotente.

A v2 descarta três colunas e as recria como generated; se houver conteúdo divergente, restore integral pode ser necessário. V3 adiciona histórico e triggers sem rotina de down segura. Notifications modifica constraints e cria FKs/trigger, cujo rollback manual pode perder vínculos/avisos novos. A base cria dados e objetos novos; removê-la apagaria registros e anexos se já usados. Não usar rollback destrutivo improvisado.

Estratégia preferida: backup prévio comprovadamente restaurável para instância isolada; recuperação integral coordenada pelo responsável do banco se houver perda/inconsistência. Para Storage, restaurar os arquivos separadamente e reconciliar os metadados/path; o backup PostgreSQL não recupera objetos físicos. Critério de sucesso e autoridade para qualquer restore precisam ser aprovados antes da janela.

## 8. QA independente e pendências

QA independente revisou a ordem, dependências, risco das colunas geradas, central de notificações, Storage, dependência da API v3 e sanitização das consultas. Após corrigir as guardas de dados legados, o filtro de locks e a projeção das configurações da RPC, o QA aprovou estaticamente os artefatos. A revisão não executou SQL nem confirma estado remoto. Principais bloqueios antes de autorização: ausência de evidência de aplicação/publicação, identidade/conexão de produção não testada, reader efetivo não confirmado, baseline real das notificações/Storage desconhecido, backup/restore e Storage não verificados, deployment Vercel ativo desconhecido e integridade histórica real ainda não consultada.

Somente após resolver esses bloqueios e apresentar os resultados ao usuário deve-se solicitar autorização separada para executar preflight de produção. Uma autorização de leitura não autoriza migrations, escrita, restore, deploy ou acesso ao Storage.
