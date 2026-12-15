-- ============================================================================
-- ระบบส่งงานครูอนุวัฒน์ ทองพรหม — ฐานข้อมูล Supabase (PostgreSQL)
-- โรงเรียนมัธยมวชิราลงกรณวราราม (ม.1–ม.6)
-- วิธีใช้งาน: คัดลอกทั้งหมดไปวางใน Supabase Dashboard -> SQL Editor แล้วกด Run
-- ============================================================================

-- 1. ตารางคะแนนนักเรียนรายวิชา (8 ช่อง: 10-10-10-20-10-10-10-20 = 100)
CREATE TABLE IF NOT EXISTS public.school_scores (
  student_id TEXT NOT NULL,
  subject_id TEXT NOT NULL,
  values_json JSONB NOT NULL DEFAULT '[null,null,null,null,null,null,null,null]'::jsonb,
  statuses_json JSONB NOT NULL DEFAULT '[null,null,null,null,null,null,null,null]'::jsonb,
  comments_json JSONB NOT NULL DEFAULT '["","","","","","","",""]'::jsonb,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (student_id, subject_id)
);

-- 2. ตารางการส่งงานออนไลน์ของนักเรียน
CREATE TABLE IF NOT EXISTS public.school_submissions (
  key TEXT PRIMARY KEY,
  student_id TEXT NOT NULL,
  subject_id TEXT NOT NULL,
  slot_index INTEGER NOT NULL CHECK (slot_index >= 0 AND slot_index <= 7),
  link TEXT NOT NULL DEFAULT '',
  file_name TEXT NOT NULL DEFAULT '',
  file_type TEXT NOT NULL DEFAULT '',
  file_data_url TEXT NOT NULL DEFAULT '',
  note TEXT NOT NULL DEFAULT '',
  submitted_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  status TEXT NOT NULL DEFAULT 'pending',
  score_given NUMERIC,
  teacher_note TEXT NOT NULL DEFAULT ''
);

CREATE INDEX IF NOT EXISTS idx_submissions_student ON public.school_submissions (student_id);
CREATE INDEX IF NOT EXISTS idx_submissions_status ON public.school_submissions (status);

-- 3. ตารางปรับแต่งบทเรียนและลิงก์ใบงานรายชั้น-รายวิชา
CREATE TABLE IF NOT EXISTS public.curriculum_overrides (
  grade TEXT NOT NULL,
  subject_id TEXT NOT NULL,
  slots_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (grade, subject_id)
);

-- 4. ตารางเก็บรหัสผ่านนักเรียน (SHA-256 Hash เท่านั้น ไม่เก็บรหัสจริง)
CREATE TABLE IF NOT EXISTS public.student_pins (
  student_id TEXT PRIMARY KEY,
  pin_hash TEXT NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- 5. ตารางเก็บรหัสผ่านคุณครู (SHA-256 Hash เท่านั้น)
CREATE TABLE IF NOT EXISTS public.teacher_config (
  id TEXT PRIMARY KEY DEFAULT 'default',
  pin_hash TEXT NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- ตั้งค่าแฮชรหัสคุณครูเริ่มต้น
INSERT INTO public.teacher_config (id, pin_hash)
VALUES ('default', 'd58e9b615806341549ab85bb32810b62a183069849d1f776de06618cd73a5a76')
ON CONFLICT (id) DO NOTHING;

-- เปิดใช้งาน Row Level Security (RLS)
ALTER TABLE public.school_scores ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.school_submissions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.curriculum_overrides ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.student_pins ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.teacher_config ENABLE ROW LEVEL SECURITY;

-- มอบสิทธิ์ระดับตารางให้ role anon และ authenticated เพื่อเรียกใช้งานผ่าน PostgREST API ได้
GRANT USAGE ON SCHEMA public TO anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.school_scores TO anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.school_submissions TO anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.curriculum_overrides TO anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.student_pins TO anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.teacher_config TO anon, authenticated;

-- นโยบาย RLS สำหรับ Static Frontend (GitHub Pages + Anon Key)
-- หมายเหตุ: ฝั่งเว็บทำงานแบบ Static HTML/JS จึงอนุญาตให้ anon role อ่าน/เขียนตารางผ่าน API ของแอปได้
DROP POLICY IF EXISTS "allow_anon_all_scores" ON public.school_scores;
CREATE POLICY "allow_anon_all_scores" ON public.school_scores FOR ALL TO anon USING (true) WITH CHECK (true);

DROP POLICY IF EXISTS "allow_anon_all_submissions" ON public.school_submissions;
CREATE POLICY "allow_anon_all_submissions" ON public.school_submissions FOR ALL TO anon USING (true) WITH CHECK (true);

DROP POLICY IF EXISTS "allow_anon_all_curriculum" ON public.curriculum_overrides;
CREATE POLICY "allow_anon_all_curriculum" ON public.curriculum_overrides FOR ALL TO anon USING (true) WITH CHECK (true);

DROP POLICY IF EXISTS "allow_anon_all_student_pins" ON public.student_pins;
CREATE POLICY "allow_anon_all_student_pins" ON public.student_pins FOR ALL TO anon USING (true) WITH CHECK (true);

DROP POLICY IF EXISTS "allow_anon_all_teacher_config" ON public.teacher_config;
CREATE POLICY "allow_anon_all_teacher_config" ON public.teacher_config FOR ALL TO anon USING (true) WITH CHECK (true);
