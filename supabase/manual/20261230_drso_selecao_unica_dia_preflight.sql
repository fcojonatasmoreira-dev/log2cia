-- Somente leitura e indicativo. A migration repete a verificação definitiva
-- dentro de uma transação que bloqueia escritas, pois este relatório não mantém
-- locks até uma aplicação futura. Não atualiza, remove nem normaliza registros.
select coalesce(v.policial_id, v.policial_externo_id) as pessoa_id,
       case when v.policial_id is null then 'externo' else 'interno' end as tipo_pessoa,
       e.data_servico,
       count(*) as selecoes_ativas,
       array_agg(v.id order by v.id) as vinculos,
       array_agg(v.escala_id order by v.escala_id) as escalas,
       array_agg(e.horario_inicio::text || '-' || e.horario_fim::text order by e.horario_inicio) as horarios,
       array_agg(v.origem order by v.id) as origens,
       array_agg(v.status order by v.id) as status
from public.drso_voluntarios v
join public.drso_escalas e on e.id = v.escala_id
where v.status in ('selecionado', 'desistencia_solicitada')
  and (v.policial_id is not null or v.policial_externo_id is not null)
group by coalesce(v.policial_id, v.policial_externo_id),
         case when v.policial_id is null then 'externo' else 'interno' end,
         e.data_servico
having count(*) > 1
order by e.data_servico, tipo_pessoa, pessoa_id;

-- Resumo para indicar explicitamente se a revisão manual é necessária.
select count(*) as grupos_em_conflito,
       coalesce(sum(selecoes_ativas), 0) as vinculos_em_conflito
from (
  select count(*) as selecoes_ativas
  from public.drso_voluntarios v
  join public.drso_escalas e on e.id = v.escala_id
  where v.status in ('selecionado', 'desistencia_solicitada')
    and (v.policial_id is not null or v.policial_externo_id is not null)
  group by coalesce(v.policial_id, v.policial_externo_id),
           case when v.policial_id is null then 'externo' else 'interno' end,
           e.data_servico
  having count(*) > 1
) conflicts;
