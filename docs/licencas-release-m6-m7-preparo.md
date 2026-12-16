# Candidato isolado — Licenças e Atestados Médicos

Data de preparação: 11/12/2026. Este diretório é uma cópia de revisão; não foi commitado, enviado nem publicado.

## Identidade do release

- Base: `5e0337073510da9dda0ac8f670d4b4917e2eea5b`.
- `git ls-remote origin refs/heads/main`: `5e0337073510da9dda0ac8f670d4b4917e2eea5b`.
- Projeto Vercel de produção: `log2cia`, ID `prj_XxJlj4hu5oktggDRlYDiIng2NjOk`.
- Deployment publicado: `dpl_HvpT2gXbmHdTMqMNiKPDUCbvRKne`, estado `READY`, target `production`, commit `5e0337073510da9dda0ac8f670d4b4917e2eea5b`, branch `main`.
- Aliases de produção observados: `2cia15bpm.com.br`, `www.2cia15bpm.com.br`, `log2cia.vercel.app` e alias Git main do projeto `log2cia`.
- `main` local: `96dac3e9702dcf30c09703d3c4b44beaa0c9da6e`, dois commits atrás do remoto. Os dois commits remotos alteram Permutas. A Vercel está no SHA remoto, não no SHA local antigo.
- Worktree médica: HEAD `5e0337073510da9dda0ac8f670d4b4917e2eea5b`, com 37 caminhos modificados/adicionados. O candidato foi montado desde a base publicada e recebeu 33 dos 37 caminhos médicos/integrações da worktree; ficam fora o template de exclusão, a consulta auxiliar de conferência/limpeza, seu documento e o teste dependente. Também contém os dois SQLs médicos de preflight/lock. O build de revisão foi removido (dist/** não integra o candidato). Fixtures e testes PostgreSQL são material de QA, não se executam nem se publicam como migrations. Alterações locais de Permutas e demais módulos não foram copiadas. Os arquivos existentes de Permutas no candidato são os da própria base publicada.

## Matriz de compatibilidade

| Fase | Código da aplicação | Banco | Resultado da análise |
|---|---|---|---|
| Estado atual | Deployment publicado, API chama `licencas_operar_v1` | M1–M5; M6/M7 ausentes segundo o preflight aprovado anterior | Compatível; estado já operante. |
| Depois de M6, antes de M7 | Código publicado continua chamando v1 | M6 adiciona `licencas_operar_v2`, conserva v1 e recria três colunas como generated stored | Compatível pelo código: os inserts v1 observados não escrevem nessas três colunas; M6 valida a presença/ACL da v1 e a versão atual da base. Há breve bloqueio de acesso às relações durante os ALTER TABLE. |
| Depois de M7, antes do código novo | Código publicado continua chamando v1 | v1, v2 e v3 presentes | Compatível: M7 adiciona v3, que delega ações existentes para v2; a v1 permanece. |
| Depois de publicar o código médico | API/frontend do candidato chama v3 | M6 e M7 aplicadas e validadas | Compatível somente após M7 e suas verificações; o deploy não deve anteceder essa condição. |

Conclusão: a incompatibilidade de release foi resolvida na ordem das dependências. M6 e M7 não exigem publicar o código novo entre si. O código atual continua atendendo operações existentes entre as duas migrations e até a publicação do candidato, condicionado à confirmação do estado M1–M5 e aos preflights/locks na janela.

## Ordem controlada

1. Na janela coordenada, confirmar de novo identidade do projeto/branch/release e executar o preflight médico estritamente read-only; exigir M1–M5 e estrutura/ACLs esperadas, v1 presente, v2/v3 ausentes e ausência de conflitos.
2. Suspender temporariamente gravações médicas durante cada DDL. Rodar imediatamente a consulta read-only de locks, conferir resultado sem locks conflitantes e iniciar M6 logo em seguida. A consulta não reserva locks; `lock_timeout=5s` de M6 é o limite efetivo.
3. Aplicar M6 sem editar seu SQL; ele usa transação, `lock_timeout=5s` e `statement_timeout=90s`. Qualquer erro antes do COMMIT implica interromper e deixar a transação abortar; não repetir automaticamente.
4. Validar colunas geradas, RPC v1/v2, owner/SECURITY DEFINER/search_path, ACLs, constraints e agregados previstos pelo preflight; manter a aplicação publicada em v1.
5. Imediatamente antes de M7, repetir o preflight pertinente e o lock check. Aplicar M7 sem editar o SQL; transação, `lock_timeout=5s`, `statement_timeout=60s`. Validar v1/v2/v3, SECURITY DEFINER/search_path e ACL exclusivamente da service_role, triggers, índice e invariantes de auditoria.
6. Só então publicar o candidato médico como uma implantação Vercel única de frontend/API e executar smoke tests autenticados de leitura e operações médicas controladas, mais Dashboard/notificações. Confirmar aliases e SHA efetivamente publicados.

M6 inclui `ALTER TABLE`/recriação de colunas geradas e pode obter `ACCESS EXCLUSIVE`, bloqueando leitura e escrita nas relações afetadas até o COMMIT. M7 inclui DDL e criação de índice regular; pausar gravações médicas durante cada etapa evita requisições concorrentes e falhas visíveis. O intervalo entre M6 e M7 não exige indisponibilidade prolongada se a versão atual continuar servida; operações médicas devem ser congeladas apenas nas janelas DDL e até a validação de cada migration.

## Rollback

- Antes do COMMIT de cada migration: erro deve abortar a transação inteira; parar e diagnosticar, sem retry automático.
- Após COMMIT de M6/M7: não executar down migration destrutiva. Manter gravações médicas suspensas desde antes de M6 até as validações e smoke tests concluírem. Se o deploy falhar antes de qualquer escrita/estado novo pela v3, é possível retornar temporariamente o alias ao deployment v1 `dpl_HvpT2gXbmHdTMqMNiKPDUCbvRKne`, mantendo M6/M7 e as gravações suspensas. Se qualquer escrita/estado novo já tiver ocorrido, não fazer rollback simples para v1: mantê-las suspensas e corrigir para frente com código compatível; a v1 preservada é útil para ações antigas, mas não interpreta todo o novo modelo/estado da release. Reabrir gravações só após validação explícita da versão servida e dos dados produzidos.

## Gates ainda requeridos

- O preflight de banco tentou ser executado nesta preparação, mas não conectou: o alias libpq `log2cia_prod_backup` não está definido na configuração de serviço disponível nesta sessão. Nenhuma consulta ou escrita chegou ao banco. Portanto, o último snapshot aprovado continua sendo evidência anterior, não uma confirmação do estado de hoje.
- O lock check precisa ser repetido imediatamente antes de cada DDL na janela real.
- A implantação requer uma janela coordenada, revisão QA final, aprovação operacional específica e execução pelo pipeline autorizado. Nenhuma migration ou implantação foi executada nesta preparação.

## SHA-256 dos SQLs de migration

- M6 `20261208_licencas_comparecimento_exclusao_entrega.sql`: `485b4652807077197abf864d4e1956423270d98959a900e8331e63b7c2aef6ea`.
- M7 `20261208_licencas_conclusao_reabertura.sql`: `8decc92d9289786e496674ea233d8c9ba2df9a5b50fa2a7be9a814e0468034c9`.
