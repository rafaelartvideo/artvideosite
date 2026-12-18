create or replace function public.crm_followup_summary(p_org uuid,p_since timestamptz)
returns table(pending bigint,issues bigint,responses bigint,nps_responses bigint,nps numeric,csat_responses bigint,csat numeric)
language sql stable security invoker set search_path='' as $$
select count(*) filter(where q.status in ('pending','no_response') and q.due_on<=(now() at time zone 'America/Maceio')::date),
 count(*) filter(where q.status='issue'),
 count(*) filter(where q.operation_at>=p_since and q.status in ('resolved','issue')),
 count(q.recommendation_score) filter(where q.operation_at>=p_since),
 round(100.0*(count(*) filter(where q.operation_at>=p_since and q.recommendation_score>=9)-count(*) filter(where q.operation_at>=p_since and q.recommendation_score<=6))/nullif(count(q.recommendation_score) filter(where q.operation_at>=p_since),0),1),
 count(q.satisfaction_score) filter(where q.operation_at>=p_since),
 round(100.0*count(*) filter(where q.operation_at>=p_since and q.satisfaction_score>=4)/nullif(count(q.satisfaction_score) filter(where q.operation_at>=p_since),0),1)
from public.crm_followup_queue q
where q.organization_id=p_org and (q.operation_at>=p_since or (q.updated_at is not null and q.status in ('pending','no_response','issue')))
having private.crm_pipeline_permission(p_org,false);
$$;