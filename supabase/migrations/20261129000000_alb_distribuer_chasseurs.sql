-- PROPOSITION (non appliquée) : envoyer une demande d'achat aux chasseurs immobiliers
-- Un chasseur = profil de type 'autre' avec un métier contenant « chasseur ».
-- Il reçoit la demande s'il couvre au moins une des communes recherchées (via alb_communes_secteur),
-- ou s'il couvre toute la région PACA.

create or replace function public.alb_projet_distribuer_chasseurs(p_projet uuid, p_communes text[])
returns jsonb
language plpgsql
security definer
set search_path to 'public', 'pg_temp'
as $function$
declare
  p record;
  v_secteurs text[];
  v_ajoutes uuid[];
begin
  select * into p from public.alb_projets where id = p_projet for update;
  if not found then raise exception 'INTROUVABLE'; end if;
  if p.module <> 'accompagnement' or p.details->>'projet' <> 'acheter' then
    return jsonb_build_object('nb', 0, 'pros', '[]'::jsonb);
  end if;

  -- Secteurs couverts par les communes recherchées
  select coalesce(array_agg(distinct secteur), '{}'::text[]) into v_secteurs
  from public.alb_communes_secteur
  where commune = any(coalesce(p_communes, '{}'));

  with ajoutes as (
    insert into public.alb_projet_pros (projet_id, pro_id)
    select p.id, pr.id
    from public.profiles pr
    where pr.role::text = 'autre'
      and lower(coalesce(pr.metier_autre, '')) like '%chasseur%'
      and pr.statut_verifie and pr.profil_mis_en_ligne
      and pr.id <> p.particulier_id
      and coalesce(pr.status_disponibilite, '') <> 'non_disponible'
      and exists (
        select 1 from unnest(coalesce(pr.zone_intervention, '{}'::text[])) z
        where z = any(v_secteurs)
           or (z = 'Toute la région PACA' and cardinality(v_secteurs) > 0)
      )
    on conflict do nothing
    returning pro_id
  )
  select coalesce(array_agg(pro_id), '{}'::uuid[]) into v_ajoutes from ajoutes;

  if coalesce(array_length(v_ajoutes, 1), 0) > 0 then
    update public.alb_projets set statut = 'envoyee', maj_le = now() where id = p.id and statut = 'a_orienter';
  end if;

  return jsonb_build_object('nb', coalesce(array_length(v_ajoutes, 1), 0), 'pros', to_jsonb(v_ajoutes));
end;
$function$;
