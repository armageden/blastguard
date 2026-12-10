import { resolveActor, userClient } from '@/lib/server/amplify';

/**
 * Tenant bootstrap. Runs as the user through their own JWT — the insert
 * policies on restaurants and restaurant_members (owner_id = auth.uid(),
 * self-seated owner role) are what permit it, so the database itself enforces
 * the rules of workspace creation. There is no service_role path here.
 */
export async function POST(request: Request) {
  const actor = await resolveActor(request);
  if (actor.kind !== 'user') return Response.json({ error: 'sign in first' }, { status: 401 });

  const { restaurant } = await request.json().catch(() => ({}));
  if (!restaurant || typeof restaurant !== 'string' || restaurant.trim().length < 2) {
    return Response.json({ error: 'restaurant name required' }, { status: 400 });
  }

  const asUser = userClient(actor.jwt);

  // already bootstrapped?
  const { data: existing } = await asUser.from('restaurant_members').select('restaurant_id').limit(1);
  if (existing?.length) return Response.json({ ok: true, restaurantId: existing[0].restaurant_id, existing: true });

  const { data: rest, error } = await asUser
    .from('restaurants')
    .insert({ name: restaurant.trim().slice(0, 120) })
    .select()
    .single();
  if (error || !rest) {
    return Response.json({ error: error?.message ?? 'could not create restaurant' }, { status: 500 });
  }

  const { error: memberErr } = await asUser.from('restaurant_members').insert({
    restaurant_id: rest.id,
    user_id: actor.userId,
    role: 'owner',
  });
  if (memberErr) {
    return Response.json({ error: memberErr.message }, { status: 500 });
  }

  return Response.json({ ok: true, restaurantId: rest.id });
}
