-- Cópia da 20261217000000 (igual à da produção), para rodar também na develop, que
-- gravou outra migration nessa versão. Na produção roda de novo sem efeito.
-- Versões 20261215 a 20261223: a produção e a develop gravaram migrations
-- diferentes nas versões 20261215, 20261216 e 20261217 (hotfixes da main x
-- features da develop). O CLI compara só a versão, então as da main ganharam
-- cópias em 20261218 a 20261220 (para rodarem também na develop) e as da
-- develop foram para 20261221 (MFA do painel), 20261222 (catálogo) e
-- 20261223 (memória da IA). Todas podem rodar de novo sem efeito.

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
