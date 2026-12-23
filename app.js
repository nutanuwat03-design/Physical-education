(function () {
  "use strict";

  const STORAGE_KEY = "wcr_school_gradebook_v1";
  const DEFAULT_PIN_HASH = "d58e9b615806341549ab85bb32810b62a183069849d1f776de06618cd73a5a76";
  const DEFAULT_STUDENT_PASS_HASH = "cb6c81c013d8358887159b4220836dd02c4dae5e4a82b7133ed075b4a99bcdf7";
  const MAX_UPLOAD_BYTES = 5 * 1024 * 1024; // 5 MB
  const COURSEWORK_INDICES = [0, 1, 2, 4, 5, 6];
  const EXAM_INDICES = [3, 7];
  const GRADES_ORDER = ["ม.1", "ม.2", "ม.3", "ม.4", "ม.5", "ม.6"];

  // Index students, rooms & subjects for fast lookup
  const BASE_STUDENTS = window.SCHOOL_STUDENTS || [];
  const BASE_ROOMS = window.SCHOOL_ROOMS || [];
  const SUBJECT_CATALOG = window.SUBJECT_CATALOG || [];
  let STUDENTS = [];
  let ROOMS = [];
  const studentById = new Map();
  const roomByName = new Map();

  // App state
  let store = loadStore();
  let uiState = {
    mode: "student", // "student" | "teacher"
    currentStudentId: null,
    currentSubject: SUBJECT_CATALOG[0]?.id || "พ21101",
    teacherUnlocked: false,
    teacherTab: "gradebook",
    gbSubject: SUBJECT_CATALOG[0]?.id || "พ21101",
    gbGrade: "ม.1",
    gbRoom: "ม.1-1",
    gbSearch: "",
    curGrade: "ม.1",
    curSubject: SUBJECT_CATALOG[0]?.id || "พ21101",
    stuListGrade: "ม.1",
    stuListRoom: "ม.1-1",
    stuListSearch: "",
    modalContext: null, // { studentId, subject, slotIndex }
    pendingUploadFile: null
  };

  function rebuildStudentRoster() {
    const customList = Array.isArray(store.customStudents) ? store.customStudents : [];
    const seen = new Set();
    const merged = [];

    BASE_STUDENTS.forEach((s) => {
      const id = String(s.id).trim();
      if (!seen.has(id)) {
        seen.add(id);
        merged.push({ ...s, id, isCustom: false });
      }
    });
    customList.forEach((s) => {
      const id = String(s.id || "").trim();
      if (id && !seen.has(id)) {
        seen.add(id);
        merged.push({
          id,
          no: Number(s.no) || 1,
          prefix: s.prefix || "",
          firstName: s.firstName || "",
          lastName: s.lastName || "",
          room: s.room || "ม.1-1",
          grade: s.grade || "ม.1",
          isCustom: true
        });
      }
    });

    STUDENTS = merged;
    studentById.clear();
    STUDENTS.forEach((s) => studentById.set(s.id, s));

    const countByRoom = new Map();
    STUDENTS.forEach((s) => countByRoom.set(s.room, (countByRoom.get(s.room) || 0) + 1));

    ROOMS = BASE_ROOMS.map((r) => ({
      ...r,
      count: countByRoom.get(r.room) || 0
    }));
    roomByName.clear();
    ROOMS.forEach((r) => roomByName.set(r.room, r));

    const summaryEl = document.getElementById("teacherStuCountSummary");
    if (summaryEl) {
      summaryEl.textContent = `ข้อมูลนักเรียนทั้งหมด ${STUDENTS.length} คน จาก ${ROOMS.length} ห้องเรียน (เพิ่มใหม่ ${customList.length} คน) • บันทึกอัตโนมัติทุกการแก้ไข`;
    }
  }

  // ==================== PIN HASH & STORAGE & CLOUD SYNC ====================
  function sha256Hex(asciiStr) {
    const utf8 = unescape(encodeURIComponent(asciiStr));
    const K = [
      0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
      0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
      0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
      0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
      0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
      0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
      0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
      0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2
    ];
    let H = [0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19];
    const words = [];
    const bitLen = utf8.length * 8;
    for (let i = 0; i < utf8.length; i++) {
      words[i >> 2] |= (utf8.charCodeAt(i) & 0xff) << (24 - (i % 4) * 8);
    }
    words[bitLen >> 5] |= 0x80 << (24 - (bitLen % 32));
    words[(((bitLen + 64) >> 9) << 4) + 15] = bitLen;

    const rotr = (n, x) => (x >>> n) | (x << (32 - n));
    for (let j = 0; j < words.length; j += 16) {
      const w = new Array(64);
      for (let i = 0; i < 16; i++) w[i] = words[j + i] | 0;
      for (let i = 16; i < 64; i++) {
        const s0 = rotr(7, w[i - 15]) ^ rotr(18, w[i - 15]) ^ (w[i - 15] >>> 3);
        const s1 = rotr(17, w[i - 2]) ^ rotr(19, w[i - 2]) ^ (w[i - 2] >>> 10);
        w[i] = (w[i - 16] + s0 + w[i - 7] + s1) | 0;
      }
      let [a, b, c, d, e, f, g, h] = H;
      for (let i = 0; i < 64; i++) {
        const S1 = rotr(6, e) ^ rotr(11, e) ^ rotr(25, e);
        const ch = (e & f) ^ (~e & g);
        const temp1 = (h + S1 + ch + K[i] + w[i]) | 0;
        const S0 = rotr(2, a) ^ rotr(13, a) ^ rotr(22, a);
        const maj = (a & b) ^ (a & c) ^ (b & c);
        const temp2 = (S0 + maj) | 0;
        h = g; g = f; f = e; e = (d + temp1) | 0;
        d = c; c = b; b = a; a = (temp1 + temp2) | 0;
      }
      H = [(H[0] + a) | 0, (H[1] + b) | 0, (H[2] + c) | 0, (H[3] + d) | 0,
           (H[4] + e) | 0, (H[5] + f) | 0, (H[6] + g) | 0, (H[7] + h) | 0];
    }
    return H.map((v) => (v >>> 0).toString(16).padStart(8, "0")).join("");
  }

  function hashPin(pin) {
    return sha256Hex("wcr:" + String(pin || ""));
  }

  function hashStudentPass(pass) {
    return sha256Hex("wcr:stu:" + String(pass || ""));
  }

  function getThaiTimeParts() {
    try {
      const parts = new Intl.DateTimeFormat("en-GB", {
        timeZone: "Asia/Bangkok",
        hour: "2-digit",
        minute: "2-digit",
        hour12: false
      }).formatToParts(new Date());
      const h = Number(parts.find((p) => p.type === "hour")?.value ?? 0) % 24;
      const m = Number(parts.find((p) => p.type === "minute")?.value ?? 0);
      return {
        hour: h,
        minute: m,
        totalMinutes: h * 60 + m,
        timeLabel: `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")} น.`
      };
    } catch {
      const now = new Date();
      const h = now.getHours();
      const m = now.getMinutes();
      return {
        hour: h,
        minute: m,
        totalMinutes: h * 60 + m,
        timeLabel: `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")} น.`
      };
    }
  }

  // เปิดดูคะแนน 06:00 - 22:00 น. (ตั้งแต่ 22:00 น. ถึง 05:59 น. เข้าเว็บไม่ได้)
  function isStudentPortalOpen() {
    const { totalMinutes } = getThaiTimeParts();
    return totalMinutes >= 6 * 60 && totalMinutes < 22 * 60;
  }

  // เปิดส่งงานออนไลน์ 08:00 - 20:00 น. (ไม่สามารถส่งงานได้ตั้งแต่เวลา 20:00 - 08:00 น.)
  function isSubmissionOpen() {
    const { totalMinutes } = getThaiTimeParts();
    return totalMinutes >= 8 * 60 && totalMinutes < 20 * 60;
  }

  function createDefaultStore() {
    return {
      version: 5,
      pinHash: DEFAULT_PIN_HASH,
      studentPinHashes: {},
      customStudents: [],
      supabaseUrl: "",
      supabaseAnonKey: "",
      updatedAt: new Date().toISOString(),
      scores: {},
      submissions: {},
      curriculumOverrides: {}
    };
  }

  function loadStore() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        let pinHash = parsed.pinHash || DEFAULT_PIN_HASH;
        if (parsed.pin) {
          pinHash = parsed.pin === "2569" ? DEFAULT_PIN_HASH : hashPin(parsed.pin);
          delete parsed.pin;
        }
        return {
          ...createDefaultStore(),
          ...parsed,
          pinHash,
          supabaseUrl: parsed.supabaseUrl || "",
          supabaseAnonKey: parsed.supabaseAnonKey || "",
          studentPinHashes: parsed.studentPinHashes || {},
          customStudents: Array.isArray(parsed.customStudents) ? parsed.customStudents : [],
          scores: parsed.scores || {},
          submissions: parsed.submissions || {},
          curriculumOverrides: parsed.curriculumOverrides || {}
        };
      }
    } catch (e) {
      console.warn("Failed to parse localStorage:", e);
    }
    return createDefaultStore();
  }

  function getSupabaseConfig() {
    const cfg = window.SUPABASE_CONFIG || {};
    const url = (store.supabaseUrl || cfg.url || "").trim().replace(/\/+$/, "");
    const anonKey = (store.supabaseAnonKey || cfg.anonKey || "").trim();
    return { url, anonKey };
  }

  function isSupabaseConfigured() {
    const { url, anonKey } = getSupabaseConfig();
    return Boolean(url && anonKey);
  }

  const pendingSync = {
    scores: new Set(),
    submissions: new Set(),
    curriculum: new Set(),
    studentPins: new Set(),
    customStudents: new Set(),
    teacherPin: false,
    fullPush: false
  };

  function markScoreDirty(studentId, subjectId) {
    pendingSync.scores.add(`${studentId}||${subjectId}`);
  }
  function markSubmissionDirty(key) {
    pendingSync.submissions.add(key);
  }
  function markCurriculumDirty(grade, subjectId) {
    pendingSync.curriculum.add(`${grade}||${subjectId}`);
  }
  function markStudentPinDirty(studentId) {
    pendingSync.studentPins.add(studentId);
  }
  function markCustomStudentDirty(studentId) {
    pendingSync.customStudents.add(studentId);
  }
  function markTeacherPinDirty() {
    pendingSync.teacherPin = true;
  }
  function markFullSyncDirty() {
    pendingSync.fullPush = true;
  }

  function writeStoreToLocalCache() {
    const compactSubs = {};
    Object.entries(store.submissions || {}).forEach(([k, s]) => {
      compactSubs[k] = {
        ...s,
        hasRemoteFile: Boolean(s.hasRemoteFile || s.fileDataUrl || s.fileName),
        // เก็บเฉพาะไฟล์ขนาดเล็ก (< 150KB) ลง localStorage กันพื้นที่เต็ม 5MB (ไฟล์ใหญ่เก็บใน Supabase + หน่วยความจำ)
        fileDataUrl: s.fileDataUrl && s.fileDataUrl.length < 200000 ? s.fileDataUrl : ""
      };
    });
    const cacheCopy = { ...store, submissions: compactSubs };
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(cacheCopy));
    } catch (e) {
      // Fallback: ล้าง fileDataUrl ทั้งหมดออกจาก localStorage cache แต่คงคะแนนและสถานะไว้ครบ 100%
      const ultraCompact = {};
      Object.entries(compactSubs).forEach(([k, s]) => {
        ultraCompact[k] = { ...s, fileDataUrl: "" };
      });
      try {
        localStorage.setItem(STORAGE_KEY, JSON.stringify({ ...store, submissions: ultraCompact }));
      } catch (e2) {
        console.warn("Local cache write failed:", e2);
      }
    }
  }

  function saveStore(skipCloudPush = false) {
    store.updatedAt = new Date().toISOString();
    writeStoreToLocalCache();
    updateSyncPill();
    updatePendingBadge();
    if (!skipCloudPush && isSupabaseConfigured()) {
      debouncedCloudPush();
    }
  }

  let pushTimer = null;
  function debouncedCloudPush() {
    clearTimeout(pushTimer);
    pushTimer = setTimeout(() => {
      pushToCloud(true);
    }, 800);
  }

  async function sbRequest(path, { method = "GET", body = null, prefer = "" } = {}) {
    const { url, anonKey } = getSupabaseConfig();
    if (!url || !anonKey) throw new Error("ยังไม่ได้ตั้งค่า Supabase URL / Anon Key");
    const headers = {
      apikey: anonKey,
      Authorization: `Bearer ${anonKey}`
    };
    if (body !== null) headers["Content-Type"] = "application/json";
    if (prefer) headers["Prefer"] = prefer;
    if (method === "GET") headers["Range"] = "0-9999";

    const res = await fetch(`${url}/rest/v1/${path}`, {
      method,
      headers,
      body: body !== null ? JSON.stringify(body) : undefined
    });
    if (!res.ok) {
      let msg = `HTTP ${res.status}`;
      try {
        const errJson = await res.json();
        if (errJson && errJson.message) msg = errJson.message;
      } catch {}
      throw new Error(msg);
    }
    if (res.status === 204 || prefer.includes("return=minimal")) return null;
    const txt = await res.text();
    return txt ? JSON.parse(txt) : null;
  }

  function hasAnyLocalData() {
    return (
      Object.keys(store.scores || {}).length > 0 ||
      Object.keys(store.submissions || {}).length > 0 ||
      Object.keys(store.curriculumOverrides || {}).length > 0 ||
      Object.keys(store.studentPinHashes || {}).length > 0 ||
      (store.customStudents || []).length > 0
    );
  }

  async function loadSubmissionFileData(key) {
    const sub = store.submissions?.[key];
    if (!sub) return "";
    if (sub.fileDataUrl) return sub.fileDataUrl;
    if (!isSupabaseConfigured()) return "";
    try {
      const rows = await sbRequest(`school_submissions?key=eq.${encodeURIComponent(key)}&select=file_data_url`);
      const dataUrl = rows?.[0]?.file_data_url || "";
      if (dataUrl) sub.fileDataUrl = dataUrl;
      return dataUrl;
    } catch (e) {
      console.warn("Lazy load file error:", e);
      return "";
    }
  }

  async function pullFromCloud(silent = false) {
    if (!isSupabaseConfigured()) return false;
    try {
      // ดึง metadata งานโดยไม่ดึง file_data_url ทั้งหมดพร้อมกัน เพื่อไม่ให้ Supabase timeout (HTTP 500)
      const [scoreRows, subRows, curRows, stuPinRows, teacherRows, customStuRows] = await Promise.all([
        sbRequest("school_scores?select=student_id,subject_id,values_json,statuses_json,comments_json,updated_at"),
        sbRequest("school_submissions?select=key,student_id,subject_id,slot_index,link,file_name,file_type,note,submitted_at,status,score_given,teacher_note"),
        sbRequest("curriculum_overrides?select=grade,subject_id,slots_json,updated_at"),
        sbRequest("student_pins?select=student_id,pin_hash"),
        sbRequest("teacher_config?id=eq.default&select=pin_hash"),
        sbRequest("custom_students?select=id,no,prefix,first_name,last_name,room,grade").catch(() => null)
      ]);

      const cloudIsEmpty =
        (!scoreRows || scoreRows.length === 0) &&
        (!subRows || subRows.length === 0) &&
        (!curRows || curRows.length === 0) &&
        (!stuPinRows || stuPinRows.length === 0) &&
        (!customStuRows || customStuRows.length === 0);

      if (cloudIsEmpty && hasAnyLocalData()) {
        if (!silent) showToast("ℹ️ ฐานข้อมูล Supabase ยังไม่มีข้อมูล — กำลังซิงก์ข้อมูลในเครื่องขึ้น Supabase แทน");
        await pushToCloud(true, true);
        return true;
      }

      const nextScores = {};
      (scoreRows || []).forEach((r) => {
        if (!nextScores[r.student_id]) nextScores[r.student_id] = {};
        nextScores[r.student_id][r.subject_id] = {
          values: Array.isArray(r.values_json) ? r.values_json : [null, null, null, null, null, null, null, null],
          statuses: Array.isArray(r.statuses_json) ? r.statuses_json : [null, null, null, null, null, null, null, null],
          comments: Array.isArray(r.comments_json) ? r.comments_json : ["", "", "", "", "", "", "", ""]
        };
      });

      // คงค่าคะแนนที่รอซิงก์ค้างในเครื่องไว้กันการทับโดยไม่ได้ตั้งใจ
      pendingSync.scores.forEach((pair) => {
        const [sid, subjId] = pair.split("||");
        if (store.scores?.[sid]?.[subjId]) {
          if (!nextScores[sid]) nextScores[sid] = {};
          nextScores[sid][subjId] = store.scores[sid][subjId];
        }
      });

      const nextSubs = {};
      (subRows || []).forEach((r) => {
        const cachedDataUrl = store.submissions?.[r.key]?.fileDataUrl || "";
        nextSubs[r.key] = {
          key: r.key,
          studentId: r.student_id,
          subject: r.subject_id,
          slotIndex: Number(r.slot_index),
          link: r.link || "",
          fileName: r.file_name || "",
          fileType: r.file_type || "",
          fileDataUrl: cachedDataUrl,
          hasRemoteFile: Boolean(r.file_name),
          note: r.note || "",
          submittedAt: r.submitted_at || new Date().toISOString(),
          status: r.status || "pending",
          scoreGiven: r.score_given !== null && r.score_given !== undefined ? Number(r.score_given) : null,
          teacherNote: r.teacher_note || ""
        };
      });

      pendingSync.submissions.forEach((key) => {
        if (store.submissions?.[key]) {
          nextSubs[key] = store.submissions[key];
        }
      });

      const nextCur = {};
      (curRows || []).forEach((r) => {
        if (!nextCur[r.grade]) nextCur[r.grade] = {};
        if (Array.isArray(r.slots_json) && r.slots_json.length > 0) {
          nextCur[r.grade][r.subject_id] = r.slots_json;
        }
      });

      const nextPins = {};
      (stuPinRows || []).forEach((r) => {
        if (r.student_id && r.pin_hash) nextPins[r.student_id] = r.pin_hash;
      });

      if (Array.isArray(customStuRows)) {
        store.customStudents = customStuRows.map((r) => ({
          id: r.id,
          no: Number(r.no) || 1,
          prefix: r.prefix || "",
          firstName: r.first_name || "",
          lastName: r.last_name || "",
          room: r.room || "ม.1-1",
          grade: r.grade || "ม.1"
        }));
      }

      store.scores = nextScores;
      store.submissions = nextSubs;
      store.curriculumOverrides = nextCur;
      store.studentPinHashes = nextPins;
      if (teacherRows && teacherRows[0]?.pin_hash) {
        store.pinHash = teacherRows[0].pin_hash;
      }

      rebuildStudentRoster();
      writeStoreToLocalCache();
      if (!silent) showToast("🗄️ ดึงข้อมูลจากฐานข้อมูล Supabase สำเร็จ");
      renderAll();
      return true;
    } catch (err) {
      if (!silent) showToast("❌ ไม่สามารถเชื่อมต่อ Supabase ได้: " + err.message);
    }
    return false;
  }

  async function pushToCloud(silent = false, forceFull = false) {
    if (!isSupabaseConfigured()) return false;
    try {
      const doFull = forceFull || pendingSync.fullPush;
      const nowIso = new Date().toISOString();

      // 1. Score rows
      const scoreRows = [];
      if (doFull) {
        Object.entries(store.scores || {}).forEach(([sid, subMap]) => {
          Object.entries(subMap || {}).forEach(([subjId, rec]) => {
            scoreRows.push({
              student_id: sid,
              subject_id: subjId,
              values_json: rec.values,
              statuses_json: rec.statuses,
              comments_json: rec.comments,
              updated_at: nowIso
            });
          });
        });
      } else {
        pendingSync.scores.forEach((pair) => {
          const [sid, subjId] = pair.split("||");
          const rec = store.scores?.[sid]?.[subjId];
          if (rec) {
            scoreRows.push({
              student_id: sid,
              subject_id: subjId,
              values_json: rec.values,
              statuses_json: rec.statuses,
              comments_json: rec.comments,
              updated_at: nowIso
            });
          }
        });
      }

      // 2. Submission rows: แยกกรณี "ส่งไฟล์ใหม่/แถวใหม่" (POST upsert) กับ "อัปเดตคะแนน/ข้อความโดยไม่ทับไฟล์เดิม" (PATCH)
      const subUpsertsWithFile = [];
      const subPatchesMetadataOnly = [];
      const subTargetList = doFull
        ? Object.values(store.submissions || {})
        : Array.from(pendingSync.submissions).map((k) => store.submissions?.[k]).filter(Boolean);

      subTargetList.forEach((s) => {
        if (s.hasRemoteFile && !s.fileDataUrl) {
          subPatchesMetadataOnly.push({
            key: s.key,
            body: {
              link: s.link || "",
              note: s.note || "",
              submitted_at: s.submittedAt || nowIso,
              status: s.status || "pending",
              score_given: s.scoreGiven ?? null,
              teacher_note: s.teacherNote || ""
            }
          });
        } else {
          subUpsertsWithFile.push({
            key: s.key,
            student_id: s.studentId,
            subject_id: s.subject,
            slot_index: s.slotIndex,
            link: s.link || "",
            file_name: s.fileName || "",
            file_type: s.fileType || "",
            file_data_url: s.fileDataUrl || "",
            note: s.note || "",
            submitted_at: s.submittedAt || nowIso,
            status: s.status || "pending",
            score_given: s.scoreGiven ?? null,
            teacher_note: s.teacherNote || ""
          });
        }
      });

      // 3. Curriculum overrides
      const curRows = [];
      if (doFull) {
        Object.entries(store.curriculumOverrides || {}).forEach(([grade, subMap]) => {
          Object.entries(subMap || {}).forEach(([subjId, slots]) => {
            curRows.push({ grade, subject_id: subjId, slots_json: slots || [], updated_at: nowIso });
          });
        });
      } else {
        pendingSync.curriculum.forEach((pair) => {
          const [grade, subjId] = pair.split("||");
          const slots = store.curriculumOverrides?.[grade]?.[subjId] || [];
          curRows.push({ grade, subject_id: subjId, slots_json: slots, updated_at: nowIso });
        });
      }

      // 4. Student PIN hashes
      const pinRows = [];
      if (doFull) {
        Object.entries(store.studentPinHashes || {}).forEach(([sid, hash]) => {
          pinRows.push({ student_id: sid, pin_hash: hash, updated_at: nowIso });
        });
      } else {
        pendingSync.studentPins.forEach((sid) => {
          const hash = store.studentPinHashes?.[sid] || DEFAULT_STUDENT_PASS_HASH;
          pinRows.push({ student_id: sid, pin_hash: hash, updated_at: nowIso });
        });
      }

      // 5. Custom Students
      const customStuRows = [];
      const targetCustomList = doFull
        ? store.customStudents || []
        : (store.customStudents || []).filter((cs) => pendingSync.customStudents.has(cs.id));
      targetCustomList.forEach((cs) => {
        customStuRows.push({
          id: cs.id,
          no: Number(cs.no) || 1,
          prefix: cs.prefix || "",
          first_name: cs.firstName || "",
          last_name: cs.lastName || "",
          room: cs.room || "ม.1-1",
          grade: cs.grade || "ม.1",
          updated_at: nowIso
        });
      });

      const ops = [];
      if (scoreRows.length > 0) {
        ops.push(
          sbRequest("school_scores?on_conflict=student_id,subject_id", {
            method: "POST",
            body: scoreRows,
            prefer: "resolution=merge-duplicates,return=minimal"
          })
        );
      }
      if (subUpsertsWithFile.length > 0) {
        for (const row of subUpsertsWithFile) {
          ops.push(
            sbRequest("school_submissions?on_conflict=key", {
              method: "POST",
              body: [row],
              prefer: "resolution=merge-duplicates,return=minimal"
            })
          );
        }
      }
      if (subPatchesMetadataOnly.length > 0) {
        for (const p of subPatchesMetadataOnly) {
          ops.push(
            sbRequest(`school_submissions?key=eq.${encodeURIComponent(p.key)}`, {
              method: "PATCH",
              body: p.body,
              prefer: "return=minimal"
            })
          );
        }
      }
      if (curRows.length > 0) {
        ops.push(
          sbRequest("curriculum_overrides?on_conflict=grade,subject_id", {
            method: "POST",
            body: curRows,
            prefer: "resolution=merge-duplicates,return=minimal"
          })
        );
      }
      if (pinRows.length > 0) {
        ops.push(
          sbRequest("student_pins?on_conflict=student_id", {
            method: "POST",
            body: pinRows,
            prefer: "resolution=merge-duplicates,return=minimal"
          })
        );
      }
      if (doFull || pendingSync.teacherPin) {
        ops.push(
          sbRequest("teacher_config?on_conflict=id", {
            method: "POST",
            body: [{ id: "default", pin_hash: store.pinHash || DEFAULT_PIN_HASH, updated_at: nowIso }],
            prefer: "resolution=merge-duplicates,return=minimal"
          })
        );
      }
      if (customStuRows.length > 0) {
        ops.push(
          sbRequest("custom_students?on_conflict=id", {
            method: "POST",
            body: customStuRows,
            prefer: "resolution=merge-duplicates,return=minimal"
          }).catch((e) => {
            console.warn("custom_students sync skipped (table may need SQL creation):", e.message);
          })
        );
      }

      await Promise.all(ops);
      subUpsertsWithFile.forEach((r) => {
        if (store.submissions[r.key] && r.file_name) {
          store.submissions[r.key].hasRemoteFile = true;
        }
      });
      pendingSync.scores.clear();
      pendingSync.submissions.clear();
      pendingSync.curriculum.clear();
      pendingSync.studentPins.clear();
      pendingSync.customStudents.clear();
      pendingSync.teacherPin = false;
      pendingSync.fullPush = false;

      if (!silent) showToast("🗄️ อัปโหลดข้อมูลขึ้น Supabase สำเร็จ");
      return true;
    } catch (err) {
      if (!silent) showToast("❌ บันทึกขึ้น Supabase ไม่สำเร็จ: " + err.message);
    }
    return false;
  }

  function updateSyncPill() {
    const pill = document.getElementById("syncStatusPill");
    const txt = document.getElementById("syncStatusText");
    if (isSupabaseConfigured()) {
      pill.classList.add("cloud");
      txt.textContent = "เชื่อมต่อ Supabase แล้ว";
    } else {
      pill.classList.remove("cloud");
      txt.textContent = "บันทึกในเครื่อง (Local)";
    }
  }

  // ==================== HELPERS & CALCULATIONS ====================
  function ensureStudentRecord(studentId, subject) {
    if (!store.scores[studentId]) {
      store.scores[studentId] = {};
    }
    if (!store.scores[studentId][subject]) {
      store.scores[studentId][subject] = {
        values: [null, null, null, null, null, null, null, null],
        statuses: [null, null, null, null, null, null, null, null],
        comments: ["", "", "", "", "", "", "", ""]
      };
    }
    return store.scores[studentId][subject];
  }

  function getStudentRecordReadOnly(studentId, subject) {
    const rec = store.scores[studentId]?.[subject];
    if (!rec) {
      return {
        values: [null, null, null, null, null, null, null, null],
        statuses: [null, null, null, null, null, null, null, null],
        comments: ["", "", "", "", "", "", "", ""]
      };
    }
    return rec;
  }

  function getLevelForGrade(grade) {
    return ["ม.1", "ม.2", "ม.3"].includes(grade) ? "ม.ต้น" : "ม.ปลาย";
  }

  function getSubjectById(subjectId) {
    if (window.SUBJECTS && window.SUBJECTS[subjectId]) return window.SUBJECTS[subjectId];
    if (subjectId === "health") {
      return { id: "health", code: "สุขศึกษา", name: "สุขศึกษา (ข้อมูลเดิม)", level: "-", grade: "-", term: "-", type: "พื้นฐาน", category: "health", credits: "0.5", hours: 20, icon: "💙" };
    }
    if (subjectId === "pe") {
      return { id: "pe", code: "พลศึกษา", name: "พลศึกษา (ข้อมูลเดิม)", level: "-", grade: "-", term: "-", type: "พื้นฐาน", category: "pe", credits: "0.5", hours: 20, icon: "💚" };
    }
    return SUBJECT_CATALOG[0] || { id: subjectId, code: subjectId, name: subjectId, level: "-", grade: "-", term: "-", type: "พื้นฐาน", category: "health", credits: "0.5", hours: 20, icon: "📘" };
  }

  function getSubjectsForGrade(grade) {
    const level = getLevelForGrade(grade);
    const basic = SUBJECT_CATALOG.filter((s) => s.level === level && s.type === "พื้นฐาน" && s.grade === grade);
    const electives = level === "ม.ปลาย" ? SUBJECT_CATALOG.filter((s) => s.level === "ม.ปลาย" && s.type === "เพิ่มเติม") : [];
    return [...basic, ...electives];
  }

  function buildSubjectSelectHtmlForGrade(grade) {
    const level = getLevelForGrade(grade);
    const basic = SUBJECT_CATALOG.filter((s) => s.level === level && s.type === "พื้นฐาน" && s.grade === grade);
    const electives = level === "ม.ปลาย" ? SUBJECT_CATALOG.filter((s) => s.level === "ม.ปลาย" && s.type === "เพิ่มเติม") : [];

    let html = `<optgroup label="📘 ${level} (${grade}) — รายวิชาพื้นฐาน">`;
    html += basic
      .map((s) => `<option value="${escapeHtml(s.id)}">${escapeHtml(s.code)} ${escapeHtml(s.name)} (${escapeHtml(s.term)})</option>`)
      .join("");
    html += `</optgroup>`;

    if (electives.length > 0) {
      html += `<optgroup label="🏅 ม.ปลาย (ม.4–ม.6) — รายวิชาเพิ่มเติม">`;
      html += electives
        .map((s) => {
          const rec = s.recommendedGrade ? ` • แนะนำ ${s.recommendedGrade}` : "";
          return `<option value="${escapeHtml(s.id)}">${escapeHtml(s.code)} ${escapeHtml(s.name)} (เพิ่มเติม${escapeHtml(rec)})</option>`;
        })
        .join("");
      html += `</optgroup>`;
    }
    return html;
  }

  function buildAllSubjectsSelectHtml() {
    const lower = SUBJECT_CATALOG.filter((s) => s.level === "ม.ต้น");
    const upperBasic = SUBJECT_CATALOG.filter((s) => s.level === "ม.ปลาย" && s.type === "พื้นฐาน");
    const upperElective = SUBJECT_CATALOG.filter((s) => s.level === "ม.ปลาย" && s.type === "เพิ่มเติม");

    const mapOpt = (s) =>
      `<option value="${escapeHtml(s.id)}">${escapeHtml(s.code)} ${escapeHtml(s.name)} (${escapeHtml(s.grade)} • ${escapeHtml(s.term)})</option>`;

    return `
      <option value="all">ทุกวิชา (ม.ต้น &amp; ม.ปลาย)</option>
      <optgroup label="📘 ระดับ ม.ต้น (ม.1–ม.3) — รายวิชาพื้นฐาน">${lower.map(mapOpt).join("")}</optgroup>
      <optgroup label="📕 ระดับ ม.ปลาย (ม.4–ม.6) — รายวิชาพื้นฐาน">${upperBasic.map(mapOpt).join("")}</optgroup>
      <optgroup label="🏅 ระดับ ม.ปลาย (ม.4–ม.6) — รายวิชาเพิ่มเติม">${upperElective.map(mapOpt).join("")}</optgroup>
    `;
  }

  function getChapters(grade, subject) {
    const subjInfo = getSubjectById(subject);
    const base = window.DEFAULT_CURRICULUM?.[subject] || [];
    const overrides = store.curriculumOverrides?.[grade]?.[subject] || [];
    return window.SCORE_SLOTS_TEMPLATE.map((slot, idx) => {
      const def = base[idx] || {};
      const ov = overrides[idx] || {};
      const isExam = slot.type === "midterm" || slot.type === "final";
      const shortLabel = isExam ? (slot.type === "midterm" ? "สอบกลางภาค" : "สอบปลายภาค") : `งานที่ ${idx > 3 ? idx : idx + 1}`;
      return {
        ...slot,
        category: isExam ? "exam" : "coursework",
        shortLabel,
        title: ov.title !== undefined ? ov.title : (def.chapter || def.title || slot.label),
        taskTitle: ov.taskTitle !== undefined ? ov.taskTitle : (def.title || def.taskTitle || slot.label),
        description: ov.description !== undefined ? ov.description : (def.detail || def.description || ""),
        summary: ov.summary !== undefined ? ov.summary : (def.submitGuide || def.summary || subjInfo.description || ""),
        dueDate: ov.dueDate !== undefined ? ov.dueDate : (def.dueDate || subjInfo.term || "ตลอดภาคเรียน"),
        submissionType: ov.submissionType !== undefined ? ov.submissionType : (def.submitGuide || def.submissionType || "ลิงก์งาน / ไฟล์ภาพ / เอกสาร"),
        externalLink: ov.externalLink !== undefined ? ov.externalLink : (def.externalLink || ""),
        openStatus: ov.openStatus || "open" // "open" | "closed"
      };
    });
  }

  function getSubmissionKey(studentId, subject, slotIndex) {
    return `${studentId}__${subject}__${slotIndex}`;
  }

  function computeSummary(studentId, subject) {
    const rec = getStudentRecordReadOnly(studentId, subject);
    let coursework = 0;
    let exam = 0;
    let missingCount = 0;
    let pendingReviewCount = 0;
    let gradedCount = 0;
    const slotDetails = [];

    for (let i = 0; i < 8; i++) {
      const max = window.SCORE_SLOTS_TEMPLATE[i].max;
      const val = rec.values[i];
      const st = rec.statuses[i];
      const sub = store.submissions[getSubmissionKey(studentId, subject, i)] || null;

      const numericVal = typeof val === "number" && !Number.isNaN(val) ? val : null;
      if (numericVal !== null) {
        if (COURSEWORK_INDICES.includes(i)) coursework += numericVal;
        else exam += numericVal;
        gradedCount++;
      }

      let effectiveStatus = "unsubmitted"; // "graded" | "submitted" | "missing" | "unsubmitted"
      if (st === "missing") {
        effectiveStatus = "missing";
        missingCount++;
      } else if (numericVal !== null) {
        effectiveStatus = "graded";
      } else if (st === "submitted" || (sub && sub.status === "pending")) {
        effectiveStatus = "submitted";
        pendingReviewCount++;
      } else {
        effectiveStatus = "unsubmitted";
        missingCount++;
      }

      slotDetails.push({
        index: i,
        max,
        score: numericVal,
        rawStatus: st,
        effectiveStatus,
        comment: rec.comments[i] || "",
        submission: sub
      });
    }

    const total = roundScore(coursework + exam);
    return {
      coursework: roundScore(coursework),
      exam: roundScore(exam),
      total,
      grade: calcThaiGrade(total),
      missingCount,
      pendingReviewCount,
      gradedCount,
      slotDetails
    };
  }

  function roundScore(n) {
    return Math.round(n * 10) / 10;
  }

  function calcThaiGrade(total) {
    if (total >= 80) return "4";
    if (total >= 75) return "3.5";
    if (total >= 70) return "3";
    if (total >= 65) return "2.5";
    if (total >= 60) return "2";
    if (total >= 55) return "1.5";
    if (total >= 50) return "1";
    return "0";
  }

  function escapeHtml(str) {
    if (str === null || str === undefined) return "";
    return String(str)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function sanitizeHttpUrl(raw) {
    const u = String(raw || "").trim();
    return /^https?:\/\/\S+$/i.test(u) ? u : "";
  }

  function sanitizeUploadDataUrl(raw) {
    const u = String(raw || "").trim();
    if (/^data:image\/(png|jpeg|jpg|webp|gif);base64,/i.test(u)) return u;
    if (/^data:application\/(pdf|msword|vnd\.openxmlformats-officedocument\.(wordprocessingml\.document|presentationml\.presentation)|vnd\.ms-powerpoint);base64,/i.test(u)) return u;
    return "";
  }

  // สีประจำรายวิชาแบบหลากสีสัน ดึงดูดให้นักเรียนเข้ามาดูคะแนนและส่งงาน
  const SUBJECT_THEME_MAP = {
    "พ21101": { accent: "#0284c7", soft: "#f0f9ff", grad: "linear-gradient(135deg, #0284c7, #38bdf8)", shadow: "rgba(2, 132, 199, 0.28)" },
    "พ21102": { accent: "#059669", soft: "#ecfdf5", grad: "linear-gradient(135deg, #059669, #34d399)", shadow: "rgba(5, 150, 105, 0.28)" },
    "พ21103": { accent: "#e11d48", soft: "#fff1f2", grad: "linear-gradient(135deg, #e11d48, #fb7185)", shadow: "rgba(225, 29, 72, 0.28)" },
    "พ21104": { accent: "#d97706", soft: "#fffbeb", grad: "linear-gradient(135deg, #d97706, #fbbf24)", shadow: "rgba(217, 119, 6, 0.28)" },

    "พ22101": { accent: "#2563eb", soft: "#eff6ff", grad: "linear-gradient(135deg, #2563eb, #60a5fa)", shadow: "rgba(37, 99, 235, 0.28)" },
    "พ22102": { accent: "#0d9488", soft: "#f0fdfa", grad: "linear-gradient(135deg, #0d9488, #2dd4bf)", shadow: "rgba(13, 148, 136, 0.28)" },
    "พ22103": { accent: "#db2777", soft: "#fdf2f8", grad: "linear-gradient(135deg, #db2777, #f472b6)", shadow: "rgba(219, 39, 119, 0.28)" },
    "พ22104": { accent: "#ea580c", soft: "#fff7ed", grad: "linear-gradient(135deg, #ea580c, #fb923c)", shadow: "rgba(234, 88, 12, 0.28)" },

    "พ23101": { accent: "#4f46e5", soft: "#eef2ff", grad: "linear-gradient(135deg, #4f46e5, #818cf8)", shadow: "rgba(79, 70, 229, 0.28)" },
    "พ23102": { accent: "#16a34a", soft: "#f0fdf4", grad: "linear-gradient(135deg, #16a34a, #4ade80)", shadow: "rgba(22, 163, 74, 0.28)" },
    "พ23103": { accent: "#be123c", soft: "#fff1f2", grad: "linear-gradient(135deg, #be123c, #f43f5e)", shadow: "rgba(190, 18, 60, 0.28)" },
    "พ23104": { accent: "#0891b2", soft: "#ecfeff", grad: "linear-gradient(135deg, #0891b2, #22d3ee)", shadow: "rgba(8, 145, 178, 0.28)" },

    "พ31101": { accent: "#0284c7", soft: "#f0f9ff", grad: "linear-gradient(135deg, #0284c7, #38bdf8)", shadow: "rgba(2, 132, 199, 0.28)" },
    "พ31102": { accent: "#059669", soft: "#ecfdf5", grad: "linear-gradient(135deg, #059669, #34d399)", shadow: "rgba(5, 150, 105, 0.28)" },
    "พ32101": { accent: "#2563eb", soft: "#eff6ff", grad: "linear-gradient(135deg, #2563eb, #60a5fa)", shadow: "rgba(37, 99, 235, 0.28)" },
    "พ32102": { accent: "#0d9488", soft: "#f0fdfa", grad: "linear-gradient(135deg, #0d9488, #2dd4bf)", shadow: "rgba(13, 148, 136, 0.28)" },
    "พ33101": { accent: "#4f46e5", soft: "#eef2ff", grad: "linear-gradient(135deg, #4f46e5, #818cf8)", shadow: "rgba(79, 70, 229, 0.28)" },
    "พ33102": { accent: "#0891b2", soft: "#ecfeff", grad: "linear-gradient(135deg, #0891b2, #22d3ee)", shadow: "rgba(8, 145, 178, 0.28)" },

    "พ30207": { accent: "#7c3aed", soft: "#f5f3ff", grad: "linear-gradient(135deg, #7c3aed, #a78bfa)", shadow: "rgba(124, 58, 237, 0.30)" },
    "พ30208": { accent: "#15803d", soft: "#f0fdf4", grad: "linear-gradient(135deg, #15803d, #22c55e)", shadow: "rgba(21, 128, 61, 0.30)" },
    "พ30209": { accent: "#0e7490", soft: "#ecfeff", grad: "linear-gradient(135deg, #0e7490, #06b6d4)", shadow: "rgba(14, 116, 144, 0.30)" },
    "พ30210": { accent: "#ea580c", soft: "#fff7ed", grad: "linear-gradient(135deg, #ea580c, #fb923c)", shadow: "rgba(234, 88, 12, 0.30)" },
    "พ30211": { accent: "#c026d3", soft: "#fdf4ff", grad: "linear-gradient(135deg, #c026d3, #e879f9)", shadow: "rgba(192, 38, 211, 0.30)" },
    "พ30212": { accent: "#dc2626", soft: "#fef2f2", grad: "linear-gradient(135deg, #dc2626, #f87171)", shadow: "rgba(220, 38, 38, 0.30)" },
    "พ30213": { accent: "#b45309", soft: "#fffbeb", grad: "linear-gradient(135deg, #b45309, #f59e0b)", shadow: "rgba(180, 83, 9, 0.30)" }
  };

  function getSubjectTheme(subjObj) {
    const id = typeof subjObj === "string" ? subjObj : subjObj?.id;
    return (
      SUBJECT_THEME_MAP[id] || {
        accent: "#2563eb",
        soft: "#eff6ff",
        grad: "linear-gradient(135deg, #2563eb, #0ea5e9)",
        shadow: "rgba(37, 99, 235, 0.25)"
      }
    );
  }

  function showToast(msg) {
    const el = document.getElementById("toastEl");
    el.textContent = msg;
    el.classList.remove("hidden");
    clearTimeout(el._timer);
    el._timer = setTimeout(() => el.classList.add("hidden"), 3200);
  }

  function formatDateTime(iso) {
    if (!iso) return "-";
    try {
      const d = new Date(iso);
      return d.toLocaleString("th-TH", {
        year: "numeric",
        month: "short",
        day: "numeric",
        hour: "2-digit",
        minute: "2-digit"
      });
    } catch {
      return iso;
    }
  }

  // ==================== NAVIGATION & MODES ====================
  function setMode(mode) {
    uiState.mode = mode;
    document.getElementById("btnModeStudent").classList.toggle("active", mode === "student");
    document.getElementById("btnModeTeacher").classList.toggle("active", mode === "teacher");
    document.getElementById("studentView").classList.toggle("hidden", mode !== "student");
    document.getElementById("teacherView").classList.toggle("hidden", mode !== "teacher");
    if (mode === "teacher") {
      renderTeacherView();
    } else {
      renderStudentView();
    }
  }

  // ==================== STUDENT PORTAL ====================
  async function loginStudent(rawId, rawPass) {
    const errEl = document.getElementById("studentLoginError");
    if (!isStudentPortalOpen()) {
      uiState.currentStudentId = null;
      renderStudentView();
      return;
    }

    const id = String(rawId || "").trim();
    const pass = String(rawPass || "").trim();
    const stu = studentById.get(id);
    if (!stu) {
      errEl.textContent = "รหัสนักเรียนหรือรหัสผ่านไม่ถูกต้อง";
      errEl.classList.remove("hidden");
      return;
    }

    let expectedHash = store.studentPinHashes?.[stu.id] || DEFAULT_STUDENT_PASS_HASH;
    if (hashStudentPass(pass) !== expectedHash && isSupabaseConfigured()) {
      await pullFromCloud(true);
      expectedHash = store.studentPinHashes?.[stu.id] || DEFAULT_STUDENT_PASS_HASH;
    }
    if (hashStudentPass(pass) !== expectedHash) {
      errEl.textContent = "รหัสนักเรียนหรือรหัสผ่านไม่ถูกต้อง";
      errEl.classList.remove("hidden");
      return;
    }

    errEl.classList.add("hidden");
    document.getElementById("studentPasswordInput").value = "";
    uiState.currentStudentId = stu.id;
    renderStudentView();
  }

  function renderStudentView() {
    const closedCard = document.getElementById("studentClosedCard");
    const loginCard = document.getElementById("studentLoginCard");
    const dash = document.getElementById("studentDashboard");

    if (!isStudentPortalOpen()) {
      uiState.currentStudentId = null;
      closeChapterModal();
      document.getElementById("studentPasswordModal").classList.add("hidden");
      closedCard.classList.remove("hidden");
      loginCard.classList.add("hidden");
      dash.classList.add("hidden");
      document.getElementById("closedCurrentTime").textContent = getThaiTimeParts().timeLabel;
      return;
    }

    closedCard.classList.add("hidden");

    if (!uiState.currentStudentId) {
      loginCard.classList.remove("hidden");
      dash.classList.add("hidden");
      return;
    }

    const stu = studentById.get(uiState.currentStudentId);
    if (!stu) {
      uiState.currentStudentId = null;
      loginCard.classList.remove("hidden");
      dash.classList.add("hidden");
      return;
    }

    loginCard.classList.add("hidden");
    dash.classList.remove("hidden");
    document.getElementById("submissionWindowBanner").classList.toggle("hidden", isSubmissionOpen());

    const roomInfo = roomByName.get(stu.room);
    const level = getLevelForGrade(stu.grade);
    const gradeSubjects = getSubjectsForGrade(stu.grade);
    if (!gradeSubjects.some((s) => s.id === uiState.currentSubject)) {
      uiState.currentSubject = gradeSubjects[0]?.id || SUBJECT_CATALOG[0]?.id;
    }

    document.getElementById("stuNameDisplay").textContent = `${stu.prefix}${stu.firstName} ${stu.lastName}`;
    document.getElementById("stuIdBadge").textContent = `รหัส: ${stu.id}`;
    document.getElementById("stuLevelBadge").textContent = `ระดับ: ${level === "ม.ต้น" ? "มัธยมศึกษาตอนต้น" : "มัธยมศึกษาตอนปลาย"}`;
    document.getElementById("stuRoomBadge").textContent = `ชั้น: ${stu.room}`;
    document.getElementById("stuNoBadge").textContent = `เลขที่: ${stu.no}`;
    document.getElementById("stuTeacherBadge").textContent = `ครูประจำชั้น: ${roomInfo?.teachers || "-"}`;

    // Render separated ม.ต้น / ม.ปลาย subject tabs (พื้นฐาน & เพิ่มเติม)
    const subjContainer = document.getElementById("studentSubjectsContainer");
    const basicSubjects = gradeSubjects.filter((s) => s.type === "พื้นฐาน");
    const electiveSubjects = gradeSubjects.filter((s) => s.type === "เพิ่มเติม");

    const renderSubjectCardBtn = (s) => {
      const sSum = computeSummary(stu.id, s.id);
      const isActive = uiState.currentSubject === s.id;
      const cls = s.type === "เพิ่มเติม" ? "elective" : s.category;
      const recNote = s.recommendedGrade ? ` • แนะนำ ${s.recommendedGrade}` : "";
      const theme = getSubjectTheme(s);
      const completedSlots = sSum.slotDetails.filter((d) => d.effectiveStatus === "graded" || d.effectiveStatus === "submitted").length;
      const pctSlots = Math.round((completedSlots / 8) * 100);
      const styleVars = `--subj-accent:${theme.accent}; --subj-soft:${theme.soft}; --subj-grad:${theme.grad}; --subj-shadow:${theme.shadow};`;
      return `
        <button class="subject-tab ${cls} ${isActive ? "active" : ""}" style="${styleVars}" type="button" data-select-subject="${escapeHtml(s.id)}">
          <div style="min-width:0; flex:1;">
            <div class="subj-title">
              <span class="subject-code-chip">${escapeHtml(s.code)}</span>${escapeHtml(s.icon)} ${escapeHtml(s.name)}
            </div>
            <div class="subject-meta-row">
              <span>${escapeHtml(s.term)}</span>
              <span>• ${escapeHtml(s.credits)} นก.${escapeHtml(recNote)} • ส่ง/ตรวจแล้ว ${completedSlots}/8 ช่อง</span>
            </div>
            <div class="subj-mini-progress"><div class="subj-mini-fill" style="width:${pctSlots}%;"></div></div>
          </div>
          <div class="subj-score-pill">${sSum.total} / 100</div>
        </button>
      `;
    };

    const levelBadgeCls = level === "ม.ต้น" ? "level-badge-lower" : "level-badge-upper";
    const levelLabel = level === "ม.ต้น" ? "ระดับชั้นมัธยมศึกษาตอนต้น (ม.1–ม.3)" : "ระดับชั้นมัธยมศึกษาตอนปลาย (ม.4–ม.6)";
    const activeSubjInfo = getSubjectById(uiState.currentSubject);
    const activeTheme = getSubjectTheme(activeSubjInfo);
    const activeStyleVars = `--subj-accent:${activeTheme.accent}; --subj-soft:${activeTheme.soft}; --subj-grad:${activeTheme.grad}; --subj-shadow:${activeTheme.shadow};`;

    let subjHtml = `
      <div class="subject-group-section">
        <div class="subject-group-header">
          <div class="subject-group-title">
            <span class="${levelBadgeCls}">${escapeHtml(level)}</span>
            <span>รายวิชาพื้นฐาน ชั้น ${escapeHtml(stu.grade)} (${basicSubjects.length} รายวิชา)</span>
          </div>
          <span style="font-size:12px; color:var(--text-muted);">${escapeHtml(levelLabel)} • เลือกวิชาด้านล่างเพื่อดูคะแนน &amp; ส่งงาน</span>
        </div>
        <div class="subject-tabs multi-grid">
          ${basicSubjects.map(renderSubjectCardBtn).join("")}
        </div>
      </div>
    `;

    if (electiveSubjects.length > 0) {
      subjHtml += `
        <div class="subject-group-section">
          <div class="subject-group-header">
            <div class="subject-group-title">
              <span class="level-badge-upper">ม.ปลาย เพิ่มเติม</span>
              <span>รายวิชาเพิ่มเติม ระดับชั้น ม.4–ม.6 (${electiveSubjects.length} รายวิชา)</span>
            </div>
            <span style="font-size:12px; color:var(--text-muted);">🎨 แยกสีสันสดใสตามชนิดกีฬา กดเลือกรายวิชาที่เรียนได้เลย</span>
          </div>
          <div class="subject-tabs multi-grid">
            ${electiveSubjects.map(renderSubjectCardBtn).join("")}
          </div>
        </div>
      `;
    } else {
      subjHtml += `
        <div style="font-size:12.5px; color:var(--text-muted); padding:2px 4px;">
          📌 หลักสูตรระดับชั้นมัธยมศึกษาตอนต้น (${escapeHtml(stu.grade)}) มีเฉพาะรายวิชาพื้นฐานตามหลักสูตร (ไม่มีรายวิชาเพิ่มเติม)
        </div>
      `;
    }

    subjHtml += `
      <div class="active-subject-banner" style="${activeStyleVars}">
        <div>
          <span style="font-size:12.5px; opacity:0.9;">กำลังเปิดดู &amp; ส่งงานวิชา:</span><br>
          <strong style="font-size:17px;">${escapeHtml(activeSubjInfo.icon)} ${escapeHtml(activeSubjInfo.code)} ${escapeHtml(activeSubjInfo.name)}</strong>
          <span class="badge" style="margin-left:6px;">
            ${escapeHtml(activeSubjInfo.level)} • ${escapeHtml(activeSubjInfo.type)}
          </span>
        </div>
        <span style="font-size:12.5px; font-weight:600; opacity:0.95;">${escapeHtml(activeSubjInfo.term)} • ${escapeHtml(activeSubjInfo.credits)} หน่วยกิต (${activeSubjInfo.hours} ชม.)</span>
      </div>
    `;

    subjContainer.innerHTML = subjHtml;
    subjContainer.querySelectorAll("[data-select-subject]").forEach((btn) => {
      btn.addEventListener("click", () => {
        uiState.currentSubject = btn.getAttribute("data-select-subject");
        renderStudentView();
      });
    });

    const subj = uiState.currentSubject;
    const summary = computeSummary(stu.id, subj);
    const chapters = getChapters(stu.grade, subj);
    dash.style.setProperty("--subj-accent", activeTheme.accent);
    dash.style.setProperty("--subj-soft", activeTheme.soft);
    dash.style.setProperty("--subj-grad", activeTheme.grad);
    dash.style.setProperty("--subj-shadow", activeTheme.shadow);

    // KPI Cards
    document.getElementById("kpiCoursework").textContent = `${summary.coursework} / 60`;
    document.getElementById("kpiExam").textContent = `${summary.exam} / 40`;
    document.getElementById("kpiTotal").textContent = `${summary.total} / 100`;
    document.getElementById("kpiGrade").textContent =
      summary.gradedCount > 0 ? `เกรดประเมินเบื้องต้น: ${summary.grade}` : "ยังไม่มีคะแนนที่บันทึก";
    document.getElementById("kpiProgressFill").style.width = `${Math.min(100, summary.total)}%`;
    document.getElementById("kpiMissingCount").textContent = `${summary.missingCount} งาน`;
    document.getElementById("kpiSubmittedPending").textContent = `ส่งออนไลน์รอตรวจ ${summary.pendingReviewCount} งาน`;

    // Missing box
    const missingItems = summary.slotDetails.filter(
      (d) => d.effectiveStatus === "missing" || d.effectiveStatus === "unsubmitted"
    );
    const missingBox = document.getElementById("missingBox");
    const missingTitle = document.getElementById("missingBoxTitle");
    const missingBadge = document.getElementById("missingBoxBadge");
    const missingDesc = document.getElementById("missingBoxDesc");
    const missingList = document.getElementById("missingList");

    if (missingItems.length === 0) {
      missingBox.classList.add("all-clear");
      missingTitle.textContent = "✅ เยี่ยมมาก! ไม่มีงานค้างในวิชานี้";
      missingBadge.className = "badge badge-success";
      missingBadge.textContent = "ครบ 8 รายการ";
      missingDesc.textContent = "คุณส่งงานหรือมีผลการประเมินครบทุกช่องแล้ว";
      missingList.innerHTML = "";
    } else {
      missingBox.classList.remove("all-clear");
      missingTitle.textContent = "⚠️ งานที่ขาดส่ง / ยังไม่มีคะแนน";
      missingBadge.className = "badge badge-danger";
      missingBadge.textContent = `${missingItems.length} รายการ`;
      missingDesc.textContent =
        "ตรวจสอบรายการด้านล่าง และกดปุ่ม \"ดูบทเรียน & ส่งงาน\" เพื่อเข้าดูคำชี้แจงและส่งงานออนไลน์ได้เลย";
      missingList.innerHTML = missingItems
        .map((item) => {
          const ch = chapters[item.index];
          const isExplicitMissing = item.effectiveStatus === "missing";
          return `
            <div class="missing-item">
              <div>
                <div style="display:flex; justify-content:space-between; align-items:center; gap:6px; margin-bottom:4px;">
                  <span class="badge ${isExplicitMissing ? "badge-danger" : "badge-warning"}">
                    ${isExplicitMissing ? "❌ ขาดส่ง (ครูแจ้งขาด)" : "⏳ ยังไม่ส่ง / รอคะแนน"}
                  </span>
                  <span style="font-size:12px; font-weight:700; color:var(--text-muted);">เต็ม ${item.max}</span>
                </div>
                <div style="font-weight:700; font-size:14px;">${escapeHtml(ch.title)}</div>
                <div style="font-size:12.5px; color:var(--text-muted);">${escapeHtml(ch.taskTitle)}</div>
              </div>
              <button class="btn btn-primary btn-sm" type="button" data-open-chapter="${item.index}">
                📂 ดูบทเรียน &amp; ส่งงานเลย
              </button>
            </div>
          `;
        })
        .join("");
    }

    // Score Breakdown Table
    const tbody = document.getElementById("studentScoreTbody");
    tbody.innerHTML = summary.slotDetails
      .map((item) => {
        const ch = chapters[item.index];
        const statusBadge = renderStatusBadge(item.effectiveStatus);
        const scoreTxt = item.score !== null ? `<strong>${item.score}</strong> / ${item.max}` : `- / ${item.max}`;
        return `
          <tr>
            <td><strong>ช่อง ${item.index + 1}</strong><br><small style="color:var(--text-muted);">${escapeHtml(ch.shortLabel)}</small></td>
            <td>
              <div style="font-weight:600;">${escapeHtml(ch.title)}</div>
              <div style="font-size:12px; color:var(--text-muted);">${escapeHtml(ch.taskTitle)}</div>
            </td>
            <td class="text-center">${item.max}</td>
            <td class="text-center">${scoreTxt}</td>
            <td class="text-center">${statusBadge}</td>
            <td style="font-size:12.5px; color:var(--text-muted);">${escapeHtml(item.comment || "-")}</td>
            <td class="text-center">
              <button class="btn btn-secondary btn-sm" type="button" data-open-chapter="${item.index}">
                👁 ดู / ส่งงาน
              </button>
            </td>
          </tr>
        `;
      })
      .join("");

    // Total footer row
    tbody.innerHTML += `
      <tr style="background:#f8fafc; font-weight:700;">
        <td colspan="2">รวมทั้งหมด (คะแนนเก็บ ${summary.coursework}/60 + สอบ/ชิ้นงานหลัก ${summary.exam}/40)</td>
        <td class="text-center">100</td>
        <td class="text-center" style="font-size:16px; color:var(--primary);">${summary.total} / 100</td>
        <td class="text-center"><span class="badge badge-info">เกรด ${summary.grade}</span></td>
        <td colspan="2" style="font-size:12.5px; color:var(--text-muted);">โครงสร้าง 10-10-10-20-10-10-10-20</td>
      </tr>
    `;

    // Chapters Grid
    const grid = document.getElementById("studentChaptersGrid");
    grid.innerHTML = summary.slotDetails
      .map((item) => {
        const ch = chapters[item.index];
        const isExam = ch.category === "exam";
        const badge = renderStatusBadge(item.effectiveStatus);
        const cardStateCls =
          item.effectiveStatus === "graded"
            ? "is-graded"
            : item.effectiveStatus === "submitted"
            ? "is-submitted"
            : item.effectiveStatus === "missing"
            ? "is-missing"
            : "";
        const ctaText =
          item.effectiveStatus === "graded"
            ? "👁 ดูคะแนน"
            : item.effectiveStatus === "submitted"
            ? "✏️ ดู / แก้ไขงาน"
            : "🚀 ส่งงานเลย!";
        return `
          <div class="chapter-card ${cardStateCls}" data-open-chapter="${item.index}">
            <div>
              <div class="chapter-top">
                <span class="chapter-slot-tag ${isExam ? "exam" : ""}">
                  ช่องที่ ${item.index + 1} • ${item.max} คะแนน
                </span>
                ${badge}
              </div>
              <div class="chapter-title">${escapeHtml(ch.title)}</div>
              <div class="chapter-task">${escapeHtml(ch.taskTitle)}</div>
            </div>
            <div class="chapter-footer">
              <span style="color:var(--text-muted);">📅 ${escapeHtml(ch.dueDate)}</span>
              <span class="chapter-cta-pill">${ctaText}</span>
            </div>
          </div>
        `;
      })
      .join("");

    // Bind open chapter actions
    dash.querySelectorAll("[data-open-chapter]").forEach((el) => {
      el.addEventListener("click", () => {
        const idx = Number(el.getAttribute("data-open-chapter"));
        openChapterModal(stu.id, subj, idx);
      });
    });
  }

  function renderStatusBadge(effectiveStatus) {
    switch (effectiveStatus) {
      case "graded":
        return `<span class="badge badge-success">✅ ตรวจแล้ว / มีคะแนน</span>`;
      case "submitted":
        return `<span class="badge badge-info">📨 ส่งแล้ว (รอครูตรวจ)</span>`;
      case "missing":
        return `<span class="badge badge-danger">❌ ขาดส่ง</span>`;
      default:
        return `<span class="badge badge-warning">⏳ ยังไม่ส่งงาน</span>`;
    }
  }

  // ==================== CHAPTER DETAIL & ONLINE SUBMISSION MODAL ====================
  function openChapterModal(studentId, subject, slotIndex) {
    const stu = studentById.get(studentId);
    if (!stu) return;
    uiState.modalContext = { studentId, subject, slotIndex };
    uiState.pendingUploadFile = null;

    const chapters = getChapters(stu.grade, subject);
    const ch = chapters[slotIndex];
    const summary = computeSummary(studentId, subject);
    const item = summary.slotDetails[slotIndex];
    const subjInfo = getSubjectById(subject);

    document.getElementById("modalSlotTag").textContent = `ช่องที่ ${slotIndex + 1} • คะแนนเต็ม ${ch.max} คะแนน`;
    document.getElementById("modalSlotTag").className = `chapter-slot-tag ${ch.category === "exam" ? "exam" : ""}`;
    document.getElementById("modalChapterTitle").textContent = ch.title;
    document.getElementById("modalSubjectGrade").textContent = `${subjInfo.code} ${subjInfo.name} (${subjInfo.level} • ${subjInfo.type}) • ชั้น ${stu.room} (${stu.prefix}${stu.firstName} ${stu.lastName})`;
    document.getElementById("modalTaskTitle").textContent = ch.taskTitle;
    document.getElementById("modalDescription").textContent = ch.description;
    document.getElementById("modalDueDate").textContent = `📅 กำหนดส่ง: ${ch.dueDate}`;
    document.getElementById("modalSubType").textContent = `📎 รูปแบบที่รับ: ${ch.submissionType}`;
    document.getElementById("modalSummary").textContent = ch.summary;

    const extWrap = document.getElementById("modalExternalLinkWrap");
    const extLink = document.getElementById("modalExternalLink");
    const safeExtUrl = sanitizeHttpUrl(ch.externalLink);
    if (safeExtUrl) {
      extWrap.classList.remove("hidden");
      extLink.href = safeExtUrl;
    } else {
      extWrap.classList.add("hidden");
      extLink.href = "#";
    }

    document.getElementById("modalCurrentScore").textContent =
      item.score !== null ? `${item.score} / ${item.max} คะแนน` : `ยังไม่มีคะแนน (เต็ม ${item.max})`;
    document.getElementById("modalCurrentStatus").outerHTML = renderStatusBadge(item.effectiveStatus).replace(
      "<span ",
      '<span id="modalCurrentStatus" '
    );
    document.getElementById("modalTeacherComment").textContent = item.comment
      ? `💬 ความเห็นครู: ${item.comment}`
      : "";

    // Existing online submission
    const subBlock = document.getElementById("modalExistingSubBlock");
    const subDetails = document.getElementById("modalExistingSubDetails");
    const sub = item.submission;
    if (sub) {
      subBlock.classList.remove("hidden");
      let html = `<div>ส่งเมื่อ: <strong>${escapeHtml(formatDateTime(sub.submittedAt))}</strong></div>`;
      const safeSubUrl = sanitizeHttpUrl(sub.link);
      if (safeSubUrl) {
        html += `<div>ลิงก์งาน: <a href="${escapeHtml(safeSubUrl)}" target="_blank" rel="noopener noreferrer">${escapeHtml(safeSubUrl)}</a></div>`;
      } else if (sub.link) {
        html += `<div>ลิงก์งาน: <span>${escapeHtml(sub.link)}</span></div>`;
      }
      if (sub.fileName) {
        html += `<div>ไฟล์แนบ: <strong>${escapeHtml(sub.fileName)}</strong></div>`;
        const safeImgUrl = sanitizeUploadDataUrl(sub.fileDataUrl);
        if (safeImgUrl && sub.fileType && sub.fileType.startsWith("image/")) {
          html += `<img src="${escapeHtml(safeImgUrl)}" alt="หลักฐานงาน" style="max-width:100%; max-height:220px; border-radius:8px; margin-top:8px; border:1px solid var(--border);" />`;
        } else if (sub.hasRemoteFile && !sub.fileDataUrl) {
          html += `<div data-modal-lazy-file="1" style="margin-top:6px;"><span style="font-size:12px; color:var(--text-muted);">⏳ กำลังโหลดไฟล์แนบจาก Supabase...</span></div>`;
          loadSubmissionFileData(sub.key).then((loadedUrl) => {
            const wrap = subDetails.querySelector('[data-modal-lazy-file="1"]');
            if (!wrap) return;
            const cleanUrl = sanitizeUploadDataUrl(loadedUrl);
            if (cleanUrl && sub.fileType && sub.fileType.startsWith("image/")) {
              wrap.innerHTML = `<img src="${escapeHtml(cleanUrl)}" alt="หลักฐานงาน" style="max-width:100%; max-height:220px; border-radius:8px; border:1px solid var(--border);" />`;
            } else if (cleanUrl) {
              wrap.innerHTML = `<a href="${escapeHtml(cleanUrl)}" download="${escapeHtml(sub.fileName)}" class="btn btn-secondary btn-sm">⬇ ดาวน์โหลดไฟล์แนบ</a>`;
            } else {
              wrap.innerHTML = "";
            }
          });
        }
      }
      if (sub.note) {
        html += `<div>ข้อความถึงครู: ${escapeHtml(sub.note)}</div>`;
      }
      subDetails.innerHTML = html;
      document.getElementById("subLinkInput").value = sub.link || "";
      document.getElementById("subNoteInput").value = sub.note || "";
    } else {
      subBlock.classList.add("hidden");
      document.getElementById("subLinkInput").value = "";
      document.getElementById("subNoteInput").value = "";
    }

    document.getElementById("subFileInput").value = "";
    document.getElementById("subFilePreview").textContent = "";

    const subOpen = isSubmissionOpen();
    document.getElementById("modalSubClosedNotice").classList.toggle("hidden", subOpen);
    document.getElementById("subLinkInput").disabled = !subOpen;
    document.getElementById("subFileInput").disabled = !subOpen;
    document.getElementById("subNoteInput").disabled = !subOpen;
    document.getElementById("btnSubmitChapter").disabled = !subOpen;

    document.getElementById("chapterModal").classList.remove("hidden");
  }

  function closeChapterModal() {
    document.getElementById("chapterModal").classList.add("hidden");
    uiState.modalContext = null;
    uiState.pendingUploadFile = null;
  }

  // ==================== TEACHER PORTAL ====================
  function renderTeacherView() {
    const lockCard = document.getElementById("teacherLockCard");
    const ws = document.getElementById("teacherWorkspace");
    if (!uiState.teacherUnlocked) {
      lockCard.classList.remove("hidden");
      ws.classList.add("hidden");
      return;
    }
    lockCard.classList.add("hidden");
    ws.classList.remove("hidden");

    document.querySelectorAll(".teacher-tab").forEach((btn) => {
      btn.classList.toggle("active", btn.getAttribute("data-ttab") === uiState.teacherTab);
    });

    document.getElementById("ttabGradebook").classList.toggle("hidden", uiState.teacherTab !== "gradebook");
    document.getElementById("ttabSubmissions").classList.toggle("hidden", uiState.teacherTab !== "submissions");
    document.getElementById("ttabCurriculum").classList.toggle("hidden", uiState.teacherTab !== "curriculum");
    document.getElementById("ttabStudents").classList.toggle("hidden", uiState.teacherTab !== "students");
    document.getElementById("ttabSync").classList.toggle("hidden", uiState.teacherTab !== "sync");

    updatePendingBadge();

    if (uiState.teacherTab === "gradebook") renderGradebook();
    else if (uiState.teacherTab === "submissions") renderSubmissionsInbox();
    else if (uiState.teacherTab === "curriculum") renderCurriculumEditor();
    else if (uiState.teacherTab === "students") renderStudentRosterManager();
    else if (uiState.teacherTab === "sync") renderSyncTab();
  }

  function populateGradeAndRoomSelectors() {
    const gbGrade = document.getElementById("gbGrade");
    const curGrade = document.getElementById("curGrade");
    const subGrade = document.getElementById("subFilterGrade");
    const addStuGrade = document.getElementById("addStuGrade");
    const stuListGrade = document.getElementById("stuListGrade");

    const lowerOpts = ["ม.1", "ม.2", "ม.3"].map((g) => `<option value="${g}">${g} (ม.ต้น)</option>`).join("");
    const upperOpts = ["ม.4", "ม.5", "ม.6"].map((g) => `<option value="${g}">${g} (ม.ปลาย)</option>`).join("");
    const groupedGradeHtml = `<optgroup label="มัธยมศึกษาตอนต้น">${lowerOpts}</optgroup><optgroup label="มัธยมศึกษาตอนปลาย">${upperOpts}</optgroup>`;

    gbGrade.innerHTML = groupedGradeHtml;
    curGrade.innerHTML = groupedGradeHtml;
    subGrade.innerHTML = `<option value="all">ทุกชั้น (ม.1–ม.6)</option>` + groupedGradeHtml;
    if (addStuGrade) addStuGrade.innerHTML = groupedGradeHtml;
    if (stuListGrade) stuListGrade.innerHTML = groupedGradeHtml;

    document.getElementById("subFilterSubject").innerHTML = buildAllSubjectsSelectHtml();

    gbGrade.value = uiState.gbGrade;
    curGrade.value = uiState.curGrade;
    if (addStuGrade) addStuGrade.value = uiState.stuListGrade;
    if (stuListGrade) stuListGrade.value = uiState.stuListGrade;
    updateRoomOptions();
    updateGradebookSubjectOptions();
    updateCurriculumSubjectOptions();
    updateAddStudentRoomOptions();
    updateStuListRoomOptions();
  }

  function updateGradebookSubjectOptions() {
    const gbSubject = document.getElementById("gbSubject");
    gbSubject.innerHTML = buildSubjectSelectHtmlForGrade(uiState.gbGrade);
    const valid = getSubjectsForGrade(uiState.gbGrade);
    if (!valid.some((s) => s.id === uiState.gbSubject)) {
      uiState.gbSubject = valid[0]?.id || SUBJECT_CATALOG[0]?.id;
    }
    gbSubject.value = uiState.gbSubject;
  }

  function updateCurriculumSubjectOptions() {
    const curSubject = document.getElementById("curSubject");
    curSubject.innerHTML = buildSubjectSelectHtmlForGrade(uiState.curGrade);
    const valid = getSubjectsForGrade(uiState.curGrade);
    if (!valid.some((s) => s.id === uiState.curSubject)) {
      uiState.curSubject = valid[0]?.id || SUBJECT_CATALOG[0]?.id;
    }
    curSubject.value = uiState.curSubject;
  }

  function updateRoomOptions() {
    const gbRoom = document.getElementById("gbRoom");
    const rooms = ROOMS.filter((r) => r.grade === uiState.gbGrade);
    gbRoom.innerHTML = rooms
      .map((r) => `<option value="${escapeHtml(r.room)}">${escapeHtml(r.room)} (${r.count} คน)</option>`)
      .join("");
    if (!rooms.some((r) => r.room === uiState.gbRoom)) {
      uiState.gbRoom = rooms[0]?.room || "";
    }
    gbRoom.value = uiState.gbRoom;
  }

  function renderGradebook() {
    const subj = uiState.gbSubject;
    const subjInfo = getSubjectById(subj);
    const room = uiState.gbRoom;
    const search = uiState.gbSearch.trim().toLowerCase();
    const roomInfo = roomByName.get(room);

    document.getElementById("gbRoomMeta").innerHTML = `
      <div><strong>${escapeHtml(roomInfo?.classLabel || room)}</strong> • ครูประจำชั้น: ${escapeHtml(roomInfo?.teachers || "-")}</div>
      <div>รายวิชา: <strong>${escapeHtml(subjInfo.code)} ${escapeHtml(subjInfo.name)}</strong> (${escapeHtml(subjInfo.level)} • ${escapeHtml(subjInfo.type)} • ${escapeHtml(subjInfo.term)}) • นักเรียน ${roomInfo?.count || 0} คน</div>
    `;

    let list = STUDENTS.filter((s) => s.room === room);
    if (search) {
      list = list.filter(
        (s) =>
          s.id.toLowerCase().includes(search) ||
          `${s.prefix}${s.firstName} ${s.lastName}`.toLowerCase().includes(search)
      );
    }

    const tbody = document.getElementById("gbTbody");
    if (list.length === 0) {
      tbody.innerHTML = `<tr><td colspan="15" class="text-center" style="padding:20px; color:var(--text-muted);">ไม่พบรายชื่อนักเรียนที่ตรงกับเงื่อนไข</td></tr>`;
      return;
    }
    tbody.innerHTML = list
      .map((stu) => {
        const summary = computeSummary(stu.id, subj);
        const cells = summary.slotDetails
          .map((item) => {
            const valStr = item.score !== null ? item.score : "";
            const isMissing = item.effectiveStatus === "missing";
            const isSub = item.effectiveStatus === "submitted";
            const miniText = isMissing ? "ขาดส่ง" : isSub ? "รอตรวจ" : "ปกติ";
            const miniCls = isMissing ? "missing" : isSub ? "submitted" : "";
            return `
              <td class="text-center">
                <div class="score-cell-wrap">
                  <input
                    type="number"
                    step="0.5"
                    min="0"
                    max="${item.max}"
                    class="score-input ${isMissing ? "is-missing" : ""}"
                    value="${valStr}"
                    placeholder="-"
                    data-gb-score="${stu.id}|${item.index}"
                  />
                  <button
                    type="button"
                    class="mini-status-btn ${miniCls}"
                    title="คลิกเพื่อสลับสถานะ ขาดส่ง / ปกติ"
                    data-gb-toggle="${stu.id}|${item.index}"
                  >${miniText}</button>
                </div>
              </td>
            `;
          })
          .join("");

        return `
          <tr data-row-sid="${escapeHtml(stu.id)}">
            <td class="text-center">${stu.no}</td>
            <td><code>${escapeHtml(stu.id)}</code></td>
            <td>
              <button type="button" class="chip-btn" style="border:none; padding:2px 6px; font-weight:600; text-align:left;" data-preview-stu="${escapeHtml(stu.id)}" title="เปิดดูมุมมองนักเรียน">
                ${escapeHtml(stu.prefix)}${escapeHtml(stu.firstName)} ${escapeHtml(stu.lastName)}
              </button>
            </td>
            ${cells}
            <td class="text-center" data-col="coursework"><strong>${summary.coursework}</strong></td>
            <td class="text-center" data-col="total"><strong style="color:var(--primary);">${summary.total}</strong></td>
            <td class="text-center" data-col="grade"><span class="badge badge-info">${summary.grade}</span></td>
            <td class="text-center" data-col="missing">
              ${
                summary.missingCount > 0
                  ? `<span class="badge badge-danger">${summary.missingCount}</span>`
                  : `<span class="badge badge-success">ครบ</span>`
              }
            </td>
          </tr>
        `;
      })
      .join("");

    function refreshRowInPlace(sid) {
      const tr = tbody.querySelector(`tr[data-row-sid="${CSS.escape(sid)}"]`);
      if (!tr) return;
      const summary = computeSummary(sid, subj);
      summary.slotDetails.forEach((item) => {
        const inp = tr.querySelector(`[data-gb-score="${CSS.escape(sid)}|${item.index}"]`);
        const btn = tr.querySelector(`[data-gb-toggle="${CSS.escape(sid)}|${item.index}"]`);
        const isMissing = item.effectiveStatus === "missing";
        const isSub = item.effectiveStatus === "submitted";
        if (inp) inp.classList.toggle("is-missing", isMissing);
        if (btn) {
          btn.textContent = isMissing ? "ขาดส่ง" : isSub ? "รอตรวจ" : "ปกติ";
          btn.className = `mini-status-btn ${isMissing ? "missing" : isSub ? "submitted" : ""}`;
        }
      });
      tr.querySelector('[data-col="coursework"]').innerHTML = `<strong>${summary.coursework}</strong>`;
      tr.querySelector('[data-col="total"]').innerHTML = `<strong style="color:var(--primary);">${summary.total}</strong>`;
      tr.querySelector('[data-col="grade"]').innerHTML = `<span class="badge badge-info">${summary.grade}</span>`;
      tr.querySelector('[data-col="missing"]').innerHTML =
        summary.missingCount > 0
          ? `<span class="badge badge-danger">${summary.missingCount}</span>`
          : `<span class="badge badge-success">ครบ</span>`;
    }

    // Bind inline score updates (in-place so Tab keyboard navigation keeps focus)
    tbody.querySelectorAll("[data-gb-score]").forEach((inp) => {
      inp.addEventListener("change", () => {
        const [sid, idxStr] = inp.getAttribute("data-gb-score").split("|");
        const idx = Number(idxStr);
        const max = window.SCORE_SLOTS_TEMPLATE[idx].max;
        const raw = inp.value.trim();
        const rec = ensureStudentRecord(sid, subj);
        const subKey = getSubmissionKey(sid, subj, idx);
        const existingSub = store.submissions[subKey];

        if (raw === "") {
          rec.values[idx] = null;
          if (rec.statuses[idx] === "graded") {
            rec.statuses[idx] = existingSub ? "submitted" : null;
          }
          if (existingSub && existingSub.status === "graded") {
            existingSub.status = "pending";
            existingSub.scoreGiven = null;
            markSubmissionDirty(subKey);
          }
        } else {
          let num = parseFloat(raw);
          if (Number.isNaN(num)) num = 0;
          num = Math.max(0, Math.min(max, num));
          inp.value = num;
          rec.values[idx] = num;
          rec.statuses[idx] = "graded";
          if (existingSub) {
            existingSub.status = "graded";
            existingSub.scoreGiven = num;
            markSubmissionDirty(subKey);
          }
        }
        markScoreDirty(sid, subj);
        saveStore();
        refreshRowInPlace(sid);
        updatePendingBadge();
      });
    });

    tbody.querySelectorAll("[data-gb-toggle]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const [sid, idxStr] = btn.getAttribute("data-gb-toggle").split("|");
        const idx = Number(idxStr);
        const rec = ensureStudentRecord(sid, subj);
        if (rec.statuses[idx] === "missing") {
          rec.statuses[idx] = null;
        } else {
          rec.statuses[idx] = "missing";
          if (rec.values[idx] === null) rec.values[idx] = null;
        }
        markScoreDirty(sid, subj);
        saveStore();
        refreshRowInPlace(sid);
      });
    });

    tbody.querySelectorAll("[data-preview-stu]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const sid = btn.getAttribute("data-preview-stu");
        uiState.currentStudentId = sid;
        uiState.currentSubject = subj;
        setMode("student");
      });
    });
  }

  function updatePendingBadge() {
    const pending = Object.values(store.submissions).filter((s) => s.status === "pending").length;
    const badge = document.getElementById("pendingSubCountBadge");
    if (badge) badge.textContent = pending;
  }

  function renderSubmissionsInbox() {
    const fSubj = document.getElementById("subFilterSubject").value;
    const fGrade = document.getElementById("subFilterGrade").value;
    const fStatus = document.getElementById("subFilterStatus").value;

    let items = Object.values(store.submissions).sort(
      (a, b) => new Date(b.submittedAt) - new Date(a.submittedAt)
    );

    items = items.filter((sub) => {
      const stu = studentById.get(sub.studentId);
      if (!stu) return false;
      if (fSubj !== "all" && sub.subject !== fSubj) return false;
      if (fGrade !== "all" && stu.grade !== fGrade) return false;
      if (fStatus !== "all" && sub.status !== fStatus) return false;
      return true;
    });

    const container = document.getElementById("submissionsList");
    if (items.length === 0) {
      container.innerHTML = `<div class="info-block" style="text-align:center; color:var(--text-muted);">ยังไม่มีรายการส่งงานออนไลน์ที่ตรงกับตัวกรอง</div>`;
      return;
    }

    container.innerHTML = items
      .map((sub) => {
        const stu = studentById.get(sub.studentId);
        const chapters = getChapters(stu.grade, sub.subject);
        const ch = chapters[sub.slotIndex] || { title: `ช่องที่ ${sub.slotIndex + 1}`, max: 10 };
        const rec = getStudentRecordReadOnly(sub.studentId, sub.subject);
        const curScore = rec.values[sub.slotIndex];
        const safeSubLink = sanitizeHttpUrl(sub.link);
        const safeFileUrl = sanitizeUploadDataUrl(sub.fileDataUrl);
        return `
          <div class="info-block" style="background:#fff; display:flex; flex-direction:column; gap:10px;">
            <div style="display:flex; justify-content:space-between; flex-wrap:wrap; gap:8px;">
              <div>
                <strong>${escapeHtml(stu.prefix)}${escapeHtml(stu.firstName)} ${escapeHtml(stu.lastName)}</strong>
                <span class="badge badge-neutral">${escapeHtml(stu.room)} • รหัส ${escapeHtml(stu.id)}</span>
                <span class="badge badge-info">${escapeHtml(getSubjectById(sub.subject).code)} ${escapeHtml(getSubjectById(sub.subject).name)}</span>
              </div>
              <span class="badge ${sub.status === "graded" ? "badge-success" : "badge-warning"}">
                ${sub.status === "graded" ? `✅ ตรวจแล้ว (${curScore ?? 0}/${ch.max})` : "⏳ รอตรวจ"}
              </span>
            </div>
            <div style="font-size:13px;">
              <div><strong>งานที่ส่ง:</strong> ช่อง ${sub.slotIndex + 1} — ${escapeHtml(ch.title)} (เต็ม ${ch.max})</div>
              <div style="color:var(--text-muted);">ส่งเมื่อ: ${escapeHtml(formatDateTime(sub.submittedAt))}</div>
              ${
                safeSubLink
                  ? `<div>🔗 ลิงก์งาน: <a href="${escapeHtml(safeSubLink)}" target="_blank" rel="noopener noreferrer">${escapeHtml(safeSubLink)}</a></div>`
                  : sub.link
                  ? `<div>🔗 ลิงก์งาน: <span>${escapeHtml(sub.link)}</span></div>`
                  : ""
              }
              ${
                sub.fileName
                  ? `<div>📎 ไฟล์แนบ: <strong>${escapeHtml(sub.fileName)}</strong> ${
                      safeFileUrl
                        ? `<a href="${escapeHtml(safeFileUrl)}" download="${escapeHtml(sub.fileName)}" class="btn btn-secondary btn-sm" style="margin-left:6px;">⬇ ดาวน์โหลดไฟล์</a>`
                        : `<button type="button" class="btn btn-secondary btn-sm" style="margin-left:6px;" data-load-sub-file="${escapeHtml(sub.key)}">👁 ดู / โหลดไฟล์แนบ</button>`
                    }</div>
                    <div id="inboxFilePreview_${escapeHtml(sub.key)}"></div>`
                  : ""
              }
              ${
                safeFileUrl && sub.fileType?.startsWith("image/")
                  ? `<img src="${escapeHtml(safeFileUrl)}" alt="งานนักเรียน" style="max-width:260px; max-height:180px; border-radius:8px; margin-top:6px; border:1px solid var(--border);" />`
                  : ""
              }
              ${sub.note ? `<div>💬 ข้อความนักเรียน: ${escapeHtml(sub.note)}</div>` : ""}
            </div>
            <div style="display:flex; flex-wrap:wrap; gap:8px; align-items:center; padding-top:8px; border-top:1px solid var(--border);">
              <label style="font-size:12.5px; font-weight:600;">ให้คะแนน (เต็ม ${ch.max}):</label>
              <input type="number" step="0.5" min="0" max="${ch.max}" class="score-input" id="inboxScore_${escapeHtml(sub.key)}" value="${curScore !== null ? curScore : ""}" />
              <input type="text" class="input" id="inboxNote_${escapeHtml(sub.key)}" placeholder="หมายเหตุ/คำแนะนำถึงนักเรียน..." value="${escapeHtml(rec.comments[sub.slotIndex] || "")}" style="flex:1; min-width:180px;" />
              <button class="btn btn-success btn-sm" type="button" data-grade-sub="${escapeHtml(sub.key)}">💾 บันทึกคะแนน</button>
            </div>
          </div>
        `;
      })
      .join("");

    container.querySelectorAll("[data-load-sub-file]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const key = btn.getAttribute("data-load-sub-file");
        const sub = store.submissions[key];
        const previewBox = document.getElementById(`inboxFilePreview_${key}`);
        if (!sub || !previewBox) return;
        btn.disabled = true;
        btn.textContent = "⏳ กำลังโหลด...";
        const dataUrl = await loadSubmissionFileData(key);
        const cleanUrl = sanitizeUploadDataUrl(dataUrl);
        if (cleanUrl && sub.fileType?.startsWith("image/")) {
          previewBox.innerHTML = `<img src="${escapeHtml(cleanUrl)}" alt="งานนักเรียน" style="max-width:300px; max-height:220px; border-radius:8px; margin-top:6px; border:1px solid var(--border);" /><div style="margin-top:4px;"><a href="${escapeHtml(cleanUrl)}" download="${escapeHtml(sub.fileName)}" class="btn btn-secondary btn-sm">⬇ ดาวน์โหลดไฟล์</a></div>`;
          btn.remove();
        } else if (cleanUrl) {
          previewBox.innerHTML = `<a href="${escapeHtml(cleanUrl)}" download="${escapeHtml(sub.fileName)}" class="btn btn-secondary btn-sm" style="margin-top:6px;">⬇ ดาวน์โหลดไฟล์ (${escapeHtml(sub.fileName)})</a>`;
          btn.remove();
        } else {
          btn.disabled = false;
          btn.textContent = "👁 ดู / โหลดไฟล์แนบ";
          showToast("⚠️ ไม่พบข้อมูลไฟล์แนบในเซิร์ฟเวอร์");
        }
      });
    });

    container.querySelectorAll("[data-grade-sub]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const key = btn.getAttribute("data-grade-sub");
        const sub = store.submissions[key];
        if (!sub) return;
        const max = window.SCORE_SLOTS_TEMPLATE[sub.slotIndex].max;
        const scoreEl = document.getElementById(`inboxScore_${key}`);
        const noteEl = document.getElementById(`inboxNote_${key}`);
        let num = parseFloat(scoreEl.value);
        if (Number.isNaN(num)) {
          showToast("⚠️ กรุณากรอกคะแนนก่อนบันทึก");
          return;
        }
        num = Math.max(0, Math.min(max, num));

        const rec = ensureStudentRecord(sub.studentId, sub.subject);
        rec.values[sub.slotIndex] = num;
        rec.statuses[sub.slotIndex] = "graded";
        rec.comments[sub.slotIndex] = noteEl.value.trim();

        sub.status = "graded";
        sub.scoreGiven = num;
        sub.teacherNote = noteEl.value.trim();

        markScoreDirty(sub.studentId, sub.subject);
        markSubmissionDirty(key);
        saveStore(true);

        if (isSupabaseConfigured()) {
          btn.disabled = true;
          btn.textContent = "⏳ กำลังบันทึก...";
          const ok = await pushToCloud(true);
          if (ok) {
            showToast("✅ บันทึกคะแนนและซิงก์ขึ้น Supabase เรียบร้อยแล้ว");
          } else {
            showToast("⚠️ บันทึกในเครื่องแล้ว แต่ซิงก์ Supabase ไม่สำเร็จ กรุณากดบันทึกอีกครั้ง");
          }
        } else {
          showToast("✅ บันทึกคะแนนเรียบร้อยแล้ว");
        }
        renderSubmissionsInbox();
      });
    });
  }

  function renderCurriculumEditor() {
    const grade = uiState.curGrade;
    const subj = uiState.curSubject;
    const chapters = getChapters(grade, subj);
    const listEl = document.getElementById("curriculumEditorList");

    listEl.innerHTML = chapters
      .map((ch, idx) => {
        return `
          <div class="info-block" style="background:#fff;">
            <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:10px;">
              <span class="chapter-slot-tag ${ch.category === "exam" ? "exam" : ""}">
                ช่องที่ ${idx + 1} (${ch.shortLabel}) • คะแนนเต็ม ${ch.max}
              </span>
              <button class="btn btn-primary btn-sm" type="button" data-save-cur="${idx}">💾 บันทึกบทนี้</button>
            </div>
            <div class="grid-2">
              <div class="form-field">
                <label>ชื่อบทที่เรียน</label>
                <input type="text" class="input" id="curTitle_${idx}" value="${escapeHtml(ch.title)}" />
              </div>
              <div class="form-field">
                <label>ชื่องาน / ภาระงาน</label>
                <input type="text" class="input" id="curTask_${idx}" value="${escapeHtml(ch.taskTitle)}" />
              </div>
              <div class="form-field">
                <label>กำหนดส่ง</label>
                <input type="text" class="input" id="curDue_${idx}" value="${escapeHtml(ch.dueDate)}" />
              </div>
              <div class="form-field">
                <label>ลิงก์สื่อการสอน / ใบงาน / Google Form (ถ้ามี)</label>
                <input type="url" class="input" id="curExt_${idx}" value="${escapeHtml(ch.externalLink || "")}" placeholder="https://..." />
              </div>
            </div>
            <div class="form-field">
              <label>คำชี้แจงภาระงาน</label>
              <textarea class="textarea" rows="2" id="curDesc_${idx}">${escapeHtml(ch.description)}</textarea>
            </div>
            <div class="form-field" style="margin-bottom:0;">
              <label>สรุปเนื้อหาบทเรียน</label>
              <textarea class="textarea" rows="2" id="curSum_${idx}">${escapeHtml(ch.summary)}</textarea>
            </div>
          </div>
        `;
      })
      .join("");

    listEl.querySelectorAll("[data-save-cur]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const idx = Number(btn.getAttribute("data-save-cur"));
        if (!store.curriculumOverrides[grade]) store.curriculumOverrides[grade] = {};
        if (!store.curriculumOverrides[grade][subj]) store.curriculumOverrides[grade][subj] = [];
        store.curriculumOverrides[grade][subj][idx] = {
          title: document.getElementById(`curTitle_${idx}`).value.trim(),
          taskTitle: document.getElementById(`curTask_${idx}`).value.trim(),
          dueDate: document.getElementById(`curDue_${idx}`).value.trim(),
          externalLink: document.getElementById(`curExt_${idx}`).value.trim(),
          description: document.getElementById(`curDesc_${idx}`).value.trim(),
          summary: document.getElementById(`curSum_${idx}`).value.trim()
        };
        markCurriculumDirty(grade, subj);
        saveStore();
        showToast(`✅ บันทึกบทเรียนช่องที่ ${idx + 1} (${grade}) แล้ว`);
      });
    });
  }

  // ==================== STUDENT ROSTER MANAGEMENT (ม.ต้น / ม.ปลาย แยกห้อง) ====================
  function updateAddStudentRoomOptions() {
    const gradeEl = document.getElementById("addStuGrade");
    const roomEl = document.getElementById("addStuRoom");
    const noEl = document.getElementById("addStuNo");
    const prefixEl = document.getElementById("addStuPrefix");
    if (!gradeEl || !roomEl) return;

    const grade = gradeEl.value || "ม.1";
    const rooms = ROOMS.filter((r) => r.grade === grade);
    const prev = roomEl.value;
    roomEl.innerHTML = rooms
      .map((r) => `<option value="${escapeHtml(r.room)}">${escapeHtml(r.room)} (${r.count} คน)</option>`)
      .join("");
    if (rooms.some((r) => r.room === prev)) roomEl.value = prev;

    const selectedRoom = roomEl.value;
    const roomStudents = STUDENTS.filter((s) => s.room === selectedRoom);
    const maxNo = roomStudents.reduce((m, s) => Math.max(m, Number(s.no) || 0), 0);
    if (noEl) noEl.value = maxNo + 1;

    if (prefixEl) {
      const level = getLevelForGrade(grade);
      if (level === "ม.ต้น" && (prefixEl.value === "นาย" || prefixEl.value === "นางสาว")) {
        prefixEl.value = "เด็กชาย";
      } else if (level === "ม.ปลาย" && (prefixEl.value === "เด็กชาย" || prefixEl.value === "เด็กหญิง")) {
        prefixEl.value = "นาย";
      }
    }
  }

  function updateStuListRoomOptions() {
    const gradeEl = document.getElementById("stuListGrade");
    const roomEl = document.getElementById("stuListRoom");
    if (!gradeEl || !roomEl) return;
    const grade = gradeEl.value || uiState.stuListGrade;
    const rooms = ROOMS.filter((r) => r.grade === grade);
    roomEl.innerHTML = rooms
      .map((r) => `<option value="${escapeHtml(r.room)}">${escapeHtml(r.room)} (${r.count} คน)</option>`)
      .join("");
    if (!rooms.some((r) => r.room === uiState.stuListRoom)) {
      uiState.stuListRoom = rooms[0]?.room || "";
    }
    roomEl.value = uiState.stuListRoom;
  }

  function renderStudentRosterManager() {
    const room = uiState.stuListRoom;
    const search = (uiState.stuListSearch || "").trim().toLowerCase();
    const roomInfo = roomByName.get(room);

    let list = STUDENTS.filter((s) => s.room === room).sort((a, b) => (Number(a.no) || 0) - (Number(b.no) || 0));
    if (search) {
      list = STUDENTS.filter(
        (s) =>
          s.id.toLowerCase().includes(search) ||
          `${s.prefix}${s.firstName} ${s.lastName}`.toLowerCase().includes(search) ||
          s.room.toLowerCase().includes(search)
      ).sort((a, b) => (a.room === b.room ? (Number(a.no) || 0) - (Number(b.no) || 0) : a.room.localeCompare(b.room)));
    }

    const customInRoom = list.filter((s) => s.isCustom).length;
    document.getElementById("stuListMeta").innerHTML = search
      ? `<div>🔎 ผลการค้นหา "<strong>${escapeHtml(search)}</strong>" พบ <strong>${list.length}</strong> คน (จากทั้งหมด ${STUDENTS.length} คน)</div>`
      : `<div><strong>${escapeHtml(roomInfo?.classLabel || room)}</strong> • ครูประจำชั้น: ${escapeHtml(roomInfo?.teachers || "-")}</div>
         <div>จำนวนในห้อง: <strong>${list.length} คน</strong> (เพิ่มใหม่ ${customInRoom} คน)</div>`;

    const tbody = document.getElementById("stuListTbody");
    if (list.length === 0) {
      tbody.innerHTML = `<tr><td colspan="6" class="text-center" style="padding:20px; color:var(--text-muted);">ไม่พบรายชื่อนักเรียนในเงื่อนไขนี้</td></tr>`;
      return;
    }

    tbody.innerHTML = list
      .map(
        (stu) => `
        <tr>
          <td class="text-center"><strong>${stu.no}</strong></td>
          <td><code>${escapeHtml(stu.id)}</code></td>
          <td><strong>${escapeHtml(stu.prefix)}${escapeHtml(stu.firstName)} ${escapeHtml(stu.lastName)}</strong></td>
          <td class="text-center"><span class="badge badge-neutral">${escapeHtml(stu.room)}</span></td>
          <td class="text-center">
            ${
              stu.isCustom
                ? `<span class="badge badge-info">➕ เพิ่มใหม่</span>`
                : `<span class="badge badge-neutral">ฐานข้อมูลหลัก</span>`
            }
          </td>
          <td class="text-center">
            <div style="display:flex; justify-content:center; gap:6px;">
              <button type="button" class="btn btn-secondary btn-sm" data-roster-preview="${escapeHtml(stu.id)}">👁 ดูคะแนน</button>
              ${
                stu.isCustom
                  ? `<button type="button" class="btn btn-danger btn-sm" data-delete-custom-stu="${escapeHtml(stu.id)}">🗑 ลบ</button>`
                  : ""
              }
            </div>
          </td>
        </tr>
      `
      )
      .join("");

    tbody.querySelectorAll("[data-roster-preview]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const sid = btn.getAttribute("data-roster-preview");
        const stu = studentById.get(sid);
        if (!stu) return;
        uiState.currentStudentId = sid;
        const gradeSubjs = getSubjectsForGrade(stu.grade);
        if (gradeSubjs[0]) uiState.currentSubject = gradeSubjs[0].id;
        setMode("student");
      });
    });

    tbody.querySelectorAll("[data-delete-custom-stu]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const sid = btn.getAttribute("data-delete-custom-stu");
        store.customStudents = (store.customStudents || []).filter((cs) => cs.id !== sid);
        pendingSync.customStudents.delete(sid);
        rebuildStudentRoster();
        updateRoomOptions();
        updateAddStudentRoomOptions();
        updateStuListRoomOptions();
        saveStore(true);
        if (isSupabaseConfigured()) {
          sbRequest(`custom_students?id=eq.${encodeURIComponent(sid)}`, {
            method: "DELETE",
            prefer: "return=minimal"
          }).catch(() => {});
        }
        renderStudentRosterManager();
        showToast(`🗑 ลบรายชื่อนักเรียนรหัส ${sid} ออกแล้ว`);
      });
    });
  }

  function renderSyncTab() {
    const cfg = getSupabaseConfig();
    document.getElementById("inputSupabaseUrl").value = cfg.url || "";
    document.getElementById("inputSupabaseAnonKey").value = cfg.anonKey || "";
    document.getElementById("inputNewPin").value = "";
  }

  // ==================== CSV & JSON EXPORT ====================
  function downloadBlob(content, filename, mimeType) {
    const blob = new Blob([content], { type: mimeType });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  }

  function exportCsv(studentsList, subj, filename) {
    const headers = [
      "ห้อง",
      "เลขที่",
      "รหัสนักเรียน",
      "คำนำหน้า",
      "ชื่อ",
      "สกุล",
      "ช่อง1(10)",
      "ช่อง2(10)",
      "ช่อง3(10)",
      "กลางภาค(20)",
      "ช่อง5(10)",
      "ช่อง6(10)",
      "ช่อง7(10)",
      "ปลายภาค(20)",
      "คะแนนเก็บ(60)",
      "คะแนนสอบ(40)",
      "รวม(100)",
      "เกรด",
      "จำนวนงานขาด"
    ];
    const rows = [headers.join(",")];
    studentsList.forEach((stu) => {
      const sum = computeSummary(stu.id, subj);
      const vals = sum.slotDetails.map((d) => (d.score !== null ? d.score : d.effectiveStatus === "missing" ? "ขาด" : ""));
      const cols = [
        `"${stu.room}"`,
        stu.no,
        `"${stu.id}"`,
        `"${stu.prefix}"`,
        `"${stu.firstName}"`,
        `"${stu.lastName}"`,
        ...vals,
        sum.coursework,
        sum.exam,
        sum.total,
        sum.grade,
        sum.missingCount
      ];
      rows.push(cols.join(","));
    });
    downloadBlob("\uFEFF" + rows.join("\r\n"), filename, "text/csv;charset=utf-8;");
  }

  function loadDemoData() {
    const sampleStudents = [];
    GRADES_ORDER.forEach((g) => {
      const firstThree = STUDENTS.filter((s) => s.grade === g).slice(0, 3);
      sampleStudents.push(...firstThree);
    });

    sampleStudents.forEach((stu, sIdx) => {
      const gradeSubjs = getSubjectsForGrade(stu.grade);
      const targetSubjs = gradeSubjs.filter((s) => s.type === "พื้นฐาน").slice(0, 2);
      const elective = gradeSubjs.find((s) => s.type === "เพิ่มเติม");
      if (elective && stu.grade === "ม.4") targetSubjs.push(elective);

      targetSubjs.forEach((subjObj) => {
        const subj = subjObj.id;
        const rec = ensureStudentRecord(stu.id, subj);
        rec.values = [8.5, 9, null, 16, 8, null, 9, null];
        rec.statuses = ["graded", "graded", "missing", "graded", "graded", null, "graded", null];
        rec.comments = ["ดีมาก", "ส่งตรงเวลา", "ยังไม่ส่งใบงานที่ 3", "", "เรียบร้อยดี", "", "ตั้งใจเรียนดี", ""];

        if (sIdx % 2 === 0) {
          const key = getSubmissionKey(stu.id, subj, 5);
          store.submissions[key] = {
            key,
            studentId: stu.id,
            subject: subj,
            slotIndex: 5,
            link: "https://www.canva.com/",
            fileName: "",
            fileType: "",
            fileDataUrl: "",
            note: "ส่งงานบทที่ 5 เรียบร้อยครับ/ค่ะ",
            submittedAt: new Date().toISOString(),
            status: "pending",
            scoreGiven: null,
            teacherNote: ""
          };
          rec.statuses[5] = "submitted";
        }
      });
    });

    markFullSyncDirty();
    saveStore();
    showToast("✨ เติมคะแนนตัวอย่างสำหรับ ม.1–ม.6 ครบทุกรหัสวิชาเรียบร้อย");
    renderAll();
  }

  function renderCurriculumOverview() {
    const body = document.getElementById("curriculumOverviewBody");
    const lowerSubjects = SUBJECT_CATALOG.filter((s) => s.level === "ม.ต้น");
    const upperBasic = SUBJECT_CATALOG.filter((s) => s.level === "ม.ปลาย" && s.type === "พื้นฐาน");
    const upperElectives = SUBJECT_CATALOG.filter((s) => s.level === "ม.ปลาย" && s.type === "เพิ่มเติม");

    const buildRows = (list) =>
      list
        .map(
          (s) => `
          <tr>
            <td><strong>${escapeHtml(s.grade)}</strong></td>
            <td><code>${escapeHtml(s.code)}</code></td>
            <td><strong>${escapeHtml(s.icon)} ${escapeHtml(s.name)}</strong></td>
            <td><span class="badge ${s.type === "เพิ่มเติม" ? "badge-info" : "badge-neutral"}">${escapeHtml(s.type)}</span></td>
            <td>${escapeHtml(s.term)}</td>
            <td class="text-center">${escapeHtml(s.credits)} นก. (${s.hours} ชม.)</td>
          </tr>
        `
        )
        .join("");

    body.innerHTML = `
      <div class="curriculum-level-box">
        <h3><span class="level-badge-lower">ระดับ ม.ต้น</span> ระดับชั้นมัธยมศึกษาตอนต้น (ม.1 – ม.3) — รายวิชาพื้นฐาน</h3>
        <div class="table-wrap">
          <table>
            <thead>
              <tr>
                <th>ชั้น</th>
                <th>รหัสวิชา</th>
                <th>ชื่อรายวิชา</th>
                <th>ประเภท</th>
                <th>ภาคเรียน</th>
                <th class="text-center">หน่วยกิต (ชั่วโมง)</th>
              </tr>
            </thead>
            <tbody>${buildRows(lowerSubjects)}</tbody>
          </table>
        </div>
        <div style="font-size:12px; color:var(--text-muted); margin-top:8px;">หมายเหตุ: ระดับชั้น ม.1–ม.3 มีเฉพาะรายวิชาพื้นฐาน ไม่มีการเปิดรายวิชาเพิ่มเติม</div>
      </div>

      <div class="curriculum-level-box" style="margin-bottom:0;">
        <h3><span class="level-badge-upper">ระดับ ม.ปลาย</span> ระดับชั้นมัธยมศึกษาตอนปลาย (ม.4 – ม.6) — รายวิชาพื้นฐาน และ รายวิชาเพิ่มเติม</h3>
        <div style="font-weight:700; font-size:13px; margin:6px 0;">1) รายวิชาพื้นฐาน (ม.4–ม.6)</div>
        <div class="table-wrap" style="margin-bottom:12px;">
          <table>
            <thead>
              <tr>
                <th>ชั้น</th>
                <th>รหัสวิชา</th>
                <th>ชื่อรายวิชา</th>
                <th>ประเภท</th>
                <th>ภาคเรียน</th>
                <th class="text-center">หน่วยกิต (ชั่วโมง)</th>
              </tr>
            </thead>
            <tbody>${buildRows(upperBasic)}</tbody>
          </table>
        </div>
        <div style="font-weight:700; font-size:13px; margin:6px 0;">2) รายวิชาเพิ่มเติม (ม.4–ม.6)</div>
        <div class="table-wrap">
          <table>
            <thead>
              <tr>
                <th>ชั้น</th>
                <th>รหัสวิชา</th>
                <th>ชื่อรายวิชา</th>
                <th>ประเภท</th>
                <th>ภาคเรียน / แนะนำ</th>
                <th class="text-center">หน่วยกิต (ชั่วโมง)</th>
              </tr>
            </thead>
            <tbody>${buildRows(
              upperElectives.map((s) => ({
                ...s,
                term: s.recommendedGrade ? `${s.term} (แนะนำ ${s.recommendedGrade})` : s.term
              }))
            )}</tbody>
          </table>
        </div>
      </div>
    `;
  }

  function getSupabaseSqlCode() {
    return `-- คัดลอกไปวางใน Supabase -> SQL Editor แล้วกด Run
CREATE TABLE IF NOT EXISTS public.school_scores (
  student_id TEXT NOT NULL,
  subject_id TEXT NOT NULL,
  values_json JSONB NOT NULL DEFAULT '[null,null,null,null,null,null,null,null]'::jsonb,
  statuses_json JSONB NOT NULL DEFAULT '[null,null,null,null,null,null,null,null]'::jsonb,
  comments_json JSONB NOT NULL DEFAULT '["","","","","","","",""]'::jsonb,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (student_id, subject_id)
);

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

CREATE TABLE IF NOT EXISTS public.curriculum_overrides (
  grade TEXT NOT NULL,
  subject_id TEXT NOT NULL,
  slots_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (grade, subject_id)
);

CREATE TABLE IF NOT EXISTS public.student_pins (
  student_id TEXT PRIMARY KEY,
  pin_hash TEXT NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.teacher_config (
  id TEXT PRIMARY KEY DEFAULT 'default',
  pin_hash TEXT NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.custom_students (
  id TEXT PRIMARY KEY,
  no INTEGER NOT NULL,
  prefix TEXT NOT NULL DEFAULT '',
  first_name TEXT NOT NULL,
  last_name TEXT NOT NULL,
  room TEXT NOT NULL,
  grade TEXT NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

INSERT INTO public.teacher_config (id, pin_hash)
VALUES ('default', '${DEFAULT_PIN_HASH}')
ON CONFLICT (id) DO NOTHING;

ALTER TABLE public.school_scores ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.school_submissions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.curriculum_overrides ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.student_pins ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.teacher_config ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.custom_students ENABLE ROW LEVEL SECURITY;

GRANT USAGE ON SCHEMA public TO anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.school_scores TO anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.school_submissions TO anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.curriculum_overrides TO anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.student_pins TO anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.teacher_config TO anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.custom_students TO anon, authenticated;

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

DROP POLICY IF EXISTS "allow_anon_all_custom_students" ON public.custom_students;
CREATE POLICY "allow_anon_all_custom_students" ON public.custom_students FOR ALL TO anon USING (true) WITH CHECK (true);`;
  }

  // ==================== EVENT BINDINGS ====================
  function bindEvents() {
    document.getElementById("btnModeStudent").addEventListener("click", () => setMode("student"));
    document.getElementById("btnModeTeacher").addEventListener("click", () => setMode("teacher"));

    // Student Login
    document.getElementById("studentLoginForm").addEventListener("submit", (e) => {
      e.preventDefault();
      loginStudent(
        document.getElementById("studentIdInput").value,
        document.getElementById("studentPasswordInput").value
      );
    });

    document.getElementById("btnSwitchStudent").addEventListener("click", () => {
      uiState.currentStudentId = null;
      document.getElementById("studentIdInput").value = "";
      document.getElementById("studentPasswordInput").value = "";
      renderStudentView();
    });

    // Student Change Password Modal
    const stuPassModal = document.getElementById("studentPasswordModal");
    function closeStuPassModal() {
      stuPassModal.classList.add("hidden");
      document.getElementById("studentChangePassForm").reset();
      document.getElementById("stuPassError").classList.add("hidden");
    }
    document.getElementById("btnStudentChangePass").addEventListener("click", () => {
      const stu = studentById.get(uiState.currentStudentId);
      if (!stu) return;
      document.getElementById("stuPassModalSub").textContent = `${stu.prefix}${stu.firstName} ${stu.lastName} (รหัส ${stu.id})`;
      document.getElementById("stuPassError").classList.add("hidden");
      stuPassModal.classList.remove("hidden");
    });
    document.getElementById("btnCloseStuPassModal").addEventListener("click", closeStuPassModal);
    document.getElementById("btnCancelStuPassModal").addEventListener("click", closeStuPassModal);
    stuPassModal.addEventListener("click", (e) => {
      if (e.target.id === "studentPasswordModal") closeStuPassModal();
    });

    document.getElementById("studentChangePassForm").addEventListener("submit", (e) => {
      e.preventDefault();
      const stu = studentById.get(uiState.currentStudentId);
      if (!stu) return;
      const oldPass = document.getElementById("stuOldPass").value.trim();
      const newPass = document.getElementById("stuNewPass").value.trim();
      const confirmPass = document.getElementById("stuConfirmPass").value.trim();
      const errEl = document.getElementById("stuPassError");

      const currentHash = store.studentPinHashes?.[stu.id] || DEFAULT_STUDENT_PASS_HASH;
      if (hashStudentPass(oldPass) !== currentHash) {
        errEl.textContent = "รหัสผ่านเดิมไม่ถูกต้อง";
        errEl.classList.remove("hidden");
        return;
      }
      if (newPass.length < 6) {
        errEl.textContent = "รหัสผ่านใหม่ต้องมีอย่างน้อย 6 ตัวอักษร";
        errEl.classList.remove("hidden");
        return;
      }
      if (newPass !== confirmPass) {
        errEl.textContent = "รหัสผ่านใหม่และการยืนยันไม่ตรงกัน";
        errEl.classList.remove("hidden");
        return;
      }

      if (!store.studentPinHashes) store.studentPinHashes = {};
      store.studentPinHashes[stu.id] = hashStudentPass(newPass);
      markStudentPinDirty(stu.id);
      saveStore();
      closeStuPassModal();
      showToast("🔑 เปลี่ยนรหัสผ่านสำเร็จแล้ว");
    });

    document.getElementById("btnRefreshStudent").addEventListener("click", async () => {
      if (isSupabaseConfigured()) {
        await pullFromCloud();
      } else {
        renderStudentView();
        showToast("🔄 รีเฟรชข้อมูลล่าสุดแล้ว");
      }
    });

    // Curriculum Overview Modal (ม.ต้น / ม.ปลาย)
    const curOverviewModal = document.getElementById("curriculumOverviewModal");
    document.getElementById("btnOpenCurriculumOverview").addEventListener("click", () => {
      renderCurriculumOverview();
      curOverviewModal.classList.remove("hidden");
    });
    document.getElementById("btnCloseCurriculumOverview").addEventListener("click", () => {
      curOverviewModal.classList.add("hidden");
    });
    curOverviewModal.addEventListener("click", (e) => {
      if (e.target.id === "curriculumOverviewModal") curOverviewModal.classList.add("hidden");
    });

    // Chapter Modal
    document.getElementById("btnCloseChapterModal").addEventListener("click", closeChapterModal);
    document.getElementById("btnCancelChapterModal").addEventListener("click", closeChapterModal);
    document.getElementById("chapterModal").addEventListener("click", (e) => {
      if (e.target.id === "chapterModal") closeChapterModal();
    });

    document.getElementById("subFileInput").addEventListener("change", (e) => {
      const file = e.target.files[0];
      const preview = document.getElementById("subFilePreview");
      if (!file) {
        uiState.pendingUploadFile = null;
        preview.textContent = "";
        return;
      }
      if (file.size > MAX_UPLOAD_BYTES) {
        showToast("⚠️ ไฟล์มีขนาดเกิน 5 MB กรุณาย่อขนาดไฟล์หรืออัปโหลดผ่าน Google Drive แล้ววางลิงก์แทน");
        e.target.value = "";
        uiState.pendingUploadFile = null;
        preview.textContent = "";
        return;
      }
      const reader = new FileReader();
      reader.onload = () => {
        uiState.pendingUploadFile = {
          name: file.name,
          type: file.type,
          dataUrl: reader.result
        };
        const sizeLabel = file.size >= 1024 * 1024 ? `${(file.size / (1024 * 1024)).toFixed(2)} MB` : `${Math.round(file.size / 1024)} KB`;
        preview.textContent = `เลือกไฟล์แล้ว: ${file.name} (${sizeLabel})`;
      };
      reader.readAsDataURL(file);
    });

    document.getElementById("chapterSubmitForm").addEventListener("submit", async (e) => {
      e.preventDefault();
      if (!uiState.modalContext) return;
      if (!isSubmissionOpen()) {
        showToast("🚫 ปิดรับส่งงานออนไลน์ในช่วงเวลา 20:00 – 08:00 น.");
        return;
      }
      const { studentId, subject, slotIndex } = uiState.modalContext;
      const link = document.getElementById("subLinkInput").value.trim();
      const note = document.getElementById("subNoteInput").value.trim();
      const fileObj = uiState.pendingUploadFile;
      const key = getSubmissionKey(studentId, subject, slotIndex);
      const prevSub = store.submissions[key];

      if (!link && !fileObj && !prevSub?.fileDataUrl && !prevSub?.hasRemoteFile && !note) {
        showToast("⚠️ กรุณาวางลิงก์งาน หรือแนบไฟล์อย่างน้อย 1 อย่าง");
        return;
      }

      const rec = ensureStudentRecord(studentId, subject);
      const existingScore = rec.values[slotIndex];
      const keepGraded = typeof existingScore === "number" && !Number.isNaN(existingScore);

      store.submissions[key] = {
        key,
        studentId,
        subject,
        slotIndex,
        link,
        fileName: fileObj ? fileObj.name : prevSub?.fileName || "",
        fileType: fileObj ? fileObj.type : prevSub?.fileType || "",
        fileDataUrl: fileObj ? fileObj.dataUrl : prevSub?.fileDataUrl || "",
        hasRemoteFile: fileObj ? false : Boolean(prevSub?.hasRemoteFile),
        note,
        submittedAt: new Date().toISOString(),
        status: keepGraded ? "graded" : "pending",
        scoreGiven: keepGraded ? existingScore : null,
        teacherNote: prevSub?.teacherNote || ""
      };

      if (!keepGraded) {
        rec.statuses[slotIndex] = "submitted";
        markScoreDirty(studentId, subject);
      }

      markSubmissionDirty(key);
      saveStore(true);

      const submitBtn = document.getElementById("btnSubmitChapter");
      if (isSupabaseConfigured()) {
        submitBtn.disabled = true;
        submitBtn.textContent = "⏳ กำลังส่งงาน...";
        const ok = await pushToCloud(true);
        submitBtn.disabled = false;
        submitBtn.textContent = "📨 ส่งงานออนไลน์";
        if (ok) {
          showToast("✅ ส่งงานออนไลน์และบันทึกเข้าฐานข้อมูลเรียบร้อยแล้ว!");
        } else {
          showToast("⚠️ ส่งงานไม่สำเร็จ กรุณาตรวจสอบอินเทอร์เน็ตแล้วกดส่งอีกครั้ง");
          return;
        }
      } else {
        showToast("✅ ส่งงานออนไลน์เรียบร้อยแล้ว!");
      }

      closeChapterModal();
      renderStudentView();
    });

    // Teacher Lock
    document.getElementById("teacherPinForm").addEventListener("submit", async (e) => {
      e.preventDefault();
      const val = document.getElementById("teacherPinInput").value.trim();
      const err = document.getElementById("teacherPinError");
      let targetHash = store.pinHash || DEFAULT_PIN_HASH;
      if (hashPin(val) !== targetHash && isSupabaseConfigured()) {
        await pullFromCloud(true);
        targetHash = store.pinHash || DEFAULT_PIN_HASH;
      }
      if (hashPin(val) === targetHash) {
        err.classList.add("hidden");
        uiState.teacherUnlocked = true;
        document.getElementById("teacherPinInput").value = "";
        renderTeacherView();
      } else {
        err.textContent = "รหัสผ่านไม่ถูกต้อง";
        err.classList.remove("hidden");
      }
    });

    document.getElementById("btnTeacherLogout").addEventListener("click", () => {
      uiState.teacherUnlocked = false;
      renderTeacherView();
    });

    document.querySelectorAll(".teacher-tab").forEach((btn) => {
      btn.addEventListener("click", () => {
        uiState.teacherTab = btn.getAttribute("data-ttab");
        renderTeacherView();
      });
    });

    // Gradebook Filters
    document.getElementById("gbSubject").addEventListener("change", (e) => {
      uiState.gbSubject = e.target.value;
      renderGradebook();
    });
    document.getElementById("gbGrade").addEventListener("change", (e) => {
      uiState.gbGrade = e.target.value;
      updateRoomOptions();
      updateGradebookSubjectOptions();
      renderGradebook();
    });
    document.getElementById("gbRoom").addEventListener("change", (e) => {
      uiState.gbRoom = e.target.value;
      renderGradebook();
    });
    document.getElementById("gbSearch").addEventListener("input", (e) => {
      uiState.gbSearch = e.target.value;
      renderGradebook();
    });

    // Bulk Missing Modal
    const bulkSel = document.getElementById("bulkSlotSelect");
    bulkSel.innerHTML = window.SCORE_SLOTS_TEMPLATE.map(
      (s, i) => `<option value="${i}">ช่องที่ ${i + 1}: ${s.label} (เต็ม ${s.max})</option>`
    ).join("");

    document.getElementById("btnMarkEmptyMissing").addEventListener("click", () => {
      document.getElementById("bulkMissingModal").classList.remove("hidden");
    });
    document.getElementById("btnCloseBulkModal").addEventListener("click", () => {
      document.getElementById("bulkMissingModal").classList.add("hidden");
    });
    document.getElementById("bulkMissingModal").addEventListener("click", (e) => {
      if (e.target.id === "bulkMissingModal") document.getElementById("bulkMissingModal").classList.add("hidden");
    });
    document.getElementById("btnBulkSetMissing").addEventListener("click", () => {
      const idx = Number(bulkSel.value);
      const roomStudents = STUDENTS.filter((s) => s.room === uiState.gbRoom);
      roomStudents.forEach((stu) => {
        const rec = ensureStudentRecord(stu.id, uiState.gbSubject);
        if (rec.values[idx] === null && rec.statuses[idx] !== "submitted") {
          rec.statuses[idx] = "missing";
          markScoreDirty(stu.id, uiState.gbSubject);
        }
      });
      saveStore();
      document.getElementById("bulkMissingModal").classList.add("hidden");
      renderGradebook();
      showToast(`🚩 อัปเดตสถานะขาดส่งช่องที่ ${idx + 1} ห้อง ${uiState.gbRoom} แล้ว`);
    });
    document.getElementById("btnBulkClearMissing").addEventListener("click", () => {
      const idx = Number(bulkSel.value);
      const roomStudents = STUDENTS.filter((s) => s.room === uiState.gbRoom);
      roomStudents.forEach((stu) => {
        const rec = ensureStudentRecord(stu.id, uiState.gbSubject);
        if (rec.statuses[idx] === "missing") {
          rec.statuses[idx] = null;
          markScoreDirty(stu.id, uiState.gbSubject);
        }
      });
      saveStore();
      document.getElementById("bulkMissingModal").classList.add("hidden");
      renderGradebook();
      showToast(`🧹 ล้างสถานะขาดส่งช่องที่ ${idx + 1} ห้อง ${uiState.gbRoom} แล้ว`);
    });

    // CSV Export
    document.getElementById("btnExportRoomCsv").addEventListener("click", () => {
      const subjInfo = getSubjectById(uiState.gbSubject);
      const list = STUDENTS.filter((s) => s.room === uiState.gbRoom);
      exportCsv(list, uiState.gbSubject, `คะแนน_${subjInfo.code}_${subjInfo.name}_${uiState.gbRoom}.csv`);
    });
    document.getElementById("btnExportAllCsv").addEventListener("click", () => {
      const subjInfo = getSubjectById(uiState.gbSubject);
      const list =
        subjInfo.grade === "ม.4-6"
          ? STUDENTS.filter((s) => ["ม.4", "ม.5", "ม.6"].includes(s.grade))
          : STUDENTS.filter((s) => s.grade === subjInfo.grade);
      const targetStudents = list.length > 0 ? list : STUDENTS;
      exportCsv(targetStudents, uiState.gbSubject, `คะแนนรวม_${subjInfo.code}_${subjInfo.name}_${subjInfo.grade}.csv`);
    });

    // Submissions Filter
    ["subFilterSubject", "subFilterGrade", "subFilterStatus"].forEach((id) => {
      document.getElementById(id).addEventListener("change", renderSubmissionsInbox);
    });

    // Curriculum Filters
    document.getElementById("curGrade").addEventListener("change", (e) => {
      uiState.curGrade = e.target.value;
      updateCurriculumSubjectOptions();
      renderCurriculumEditor();
    });
    document.getElementById("curSubject").addEventListener("change", (e) => {
      uiState.curSubject = e.target.value;
      renderCurriculumEditor();
    });
    document.getElementById("btnResetCurriculum").addEventListener("click", () => {
      if (store.curriculumOverrides[uiState.curGrade]?.[uiState.curSubject]) {
        delete store.curriculumOverrides[uiState.curGrade][uiState.curSubject];
        markCurriculumDirty(uiState.curGrade, uiState.curSubject);
        saveStore();
        renderCurriculumEditor();
        showToast("↺ คืนค่าบทเรียนเริ่มต้นเรียบร้อยแล้ว");
      } else {
        showToast("ℹ️ รายวิชานี้ใช้บทเรียนเริ่มต้นอยู่แล้ว");
      }
    });

    // Student Roster Management (#ttabStudents)
    document.getElementById("addStuGrade").addEventListener("change", updateAddStudentRoomOptions);
    document.getElementById("addStuRoom").addEventListener("change", () => {
      const room = document.getElementById("addStuRoom").value;
      const roomStudents = STUDENTS.filter((s) => s.room === room);
      const maxNo = roomStudents.reduce((m, s) => Math.max(m, Number(s.no) || 0), 0);
      document.getElementById("addStuNo").value = maxNo + 1;
    });
    document.getElementById("addStudentForm").addEventListener("submit", async (e) => {
      e.preventDefault();
      const grade = document.getElementById("addStuGrade").value;
      const room = document.getElementById("addStuRoom").value;
      const no = parseInt(document.getElementById("addStuNo").value, 10);
      const id = document.getElementById("addStuId").value.trim();
      const prefix = document.getElementById("addStuPrefix").value.trim();
      const firstName = document.getElementById("addStuFirstName").value.trim();
      const lastName = document.getElementById("addStuLastName").value.trim();

      if (!id || !firstName || !lastName || !no || no < 1) {
        showToast("⚠️ กรุณากรอกเลขประจำตัว เลขที่ ชื่อ และนามสกุลให้ครบถ้วน");
        return;
      }
      if (studentById.has(id)) {
        const dup = studentById.get(id);
        showToast(`⚠️ เลขประจำตัว "${id}" มีอยู่แล้ว (${dup.prefix}${dup.firstName} ${dup.lastName} ชั้น ${dup.room})`);
        return;
      }

      if (!Array.isArray(store.customStudents)) store.customStudents = [];
      store.customStudents.push({ id, no, prefix, firstName, lastName, room, grade });
      markCustomStudentDirty(id);
      rebuildStudentRoster();
      updateRoomOptions();
      updateAddStudentRoomOptions();
      uiState.stuListGrade = grade;
      uiState.stuListRoom = room;
      document.getElementById("stuListGrade").value = grade;
      updateStuListRoomOptions();

      document.getElementById("addStuId").value = "";
      document.getElementById("addStuFirstName").value = "";
      document.getElementById("addStuLastName").value = "";

      saveStore(true);
      if (isSupabaseConfigured()) await pushToCloud(true);
      renderStudentRosterManager();
      showToast(`✅ เพิ่มนักเรียน ${prefix}${firstName} ${lastName} (${room} เลขที่ ${no}) เรียบร้อยแล้ว`);
    });

    document.getElementById("stuListGrade").addEventListener("change", (e) => {
      uiState.stuListGrade = e.target.value;
      updateStuListRoomOptions();
      renderStudentRosterManager();
    });
    document.getElementById("stuListRoom").addEventListener("change", (e) => {
      uiState.stuListRoom = e.target.value;
      renderStudentRosterManager();
    });
    document.getElementById("stuListSearch").addEventListener("input", (e) => {
      uiState.stuListSearch = e.target.value;
      renderStudentRosterManager();
    });

    // Backup & Sync
    document.getElementById("btnExportJson").addEventListener("click", () => {
      downloadBlob(JSON.stringify(store, null, 2), `backup_scores_${new Date().toISOString().slice(0, 10)}.json`, "application/json");
    });

    document.getElementById("inputImportJson").addEventListener("change", (e) => {
      const file = e.target.files[0];
      if (!file) return;
      const reader = new FileReader();
      reader.onload = () => {
        try {
          const parsed = JSON.parse(reader.result);
          if (!parsed || typeof parsed !== "object") throw new Error("รูปแบบไฟล์ไม่ถูกต้อง");
          const { gasUrl: _legacyGas, pin: _legacyPin, ...cleanParsed } = parsed;
          store = {
            ...createDefaultStore(),
            ...cleanParsed,
            studentPinHashes: parsed.studentPinHashes || {},
            customStudents: Array.isArray(parsed.customStudents) ? parsed.customStudents : [],
            scores: parsed.scores || {},
            submissions: parsed.submissions || {},
            curriculumOverrides: parsed.curriculumOverrides || {}
          };
          rebuildStudentRoster();
          populateGradeAndRoomSelectors();
          markFullSyncDirty();
          saveStore();
          showToast("✅ นำเข้าข้อมูลสำรองสำเร็จ");
          renderAll();
        } catch (err) {
          showToast("❌ นำเข้าข้อมูลไม่สำเร็จ: " + err.message);
        }
      };
      reader.readAsText(file);
      e.target.value = "";
    });

    document.getElementById("btnSavePin").addEventListener("click", () => {
      const p = document.getElementById("inputNewPin").value.trim();
      if (p.length < 4) {
        showToast("⚠️ กรุณาตั้งรหัสผ่านอย่างน้อย 4 ตัวอักษร");
        return;
      }
      store.pinHash = hashPin(p);
      delete store.pin;
      document.getElementById("inputNewPin").value = "";
      markTeacherPinDirty();
      saveStore();
      showToast("🔐 เปลี่ยนรหัสผ่านคุณครูแล้ว");
    });

    document.getElementById("btnResetStuPass").addEventListener("click", () => {
      const sid = document.getElementById("inputResetStuId").value.trim();
      if (!studentById.has(sid)) {
        showToast(`⚠️ ไม่พบรหัสนักเรียน "${sid}"`);
        return;
      }
      if (store.studentPinHashes && store.studentPinHashes[sid]) {
        delete store.studentPinHashes[sid];
      }
      document.getElementById("inputResetStuId").value = "";
      markStudentPinDirty(sid);
      saveStore();
      showToast(`🔑 รีเซ็ตรหัสผ่านนักเรียน ${sid} กลับเป็นค่าเริ่มต้นแล้ว`);
    });

    document.getElementById("btnSaveSupabase").addEventListener("click", async () => {
      store.supabaseUrl = document.getElementById("inputSupabaseUrl").value.trim().replace(/\/+$/, "");
      store.supabaseAnonKey = document.getElementById("inputSupabaseAnonKey").value.trim();
      saveStore(true);
      if (isSupabaseConfigured()) {
        await pullFromCloud();
      } else {
        showToast("บันทึกการตั้งค่าแล้ว (โหมด Local)");
      }
    });

    document.getElementById("btnPullCloud").addEventListener("click", () => pullFromCloud(false));
    document.getElementById("btnPushCloud").addEventListener("click", () => pushToCloud(false, true));

    document.getElementById("btnShowSupabaseGuide").addEventListener("click", () => {
      document.getElementById("supabaseSqlBox").textContent = getSupabaseSqlCode();
      document.getElementById("supabaseGuideModal").classList.remove("hidden");
    });
    document.getElementById("btnCloseSupabaseModal").addEventListener("click", () => {
      document.getElementById("supabaseGuideModal").classList.add("hidden");
    });
    document.getElementById("supabaseGuideModal").addEventListener("click", (e) => {
      if (e.target.id === "supabaseGuideModal") document.getElementById("supabaseGuideModal").classList.add("hidden");
    });
    document.getElementById("btnCopySupabaseSql").addEventListener("click", async () => {
      try {
        await navigator.clipboard.writeText(getSupabaseSqlCode());
        showToast("📋 คัดลอกโค้ด SQL สำหรับ Supabase แล้ว");
      } catch {
        showToast("กรุณาเลือกคัดลอกโค้ด SQL จากกล่องด้านบน");
      }
    });

    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape") {
        closeChapterModal();
        closeStuPassModal();
        document.getElementById("bulkMissingModal").classList.add("hidden");
        document.getElementById("supabaseGuideModal").classList.add("hidden");
        document.getElementById("curriculumOverviewModal").classList.add("hidden");
      }
    });

    document.getElementById("btnLoadDemoData").addEventListener("click", loadDemoData);
  }

  function renderAll() {
    updateSyncPill();
    updatePendingBadge();
    if (uiState.mode === "student") renderStudentView();
    else renderTeacherView();
  }

  // ==================== BOOTSTRAP ====================
  function init() {
    const params = new URLSearchParams(window.location.search);
    const sbUrlParam = params.get("sb_url");
    const sbKeyParam = params.get("sb_key");
    if (sbUrlParam && sbKeyParam) {
      store.supabaseUrl = sbUrlParam.trim().replace(/\/+$/, "");
      store.supabaseAnonKey = sbKeyParam.trim();
      saveStore(true);
    }

    rebuildStudentRoster();
    populateGradeAndRoomSelectors();
    bindEvents();

    renderAll();

    // Auto-check access/submission windows every 30 seconds
    setInterval(() => {
      if (uiState.mode === "student") {
        if (!isStudentPortalOpen()) {
          renderStudentView();
        } else {
          const banner = document.getElementById("submissionWindowBanner");
          if (banner) banner.classList.toggle("hidden", isSubmissionOpen());
          if (uiState.modalContext) {
            const subOpen = isSubmissionOpen();
            document.getElementById("modalSubClosedNotice").classList.toggle("hidden", subOpen);
            document.getElementById("subLinkInput").disabled = !subOpen;
            document.getElementById("subFileInput").disabled = !subOpen;
            document.getElementById("subNoteInput").disabled = !subOpen;
            document.getElementById("btnSubmitChapter").disabled = !subOpen;
          }
        }
      }
    }, 30000);

    if (isSupabaseConfigured()) {
      pullFromCloud(true);
    }
  }

  init();
})();
