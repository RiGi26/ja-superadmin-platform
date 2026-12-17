BEGIN;
SET LOCAL lock_timeout = '2s';
DO $$
DECLARE prior text;
BEGIN
  SELECT pg_get_expr(conbin,conrelid) INTO STRICT prior FROM pg_constraint
    WHERE conrelid='public.subscription_plans'::regclass AND conname='subscription_plan_offer_contract_check';
  ALTER TABLE public.subscription_plans DROP CONSTRAINT subscription_plan_offer_contract_check;
  EXECUTE format('ALTER TABLE public.subscription_plans ADD CONSTRAINT subscription_plan_offer_contract_check CHECK ((%s) OR (%s) IS TRUE)', prior, $v2$
    platform='lms' AND offer_version='lms-2026-12-v2' AND allowed_periods=ARRAY['monthly'] AND price_yearly IS NULL
    AND ((id='5dc6f4d0-6ef8-4b61-9950-7b4b1e8a1101' AND public_tier='basic' AND tier_display_name='Basic' AND tier='starter'
      AND price_monthly=119000 AND max_users=100
      AND entitlement_contract='{"portal_tier":"starter","features":["materials","quiz","flashcard","students","review_book","basic_reports","institution_logo"],"max_active_users":100,"storage_bytes":209715200,"max_admins":1,"max_teachers":1}'::jsonb)
    OR (id='5dc6f4d0-6ef8-4b61-9950-7b4b1e8a1102' AND public_tier='pro' AND tier_display_name='Pro' AND tier='pro'
      AND price_monthly=299000 AND max_users=500
      AND entitlement_contract='{"portal_tier":"growth","features":["materials","quiz","flashcard","students","review_book","basic_reports","institution_logo","reports","schedule","finance","leaderboard","live_quiz","multi_teacher","guardian","certificate","blog","white_label","insights"],"max_active_users":500,"storage_bytes":1073741824,"max_admins":3,"max_teachers":5}'::jsonb))
  $v2$);
END $$;
INSERT INTO public.subscription_plans
  (id,platform,tier,name,tier_display_name,price_monthly,price_yearly,features,max_users,is_active,
   offer_version,public_tier,is_for_sale,allowed_periods,entitlement_contract)
VALUES
  ('5dc6f4d0-6ef8-4b61-9950-7b4b1e8a1101','lms','starter','Basic','Basic',119000,NULL,
   '["100 siswa aktif, 1 admin, 1 pengajar","200 MB lampiran materi","Materi, kuis, flashcard dan Buku Salah","Absensi, progres siswa, laporan sederhana dan logo lembaga"]',100,false,'lms-2026-12-v2','basic',false,ARRAY['monthly'],
   '{"portal_tier":"starter","features":["materials","quiz","flashcard","students","review_book","basic_reports","institution_logo"],"max_active_users":100,"storage_bytes":209715200,"max_admins":1,"max_teachers":1}'),
  ('5dc6f4d0-6ef8-4b61-9950-7b4b1e8a1102','lms','pro','Pro','Pro',299000,NULL,
   '["500 siswa aktif, 3 admin, 5 pengajar","1 GB lampiran materi","Semua fitur Basic","Kuis langsung, ranking, jadwal dan keuangan","Laporan lengkap, ekspor, analitik dan sertifikat","Portal wali murid, blog dan white label"]',500,false,'lms-2026-12-v2','pro',false,ARRAY['monthly'],
   '{"portal_tier":"growth","features":["materials","quiz","flashcard","students","review_book","basic_reports","institution_logo","reports","schedule","finance","leaderboard","live_quiz","multi_teacher","guardian","certificate","blog","white_label","insights"],"max_active_users":500,"storage_bytes":1073741824,"max_admins":3,"max_teachers":5}');
COMMIT;
