# ระบบส่งงานครูอนุวัฒน์ ทองพรหม (ม.1–ม.6)

กลุ่มสาระการเรียนรู้สุขศึกษาและพลศึกษา โรงเรียนมัธยมวชิราลงกรณวราราม  
ฐานข้อมูล: **Supabase (PostgreSQL)** • เผยแพร่เว็บ: **GitHub Pages (GitHub Actions)**

---

## ขั้นตอนที่ 1: ตั้งค่าฐานข้อมูล Supabase (ฟรี)

1. เข้าเว็บ [supabase.com](https://supabase.com) แล้วกดสร้างโปรเจกต์ใหม่ (Region แนะนำ Singapore)
2. เปิดเมนู **SQL Editor → New query**
3. คัดลอกคำสั่งทั้งหมดจากไฟล์ [`supabase/schema.sql`](supabase/schema.sql) ไปวางแล้วกด **Run** เพื่อสร้างตาราง:
   - `school_scores` (คะแนน 8 ช่อง: 10-10-10-20-10-10-10-20)
   - `school_submissions` (การส่งงานออนไลน์ของนักเรียน)
   - `curriculum_overrides` (รายละเอียดบทเรียนและลิงก์ใบงานที่ครูแก้ไข)
   - `student_pins` (แฮชรหัสผ่านนักเรียน)
   - `teacher_config` (แฮชรหัสผ่านคุณครู)
4. ไปที่ **Project Settings → API** แล้วคัดลอก:
   - **Project URL** (`https://xxxxx.supabase.co`)
   - **anon public key**
5. เปิดไฟล์ [`data/supabase-config.js`](data/supabase-config.js) แล้วนำค่าทั้งสองมาใส่ใน `url` และ `anonKey`

---

## ขั้นตอนที่ 2: Deploy บน GitHub Pages (GitHub อย่างเดียว)

1. สร้าง Repository ใหม่บน GitHub (เช่น `student-scores`)
2. อัปโหลดไฟล์โปรเจกต์ขึ้น branch `main` (ไฟล์เอกสารต้นฉบับ `.xlsx` / `.docx` ถูกกันไว้ใน `.gitignore` แล้ว)
3. บนหน้าเว็บ GitHub Repository ไปที่ **Settings → Pages**
4. ในหัวข้อ **Build and deployment → Source** เลือก **GitHub Actions**
5. Workflow ใน [`.github/workflows/deploy-pages.yml`](.github/workflows/deploy-pages.yml) จะรันอัตโนมัติและนำเฉพาะไฟล์หน้าเว็บขึ้นเผยแพร่ให้ทันที (ใช้เวลาประมาณ 30–60 วินาที)
6. นำลิงก์ `https://<username>.github.io/<repo-name>/` ส่งให้นักเรียนเข้าใช้งานได้เลย
