import 'server-only';
import { serviceClient, userClient } from './amplify';

/** The first restaurant a signed-in user belongs to (their workspace). */
export async function firstRestaurantFor(jwt: string): Promise<string | null> {
  const client = userClient(jwt);
  const { data } = await client.from('restaurant_members').select('restaurant_id').limit(1);
  return data?.[0]?.restaurant_id ?? null;
}

export async function restaurantsFor(jwt: string): Promise<{ id: string; name: string; role: string }[]> {
  const client = userClient(jwt);
  const { data: membershipData } = await client.from('restaurant_members').select('restaurant_id, role');
  const memberships = (membershipData ?? []) as { restaurant_id: string; role: string }[];
  if (!memberships.length) return [];
  const ids = memberships.map((m) => m.restaurant_id);
  const { data: restaurantData } = await client.from('restaurants').select('id, name').in('id', ids);
  return ((restaurantData ?? []) as { id: string; name: string }[]).map((r) => ({
    id: r.id,
    name: r.name,
    role: memberships.find((m) => m.restaurant_id === r.id)?.role ?? 'staff',
  }));
}

/** The seeded demo restaurant — the only one anon sessions can ever touch. */
export async function demoRestaurantId(): Promise<string> {
  const { data } = await serviceClient()
    .from('restaurants')
    .select('id')
    .eq('demo', true)
    .order('created_at')
    .limit(1);
  if (!data?.[0]?.id) throw new Error('demo restaurant is not seeded');
  return data[0].id;
}

export const DEMO_RESTAURANT_UUID = '00000000-b1a5-4647-9a11-de1000000001';
