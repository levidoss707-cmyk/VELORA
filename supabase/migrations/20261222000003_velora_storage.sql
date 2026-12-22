-- ============================================================================
-- VÉLORA — Direct Garment House (Erode)
-- Migration 003: Supabase Storage Buckets & Upload Security Policies
-- ============================================================================

INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES
  ('product-images',  'product-images',  TRUE,  5242880, ARRAY['image/jpeg', 'image/png', 'image/webp', 'image/avif']),
  ('banners',         'banners',         TRUE,  8388608, ARRAY['image/jpeg', 'image/png', 'image/webp', 'image/avif']),
  ('review-images',   'review-images',   TRUE,  3145728, ARRAY['image/jpeg', 'image/png', 'image/webp']),
  ('shipping-labels', 'shipping-labels', FALSE, 5242880, ARRAY['application/pdf', 'image/png'])
ON CONFLICT (id) DO UPDATE SET
  file_size_limit = EXCLUDED.file_size_limit,
  allowed_mime_types = EXCLUDED.allowed_mime_types;

-- Public read for catalogue, banners & reviews
CREATE POLICY "storage_public_product_images" ON storage.objects
  FOR SELECT USING (bucket_id IN ('product-images', 'banners', 'review-images'));

-- Admin 01 + Super Admin manage product images & banners
CREATE POLICY "storage_admin_catalogue_upload" ON storage.objects
  FOR INSERT WITH CHECK (
    bucket_id IN ('product-images', 'banners')
    AND public.has_admin_role(ARRAY['admin_catalogue', 'super_admin']::admin_role_enum[])
  );

CREATE POLICY "storage_admin_catalogue_update" ON storage.objects
  FOR UPDATE USING (
    bucket_id IN ('product-images', 'banners')
    AND public.has_admin_role(ARRAY['admin_catalogue', 'super_admin']::admin_role_enum[])
  );

CREATE POLICY "storage_admin_catalogue_delete" ON storage.objects
  FOR DELETE USING (
    bucket_id IN ('product-images', 'banners')
    AND public.has_admin_role(ARRAY['admin_catalogue', 'super_admin']::admin_role_enum[])
  );

-- Authenticated customers can upload review images into their own user-id folder
CREATE POLICY "storage_review_images_upload" ON storage.objects
  FOR INSERT WITH CHECK (
    bucket_id = 'review-images'
    AND auth.uid() IS NOT NULL
    AND (storage.foldername(name))[1] = auth.uid()::TEXT
  );

-- Shipping labels are private to Admin 02 + Super Admin
CREATE POLICY "storage_shipping_labels_admin" ON storage.objects
  FOR ALL USING (
    bucket_id = 'shipping-labels'
    AND public.has_admin_role(ARRAY['admin_orders', 'super_admin']::admin_role_enum[])
  )
  WITH CHECK (
    bucket_id = 'shipping-labels'
    AND public.has_admin_role(ARRAY['admin_orders', 'super_admin']::admin_role_enum[])
  );
