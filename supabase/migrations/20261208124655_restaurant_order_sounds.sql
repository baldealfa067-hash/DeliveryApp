CREATE TABLE public.restaurant_order_sound_settings (
  business_id uuid PRIMARY KEY REFERENCES public.profiles(id) ON DELETE CASCADE,
  tone text NOT NULL CHECK (tone IN ('classic', 'bell', 'pulse', 'siren'))
);

ALTER TABLE public.restaurant_order_sound_settings ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.restaurant_order_sound_settings FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE ON public.restaurant_order_sound_settings TO authenticated;

CREATE POLICY restaurant_team_reads_order_sound ON public.restaurant_order_sound_settings
  FOR SELECT TO authenticated USING (public.has_restaurant_permission(business_id, 'orders'));
CREATE POLICY restaurant_owner_inserts_order_sound ON public.restaurant_order_sound_settings
  FOR INSERT TO authenticated WITH CHECK (public.is_business_owner(business_id));
CREATE POLICY restaurant_owner_updates_order_sound ON public.restaurant_order_sound_settings
  FOR UPDATE TO authenticated USING (public.is_business_owner(business_id))
  WITH CHECK (public.is_business_owner(business_id));
