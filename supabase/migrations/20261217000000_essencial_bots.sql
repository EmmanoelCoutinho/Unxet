-- =============================================================================
-- Plano Essencial passa a ter bots
--
-- Acrescenta 'bots' aos recursos do Essencial. O gatilho enforce_plan_feature
-- em public.bots lê os recursos do plano, então empresas do Essencial passam a
-- poder criar bots assim que a migration roda. Idempotente.
-- =============================================================================

update public.subscription_plans
   set features = array(
         select distinct f
         from unnest(features || array['bots']) as f
         order by f
       )
 where code = 'essencial';
