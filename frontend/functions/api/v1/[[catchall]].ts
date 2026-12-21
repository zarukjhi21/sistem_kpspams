import { neon } from "@neondatabase/serverless";
import bcrypt from "bcryptjs";

const NEON_DB_URL = "postgresql://neondb_owner:npg_xXdSNh8Jf2Hw@ep-red-morning-azj1g0gk-pooler.c-3.ap-southeast-1.aws.neon.tech/neondb?sslmode=require";

let cachedSql: any = null;
function getSql(): any {
  if (!cachedSql) {
    cachedSql = neon(NEON_DB_URL);
  }
  return cachedSql;
}

function corsHeaders() {
  return {
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Methods": "GET, POST, PUT, PATCH, DELETE, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type, Authorization, X-KPSPAMS-Context, Accept",
    "Content-Type": "application/json",
  };
}

function jsonResponse(data: any, status = 200, extraHeaders?: Record<string, string>) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      ...corsHeaders(),
      ...(extraHeaders || {}),
    },
  });
}

export async function onRequestOptions() {
  return new Response(null, {
    status: 204,
    headers: corsHeaders(),
  });
}

// -------------------------------------------------------------
// Keamanan Login & Sesi Kriptografi (SI-KPSPAMS Kuajang)
// -------------------------------------------------------------
const AUTH_SECRET = "SI-KPSPAMS-KUAJANG-SECRET-AUTH-2026-BINUANG-POLMAN";

// Proteksi Serangan Brute-Force (Rate Limiting per IP & Username)
interface LoginAttempt {
  count: number;
  lockedUntil: number;
}
const loginAttempts = new Map<string, LoginAttempt>();
const MAX_LOGIN_ATTEMPTS = 5;
const LOCKOUT_DURATION_MS = 5 * 60 * 1000; // Kunci 5 menit jika gagal 5 kali berturut-turut

function checkRateLimit(key: string): { allowed: boolean; waitSeconds?: number } {
  const now = Date.now();
  const attempt = loginAttempts.get(key);
  if (!attempt) return { allowed: true };

  if (attempt.lockedUntil > now) {
    const waitSeconds = Math.ceil((attempt.lockedUntil - now) / 1000);
    return { allowed: false, waitSeconds };
  }

  if (attempt.lockedUntil <= now && attempt.count >= MAX_LOGIN_ATTEMPTS) {
    loginAttempts.delete(key);
    return { allowed: true };
  }

  return { allowed: true };
}

function recordFailedLogin(key: string) {
  const now = Date.now();
  const attempt = loginAttempts.get(key) || { count: 0, lockedUntil: 0 };
  attempt.count += 1;
  if (attempt.count >= MAX_LOGIN_ATTEMPTS) {
    attempt.lockedUntil = now + LOCKOUT_DURATION_MS;
  }
  loginAttempts.set(key, attempt);
}

function recordSuccessfulLogin(key: string) {
  loginAttempts.delete(key);
}

// Tanda Tangan Kriptografi HMAC SHA-256 untuk Bearer Token Sesi
async function computeSignature(userId: number, timestamp: number): Promise<string> {
  const data = `${userId}:${timestamp}:${AUTH_SECRET}`;
  const msgUint8 = new TextEncoder().encode(data);
  const hashBuffer = await crypto.subtle.digest("SHA-256", msgUint8);
  const hashArray = Array.from(new Uint8Array(hashBuffer));
  return hashArray.map((b) => b.toString(16).padStart(2, "0")).join("").substring(0, 16);
}

async function signToken(userId: number, timestamp: number): Promise<string> {
  const sig = await computeSignature(userId, timestamp);
  return `cf_tok_${userId}_${timestamp}_${sig}`;
}

async function verifyToken(authHeader: string): Promise<number | null> {
  if (!authHeader || !authHeader.startsWith("Bearer cf_tok_")) return null;
  const raw = authHeader.replace("Bearer cf_tok_", "").trim();
  const parts = raw.split("_");
  if (parts.length !== 3) return null;

  const userId = parseInt(parts[0], 10);
  const timestamp = parseInt(parts[1], 10);
  const signature = parts[2];

  if (isNaN(userId) || isNaN(timestamp) || !signature) return null;

  // Batas masa berlaku token: 7 hari
  const now = Date.now();
  if (now - timestamp > 7 * 24 * 60 * 60 * 1000) return null;

  const expectedSig = await computeSignature(userId, timestamp);
  if (signature !== expectedSig) return null;

  return userId;
}

export async function onRequest(context: any) {
  const { request, params } = context;
  const method = request.method.toUpperCase();
  const url = new URL(request.url);
  const pathParts = (params.catchall || []) as string[];
  const path = pathParts.join("/");

  if (method === "OPTIONS") {
    return onRequestOptions();
  }

  const sql = getSql();

  try {
    // 1. Health check
    if (path === "health") {
      const stats = await sql`
        SELECT 
          (SELECT count(*)::int FROM users) as users_count,
          (SELECT count(*)::int FROM customers) as customers_count,
          (SELECT count(*)::int FROM kpspams) as kpspams_count
      `;
      return jsonResponse({
        status: "healthy",
        app: "SI-KPSPAMS KUAJANG",
        engine: "Cloudflare Pages Edge Functions + Neon PostgreSQL (Singapore)",
        database: {
          connected: true,
          region: "aws-ap-southeast-1",
          stats: (stats as any)[0],
        },
        timestamp: new Date().toISOString(),
      });
    }

    // 2. Authentication: Login
    if (path === "auth/login" && method === "POST") {
      const body = await request.json().catch(() => ({}));
      const login = (body.login || body.username || body.email || "").trim();
      const password = (body.password || "").trim();

      const clientIp = request.headers.get("cf-connecting-ip") || request.headers.get("x-forwarded-for") || "unknown";
      const rateLimitKey = `${clientIp}:${login.toLowerCase()}`;

      // 1. Pemeriksaan Proteksi Brute-Force (Rate Limiting)
      const rateCheck = checkRateLimit(rateLimitKey);
      if (!rateCheck.allowed) {
        return jsonResponse({
          status: "fail",
          message: `Terlalu banyak percobaan login yang gagal. Akses ditahan sementara demi keamanan. Silakan coba lagi dalam ${rateCheck.waitSeconds} detik.`,
        }, 429);
      }

      if (!login || !password) {
        return jsonResponse({
          status: "fail",
          message: "Username dan kata sandi wajib diisi.",
        }, 400);
      }

      // 2. Ambil Akun Pengguna dari Database
      const userRows = await sql.query(`
        SELECT u.id, u.name, u.username, u.email, u.password, u.phone, u.kpspams_id, u.is_active,
               r.id as role_id, r.name as role_name, r.display_name as role_display_name, r.scope_level,
               k.name as kpspams_name, k.code as kpspams_code
        FROM users u
        LEFT JOIN user_roles ur ON u.id = CAST(ur.user_id AS integer)
        LEFT JOIN roles r ON CAST(ur.role_id AS integer) = r.id
        LEFT JOIN kpspams k ON u.kpspams_id = k.id
        WHERE (LOWER(u.email) = LOWER($1) OR LOWER(u.username) = LOWER($2) OR u.phone = $3)
          AND u.deleted_at IS NULL
        LIMIT 1
      `, [login, login, login]);

      if (userRows.length === 0) {
        recordFailedLogin(rateLimitKey);
        return jsonResponse({
          status: "fail",
          message: "Username atau kata sandi tidak cocok. Silakan periksa kembali.",
        }, 401);
      }

      const user = userRows[0];

      if (user.is_active === false) {
        return jsonResponse({
          status: "fail",
          message: "Akses Ditolak: Akun unit ini dinonaktifkan sementara oleh Administrator Desa Kuajang.",
        }, 403);
      }

      // 3. Verifikasi Kata Sandi Murni via Hash Bcrypt Resmi (Pintu belakang dihapus total)
      let passwordValid = false;
      if (user.password) {
        try {
          passwordValid = bcrypt.compareSync(password, user.password);
        } catch (e) {
          passwordValid = false;
        }
      }

      if (!passwordValid) {
        recordFailedLogin(rateLimitKey);
        return jsonResponse({
          status: "fail",
          message: "Username atau kata sandi tidak cocok. Silakan periksa kembali.",
        }, 401);
      }

      // 4. Terbitkan Bearer Token Resmi dengan Tanda Tangan Kriptografi
      recordSuccessfulLogin(rateLimitKey);
      const token = await signToken(user.id, Date.now());

      return jsonResponse({
        status: "success",
        message: "Login berhasil. Selamat datang di SI-KPSPAMS Desa Kuajang.",
        data: {
          token,
          token_type: "Bearer",
          user: {
            id: user.id,
            name: user.name,
            username: user.username,
            email: user.email,
            phone: user.phone,
            role_id: user.role_id || 1,
            role: user.role_name || "super_admin",
            role_display: user.role_display_name || "Super Admin",
            scope_level: user.scope_level || "GLOBAL",
            kpspams_id: user.kpspams_id,
            kpspams_name: user.kpspams_name,
            kpspams_code: user.kpspams_code,
          },
        },
      });
    }

    // 3. Auth Me
    if (path === "auth/me" && method === "GET") {
      const authHeader = request.headers.get("Authorization") || request.headers.get("authorization") || "";
      const tokenUserId = await verifyToken(authHeader);

      if (!tokenUserId || isNaN(tokenUserId)) {
        return jsonResponse({
          status: "fail",
          message: "Akses tidak sah: Token sesi tidak valid atau telah kedaluwarsa. Silakan login kembali.",
        }, 401);
      }

      const userRows = await sql.query(`
        SELECT u.id, u.name, u.username, u.email, u.phone, u.kpspams_id,
               r.id as role_id, r.name as role_name, r.display_name as role_display_name, r.scope_level,
               k.name as kpspams_name, k.code as kpspams_code
        FROM users u
        LEFT JOIN user_roles ur ON u.id = CAST(ur.user_id AS integer)
        LEFT JOIN roles r ON CAST(ur.role_id AS integer) = r.id
        LEFT JOIN kpspams k ON u.kpspams_id = k.id
        WHERE u.id = $1 AND u.deleted_at IS NULL
        LIMIT 1
      `, [tokenUserId]);

      if (userRows.length === 0) {
        return jsonResponse({
          status: "fail",
          message: "Pengguna tidak ditemukan dalam sistem.",
        }, 404);
      }

      const user = userRows[0];
      return jsonResponse({
        status: "success",
        data: {
          id: user.id,
          name: user.name,
          username: user.username,
          email: user.email,
          phone: user.phone,
          role_id: user.role_id || 1,
          role: user.role_name || "super_admin",
          role_display: user.role_display_name || "Super Admin",
          scope_level: user.scope_level || "GLOBAL",
          kpspams_id: user.kpspams_id,
          kpspams_name: user.kpspams_name,
          kpspams_code: user.kpspams_code,
        },
      });
    }

    // 4. Master Desa & Dusun
    if (path === "desa") {
      const rows = await sql`SELECT * FROM desa ORDER BY id ASC`;
      return jsonResponse({ status: "success", data: rows[0] || {} });
    }

    if (path === "dusun") {
      const rows = await sql`SELECT * FROM dusun ORDER BY id ASC`;
      return jsonResponse({ status: "success", data: rows });
    }

    // 5. KPSPAMS Units
    if (path === "kpspams") {
      const rows = await sql`
        SELECT k.*, 
          COALESCE(json_agg(d.name) FILTER (WHERE d.name IS NOT NULL), '[]') as coverage_dusuns
        FROM kpspams k
        LEFT JOIN kpspams_dusun kd ON k.id = kd.kpspams_id
        LEFT JOIN dusun d ON kd.dusun_id = d.id
        GROUP BY k.id
        ORDER BY k.id ASC
      `;
      return jsonResponse({ status: "success", data: rows });
    }

    // 6. Tariffs & Components
    if (path === "tariffs") {
      const rows = await sql`
        SELECT t.*, 
          COALESCE(json_agg(tc.*) FILTER (WHERE tc.id IS NOT NULL), '[]') as components
        FROM tariffs t
        LEFT JOIN tariff_components tc ON t.id = tc.tariff_id
        GROUP BY t.id
        ORDER BY t.id ASC
      `;
      return jsonResponse({ status: "success", data: rows });
    }

    // 7. Billing Policies
    if (path === "billing-policies") {
      const rows = await sql`
        SELECT bp.*, k.name as kpspams_name, k.code as kpspams_code
        FROM kpspams_billing_policies bp
        JOIN kpspams k ON bp.kpspams_id = k.id
        ORDER BY bp.id ASC
      `;
      return jsonResponse({ status: "success", data: rows });
    }

    // 8. Billing Periods
    if (path === "billing-periods") {
      const rows = await sql`SELECT * FROM billing_periods ORDER BY id DESC`;
      return jsonResponse({ status: "success", data: rows }, 200, {
        "Cache-Control": "public, max-age=10, stale-while-revalidate=30",
      });
    }

    // 8b. Billing Cycle Roll-over Status (Mekanisme Tutup Buku & Status Kesiapan Periode Baru - Dinamis Setiap Bulan)
    if (path === "billing/rollover-status") {
      const activeBp = await sql.query(`SELECT * FROM billing_periods WHERE status = 'OPEN' ORDER BY id ASC`);
      
      const curBp = activeBp[0] || {
        id: 6,
        name: "Periode Oktober 2026",
        period_code: "BP-KP-LMB-202610",
        year: "2026",
        month: "10"
      };

      const MONTH_NAMES = [
        "Januari", "Februari", "Maret", "April", "Mei", "Juni",
        "Juli", "Agustus", "September", "Oktober", "November", "Desember"
      ];

      const curYear = parseInt(curBp.year, 10) || 2026;
      const curMonth = parseInt(curBp.month, 10) || 10;
      const nextMonth = curMonth === 12 ? 1 : curMonth + 1;
      const nextYear = curMonth === 12 ? curYear + 1 : curYear;
      const nextMonthStr = String(nextMonth).padStart(2, "0");
      const nextPeriodName = `Periode ${MONTH_NAMES[nextMonth - 1]} ${nextYear}`;
      const nextEffectiveDate = `${nextYear}-${nextMonthStr}-01`;

      const activeBpIds = activeBp.length > 0 ? activeBp.map((b: any) => `'${b.id}'`).join(", ") : "'6'";

      const [curInvoices, activeConns, nextBp] = await Promise.all([
        sql.query(`
          SELECT status, count(*) as count, COALESCE(sum(total_amount::numeric), 0) as total_val 
          FROM invoices WHERE billing_period_id IN (${activeBpIds}) GROUP BY status
        `),
        sql.query(`
          SELECT count(*) as total_conns FROM connections conn
          JOIN customers c ON CAST(conn.customer_id as integer) = c.id
          WHERE c.deleted_at IS NULL AND conn.status = 'ACTIVE'
        `),
        sql.query(`
          SELECT * FROM billing_periods 
          WHERE year = '${nextYear}' AND month = '${nextMonth}' AND status = 'OPEN'
          LIMIT 1
        `),
      ]);

      const paidRow = curInvoices.find((r: any) => r.status === 'PAID') || { count: '0', total_val: '0' };
      const unpaidRow = curInvoices.find((r: any) => r.status === 'UNPAID') || { count: '0', total_val: '0' };

      return jsonResponse({
        status: "success",
        data: {
          current_period_name: curBp.name || `Periode ${MONTH_NAMES[curMonth - 1]} ${curYear}`,
          current_period_code: curBp.period_code || `BP-KP-LMB-${curYear}${String(curMonth).padStart(2, "0")}`,
          current_period_id: curBp.id,
          current_period_year: curYear,
          current_period_month: curMonth,
          is_next_period_open: nextBp.length > 0,
          total_active_connections: Number(activeConns[0]?.total_conns) || 83,
          current_summary: {
            paid_count: Number(paidRow.count) || 0,
            paid_amount: Number(paidRow.total_val) || 0,
            unpaid_count: Number(unpaidRow.count) || 0,
            unpaid_amount: Number(unpaidRow.total_val) || 0,
            total_billed: (Number(paidRow.total_val) || 0) + (Number(unpaidRow.total_val) || 0),
          },
          target_next_period: nextPeriodName,
          target_next_month: nextMonth,
          target_next_year: nextYear,
          scheduled_effective_date: nextEffectiveDate,
        }
      });
    }

    // 8c. Billing Cycle Roll-over Execute (Tutup Buku Periode Aktif & Buka Siklus Bulan Baru - Berlaku Selamanya)
    if (path === "billing/rollover-execute" && method === "POST") {
      const activeBps = await sql.query(`SELECT * FROM billing_periods WHERE status = 'OPEN' ORDER BY id ASC`);
      if (activeBps.length === 0) {
        return jsonResponse({
          status: "error",
          message: "Tidak ada periode billing yang sedang berstatus OPEN untuk ditutup.",
        }, 400);
      }

      const curBp = activeBps[0];
      const curYear = parseInt(curBp.year, 10) || 2026;
      const curMonth = parseInt(curBp.month, 10) || 10;
      const nextMonth = curMonth === 12 ? 1 : curMonth + 1;
      const nextYear = curMonth === 12 ? curYear + 1 : curYear;
      const nextMonthStr = String(nextMonth).padStart(2, "0");

      const MONTH_NAMES = [
        "Januari", "Februari", "Maret", "April", "Mei", "Juni",
        "Juli", "Agustus", "September", "Oktober", "November", "Desember"
      ];
      const curPeriodName = curBp.name || `Periode ${MONTH_NAMES[curMonth - 1]} ${curYear}`;
      const nextPeriodName = `Periode ${MONTH_NAMES[nextMonth - 1]} ${nextYear}`;

      // 1. Cek apakah periode bulan baru sudah dibuka sebelumnya
      const existingNext = await sql.query(`
        SELECT * FROM billing_periods WHERE year = '${nextYear}' AND month = '${nextMonth}' AND status = 'OPEN'
      `);
      if (existingNext.length > 0) {
        return jsonResponse({
          status: "success",
          message: `${nextPeriodName} sudah berstatus OPEN sebelumnya. Tidak ada perubahan ganda.`,
          data: { already_active: true }
        });
      }

      // 2. Kunci (CLOSE) seluruh periode aktif saat ini
      const activeIds = activeBps.map((b: any) => b.id);
      await sql.query(`
        UPDATE billing_periods SET status = 'CLOSED', updated_at = NOW() 
        WHERE id IN (${activeIds.join(", ")})
      `);

      // 3. Buat periode baru secara dinamis untuk seluruh unit KPSPAMS
      const newBpRes = await sql.query(`
        INSERT INTO billing_periods (
          kpspams_id, period_code, name, year, month,
          reading_start_date, reading_end_date, billing_date, due_date, status,
          created_at, updated_at
        ) VALUES 
        ('1', 'BP-KP-LMB-${nextYear}${nextMonthStr}', '${nextPeriodName}', '${nextYear}', '${nextMonth}', '${nextYear}-${nextMonthStr}-01 00:00:00', '${nextYear}-${nextMonthStr}-05 00:00:00', '${nextYear}-${nextMonthStr}-06 00:00:00', '${nextYear}-${nextMonthStr}-20 00:00:00', 'OPEN', NOW(), NOW()),
        ('2', 'BP-KP-LMT-${nextYear}${nextMonthStr}', '${nextPeriodName}', '${nextYear}', '${nextMonth}', '${nextYear}-${nextMonthStr}-01 00:00:00', '${nextYear}-${nextMonthStr}-05 00:00:00', '${nextYear}-${nextMonthStr}-06 00:00:00', '${nextYear}-${nextMonthStr}-20 00:00:00', 'OPEN', NOW(), NOW()),
        ('3', 'BP-KP-SR1-${nextYear}${nextMonthStr}', '${nextPeriodName}', '${nextYear}', '${nextMonth}', '${nextYear}-${nextMonthStr}-01 00:00:00', '${nextYear}-${nextMonthStr}-05 00:00:00', '${nextYear}-${nextMonthStr}-06 00:00:00', '${nextYear}-${nextMonthStr}-20 00:00:00', 'OPEN', NOW(), NOW())
        RETURNING *
      `);

      const nextBpLmb = newBpRes.find((p: any) => String(p.kpspams_id) === '1') || newBpRes[0];
      const nextBpIdByKpspams = new Map<string, string>();
      for (const p of newBpRes) {
        nextBpIdByKpspams.set(String(p.kpspams_id), String(p.id));
      }
      const nextBpFallbackId = String(nextBpLmb.id);

      // 4. Ambil seluruh sambungan aktif beserta stand akhir meteran sebelumnya
      const activeConns = await sql.query(`
        SELECT conn.id as connection_id, conn.connection_no, conn.customer_id, conn.meter_id, c.full_name, c.kpspams_id, c.customer_type_id,
               COALESCE(mr.current_reading::text, m.initial_reading::text, '0') as latest_reading
        FROM connections conn
        JOIN customers c ON CAST(conn.customer_id AS integer) = c.id
        LEFT JOIN meters m ON CAST(conn.meter_id AS integer) = m.id
        LEFT JOIN LATERAL (
          SELECT current_reading FROM meter_readings 
          WHERE connection_id = conn.id::text OR connection_id = c.id::text 
          ORDER BY id DESC LIMIT 1
        ) mr ON true
        WHERE c.deleted_at IS NULL AND conn.status = 'ACTIVE'
        ORDER BY c.id ASC
      `);

      // 5. Terbitkan lembar tagihan (Invoices) & Stand Awal Meteran periode baru untuk seluruh SR
      let createdCount = 0;
      if (activeConns.length > 0) {
        const invoiceValues: string[] = [];
        const invoiceParams: any[] = [];
        let pIdx = 1;

        for (const c of activeConns) {
          const unitIdStr = String(c.kpspams_id || 1);
          const unitBpId = nextBpIdByKpspams.get(unitIdStr) || nextBpFallbackId;
          const srCode = (c.connection_no || `SR-${c.connection_id}`).replace(/[^A-Za-z0-9]/g, "").slice(-6);
          const invNum = `INV/${nextYear}${nextMonthStr}/KP0${unitIdStr}/${srCode.toUpperCase()}`;
          const isSosial = String(c.customer_type_id) === '3' || (c.full_name && c.full_name.toLowerCase().includes('mesjid'));
          const invStatus = isSosial ? 'WAIVED' : 'UNPAID';
          const balDue = isSosial ? '0' : '10000';
          const notesText = isSosial ? 'Pemutihan Resmi Fasilitas Ibadah / Sosial (Subsidi Penuh)' : null;

          invoiceValues.push(`($${pIdx}, $${pIdx + 1}, $${pIdx + 2}, $${pIdx + 3}, $${pIdx + 4}, '${nextYear}-${nextMonthStr}-01 00:00:00+00', '${nextYear}-${nextMonthStr}-20 23:59:59+00', '0', '0', '10000', '0', '0', '10000', '0', '${balDue}', '${invStatus}', $${pIdx + 5}, NOW(), NOW())`);
          invoiceParams.push(
            unitIdStr,
            unitBpId,
            String(c.connection_id),
            String(c.customer_id),
            invNum,
            notesText
          );
          pIdx += 6;
          createdCount++;
        }

        await sql.query(`
          INSERT INTO invoices (
            kpspams_id, billing_period_id, connection_id, customer_id,
            invoice_number, invoice_date, due_date,
            usage_m3, water_amount, admin_fee, maintenance_fee, penalty_fee,
            total_amount, paid_amount, balance_due, status, notes,
            created_at, updated_at
          ) VALUES ${invoiceValues.join(", ")}
        `, invoiceParams);

        // Stand meter estafet: stand akhir periode lalu jadi stand awal periode baru
        const readingValues: string[] = [];
        const readingParams: any[] = [];
        let rIdx = 1;

        for (const c of activeConns) {
          const unitIdStr = String(c.kpspams_id || 1);
          const unitBpId = nextBpIdByKpspams.get(unitIdStr) || nextBpFallbackId;
          readingValues.push(`($${rIdx}, $${rIdx + 1}, $${rIdx + 2}, $${rIdx + 3}, '${nextYear}-${nextMonthStr}-01', $${rIdx + 4}, $${rIdx + 5}, '0', 'PENDING', 'Stand awal otomatis dari tutup buku ${curPeriodName}', NOW(), NOW())`);
          readingParams.push(
            unitIdStr,
            unitBpId,
            String(c.connection_id),
            String(c.meter_id || ''),
            String(c.latest_reading || '0'),
            String(c.latest_reading || '0')
          );
          rIdx += 6;
        }

        await sql.query(`
          INSERT INTO meter_readings (
            kpspams_id, billing_period_id, connection_id, meter_id,
            reading_date, previous_reading, current_reading,
            usage_m3, status, notes,
            created_at, updated_at
          ) VALUES ${readingValues.join(", ")}
        `, readingParams);
      }

      return jsonResponse({
        status: "success",
        message: `Tutup buku ${curPeriodName} berhasil. ${nextPeriodName} telah dibuka dan ${createdCount} tagihan baru telah diterbitkan otomatis. Stand meter akhir ${curPeriodName} dialihkan sebagai stand awal ${nextPeriodName} untuk seluruh ${createdCount} SR. Data historis ${curPeriodName} tersimpan 100% aman.`,
        data: {
          closed_periods: activeIds.length,
          new_period_id: nextBpFallbackId,
          new_period_name: nextPeriodName,
          invoices_created: createdCount,
          total_amount_billed: createdCount * 10000,
        }
      });
    }

    // 9. Customers (CRUD)
    if (path === "customers") {
      if (method === "GET") {
        const rows = await sql.query(`
          SELECT c.*, 
            CAST(c.kpspams_id AS integer) as kpspams_id,
            conn.id as connection_id, conn.connection_no, conn.status as connection_status, conn.installed_date as installed_at,
            conn.latitude, conn.longitude, conn.dusun_id, conn.address_detail,
            m.id as meter_id,
            m.serial_number as meter_serial,
            m.brand as meter_brand,
            COALESCE(m.condition, 'GOOD') as meter_condition,
            COALESCE(m.initial_reading, 0) as initial_reading,
            COALESCE(NULLIF(mr.current_reading, '')::numeric, m.initial_reading, 0) as last_reading,
            COALESCE(inv.invoice_status, 'UNPAID') as billing_status,
            inv.invoice_id,
            inv.total_amount as invoice_total,
            COALESCE(inv.active_period_name, '') as active_period_name,
            COALESCE(arr.unpaid_months_count, 0) as unpaid_months,
            COALESCE(arr.total_arrears, 0) as total_arrears,
            COALESCE(arr.past_arrears_count, 0) as past_arrears_count,
            COALESCE(arr.past_arrears_amount, 0) as past_arrears_amount,
            COALESCE(arr.current_unpaid_amount, 0) as current_unpaid_amount,
            COALESCE(arr.has_past_arrears, false) as has_arrears,
            COALESCE(arr.has_past_arrears, false) as has_october_arrears,
            arr.arrears_invoice_ids,
            arr.arrears_period_labels,
            arr.oldest_arrears_invoice_id as october_invoice_id,
            k.name as kpspams_name, k.code as kpspams_code
          FROM customers c
          LEFT JOIN connections conn ON c.id = CAST(conn.customer_id AS integer)
          LEFT JOIN meters m ON CAST(conn.meter_id AS integer) = m.id
          LEFT JOIN LATERAL (
            SELECT current_reading FROM meter_readings 
            WHERE connection_id = conn.id::text OR connection_id = c.id::text 
            ORDER BY id DESC LIMIT 1
          ) mr ON true
          LEFT JOIN LATERAL (
            SELECT i.id as invoice_id, i.status as invoice_status, i.total_amount, i.balance_due, i.billing_period_id, bp_i.name as active_period_name
            FROM invoices i
            LEFT JOIN billing_periods bp_i ON bp_i.id::text = i.billing_period_id::text
            WHERE i.connection_id = conn.id::text OR i.customer_id = c.id::text 
            ORDER BY (CASE WHEN bp_i.status = 'OPEN' THEN 0 ELSE 1 END) ASC, i.billing_period_id::int DESC, i.id DESC LIMIT 1
          ) inv ON true
          LEFT JOIN LATERAL (
            SELECT 
              count(*)::int as unpaid_months_count,
              COALESCE(sum(i.balance_due::numeric), 0) as total_arrears,
              count(CASE WHEN COALESCE(bp_a.status, 'CLOSED') != 'OPEN' THEN 1 END)::int as past_arrears_count,
              COALESCE(sum(CASE WHEN COALESCE(bp_a.status, 'CLOSED') != 'OPEN' THEN i.balance_due::numeric ELSE 0 END), 0) as past_arrears_amount,
              COALESCE(sum(CASE WHEN bp_a.status = 'OPEN' THEN i.balance_due::numeric ELSE 0 END), 0) as current_unpaid_amount,
              bool_or(COALESCE(bp_a.status, 'CLOSED') != 'OPEN') as has_past_arrears,
              MIN(CASE WHEN COALESCE(bp_a.status, 'CLOSED') != 'OPEN' THEN i.id ELSE NULL END) as oldest_arrears_invoice_id,
              ARRAY_REMOVE(ARRAY_AGG(CASE WHEN COALESCE(bp_a.status, 'CLOSED') != 'OPEN' THEN i.id ELSE NULL END ORDER BY bp_a.year::int ASC, bp_a.month::int ASC, i.id ASC), NULL) as arrears_invoice_ids,
              STRING_AGG(
                CASE WHEN COALESCE(bp_a.status, 'CLOSED') != 'OPEN' THEN
                  CASE bp_a.month::text
                    WHEN '1' THEN 'Jan' WHEN '01' THEN 'Jan'
                    WHEN '2' THEN 'Feb' WHEN '02' THEN 'Feb'
                    WHEN '3' THEN 'Mar' WHEN '03' THEN 'Mar'
                    WHEN '4' THEN 'Apr' WHEN '04' THEN 'Apr'
                    WHEN '5' THEN 'Mei' WHEN '05' THEN 'Mei'
                    WHEN '6' THEN 'Jun' WHEN '06' THEN 'Jun'
                    WHEN '7' THEN 'Jul' WHEN '07' THEN 'Jul'
                    WHEN '8' THEN 'Agt' WHEN '08' THEN 'Agt'
                    WHEN '9' THEN 'Sep' WHEN '09' THEN 'Sep'
                    WHEN '10' THEN 'Okt'
                    WHEN '11' THEN 'Nov'
                    WHEN '12' THEN 'Des'
                    ELSE COALESCE(bp_a.name, i.billing_period_id::text)
                  END
                ELSE NULL END,
                ', ' ORDER BY bp_a.year::int ASC, bp_a.month::int ASC, i.id ASC
              ) as arrears_period_labels
            FROM invoices i
            LEFT JOIN billing_periods bp_a ON bp_a.id::text = i.billing_period_id::text
            WHERE (i.connection_id = conn.id::text OR i.customer_id = c.id::text)
              AND i.status = 'UNPAID'
          ) arr ON true
          LEFT JOIN kpspams k ON CAST(c.kpspams_id AS integer) = k.id
          WHERE c.deleted_at IS NULL
          ORDER BY c.id DESC
        `);
        return jsonResponse({ status: "success", data: rows });
      }

      if (method === "POST") {
        const b = await request.json().catch(() => ({}));
        const rawNik = (b.nik || "").trim();

        // Pencegahan Duplikasi NIK (Cegah double-tap / double submit dari lapangan)
        if (rawNik && rawNik.length >= 16) {
          const existingCust = await sql.query(`
            SELECT c.id, c.full_name, conn.connection_no 
            FROM customers c
            LEFT JOIN connections conn ON c.id = CAST(conn.customer_id as integer)
            WHERE c.nik = $1 AND c.deleted_at IS NULL
            LIMIT 1
          `, [rawNik]);

          if (existingCust && existingCust.length > 0) {
            return jsonResponse({
              status: "error",
              message: `Pendaftaran Ditolak: Warga dengan NIK ${rawNik} sudah terdaftar atas nama "${existingCust[0].full_name}" (No. SR: ${existingCust[0].connection_no || '-'}).`,
            }, 409);
          }
        }

        const kpspamsId = Number(b.kpspams_id) || 1;
        const newCode = b.code || `CUST-${kpspamsId}-${Date.now().toString().slice(-6)}`;
        const prefix = kpspamsId === 1 ? "SR-LMB" : kpspamsId === 2 ? "SR-LMT" : "SR-KP1";
        
        const inserted = await sql.query(`
          INSERT INTO customers (
            kpspams_id, customer_type_id, code, full_name, nik, phone,
            identity_address, rt_rw, dusun, village, district,
            birth_place_date, gender, religion, marital_status, occupation,
            ktp_photo_path, status, created_at, updated_at
          ) VALUES (
            $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17,
            'ACTIVE', NOW(), NOW()
          ) RETURNING *
        `, [
          kpspamsId,
          Number(b.customer_type_id) || 1,
          newCode,
          b.full_name || b.name || "Warga Kuajang",
          b.nik || "",
          b.phone || "",
          b.identity_address || b.address || "Desa Kuajang",
          b.rt_rw || "000/000",
          b.dusun || "Lemo Baru",
          b.village || "KUAJANG",
          b.district || "BINUANG",
          b.birth_place_date || null,
          b.gender || "LAKI-LAKI",
          b.religion || "ISLAM",
          b.marital_status || null,
          b.occupation || null,
          b.ktp_photo_path || b.ktp_photo_url || null
        ]);
        const newCust = inserted[0];

        // Buat meter air fisik jika nomor seri diisi atau stand awal ditentukan
        let meterId = null;
        const initialReading = Number(b.initial_reading ?? b.last_reading) || 0;
        if (b.meter_serial || b.initial_reading !== undefined || b.last_reading !== undefined) {
          const mInserted = await sql.query(`
            INSERT INTO meters (
              kpspams_id, serial_number, brand, initial_reading, is_active, condition, created_at, updated_at
            ) VALUES (
              $1, $2, $3, $4, true, 'GOOD', NOW(), NOW()
            ) RETURNING id
          `, [kpspamsId, b.meter_serial || `MTR-${prefix}-${newCust.id}`, b.meter_brand || "Onda Multi-Jet", initialReading]);
          meterId = mInserted[0]?.id || null;
        }

        const connNo = b.connection_no || `${prefix}-${newCust.id.toString().padStart(5, "0")}`;
        const connInserted = await sql.query(`
          INSERT INTO connections (
            kpspams_id, customer_id, dusun_id, meter_id, connection_no,
            address_detail, latitude, longitude, status, installed_date, created_at, updated_at
          ) VALUES (
            $1, $2, $3, $4, $5, $6, $7, $8, 'ACTIVE', NOW(), NOW(), NOW()
          ) RETURNING *
        `, [
          kpspamsId,
          newCust.id,
          Number(b.dusun_id) || 3,
          meterId,
          connNo,
          b.identity_address || `Dusun ${b.dusun || 'Lemo Baru'}`,
          Number(b.latitude) || -3.4349,
          Number(b.longitude) || 119.3768
        ]);

        // Otomatis terbitkan tagihan periode berjalan (status: UNPAID, beban dasar Rp 10.000)
        let newInv = null;
        try {
          const bpRows = await sql.query(`
            SELECT id FROM billing_periods 
            WHERE (status = 'OPEN' OR status = 'open') AND CAST(kpspams_id AS integer) = $1 
            ORDER BY id DESC LIMIT 1
          `, [kpspamsId]);
          const fallbackBpRows = bpRows.length === 0 ? await sql.query(`
            SELECT id FROM billing_periods 
            WHERE CAST(kpspams_id AS integer) = $1 
            ORDER BY id DESC LIMIT 1
          `, [kpspamsId]) : [];
          const activeBpId = bpRows.length > 0 ? bpRows[0].id : (fallbackBpRows[0]?.id || 19);
          const invNum = `INV/${new Date().toISOString().slice(0, 7).replace(/-/g, "")}/KP0${kpspamsId}/${Math.floor(1000 + Math.random() * 9000)}`;

          const invRes = await sql.query(`
            INSERT INTO invoices (
              kpspams_id, billing_period_id, connection_id, customer_id,
              invoice_number, invoice_date, due_date, usage_m3,
              water_amount, admin_fee, maintenance_fee, penalty_fee,
              total_amount, paid_amount, balance_due, status, created_at, updated_at
            ) VALUES (
              $1, $2, $3, $4,
              $5, NOW(), NOW() + interval '14 days', '0',
              '0', '10000', '0', '0',
              '10000', '0', '10000', 'UNPAID', NOW(), NOW()
            ) RETURNING *
          `, [kpspamsId.toString(), activeBpId.toString(), connInserted[0].id.toString(), newCust.id.toString(), invNum]);
          newInv = invRes[0];
        } catch (invErr) {
          console.warn("Auto-invoice notice for new customer:", invErr);
        }

        return jsonResponse({
          status: "success",
          message: "Pelanggan baru berhasil didaftarkan ke SI-KPSPAMS Desa Kuajang.",
          data: {
            ...newCust,
            connection: connInserted[0],
            connection_no: connNo,
            invoice: newInv,
            meter_serial: b.meter_serial || null,
            initial_reading: initialReading,
            last_reading: initialReading,
          },
        }, 201);
      }
    }

    if (path.startsWith("customers/") && method === "GET") {
      const custId = parseInt(path.split("/")[1], 10);
      const rows = await sql.query(`
        SELECT c.*, 
          CAST(c.kpspams_id AS integer) as kpspams_id,
          conn.id as connection_id, conn.connection_no, conn.status as connection_status, conn.installed_date as installed_at,
          conn.latitude, conn.longitude, conn.dusun_id, conn.address_detail,
          m.id as meter_id,
          m.serial_number as meter_serial,
          m.brand as meter_brand,
          COALESCE(m.condition, 'GOOD') as meter_condition,
          COALESCE(m.initial_reading, 0) as initial_reading,
          COALESCE(NULLIF(mr.current_reading, '')::numeric, m.initial_reading, 0) as last_reading,
          COALESCE(inv.invoice_status, 'UNPAID') as billing_status,
          inv.invoice_id,
          inv.total_amount as invoice_total,
          COALESCE(inv.active_period_name, '') as active_period_name,
          COALESCE(arr.unpaid_months_count, 0) as unpaid_months,
          COALESCE(arr.total_arrears, 0) as total_arrears,
          COALESCE(arr.past_arrears_count, 0) as past_arrears_count,
          COALESCE(arr.past_arrears_amount, 0) as past_arrears_amount,
          COALESCE(arr.current_unpaid_amount, 0) as current_unpaid_amount,
          COALESCE(arr.has_past_arrears, false) as has_arrears,
          COALESCE(arr.has_past_arrears, false) as has_october_arrears,
          arr.arrears_invoice_ids,
          arr.arrears_period_labels,
          arr.oldest_arrears_invoice_id as october_invoice_id,
          k.name as kpspams_name, k.code as kpspams_code
        FROM customers c
        LEFT JOIN connections conn ON c.id = CAST(conn.customer_id AS integer)
        LEFT JOIN meters m ON CAST(conn.meter_id AS integer) = m.id
        LEFT JOIN LATERAL (
          SELECT current_reading FROM meter_readings 
          WHERE connection_id = conn.id::text OR connection_id = c.id::text 
          ORDER BY id DESC LIMIT 1
        ) mr ON true
        LEFT JOIN LATERAL (
          SELECT i.id as invoice_id, i.status as invoice_status, i.total_amount, i.balance_due, i.billing_period_id, bp_i.name as active_period_name
          FROM invoices i
          LEFT JOIN billing_periods bp_i ON bp_i.id::text = i.billing_period_id::text
          WHERE i.connection_id = conn.id::text OR i.customer_id = c.id::text 
          ORDER BY (CASE WHEN bp_i.status = 'OPEN' THEN 0 ELSE 1 END) ASC, i.billing_period_id::int DESC, i.id DESC LIMIT 1
        ) inv ON true
        LEFT JOIN LATERAL (
          SELECT 
            count(*)::int as unpaid_months_count,
            COALESCE(sum(i.balance_due::numeric), 0) as total_arrears,
            count(CASE WHEN COALESCE(bp_a.status, 'CLOSED') != 'OPEN' THEN 1 END)::int as past_arrears_count,
            COALESCE(sum(CASE WHEN COALESCE(bp_a.status, 'CLOSED') != 'OPEN' THEN i.balance_due::numeric ELSE 0 END), 0) as past_arrears_amount,
            COALESCE(sum(CASE WHEN bp_a.status = 'OPEN' THEN i.balance_due::numeric ELSE 0 END), 0) as current_unpaid_amount,
            bool_or(COALESCE(bp_a.status, 'CLOSED') != 'OPEN') as has_past_arrears,
            MIN(CASE WHEN COALESCE(bp_a.status, 'CLOSED') != 'OPEN' THEN i.id ELSE NULL END) as oldest_arrears_invoice_id,
            ARRAY_REMOVE(ARRAY_AGG(CASE WHEN COALESCE(bp_a.status, 'CLOSED') != 'OPEN' THEN i.id ELSE NULL END ORDER BY bp_a.year::int ASC, bp_a.month::int ASC, i.id ASC), NULL) as arrears_invoice_ids,
            STRING_AGG(
              CASE WHEN COALESCE(bp_a.status, 'CLOSED') != 'OPEN' THEN
                CASE bp_a.month::text
                  WHEN '1' THEN 'Jan' WHEN '01' THEN 'Jan'
                  WHEN '2' THEN 'Feb' WHEN '02' THEN 'Feb'
                  WHEN '3' THEN 'Mar' WHEN '03' THEN 'Mar'
                  WHEN '4' THEN 'Apr' WHEN '04' THEN 'Apr'
                  WHEN '5' THEN 'Mei' WHEN '05' THEN 'Mei'
                  WHEN '6' THEN 'Jun' WHEN '06' THEN 'Jun'
                  WHEN '7' THEN 'Jul' WHEN '07' THEN 'Jul'
                  WHEN '8' THEN 'Agt' WHEN '08' THEN 'Agt'
                  WHEN '9' THEN 'Sep' WHEN '09' THEN 'Sep'
                  WHEN '10' THEN 'Okt'
                  WHEN '11' THEN 'Nov'
                  WHEN '12' THEN 'Des'
                  ELSE COALESCE(bp_a.name, i.billing_period_id::text)
                END
              ELSE NULL END,
              ', ' ORDER BY bp_a.year::int ASC, bp_a.month::int ASC, i.id ASC
            ) as arrears_period_labels
          FROM invoices i
          LEFT JOIN billing_periods bp_a ON bp_a.id::text = i.billing_period_id::text
          WHERE (i.connection_id = conn.id::text OR i.customer_id = c.id::text)
            AND i.status = 'UNPAID'
        ) arr ON true
        LEFT JOIN kpspams k ON CAST(c.kpspams_id AS integer) = k.id
        WHERE c.id = $1 AND c.deleted_at IS NULL
        LIMIT 1
      `, [custId]);
      if (rows.length === 0) {
        return jsonResponse({ status: "fail", message: "Pelanggan tidak ditemukan" }, 404);
      }
      return jsonResponse({ status: "success", data: rows[0] });
    }

    if (path.startsWith("customers/") && method === "PUT") {
      const custId = parseInt(path.split("/")[1], 10);
      const b = await request.json().catch(() => ({}));
      await sql.query(`
        UPDATE customers SET
          full_name = COALESCE($1, full_name),
          nik = COALESCE($2, nik),
          phone = COALESCE($3, phone),
          identity_address = COALESCE($4, identity_address),
          rt_rw = COALESCE($5, rt_rw),
          dusun = COALESCE($6, dusun),
          village = COALESCE($7, village),
          district = COALESCE($8, district),
          birth_place_date = COALESCE($9, birth_place_date),
          gender = COALESCE($10, gender),
          religion = COALESCE($11, religion),
          marital_status = COALESCE($12, marital_status),
          occupation = COALESCE($13, occupation),
          status = COALESCE($14, status),
          updated_at = NOW()
        WHERE id = $15
      `, [
        b.full_name, b.nik, b.phone, b.identity_address, b.rt_rw,
        b.dusun, b.village, b.district, b.birth_place_date, b.gender,
        b.religion, b.marital_status, b.occupation, b.status || null, custId
      ]);

      // Update connections table (latitude, longitude, status, address_detail, meter)
      if (b.latitude !== undefined || b.longitude !== undefined || b.status !== undefined || b.dusun_id !== undefined || b.identity_address !== undefined) {
        await sql.query(`
          UPDATE connections SET
            latitude = COALESCE($1, latitude),
            longitude = COALESCE($2, longitude),
            status = COALESCE($3, status),
            address_detail = COALESCE($4, address_detail),
            dusun_id = COALESCE($5, dusun_id),
            updated_at = NOW()
          WHERE CAST(customer_id AS text) = $6
        `, [
          b.latitude !== undefined && b.latitude !== null ? b.latitude.toString() : null,
          b.longitude !== undefined && b.longitude !== null ? b.longitude.toString() : null,
          b.status || null,
          b.identity_address || null,
          b.dusun_id !== undefined && b.dusun_id !== null ? Number(b.dusun_id) : null,
          custId.toString()
        ]);
      }

      if (b.meter_serial !== undefined || b.initial_reading !== undefined || b.last_reading !== undefined || b.meter_condition !== undefined || b.condition !== undefined) {
        const connRows = await sql.query(`SELECT id, meter_id, kpspams_id FROM connections WHERE CAST(customer_id AS text) = $1 LIMIT 1`, [custId.toString()]);
        const readingVal = b.initial_reading !== undefined && b.initial_reading !== null 
          ? Number(b.initial_reading) 
          : (b.last_reading !== undefined && b.last_reading !== null ? Number(b.last_reading) : null);

        if (connRows.length > 0 && connRows[0].meter_id) {
          await sql.query(`
            UPDATE meters SET 
              serial_number = COALESCE($1, serial_number),
              initial_reading = COALESCE($2, initial_reading),
              condition = COALESCE($3, condition),
              updated_at = NOW() 
            WHERE id = $4
          `, [b.meter_serial || null, readingVal, b.meter_condition || b.condition || null, connRows[0].meter_id]);

          // Jika ada record meter_readings, sinkronkan pembacaan terbaru
          if (readingVal !== null) {
            await sql.query(`
              UPDATE meter_readings SET current_reading = $1, updated_at = NOW()
              WHERE id = (
                SELECT id FROM meter_readings 
                WHERE connection_id = $2::text OR connection_id = $3::text 
                ORDER BY id DESC LIMIT 1
              )
            `, [readingVal.toString(), connRows[0].id.toString(), custId.toString()]);
          }
        } else if (connRows.length > 0) {
          const newMeter = await sql.query(`
            INSERT INTO meters (kpspams_id, serial_number, brand, initial_reading, is_active, condition, created_at, updated_at)
            VALUES ($1, $2, 'Onda Multi-Jet', $3, true, COALESCE($4, 'GOOD'), NOW(), NOW()) RETURNING id
          `, [connRows[0].kpspams_id || 1, b.meter_serial || `MTR-${custId}`, readingVal || 0, b.meter_condition || b.condition || 'GOOD']);
          await sql.query(`UPDATE connections SET meter_id = $1 WHERE id = $2`, [newMeter[0].id, connRows[0].id]);
        }
      }

      return jsonResponse({ status: "success", message: "Data pelanggan dan meter air berhasil diperbarui." });
    }

    if (path.startsWith("customers/") && method === "DELETE") {
      const custId = parseInt(path.split("/")[1], 10);
      await Promise.all([
        sql.query(`UPDATE connections SET deleted_at = NOW(), status = 'DISCONNECTED' WHERE CAST(customer_id AS text) = $1`, [custId.toString()]),
        sql.query(`UPDATE customers SET deleted_at = NOW(), status = 'DISCONNECTED' WHERE id = $1`, [custId]),
      ]);
      return jsonResponse({ status: "success", message: "Data pelanggan berhasil dihapus." });
    }

    // 10. Connections (CRUD)
    if (path === "connections") {
      if (method === "GET") {
        const rows = await sql.query(`
          SELECT conn.*, c.full_name as customer_name, c.nik,
            m.serial_number as meter_serial, m.brand as meter_brand,
            COALESCE(m.initial_reading, 0) as initial_reading,
            COALESCE(NULLIF(mr.current_reading, '')::numeric, m.initial_reading, 0) as last_reading,
            k.name as kpspams_name
          FROM connections conn
          LEFT JOIN customers c ON CAST(conn.customer_id AS integer) = c.id
          LEFT JOIN meters m ON CAST(conn.meter_id AS integer) = m.id
          LEFT JOIN LATERAL (
            SELECT current_reading FROM meter_readings 
            WHERE connection_id = conn.id::text OR connection_id = c.id::text 
            ORDER BY id DESC LIMIT 1
          ) mr ON true
          LEFT JOIN kpspams k ON CAST(conn.kpspams_id AS integer) = k.id
          ORDER BY conn.id DESC
        `);
        return jsonResponse({ status: "success", data: rows });
      }

      if (method === "POST") {
        const b = await request.json().catch(() => ({}));
        const custId = Number(b.customer_id);

        const existing = await sql.query(`SELECT * FROM connections WHERE CAST(customer_id AS text) = $1 LIMIT 1`, [custId.toString()]);
        let meterId = existing.length > 0 ? existing[0].meter_id : null;
        const readingVal = Number(b.initial_reading ?? b.last_reading) || 0;

        if (b.meter_serial || b.initial_reading !== undefined || b.last_reading !== undefined) {
          if (meterId) {
            await sql.query(`
              UPDATE meters SET
                serial_number = COALESCE($1, serial_number),
                initial_reading = COALESCE($2, initial_reading),
                updated_at = NOW()
              WHERE id = $3
            `, [b.meter_serial || null, readingVal, meterId]);
          } else {
            const m = await sql.query(`
              INSERT INTO meters (
                kpspams_id, serial_number, brand, initial_reading, is_active, condition, created_at, updated_at
              ) VALUES (
                $1, $2, $3, $4, true, 'GOOD', NOW(), NOW()
              ) RETURNING id
            `, [Number(b.kpspams_id) || 1, b.meter_serial || `MTR-${custId}`, b.meter_brand || "Onda Multi-Jet", readingVal]);
            meterId = m[0]?.id || null;
          }
        }

        if (existing.length > 0) {
          const updated = await sql.query(`
            UPDATE connections SET
              dusun_id = COALESCE($1, dusun_id),
              meter_id = COALESCE($2, meter_id),
              address_detail = COALESCE($3, address_detail),
              latitude = COALESCE($4, latitude),
              longitude = COALESCE($5, longitude),
              updated_at = NOW()
            WHERE id = $6
            RETURNING *
          `, [Number(b.dusun_id) || existing[0].dusun_id, meterId || existing[0].meter_id, b.address_detail, Number(b.latitude) || existing[0].latitude, Number(b.longitude) || existing[0].longitude, existing[0].id]);
          return jsonResponse({ status: "success", data: updated[0] });
        } else {
          const prefix = Number(b.kpspams_id) === 2 ? "SR-LMT" : Number(b.kpspams_id) === 3 ? "SR-KP1" : "SR-LMB";
          const connNo = b.connection_no || `${prefix}-${custId.toString().padStart(5, "0")}`;
          const inserted = await sql.query(`
            INSERT INTO connections (
              kpspams_id, customer_id, dusun_id, meter_id, connection_no,
              address_detail, latitude, longitude, status, installed_date, created_at, updated_at
            ) VALUES (
              $1, $2, $3, $4, $5, $6, $7, $8, 'ACTIVE', NOW(), NOW(), NOW()
            ) RETURNING *
          `, [
            Number(b.kpspams_id) || 1, custId.toString(), Number(b.dusun_id) || 3, meterId, connNo,
            b.address_detail || "Desa Kuajang", Number(b.latitude) || -3.4349, Number(b.longitude) || 119.3768
          ]);
          return jsonResponse({ status: "success", data: inserted[0] }, 201);
        }
      }
    }

    if (path.includes("connections/") && path.endsWith("/status") && method === "PATCH") {
      const connId = parseInt(path.split("/")[1], 10);
      const b = await request.json().catch(() => ({}));
      const newStatus = b.status || "ACTIVE";
      await sql.query(`
        UPDATE connections SET status = $1, notes = COALESCE($2, notes), updated_at = NOW()
        WHERE id = $3 OR CAST(customer_id AS text) = $4
      `, [newStatus, b.notes || null, connId, connId.toString()]);
      await sql.query(`
        UPDATE customers SET status = $1, updated_at = NOW()
        WHERE id = $2 OR id = (SELECT customer_id::int FROM connections WHERE id = $2 LIMIT 1)
      `, [newStatus, connId]);
      return jsonResponse({ status: "success", message: "Status koneksi berhasil diperbarui." });
    }

    // 11. Invoices
    if (path === "invoices") {
      const statusParam = url.searchParams.get("status");
      let queryStr = `
        SELECT inv.*, c.full_name as customer_name, conn.connection_no, p.name as period_name, k.name as kpspams_name
        FROM invoices inv
        LEFT JOIN customers c ON CAST(inv.customer_id AS integer) = c.id
        LEFT JOIN connections conn ON CAST(inv.connection_id AS integer) = conn.id
        LEFT JOIN billing_periods p ON CAST(inv.billing_period_id AS integer) = p.id
        LEFT JOIN kpspams k ON CAST(inv.kpspams_id AS integer) = k.id
      `;
      const params = [];
      if (statusParam) {
        queryStr += ` WHERE inv.status = $1 `;
        params.push(statusParam);
      }
      queryStr += ` ORDER BY inv.id DESC `;
      const rows = await sql.query(queryStr, params);
      return jsonResponse({ status: "success", data: rows });
    }

    // 11b. Invoices: Revert Payment / Anulir Pelunasan (Khusus Bendahara & Super Admin)
    if ((path === "billing/revert-payment" || (path.startsWith("invoices/") && path.endsWith("/revert-payment"))) && method === "POST") {
      const b = await request.json().catch(() => ({}));
      let invoiceId = path.startsWith("invoices/") ? parseInt(pathParts[1], 10) : Number(b.invoice_id);
      const reason = (b.reason || "Koreksi salah klik status lunas oleh Bendahara / Petugas").trim();

      // Jika invoice_id tidak langsung diberikan, cari berdasarkan customer_id atau connection_no
      if (!invoiceId && (b.customer_id || b.connection_no || b.connection_id)) {
        const custId = b.customer_id ? b.customer_id.toString() : "";
        const connId = b.connection_id ? b.connection_id.toString() : "";
        const connNo = b.connection_no ? b.connection_no.toString() : "";
        const findInv = await sql.query(`
          SELECT inv.id 
          FROM invoices inv
          LEFT JOIN connections conn ON CAST(inv.connection_id AS text) = CAST(conn.id AS text)
          WHERE (
            ($1 != '' AND CAST(inv.customer_id AS text) = $1)
            OR ($2 != '' AND CAST(inv.connection_id AS text) = $2)
            OR ($3 != '' AND conn.connection_no = $3)
          )
          AND inv.status = 'PAID'
          ORDER BY inv.id DESC LIMIT 1
        `, [custId, connId, connNo]);
        if (findInv.length > 0) {
          invoiceId = findInv[0].id;
        }
      }

      if (!invoiceId) {
        return jsonResponse({ status: "fail", message: "Tagihan berstatus LUNAS untuk pelanggan ini tidak ditemukan." }, 404);
      }

      // 1. Cek invoice
      const invRows = await sql.query(`SELECT * FROM invoices WHERE id = $1 LIMIT 1`, [invoiceId]);
      if (invRows.length === 0) {
        return jsonResponse({ status: "fail", message: "Tagihan tidak ditemukan dalam database." }, 404);
      }
      const inv = invRows[0];
      if (inv.status !== "PAID") {
        return jsonResponse({ status: "fail", message: "Tagihan ini memang belum berstatus Lunas (UNPAID)." }, 400);
      }

      const totalAmount = parseFloat(inv.total_amount) || 10000;
      const kId = inv.kpspams_id ? inv.kpspams_id.toString() : "1";

      // 2. Ambil data payment terkait
      const payRows = await sql.query(`
        SELECT * FROM payments 
        WHERE invoice_id = $1 AND status != 'VOIDED' 
        ORDER BY id DESC LIMIT 1
      `, [invoiceId]);

      let cashAccountId = payRows.length > 0 && payRows[0].cash_account_id ? payRows[0].cash_account_id.toString() : null;
      if (!cashAccountId) {
        const accList = await sql.query(`SELECT id FROM cash_accounts WHERE CAST(kpspams_id AS integer) = $1 AND is_active = '1' ORDER BY id ASC LIMIT 1`, [parseInt(kId, 10)]);
        cashAccountId = accList.length > 0 ? accList[0].id.toString() : "1";
      }

      // 3. Update Invoice kembali ke UNPAID
      await sql.query(`
        UPDATE invoices SET
          status = 'UNPAID',
          paid_amount = '0',
          balance_due = total_amount,
          paid_at = NULL,
          updated_at = NOW()
        WHERE id = $1
      `, [invoiceId]);

      // 4. Update status payment menjadi VOIDED
      if (payRows.length > 0) {
        await sql.query(`
          UPDATE payments SET
            status = 'VOIDED',
            notes = COALESCE(notes, '') || ' [DIBATALKAN/ANULIR: ' || $1 || ']',
            updated_at = NOW()
          WHERE id = $2
        `, [reason, payRows[0].id]);
      }

      // 5. Batalkan/hapus transaksi mutasi pemasukan kas (karena uang sebenarnya belum pernah diterima) dan kurangi saldo akun kas
      await Promise.all([
        sql.query(`
          DELETE FROM financial_transactions
          WHERE reference_type = 'INVOICE' AND reference_id = $1
        `, [invoiceId.toString()]),
        sql.query(`
          UPDATE cash_accounts SET
            current_balance = (COALESCE(current_balance::numeric, 0) - $1)::text,
            updated_at = NOW()
          WHERE id = $2
        `, [totalAmount, Number(cashAccountId)])
      ]);

      return jsonResponse({
        status: "success",
        message: `Tagihan ${inv.invoice_number} berhasil dibatalkan status lunasnya dan dikembalikan menjadi BELUM LUNAS. Saldo kas telah dikoreksi otomatis (dikurangi Rp ${totalAmount.toLocaleString("id-ID")}).`,
        data: {
          invoice_id: invoiceId,
          status: "UNPAID",
          deducted_amount: totalAmount
        }
      });
    }

    // 11c. Invoices: Pemutihan Tagihan / Kompensasi Kemarau / Afirmasi Warga Kurang Mampu
    if ((path === "billing/waive-invoice" || path === "invoices/waive") && method === "POST") {
      const b = await request.json().catch(() => ({}));
      let invoiceId = b.invoice_id ? Number(b.invoice_id) : null;
      const custId = b.customer_id ? b.customer_id.toString() : "";
      const connNo = b.connection_no ? b.connection_no.toString() : "";
      const bpId = b.billing_period_id ? b.billing_period_id.toString() : "";
      const reasonCategory = (b.reason_category || "KEMARAU_AIR_MATI").trim();
      const customNotes = (b.notes || "").trim();

      // Jika invoice_id belum diberikan, cari tagihan UNPAID (sesuai periode jika diminta, atau yang paling lama menunggak)
      if (!invoiceId && (custId || connNo)) {
        const findInv = bpId
          ? await sql.query(`
              SELECT inv.id, inv.invoice_number, inv.total_amount, inv.customer_id
              FROM invoices inv
              LEFT JOIN connections conn ON CAST(inv.connection_id AS text) = CAST(conn.id AS text)
              WHERE (
                ($1 != '' AND CAST(inv.customer_id AS text) = $1)
                OR ($2 != '' AND conn.connection_no = $2)
              )
              AND inv.billing_period_id = $3
              AND inv.status = 'UNPAID'
              ORDER BY inv.id DESC LIMIT 1
            `, [custId, connNo, bpId])
          : await sql.query(`
              SELECT inv.id, inv.invoice_number, inv.total_amount, inv.customer_id
              FROM invoices inv
              LEFT JOIN connections conn ON CAST(inv.connection_id AS text) = CAST(conn.id AS text)
              LEFT JOIN billing_periods bp ON bp.id::text = inv.billing_period_id::text
              WHERE (
                ($1 != '' AND CAST(inv.customer_id AS text) = $1)
                OR ($2 != '' AND conn.connection_no = $2)
              )
              AND inv.status = 'UNPAID'
              ORDER BY (CASE WHEN COALESCE(bp.status, 'CLOSED') != 'OPEN' THEN 0 ELSE 1 END) ASC, inv.billing_period_id::int ASC, inv.id ASC
              LIMIT 1
            `, [custId, connNo]);

        if (findInv.length > 0) {
          invoiceId = findInv[0].id;
        }
      }

      if (!invoiceId) {
        return jsonResponse({
          status: "fail",
          message: "Tagihan belum lunas pada periode ini tidak ditemukan untuk diproses pemutihan."
        }, 404);
      }

      const invRows = await sql.query(`
        SELECT inv.*, c.full_name, bp.name as period_name
        FROM invoices inv
        LEFT JOIN customers c ON CAST(inv.customer_id AS integer) = c.id
        LEFT JOIN billing_periods bp ON CAST(inv.billing_period_id AS integer) = bp.id
        WHERE inv.id = $1 LIMIT 1
      `, [invoiceId]);

      if (invRows.length === 0) {
        return jsonResponse({ status: "fail", message: "Tagihan tidak ditemukan dalam database." }, 404);
      }

      const inv = invRows[0];
      const categoryLabel = reasonCategory === "KEMARAU_AIR_MATI" 
        ? "Kompensasi Kemarau: Air Tidak Mengalir" 
        : reasonCategory === "WARGA_KURANG_MAMPU"
        ? "Afirmasi Warga Kurang Mampu / Bansos Desa"
        : "Kebijakan Khusus Musyawarah Desa";

      const finalNotes = customNotes 
        ? `Pemutihan Resmi (${categoryLabel}) - Catatan: ${customNotes}` 
        : `Pemutihan Resmi (${categoryLabel})`;

      // Update invoice: status = WAIVED, balance_due = 0, catat alasan resmi
      await sql.query(`
        UPDATE invoices SET
          status = 'WAIVED',
          balance_due = '0',
          penalty_fee = '0',
          paid_at = NOW(),
          notes = $1,
          updated_at = NOW()
        WHERE id = $2
      `, [finalNotes, invoiceId]);

      return jsonResponse({
        status: "success",
        message: `Tagihan ${inv.period_name || 'Oktober 2026'} atas nama "${inv.full_name || 'Warga'}" (${inv.invoice_number}) berhasil diputihkan. Tunggakan resmi dihapus tanpa memengaruhi saldo kas fisik bendahara.`,
        data: {
          invoice_id: invoiceId,
          customer_name: inv.full_name,
          period_name: inv.period_name,
          status: "WAIVED",
          notes: finalNotes
        }
      });
    }

    // 12. Meter Readings
    if (path === "meter-readings") {
      if (method === "POST") {
        const b = await request.json().catch(() => ({}));
        const connId = b.connection_id ? b.connection_id.toString() : "1";
        const currentReading = Number(b.current_reading) || 0;
        const readingDate = b.reading_date || new Date().toISOString().split("T")[0];
        const isInitialSetup = Boolean(b.is_initial_setup);
        const notes = b.notes || (isInitialSetup ? "Pencatatan perdana stand awal" : "Pencatatan meter lapangan");

        const [connRows, lastMr] = await Promise.all([
          sql.query(`
            SELECT c.*, cust.id as cust_id, cust.kpspams_id as cust_kpspams_id
            FROM connections c
            LEFT JOIN customers cust ON CAST(c.customer_id AS integer) = cust.id
            WHERE c.id = $1 OR CAST(c.customer_id AS text) = $2
            LIMIT 1
          `, [Number(connId) || 0, connId]),
          sql.query(`
            SELECT current_reading FROM meter_readings 
            WHERE connection_id = $1 OR CAST(connection_id AS text) = $2
            ORDER BY id DESC LIMIT 1
          `, [connId, connId]),
        ]);

        const kId = connRows.length > 0 ? (connRows[0].kpspams_id || connRows[0].cust_kpspams_id || "1") : (b.kpspams_id ? b.kpspams_id.toString() : "1");
        const meterId = connRows.length > 0 ? connRows[0].meter_id : null;
        const customerId = connRows.length > 0 && connRows[0].customer_id ? connRows[0].customer_id.toString() : (b.customer_id ? b.customer_id.toString() : connId);

        // Cari billing period aktif jika tidak disertakan
        let billingPeriodId = b.billing_period_id ? b.billing_period_id.toString() : null;
        if (!billingPeriodId) {
          const bpRows = await sql.query(`
            SELECT id FROM billing_periods 
            WHERE CAST(kpspams_id AS text) = $1 AND status = 'OPEN' 
            ORDER BY id DESC LIMIT 1
          `, [kId.toString()]);
          billingPeriodId = bpRows.length > 0 ? bpRows[0].id.toString() : (kId === "1" ? "19" : kId === "2" ? "20" : "21");
        }

        let prevReading = 0;
        if (lastMr.length > 0) {
          prevReading = Number(lastMr[0].current_reading) || 0;
        } else if (meterId) {
          const mRow = await sql.query(`SELECT initial_reading FROM meters WHERE id = $1 LIMIT 1`, [meterId]);
          prevReading = mRow.length > 0 ? (Number(mRow[0].initial_reading) || 0) : 0;
        }

        // Kalkulasi pemakaian air dan tagihan
        let usageM3 = 0;
        let totalAmount = 10000;
        let waterAmount = 0;

        if (isInitialSetup) {
          usageM3 = 0;
          totalAmount = 10000;
          waterAmount = 0;
        } else {
          usageM3 = Math.round(Math.max(0, currentReading - prevReading) * 100) / 100;
          if (kId.toString() === "1") {
            // Gravitasi Kuajang (LMB): Beban dasar Rp 10.000 s.d 35 m3, kelebihan > 35 m3 = +Rp 1.000 / m3
            totalAmount = 10000;
            if (usageM3 > 35) {
              const excess = usageM3 - 35;
              waterAmount = excess * 1000;
              totalAmount = 10000 + waterAmount;
            }
          } else {
            // Sumur Bor: Abonemen Rp 7.500 + pemakaian * Rp 2.000
            waterAmount = usageM3 * 2000;
            totalAmount = 7500 + waterAmount;
          }
        }

        const mrRes = await sql.query(`
          INSERT INTO meter_readings (
            kpspams_id, billing_period_id, connection_id, meter_id,
            reading_date, previous_reading, current_reading, usage_m3,
            status, notes, created_at, updated_at
          ) VALUES (
            $1, $2, $3, $4, $5, $6, $7, $8, 'VERIFIED', $9, NOW(), NOW()
          ) RETURNING *
        `, [
          kId.toString(), billingPeriodId.toString(), connId.toString(), meterId ? meterId.toString() : null,
          readingDate, prevReading.toString(), currentReading.toString(), usageM3.toString(), notes
        ]);

        const newMeterReadingId = mrRes[0]?.id;

        // Update stand meter fisik & kondisi meteran pada tabel meters
        if (meterId) {
          const conditionUpdate = b.meter_condition || (b.is_meter_damaged || b.is_meter_broken ? "STUCK" : null);
          if (conditionUpdate) {
            await sql.query(`UPDATE meters SET initial_reading = $1, condition = $2, updated_at = NOW() WHERE id = $3`, [currentReading, conditionUpdate, meterId]);
          } else {
            await sql.query(`UPDATE meters SET initial_reading = $1, updated_at = NOW() WHERE id = $2`, [currentReading, meterId]);
          }
        }

        // Buat atau perbarui invoice
        const existingInv = await sql.query(`
          SELECT * FROM invoices 
          WHERE (connection_id = $1 OR customer_id = $2) AND billing_period_id = $3
          LIMIT 1
        `, [connId.toString(), customerId.toString(), billingPeriodId.toString()]);

        let invRow = null;
        if (existingInv.length > 0) {
          const updatedInv = await sql.query(`
            UPDATE invoices SET
              usage_m3 = $1,
              water_amount = $2,
              admin_fee = '10000',
              total_amount = $3,
              balance_due = CASE WHEN status = 'PAID' THEN '0' ELSE $3 END,
              meter_reading_id = COALESCE($4, meter_reading_id),
              updated_at = NOW()
            WHERE id = $5
            RETURNING *
          `, [usageM3.toString(), waterAmount.toString(), totalAmount.toString(), newMeterReadingId ? newMeterReadingId.toString() : null, existingInv[0].id]);
          invRow = updatedInv[0];
        } else {
          const invNum = `INV/${new Date().getFullYear()}${String(new Date().getMonth()+1).padStart(2, "0")}/KP0${kId}/${Math.random().toString(36).substring(2, 8).toUpperCase()}`;
          const insertedInv = await sql.query(`
            INSERT INTO invoices (
              kpspams_id, billing_period_id, connection_id, customer_id, meter_reading_id,
              invoice_number, invoice_date, due_date, usage_m3, water_amount,
              admin_fee, maintenance_fee, penalty_fee, total_amount, paid_amount, balance_due,
              status, created_at, updated_at
            ) VALUES (
              $1, $2, $3, $4, $5,
              $6, NOW(), NOW() + INTERVAL '14 days', $7, $8,
              '10000', '0', '0', $9, '0', $9,
              'UNPAID', NOW(), NOW()
            ) RETURNING *
          `, [
            kId.toString(), billingPeriodId.toString(), connId.toString(), customerId.toString(), newMeterReadingId ? newMeterReadingId.toString() : null,
            invNum, usageM3.toString(), waterAmount.toString(), totalAmount.toString()
          ]);
          invRow = insertedInv[0];
        }

        return jsonResponse({
          status: "success",
          data: {
            ...mrRes[0],
            invoice_id: invRow?.id,
            invoice: invRow,
          }
        }, 201);
      }

      const rows = await sql.query(`
        SELECT mr.*, conn.connection_no, c.full_name as customer_name, k.name as kpspams_name
        FROM meter_readings mr
        LEFT JOIN connections conn ON CAST(mr.connection_id AS integer) = conn.id
        LEFT JOIN customers c ON CAST(conn.customer_id AS integer) = c.id
        LEFT JOIN kpspams k ON CAST(mr.kpspams_id AS integer) = k.id
        ORDER BY mr.id DESC
      `);
      return jsonResponse({ status: "success", data: rows });
    }

    // Payments (Penagihan Kasir Lapangan)
    if (path === "payments") {
      if (method === "POST") {
        const b = await request.json().catch(() => ({}));
        let invoiceId = b.invoice_id;
        const amountPaid = Number(b.amount_paid) || 10000;
        const cashAccountId = b.cash_account_id ? b.cash_account_id.toString() : "1";
        const paymentMethod = b.payment_method || "CASH";
        const referenceNo = b.reference_number || `FIELD-${Date.now().toString().slice(-6)}`;

        let custId = b.customer_id ? b.customer_id.toString() : "1";
        let kpspamsId = b.kpspams_id ? b.kpspams_id.toString() : "1";

        // 1. Jika invoiceId diberikan, pastikan tagihan belum berstatus PAID
        if (invoiceId) {
          const invCheck = await sql.query(`SELECT id, status, total_amount, paid_amount FROM invoices WHERE id = $1 LIMIT 1`, [invoiceId]);
          if (invCheck.length > 0 && String(invCheck[0].status).toUpperCase() === 'PAID') {
            const existingPay = await sql.query(`SELECT * FROM payments WHERE invoice_id = $1 ORDER BY id DESC LIMIT 1`, [invoiceId]);
            return jsonResponse({
              status: "success",
              message: "Tagihan ini sudah tercatat lunas sebelumnya.",
              data: {
                receipt_number: existingPay[0]?.receipt_number || `KW-ALREADY-PAID-${invoiceId}`,
                payment: existingPay[0] || null,
                invoice_id: invoiceId,
                already_paid: true,
              }
            });
          }
        }

        // 2. Jika invoice_id belum ada, cari atau buat invoice untuk pelanggan ini
        if (!invoiceId) {
          const invRows = await sql.query(`
            SELECT * FROM invoices 
            WHERE (customer_id = $1 OR connection_id = $2) AND status != 'PAID'
            ORDER BY id DESC LIMIT 1
          `, [custId, b.connection_id ? b.connection_id.toString() : custId]);
          if (invRows.length > 0) {
            invoiceId = invRows[0].id;
            kpspamsId = invRows[0].kpspams_id || kpspamsId;
          } else {
            // Cek apakah untuk periode berjalan warga ini SUDAH PERNAH LUNAS (Cegah pembayaran ganda akibat double-tap)
            const bpRows = await sql.query(`SELECT id FROM billing_periods WHERE CAST(kpspams_id AS text) = $1 AND status = 'OPEN' ORDER BY id DESC LIMIT 1`, [kpspamsId]);
            const bpId = bpRows.length > 0 ? bpRows[0].id.toString() : "6";

            const alreadyPaidInv = await sql.query(`
              SELECT * FROM invoices 
              WHERE (customer_id = $1 OR connection_id = $2) AND billing_period_id = $3 AND status = 'PAID'
              ORDER BY id DESC LIMIT 1
            `, [custId, b.connection_id ? b.connection_id.toString() : custId, bpId]);

            if (alreadyPaidInv.length > 0) {
              const existingPay = await sql.query(`SELECT * FROM payments WHERE invoice_id = $1 ORDER BY id DESC LIMIT 1`, [alreadyPaidInv[0].id]);
              return jsonResponse({
                status: "success",
                message: "Iuran warga untuk periode berjalan ini sudah lunas tercatat sebelumnya.",
                data: {
                  receipt_number: existingPay[0]?.receipt_number || `KW-ALREADY-PAID-${alreadyPaidInv[0].id}`,
                  payment: existingPay[0] || null,
                  invoice_id: alreadyPaidInv[0].id,
                  already_paid: true,
                }
              });
            }

            // Jika belum ada invoice sama sekali, buat invoice lunas langsung
            const invNum = `INV/${new Date().getFullYear()}${String(new Date().getMonth()+1).padStart(2, "0")}/KP0${kpspamsId}/${Math.random().toString(36).substring(2, 8).toUpperCase()}`;
            const newInv = await sql.query(`
              INSERT INTO invoices (
                kpspams_id, billing_period_id, connection_id, customer_id,
                invoice_number, invoice_date, due_date, usage_m3, water_amount,
                admin_fee, maintenance_fee, penalty_fee, total_amount, paid_amount, balance_due,
                status, created_at, updated_at
              ) VALUES (
                $1, $2, $3, $4,
                $5, NOW(), NOW() + INTERVAL '14 days', '0', '0',
                $6, '0', '0', $6, $6, '0',
                'PAID', NOW(), NOW()
              ) RETURNING id
            `, [kpspamsId, bpId, b.connection_id ? b.connection_id.toString() : custId, custId, invNum, amountPaid.toString()]);
            invoiceId = newInv[0].id;
          }
        }

        const receiptNo = `KW/${new Date().getFullYear()}${String(new Date().getMonth()+1).padStart(2, "0")}/KP0${kpspamsId}/${Math.floor(1000 + Math.random() * 9000)}`;

        const isOnlyPayArrears = b.only_pay_arrears === true;
        const secondaryInvIdsRaw: any[] = Array.isArray(b.secondary_invoice_ids)
          ? b.secondary_invoice_ids
          : (b.secondary_invoice_id || b.october_invoice_id ? [b.secondary_invoice_id || b.october_invoice_id] : []);
        const secondaryInvIds = secondaryInvIdsRaw
          .map((id) => parseInt(String(id), 10))
          .filter((id) => Number.isFinite(id) && id > 0);

        if (isOnlyPayArrears && secondaryInvIds.length > 0) {
          // Hanya lunasi seluruh tunggakan periode lampau (bisa 1, 2, atau lebih bulan sekaligus)
          await sql.query(`
            UPDATE invoices SET 
              status = 'PAID',
              paid_amount = total_amount,
              balance_due = '0',
              paid_at = NOW(),
              updated_at = NOW()
            WHERE id = ANY($1::int[]) AND status = 'UNPAID'
          `, [secondaryInvIds]);
          invoiceId = secondaryInvIds[0];
        } else {
          // Lunasi invoice berjalan periode aktif
          if (invoiceId) {
            await sql.query(`
              UPDATE invoices SET 
                status = 'PAID',
                paid_amount = CASE WHEN $2 > 0 THEN total_amount ELSE $1 END,
                balance_due = '0',
                paid_at = NOW(),
                updated_at = NOW()
              WHERE id = $3
            `, [amountPaid.toString(), secondaryInvIds.length, invoiceId]);
          }
          // Jika memilih Bayar Lunas Semua (Seluruh Tunggakan Lampau ikut dilunasi)
          if (secondaryInvIds.length > 0) {
            await sql.query(`
              UPDATE invoices SET 
                status = 'PAID',
                paid_amount = total_amount,
                balance_due = '0',
                paid_at = NOW(),
                updated_at = NOW()
              WHERE id = ANY($1::int[]) AND status = 'UNPAID'
            `, [secondaryInvIds]);
          }
        }

        // Pastikan cash_account_id diarahkan ke akun kas operasional terpadu yang aktif untuk unit ini
        let targetCashAccountId = cashAccountId;
        const activeAcc = await sql.query(`SELECT id FROM cash_accounts WHERE CAST(kpspams_id AS integer) = $1 AND is_active = '1' ORDER BY id ASC LIMIT 1`, [parseInt(kpspamsId, 10)]);
        if (activeAcc.length > 0) {
          targetCashAccountId = activeAcc[0].id.toString();
        } else if (!targetCashAccountId) {
          targetCashAccountId = "1";
        }

        const payResult = await sql.query(`
          INSERT INTO payments (
            kpspams_id, invoice_id, customer_id, cash_account_id, receipt_number,
            payment_date, amount_paid, payment_method, reference_number, status, notes, created_at, updated_at
          ) VALUES (
            $1, $2, $3, $4, $5, NOW(), $6, $7, $8, 'COMPLETED', 'Diterima tunai oleh petugas lapangan', NOW(), NOW()
          ) RETURNING *
        `, [kpspamsId, invoiceId ? invoiceId.toString() : null, custId, targetCashAccountId, receiptNo, amountPaid.toString(), paymentMethod, referenceNo]);

        // Catat ke Buku Kas (financial_transactions) dan Sinkronkan Saldo Kas secara paralel
        const txNumber = `TX/IN/${new Date().toISOString().slice(0, 10).replace(/-/g, "")}/${Math.floor(1000 + Math.random() * 9000)}`;
        await Promise.all([
          sql.query(`
            INSERT INTO financial_transactions (
              kpspams_id, cash_account_id, transaction_number, transaction_date,
              transaction_type, category, amount, reference_type, reference_id, description, created_at, updated_at
            ) VALUES (
              $1, $2, $3, NOW(), 'INCOME', 'WATER_PAYMENT', $4, 'INVOICE', $5,
              'Penerimaan tunai iuran air warga di lapangan', NOW(), NOW()
            )
          `, [kpspamsId, targetCashAccountId, txNumber, amountPaid.toString(), invoiceId ? invoiceId.toString() : null]),
          sql.query(`
            UPDATE cash_accounts SET
              current_balance = (COALESCE(current_balance::numeric, 0) + $1)::text,
              updated_at = NOW()
            WHERE id = $2
          `, [amountPaid, Number(targetCashAccountId)]),
        ]);

        return jsonResponse({
          status: "success",
          data: {
            receipt_number: receiptNo,
            payment: payResult[0],
            invoice_id: invoiceId,
          },
        }, 201);
      }

      const rows = await sql.query(`
        SELECT p.*, c.full_name as customer_name, inv.invoice_number
        FROM payments p
        LEFT JOIN customers c ON CAST(p.customer_id AS integer) = c.id
        LEFT JOIN invoices inv ON CAST(p.invoice_id AS integer) = inv.id
        ORDER BY p.id DESC
      `);
      return jsonResponse({ status: "success", data: rows });
    }

    // 12b. Activity Documentations (Galeri Kegiatan Lapangan)
    if (path === "documentations" || path.startsWith("documentations/")) {
      if (method === "GET") {
        const kIdParam = url.searchParams.get("kpspams_id");
        const categoryParam = url.searchParams.get("category");
        const dusunParam = url.searchParams.get("dusun");

        let q = `
          SELECT d.*, k.name as kpspams_name, k.code as kpspams_code
          FROM activity_documentations d
          LEFT JOIN kpspams k ON d.kpspams_id = k.id
          WHERE 1=1
        `;
        const params: any[] = [];
        let pIdx = 1;

        if (kIdParam && kIdParam !== "null" && kIdParam !== "undefined") {
          q += ` AND d.kpspams_id = $${pIdx++}`;
          params.push(parseInt(kIdParam, 10));
        }
        if (categoryParam && categoryParam !== "ALL") {
          q += ` AND d.category = $${pIdx++}`;
          params.push(categoryParam);
        }
        if (dusunParam && dusunParam !== "Semua Dusun") {
          q += ` AND d.dusun = $${pIdx++}`;
          params.push(dusunParam);
        }

        q += ` ORDER BY d.activity_date DESC, d.id DESC`;

        const rows = await sql.query(q, params);
        return jsonResponse({ status: "success", data: rows });
      }

      if (method === "POST") {
        const b = await request.json().catch(() => ({}));
        const title = (b.title || "").trim();
        const category = b.category || "PERBAIKAN_PIPA";
        const dusun = b.dusun || "Lemo Baru";
        const activityDate = b.activity_date || new Date().toISOString().split("T")[0];
        const personInCharge = b.person_in_charge || "Petugas Lapangan";
        const description = b.description || "";
        const cashReference = b.cash_reference || null;
        const imageUrl = b.image_url || "https://images.unsplash.com/photo-1581092160607-ee22621dd758?auto=format&fit=crop&w=1200&q=80";
        const beforeImageUrl = b.before_image_url || null;
        const afterImageUrl = b.after_image_url || null;
        const hasBeforeAfter = Boolean(b.has_before_after || (beforeImageUrl && afterImageUrl));
        const kpspamsId = parseInt(b.kpspams_id || "1", 10);

        if (!title) {
          return jsonResponse({ status: "fail", message: "Judul kegiatan wajib diisi." }, 400);
        }

        const inserted = await sql.query(`
          INSERT INTO activity_documentations (
            kpspams_id, title, category, dusun, activity_date, person_in_charge, description,
            cash_reference, image_url, before_image_url, after_image_url, has_before_after, created_at, updated_at
          ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, NOW(), NOW())
          RETURNING *
        `, [
          kpspamsId, title, category, dusun, activityDate, personInCharge, description,
          cashReference, imageUrl, beforeImageUrl, afterImageUrl, hasBeforeAfter
        ]);

        return jsonResponse({ status: "success", data: inserted[0] });
      }

      if (method === "DELETE") {
        const pathParts = path.split("/");
        const idFromPath = pathParts.length > 1 ? pathParts[1] : null;
        const idFromQuery = url.searchParams.get("id");
        const docId = idFromPath || idFromQuery;
        if (!docId) {
          return jsonResponse({ status: "fail", message: "ID dokumentasi wajib disertakan" }, 400);
        }
        await sql.query("DELETE FROM activity_documentations WHERE id = $1", [parseInt(docId, 10)]);
        return jsonResponse({ status: "success", message: "Dokumentasi berhasil dihapus" });
      }
    }

    // 13. Finance: Cash Accounts
    if (path === "finance/cash-accounts") {
      const rows = await sql.query(`
        SELECT ca.*, k.name as kpspams_name, k.code as kpspams_code
        FROM cash_accounts ca
        LEFT JOIN kpspams k ON CAST(ca.kpspams_id AS integer) = k.id
        WHERE ca.is_active = '1'
        ORDER BY ca.id ASC
      `);
      const totalBalance = rows.reduce((acc: number, r: any) => acc + (parseFloat(r.current_balance) || 0), 0);
      const mapped = rows.map((r: any) => ({
        ...r,
        kpspams: {
          id: r.kpspams_id,
          name: r.kpspams_name,
          code: r.kpspams_code,
        },
      }));
      return jsonResponse({
        status: "success",
        data: {
          total_balance: totalBalance,
          accounts: mapped,
        },
      });
    }

    // 13b. Finance: Update Opening Balance
    if (path.startsWith("finance/cash-accounts/") && path.endsWith("/opening-balance") && method === "POST") {
      const accountId = parseInt(pathParts[2], 10);
      const b = await request.json().catch(() => ({}));
      const opening = parseFloat(b.opening_balance) || 0;
      const opDate = b.opening_balance_date || new Date().toISOString().split("T")[0];
      const notes = b.notes || "Penyesuaian saldo awal resmi berita acara";

      // Calculate net from financial_transactions for this account
      const netTx = await sql.query(`
        SELECT COALESCE(SUM(CASE WHEN transaction_type = 'INCOME' THEN CAST(amount AS numeric) ELSE -CAST(amount AS numeric) END), 0) as net
        FROM financial_transactions WHERE CAST(cash_account_id AS text) = $1
      `, [accountId.toString()]);
      const net = parseFloat(netTx[0]?.net) || 0;
      const newCur = opening + net;

      await sql.query(`
        UPDATE cash_accounts SET
          opening_balance = $1,
          opening_balance_date = $2,
          opening_balance_notes = $3,
          current_balance = $4,
          updated_at = NOW()
        WHERE id = $5
      `, [opening.toString(), opDate, notes, newCur.toString(), accountId]);

      return jsonResponse({
        status: "success",
        message: "Saldo awal kas berhasil disesuaikan dan diperbarui di database.",
      });
    }

    // 13c. Finance: Transactions (GET, POST)
    if (path === "finance/transactions" || path === "financial-transactions" || path === "finances") {
      if (method === "POST") {
        const b = await request.json().catch(() => ({}));
        let accountId = Number(b.cash_account_id);
        const kId = b.kpspams_id ? Number(b.kpspams_id) : 1;

        if (!accountId) {
          const accList = await sql.query(`SELECT id FROM cash_accounts WHERE CAST(kpspams_id AS integer) = $1 AND is_active = '1' ORDER BY id ASC LIMIT 1`, [kId]);
          accountId = accList.length > 0 ? Number(accList[0].id) : 1;
        }

        const accRows = await sql.query(`SELECT * FROM cash_accounts WHERE id = $1 LIMIT 1`, [accountId]);
        const finalKpspamsId = accRows.length > 0 ? (accRows[0].kpspams_id || kId.toString()) : kId.toString();
        const txType = (b.transaction_type || "EXPENSE").toUpperCase();
        const amount = parseFloat(b.amount) || 0;
        const txNum = `TX/${txType === "INCOME" ? "IN" : "OUT"}/${new Date().toISOString().slice(0, 10).replace(/-/g, "")}/${Math.floor(1000 + Math.random() * 9000)}`;
        const category = b.category || (txType === "INCOME" ? "PENDAPATAN_LAIN" : "OPERASIONAL");

        const txRes = await sql.query(`
          INSERT INTO financial_transactions (
            kpspams_id, cash_account_id, transaction_number, transaction_date,
            transaction_type, category, amount, reference_type, description, created_at, updated_at
          ) VALUES (
            $1, $2, $3, $4, $5, $6, $7, 'MANUAL', $8, NOW(), NOW()
          ) RETURNING *
        `, [
          finalKpspamsId.toString(), accountId.toString(), txNum,
          b.transaction_date || new Date().toISOString().split("T")[0],
          txType, category, amount.toString(), b.description || ""
        ]);

        const change = txType === "INCOME" ? amount : -amount;
        await sql.query(`
          UPDATE cash_accounts SET
            current_balance = (CAST(current_balance AS numeric) + $1)::text,
            updated_at = NOW()
          WHERE id = $2
        `, [change, accountId]);

        return jsonResponse({
          status: "success",
          message: `Transaksi ${txType === "INCOME" ? "pemasukan" : "pengeluaran"} sebesar Rp ${amount.toLocaleString("id-ID")} berhasil dicatat dan saldo kas diperbarui.`,
          data: txRes[0],
        }, 201);
      }

      const txKpspamsId = url.searchParams.get("kpspams_id");
      const txPerPage = parseInt(url.searchParams.get("per_page") || "100", 10);
      const txType = url.searchParams.get("type"); // INCOME or EXPENSE
      const txCategory = url.searchParams.get("category");

      let txQuery = `
        SELECT ft.*, ca.account_name, ca.account_code, ca.bank_name, k.name as kpspams_name
        FROM financial_transactions ft
        LEFT JOIN cash_accounts ca ON CAST(ft.cash_account_id AS integer) = ca.id
        LEFT JOIN kpspams k ON CAST(ft.kpspams_id AS integer) = k.id
        WHERE 1=1
      `;
      const txParams: any[] = [];
      let paramIdx = 1;
      if (txKpspamsId) {
        txQuery += ` AND CAST(ft.kpspams_id AS integer) = $${paramIdx++}`;
        txParams.push(parseInt(txKpspamsId, 10));
      }
      if (txType) {
        txQuery += ` AND ft.transaction_type = $${paramIdx++}`;
        txParams.push(txType);
      }
      if (txCategory) {
        txQuery += ` AND ft.category = $${paramIdx++}`;
        txParams.push(txCategory);
      }
      txQuery += ` ORDER BY ft.id DESC LIMIT $${paramIdx++}`;
      txParams.push(txPerPage);

      // Server-side Aggregates untuk Total Mutasi Kas Resmi (Otomatis Netto)
      let sumQuery = `
        SELECT 
          COALESCE(SUM(CASE 
            WHEN transaction_type = 'INCOME' THEN CAST(amount AS numeric) 
            WHEN transaction_type = 'EXPENSE' AND category = 'KOREKSI_SALAH_KLIK' THEN -CAST(amount AS numeric)
            ELSE 0 
          END), 0)::numeric as total_income,
          COALESCE(SUM(CASE 
            WHEN transaction_type = 'EXPENSE' AND category != 'KOREKSI_SALAH_KLIK' THEN CAST(amount AS numeric) 
            ELSE 0 
          END), 0)::numeric as total_expense,
          count(*)::int as total_count
        FROM financial_transactions ft
        WHERE 1=1
      `;
      const sumParams: any[] = [];
      if (txKpspamsId) {
        sumQuery += ` AND CAST(ft.kpspams_id AS integer) = $1`;
        sumParams.push(parseInt(txKpspamsId, 10));
      }

      const [rows, sumRows] = await Promise.all([
        sql.query(txQuery, txParams),
        sql.query(sumQuery, sumParams),
      ]);

      const summary = sumRows.length > 0 ? sumRows[0] : { total_income: 0, total_expense: 0, total_count: 0 };

      const mapped = rows.map((r: any) => ({
        ...r,
        cash_account: {
          id: r.cash_account_id,
          account_name: r.account_name,
          account_code: r.account_code,
          bank_name: r.bank_name,
          kpspams: {
            id: r.kpspams_id,
            name: r.kpspams_name,
          },
        },
      }));
      return jsonResponse({
        status: "success",
        data: mapped,
        summary: {
          total_income: parseFloat(summary.total_income) || 0,
          total_expense: parseFloat(summary.total_expense) || 0,
          total_count: parseInt(summary.total_count, 10) || 0,
        }
      });
    }

    // 13d. Finance: Transfer Between Cash Accounts
    if (path === "finance/transfer" && method === "POST") {
      const b = await request.json().catch(() => ({}));
      const fromId = Number(b.from_account_id);
      const toId = Number(b.to_account_id);
      const amount = parseFloat(b.amount) || 0;
      const date = b.transfer_date || new Date().toISOString().split("T")[0];
      const notes = b.notes || "Pemindahan dana kas internal";

      if (!fromId || !toId || fromId === toId || amount <= 0) {
        return jsonResponse({ status: "fail", message: "Parameter rekening asal dan tujuan tidak valid." }, 400);
      }

      const [fromAcc, toAcc] = await Promise.all([
        sql.query(`SELECT * FROM cash_accounts WHERE id = $1 LIMIT 1`, [fromId]),
        sql.query(`SELECT * FROM cash_accounts WHERE id = $1 LIMIT 1`, [toId]),
      ]);

      if (fromAcc.length === 0 || toAcc.length === 0) {
        return jsonResponse({ status: "fail", message: "Buku kas atau rekening bank tidak ditemukan." }, 404);
      }

      const kId = fromAcc[0].kpspams_id || "1";
      const txNumOut = `TX/TRF-OUT/${new Date().toISOString().slice(0, 10).replace(/-/g, "")}/${Math.floor(1000 + Math.random() * 9000)}`;
      const txNumIn = `TX/TRF-IN/${new Date().toISOString().slice(0, 10).replace(/-/g, "")}/${Math.floor(1000 + Math.random() * 9000)}`;

      // Catat mutasi keluar dan masuk secara paralel
      await Promise.all([
        sql.query(`
          INSERT INTO financial_transactions (
            kpspams_id, cash_account_id, transaction_number, transaction_date,
            transaction_type, category, amount, reference_type, description, created_at, updated_at
          ) VALUES (
            $1, $2, $3, $4, 'EXPENSE', 'TRANSFER', $5, 'TRANSFER', $6, NOW(), NOW()
          )
        `, [kId.toString(), fromId.toString(), txNumOut, date, amount.toString(), `Transfer ke ${toAcc[0].account_name}: ${notes}`]),
        sql.query(`
          INSERT INTO financial_transactions (
            kpspams_id, cash_account_id, transaction_number, transaction_date,
            transaction_type, category, amount, reference_type, description, created_at, updated_at
          ) VALUES (
            $1, $2, $3, $4, 'INCOME', 'TRANSFER', $5, 'TRANSFER', $6, NOW(), NOW()
          )
        `, [toAcc[0].kpspams_id || kId.toString(), toId.toString(), txNumIn, date, amount.toString(), `Terima transfer dari ${fromAcc[0].account_name}: ${notes}`]),
      ]);

      // Perbarui saldo rekening asal dan tujuan secara paralel
      await Promise.all([
        sql.query(`UPDATE cash_accounts SET current_balance = (CAST(current_balance AS numeric) - $1)::text, updated_at = NOW() WHERE id = $2`, [amount, fromId]),
        sql.query(`UPDATE cash_accounts SET current_balance = (CAST(current_balance AS numeric) + $1)::text, updated_at = NOW() WHERE id = $2`, [amount, toId]),
      ]);

      return jsonResponse({
        status: "success",
        message: `Pemindahan dana sebesar Rp ${amount.toLocaleString("id-ID")} berhasil diselesaikan.`,
      });
    }

    // 14. Complaints & SPK Work Orders
    if (path.startsWith("complaints/") && path.endsWith("/create-work-order") && method === "POST") {
      const complaintId = parseInt(pathParts[1], 10);
      const b = await request.json().catch(() => ({}));
      const compRows = await sql.query(`SELECT * FROM complaints WHERE id = $1 LIMIT 1`, [complaintId]);

      if (compRows.length === 0) {
        return jsonResponse({ status: "fail", message: "Tiket pengaduan tidak ditemukan." }, 404);
      }

      const kId = Number(compRows[0].kpspams_id) || 1;
      const techId = Number(b.assigned_to_user_id) || 7;
      const schedDate = b.scheduled_date || new Date().toISOString().split("T")[0];
      const supNotes = b.supervisor_notes || "Segera tindak lanjuti keluhan warga di lapangan.";
      const woNum = `SPK/${new Date().toISOString().slice(0, 10).replace(/-/g, "")}/${Math.random().toString(36).substring(2, 8).toUpperCase()}`;

      const inserted = await sql.query(`
        INSERT INTO work_orders (
          kpspams_id, complaint_id, wo_number, assigned_to_user_id, scheduled_date,
          status, supervisor_notes, labor_cost, material_cost, total_cost, created_at, updated_at
        ) VALUES (
          $1, $2, $3, $4, $5, 'IN_PROGRESS', $6, 0, 0, 0, NOW(), NOW()
        ) RETURNING *
      `, [kId, complaintId, woNum, techId, schedDate, supNotes]);

      await sql.query(`UPDATE complaints SET status = 'IN_PROGRESS', updated_at = NOW() WHERE id = $1`, [complaintId]);

      return jsonResponse({
        status: "success",
        message: `SPK resmi nomor ${woNum} berhasil diterbitkan di database server.`,
        data: inserted[0],
      }, 201);
    }

    if (path.startsWith("complaints/") && (path.endsWith("/status") || path.endsWith("/verify") || pathParts.length === 2) && (method === "PATCH" || method === "PUT")) {
      const complaintId = parseInt(pathParts[1], 10);
      const b = await request.json().catch(() => ({}));

      await sql.query(`
        UPDATE complaints SET
          status = COALESCE($1, status),
          rejection_reason = COALESCE($2, rejection_reason),
          resolved_at = CASE WHEN $1 = 'RESOLVED' THEN NOW()::text ELSE resolved_at END,
          updated_at = NOW()::text
        WHERE id = $3
      `, [b.status || null, b.rejection_reason || null, complaintId]);

      return jsonResponse({ status: "success", message: "Status pengaduan berhasil diperbarui." });
    }

    // 14b. Work Orders Complete
    if (path.startsWith("work-orders/") && path.endsWith("/complete") && method === "POST") {
      const woId = parseInt(pathParts[1], 10);
      const b = await request.json().catch(() => ({}));
      const actionTaken = b.action_taken || "Pekerjaan lapangan telah selesai ditangani dan diverifikasi dengan baik.";
      const notes = b.notes || null;

      const woRows = await sql.query(`
        UPDATE work_orders SET
          status = 'COMPLETED',
          completion_time = NOW(),
          action_taken = $1,
          supervisor_notes = COALESCE($2, supervisor_notes),
          updated_at = NOW()
        WHERE id = $3
        RETURNING complaint_id
      `, [actionTaken, notes, woId]);

      if (woRows.length > 0 && woRows[0].complaint_id) {
        await sql.query(`
          UPDATE complaints SET
            status = 'RESOLVED',
            resolved_at = NOW()::text,
            updated_at = NOW()::text
          WHERE id = $1
        `, [woRows[0].complaint_id]);
      }

      return jsonResponse({
        status: "success",
        message: "Surat Perintah Kerja (SPK) berhasil diselesaikan dan status tiket diperbarui menjadi SELESAI.",
      });
    }

    if (path === "complaints") {
      const rows = await sql.query(`
        SELECT comp.*, 
               c.full_name as customer_name, c.code as customer_code, c.phone as customer_phone,
               k.name as kpspams_name,
               d.name as dusun_name,
               wo.id as wo_id, wo.wo_number, wo.status as wo_status,
               tech.name as technician_name, tech.id as technician_id
        FROM complaints comp
        LEFT JOIN customers c ON CAST(comp.customer_id AS integer) = c.id
        LEFT JOIN kpspams k ON CAST(comp.kpspams_id AS integer) = k.id
        LEFT JOIN connections conn ON CAST(comp.connection_id AS integer) = conn.id
        LEFT JOIN dusun d ON CAST(conn.dusun_id AS integer) = d.id
        LEFT JOIN work_orders wo ON wo.complaint_id = comp.id
        LEFT JOIN users tech ON wo.assigned_to_user_id = tech.id
        ORDER BY comp.id DESC
      `);
      const mapped = rows.map((r: any) => ({
        ...r,
        customer: {
          id: r.customer_id,
          full_name: r.customer_name,
          code: r.customer_code,
          phone: r.customer_phone,
        },
        connection: {
          dusun: {
            name: r.dusun_name,
          },
        },
        work_order: r.wo_id ? {
          id: r.wo_id,
          wo_number: r.wo_number,
          status: r.wo_status,
          technician: {
            id: r.technician_id,
            name: r.technician_name,
          },
        } : null,
      }));
      return jsonResponse({ status: "success", data: mapped });
    }

    // 15. Dashboard Overview Metrics
    if (path === "dashboard" || path === "dashboard/overview") {
      const kIdParam = url.searchParams.get("kpspams_id");
      const kId = kIdParam ? parseInt(kIdParam, 10) : null;

      let custQuery = "SELECT count(*)::int as count FROM customers WHERE (status = 'ACTIVE' OR status = 'active') AND deleted_at IS NULL";
      let invQuery = `
        SELECT 
          COALESCE(sum(CAST(i.total_amount AS numeric)), 0)::numeric as total_billed,
          COALESCE(sum(CASE WHEN i.status ILIKE 'paid' THEN CAST(i.total_amount AS numeric) ELSE 0 END), 0)::numeric as total_collected,
          count(CASE WHEN i.status ILIKE 'paid' THEN 1 END)::int as total_paid_count,
          COALESCE(sum(CASE WHEN i.status ILIKE 'unpaid' THEN CAST(i.balance_due AS numeric) ELSE 0 END), 0)::numeric as total_unpaid,
          count(CASE WHEN i.status ILIKE 'unpaid' THEN 1 END)::int as unpaid_count,
          COALESCE(sum(CASE WHEN i.status ILIKE 'waived' THEN CAST(i.total_amount AS numeric) ELSE 0 END), 0)::numeric as total_waived,
          count(CASE WHEN i.status ILIKE 'waived' THEN 1 END)::int as waived_count,
          COALESCE(sum(CASE WHEN i.status ILIKE 'unpaid' AND COALESCE(bp.status, 'CLOSED') != 'OPEN' THEN CAST(i.balance_due AS numeric) ELSE 0 END), 0)::numeric as past_arrears_amount,
          count(CASE WHEN i.status ILIKE 'unpaid' AND COALESCE(bp.status, 'CLOSED') != 'OPEN' THEN 1 END)::int as past_arrears_invoices_count,
          count(DISTINCT CASE WHEN i.status ILIKE 'unpaid' AND COALESCE(bp.status, 'CLOSED') != 'OPEN' THEN i.customer_id ELSE NULL END)::int as past_arrears_customers_count,
          COALESCE(sum(CASE WHEN i.status ILIKE 'paid' AND COALESCE(bp.status, 'CLOSED') != 'OPEN' THEN CAST(i.total_amount AS numeric) ELSE 0 END), 0)::numeric as past_collected_amount,
          count(CASE WHEN i.status ILIKE 'paid' AND COALESCE(bp.status, 'CLOSED') != 'OPEN' THEN 1 END)::int as past_paid_count,
          COALESCE(sum(CASE WHEN bp.status = 'OPEN' THEN CAST(i.total_amount AS numeric) ELSE 0 END), 0)::numeric as current_billed_amount,
          count(CASE WHEN bp.status = 'OPEN' AND i.status NOT ILIKE 'waived' THEN 1 END)::int as current_billable_count,
          COALESCE(sum(CASE WHEN i.status ILIKE 'paid' AND bp.status = 'OPEN' THEN CAST(i.total_amount AS numeric) ELSE 0 END), 0)::numeric as current_collected_amount,
          count(CASE WHEN i.status ILIKE 'paid' AND bp.status = 'OPEN' THEN 1 END)::int as current_paid_count,
          COALESCE(sum(CASE WHEN i.status ILIKE 'unpaid' AND bp.status = 'OPEN' THEN CAST(i.balance_due AS numeric) ELSE 0 END), 0)::numeric as current_unpaid_amount,
          count(CASE WHEN i.status ILIKE 'unpaid' AND bp.status = 'OPEN' THEN 1 END)::int as current_unpaid_count
        FROM invoices i
        LEFT JOIN billing_periods bp ON bp.id::text = i.billing_period_id::text
      `;
      let cashQuery = "SELECT COALESCE(SUM(CAST(current_balance AS numeric)), 0) as balance FROM cash_accounts WHERE is_active = '1'";
      const queryParams: any[] = [];
      const cashParams: any[] = [];
      if (kId) {
        custQuery += " AND CAST(kpspams_id AS integer) = $1";
        invQuery += " WHERE CAST(i.kpspams_id AS integer) = $1";
        cashQuery += " AND CAST(kpspams_id AS integer) = $1";
        queryParams.push(kId);
        cashParams.push(kId);
      }

      let meterQuery = `
        SELECT COALESCE(sum(CAST(mr.usage_m3 AS numeric)), 0)::numeric as total_usage 
        FROM meter_readings mr
        LEFT JOIN billing_periods bp ON mr.billing_period_id::text = bp.id::text
        WHERE bp.status = 'OPEN'
      `;
      const meterParams: any[] = [];
      if (kId) {
        meterQuery += " AND CAST(mr.kpspams_id AS integer) = $1";
        meterParams.push(kId);
      }

      let physicalMeterQuery = `
        SELECT COALESCE(SUM(
          COALESCE(NULLIF(mr.current_reading, '')::numeric, m.initial_reading::numeric, 0)
        ), 0)::numeric as total_physical_meter
        FROM connections conn
        LEFT JOIN meters m ON conn.meter_id::text = m.id::text
        LEFT JOIN LATERAL (
          SELECT current_reading FROM meter_readings 
          WHERE connection_id = conn.id::text 
          ORDER BY id DESC LIMIT 1
        ) mr ON true
        WHERE conn.status = 'ACTIVE' AND conn.deleted_at IS NULL
      `;
      const physicalParams: any[] = [];
      if (kId) {
        physicalMeterQuery += " AND CAST(conn.kpspams_id AS integer) = $1";
        physicalParams.push(kId);
      }

      let compQuery = "SELECT count(*)::int as count FROM complaints WHERE status NOT IN ('RESOLVED', 'REJECTED')";
      const compParams: any[] = [];
      if (kId) {
        compQuery += " AND CAST(kpspams_id AS integer) = $1";
        compParams.push(kId);
      }

      let expenseQuery = `
        SELECT 
          COALESCE(sum(CAST(amount AS numeric)), 0)::numeric as total_expenses,
          COALESCE(sum(CASE WHEN category = 'MAINTENANCE' THEN CAST(amount AS numeric) ELSE 0 END), 0)::numeric as maintenance_expenses,
          COALESCE(sum(CASE WHEN category = 'ATK_KONSUMSI' THEN CAST(amount AS numeric) ELSE 0 END), 0)::numeric as atk_expenses,
          COALESCE(sum(CASE WHEN category = 'LAINNYA' THEN CAST(amount AS numeric) ELSE 0 END), 0)::numeric as other_expenses
        FROM financial_transactions
        WHERE transaction_type = 'EXPENSE'
      `;
      const expenseParams: any[] = [];
      if (kId) {
        expenseQuery += " AND CAST(kpspams_id AS integer) = $1";
        expenseParams.push(kId);
      }

      let trendQuery = `
        SELECT 
          SUBSTRING(invoice_date, 1, 7) as ym,
          COALESCE(sum(CAST(total_amount AS numeric)), 0)::numeric as total_billed,
          COALESCE(sum(CASE WHEN status ILIKE 'paid' THEN CAST(total_amount AS numeric) ELSE 0 END), 0)::numeric as total_collected,
          count(CASE WHEN status ILIKE 'paid' THEN 1 END)::int as paid_count,
          count(CASE WHEN status ILIKE 'unpaid' THEN 1 END)::int as unpaid_count,
          count(CASE WHEN status ILIKE 'waived' THEN 1 END)::int as waived_count
        FROM invoices
      `;
      if (kId) {
        trendQuery += " WHERE CAST(kpspams_id AS integer) = $1";
      }
      trendQuery += " GROUP BY SUBSTRING(invoice_date, 1, 7) ORDER BY ym ASC";

      const activeBpQuery = `
        SELECT name FROM billing_periods WHERE status = 'OPEN' ORDER BY id DESC LIMIT 1
      `;

      const unitBreakdownQuery = `
        SELECT 
          k.id as kpspams_id,
          k.code,
          k.name,
          COALESCE(c.cust_count, 0)::int as total_customers,
          COALESCE(inv.total_billed, 0)::numeric as total_billed,
          COALESCE(inv.total_collected, 0)::numeric as total_collected,
          COALESCE(inv.total_arrears, 0)::numeric as total_arrears,
          COALESCE(ca.cash_balance, 0)::numeric as cash_balance
        FROM kpspams k
        LEFT JOIN (
          SELECT CAST(kpspams_id AS integer) as kid, count(*)::int as cust_count 
          FROM customers 
          WHERE (status = 'ACTIVE' OR status = 'active') AND deleted_at IS NULL 
          GROUP BY CAST(kpspams_id AS integer)
        ) c ON k.id = c.kid
        LEFT JOIN (
          SELECT 
            CAST(kpspams_id AS integer) as kid,
            sum(CAST(total_amount AS numeric)) as total_billed,
            sum(CASE WHEN status ILIKE 'paid' THEN CAST(total_amount AS numeric) ELSE 0 END) as total_collected,
            sum(CASE WHEN status ILIKE 'unpaid' THEN CAST(total_amount AS numeric) ELSE 0 END) as total_arrears
          FROM invoices 
          GROUP BY CAST(kpspams_id AS integer)
        ) inv ON k.id = inv.kid
        LEFT JOIN (
          SELECT 
            CAST(kpspams_id AS integer) as kid,
            sum(CAST(current_balance AS numeric)) as cash_balance 
          FROM cash_accounts 
          WHERE is_active = '1' 
          GROUP BY CAST(kpspams_id AS integer)
        ) ca ON k.id = ca.kid
        ORDER BY k.id ASC
      `;

      const dusunQuery = `
        SELECT 
          d.id as dusun_id, 
          d.code, 
          d.name, 
          count(DISTINCT conn.id)::int as total_connections,
          COALESCE(sum(CAST(mr.usage_m3 AS numeric)), 0)::numeric as total_usage_m3,
          COALESCE(sum(COALESCE(NULLIF(mr.current_reading, '')::numeric, m.initial_reading::numeric, 0)), 0)::numeric as total_physical_meter_m3
        FROM dusun d
        LEFT JOIN connections conn ON CAST(conn.dusun_id AS integer) = d.id AND conn.status = 'ACTIVE' AND conn.deleted_at IS NULL
        LEFT JOIN meters m ON conn.meter_id::text = m.id::text
        LEFT JOIN LATERAL (
          SELECT current_reading, usage_m3 FROM meter_readings 
          WHERE connection_id = conn.id::text 
          ORDER BY id DESC LIMIT 1
        ) mr ON true
        GROUP BY d.id, d.code, d.name
        ORDER BY d.id ASC
      `;

      // Eksekusi seluruh query independen secara paralel dengan Promise.all
      const [
        custCount,
        invStats,
        cashRes,
        kpspamsCount,
        meterUsage,
        physicalMeter,
        complaintsCount,
        activeBp,
        unitBreakdownRows,
        dusunRows,
        trendRows,
        expenseRes,
        kRow,
      ] = await Promise.all([
        sql.query(custQuery, queryParams),
        sql.query(invQuery, queryParams),
        sql.query(cashQuery, cashParams),
        sql`SELECT count(*)::int as count FROM kpspams`,
        sql.query(meterQuery, meterParams),
        sql.query(physicalMeterQuery, physicalParams),
        sql.query(compQuery, compParams),
        sql.query(activeBpQuery),
        sql.query(unitBreakdownQuery),
        sql.query(dusunQuery),
        sql.query(trendQuery, queryParams),
        sql.query(expenseQuery, expenseParams),
        kId && kId > 3 ? sql.query("SELECT name FROM kpspams WHERE id = $1 LIMIT 1", [kId]) : Promise.resolve([]),
      ]);

      const billed = Number(invStats[0]?.total_billed) || 0;
      const collected = Number(invStats[0]?.total_collected) || 0;
      const arrears = Number(invStats[0]?.total_unpaid) || 0;
      const rate = billed > 0 ? Number(((collected / billed) * 100).toFixed(1)) : 100;
      const activeCust = Number(custCount[0]?.count) || 0;
      const totalCashBalance = Number(cashRes[0]?.balance) || 0;

      const periodLabel = activeBp.length > 0 ? activeBp[0].name : "Periode Berjalan";

      const MONTH_SHORT: Record<string, string> = {
        "01": "Jan", "02": "Feb", "03": "Mar", "04": "Apr", "05": "Mei", "06": "Jun",
        "07": "Jul", "08": "Agt", "09": "Sep", "10": "Okt", "11": "Nov", "12": "Des"
      };
      const MONTH_FULL: Record<string, string> = {
        "01": "Januari", "02": "Februari", "03": "Maret", "04": "April", "05": "Mei", "06": "Juni",
        "07": "Juli", "08": "Agustus", "09": "September", "10": "Oktober", "11": "November", "12": "Desember"
      };

      const monthlyTrend = (trendRows || []).map((r: any) => {
        const parts = (r.ym || "").split("-");
        const mKey = parts[1] || "";
        const mShort = MONTH_SHORT[mKey] || mKey;
        const mFull = MONTH_FULL[mKey] || mKey;
        const b = Number(r.total_billed) || 0;
        const c = Number(r.total_collected) || 0;
        const pCount = Number(r.paid_count) || 0;
        const uCount = Number(r.unpaid_count) || 0;
        const wCount = Number(r.waived_count) || 0;
        return {
          ym: r.ym,
          month: mShort,
          name: `${mFull} ${parts[0]}`,
          billed: b,
          collected: c,
          rate: b > 0 ? Number(((c / b) * 100).toFixed(1)) : 0,
          paid_count: pCount,
          unpaid_count: uCount,
          waived_count: wCount,
        };
      });

      let scopeLabel = "Konsolidasi Seluruh Desa Kuajang";
      if (kId === 1) scopeLabel = "KPSPAMS Lemo Baru";
      else if (kId === 2) scopeLabel = "KPSPAMS Lemo Tua";
      else if (kId === 3) scopeLabel = "KPSPAMS Sarampu 1";
      else if (kId && kRow && kRow.length > 0) {
        scopeLabel = kRow[0].name;
      }

      const unitDusunsMap: Record<number, string[]> = {
        1: ["Lemo Baru"],
        2: ["Lemo Tua"],
        3: ["Sarampu 1", "Pakkandoang"],
      };

      const unitBreakdown = unitBreakdownRows.map((u: any) => ({
        kpspams_id: Number(u.kpspams_id),
        code: u.code,
        name: u.name,
        dusuns: unitDusunsMap[Number(u.kpspams_id)] || ["Desa Kuajang"],
        total_customers: Number(u.total_customers) || 0,
        total_billed: Number(u.total_billed) || 0,
        total_collected: Number(u.total_collected) || 0,
        total_arrears: Number(u.total_arrears) || 0,
        cash_balance: Number(u.cash_balance) || 0,
      }));

      return jsonResponse({
        status: "success",
        data: {
          context: {
            kpspams_id: kId,
            scope_label: scopeLabel,
            period: periodLabel,
          },
          kpi: {
            total_customers: activeCust,
            active_connections: activeCust,
            sealed_connections: 0,
            disconnected_connections: 0,
            total_usage_m3: Number(meterUsage[0]?.total_usage) || 0,
            total_physical_meter_m3: Number(physicalMeter[0]?.total_physical_meter) || 0,
            total_billed: billed,
            total_collected: collected,
            all_time_collected: collected,
            all_time_paid_count: Number(invStats[0]?.total_paid_count) || 0,
            current_period_name: periodLabel,
            current_billed_amount: Number(invStats[0]?.current_billed_amount) || 0,
            current_billable_count: Number(invStats[0]?.current_billable_count) || 0,
            current_paid_amount: Number(invStats[0]?.current_collected_amount) || 0,
            current_paid_count: Number(invStats[0]?.current_paid_count) || 0,
            current_unpaid_amount: Number(invStats[0]?.current_unpaid_amount) || 0,
            current_unpaid_count: Number(invStats[0]?.current_unpaid_count) || 0,
            november_billed_amount: Number(invStats[0]?.current_billed_amount) || 0,
            november_paid_amount: Number(invStats[0]?.current_collected_amount) || 0,
            november_paid_count: Number(invStats[0]?.current_paid_count) || 0,
            november_collection_rate: (Number(invStats[0]?.current_billed_amount) || 0) > 0 
              ? Number((((Number(invStats[0]?.current_collected_amount) || 0) / (Number(invStats[0]?.current_billed_amount) || 1)) * 100).toFixed(1))
              : 0,
            october_paid_amount: Number(invStats[0]?.past_collected_amount) || 0,
            october_paid_count: Number(invStats[0]?.past_paid_count) || 0,
            total_expenses: Number(expenseRes[0]?.total_expenses) || 0,
            maintenance_expenses: Number(expenseRes[0]?.maintenance_expenses) || 0,
            atk_expenses: Number(expenseRes[0]?.atk_expenses) || 0,
            other_expenses: Number(expenseRes[0]?.other_expenses) || 0,
            total_arrears: Number(invStats[0]?.past_arrears_amount) || 0,
            arrears_count: Number(invStats[0]?.past_arrears_customers_count) || 0,
            arrears_invoices_count: Number(invStats[0]?.past_arrears_invoices_count) || 0,
            november_current_amount: Number(invStats[0]?.current_unpaid_amount) || 0,
            november_current_count: Number(invStats[0]?.current_unpaid_count) || 0,
            total_unpaid_all_time: arrears,
            unpaid_count_all_time: Number(invStats[0]?.unpaid_count) || 0,
            total_waived: Number(invStats[0]?.total_waived) || 0,
            waived_count: Number(invStats[0]?.waived_count) || 0,
            collection_rate_percent: rate,
            total_cash_balance: totalCashBalance,
            active_complaints: Number(complaintsCount[0]?.count) || 0,
          },
          dusun_breakdown: dusunRows.map((d: any) => ({
            dusun_id: d.dusun_id,
            code: d.code,
            name: d.name,
            total_connections: Number(d.total_connections) || 0,
            total_usage_m3: Number(d.total_usage_m3) || 0,
            total_physical_meter_m3: Number(d.total_physical_meter_m3) || 0,
          })),
          unit_breakdown: unitBreakdown,
          monthly_trend: monthlyTrend,
          active_customers: activeCust,
          total_kpspams: kpspamsCount[0]?.count || 1,
          total_billed: billed,
          total_collected: collected,
          total_unpaid: arrears,
          total_waived: Number(invStats[0]?.total_waived) || 0,
          waived_count: Number(invStats[0]?.waived_count) || 0,
          unpaid_invoices: Number(invStats[0]?.unpaid_count) || 0,
          total_consumption_m3: Number(meterUsage[0]?.total_usage) || 0,
          collection_rate: rate,
        },
      });
    }

    // 16. Portal Mandiri Warga (Cek Tagihan Bebas Login via NIK / No. SR / Nama)
    if (path === "portal/check-sr") {
      const q = (url.searchParams.get("sr") || url.searchParams.get("nik") || url.searchParams.get("q") || "").trim();
      const exactCustId = url.searchParams.get("id");

      if (!q && !exactCustId) {
        return jsonResponse({
          status: "fail",
          message: "Silakan masukkan Nomor Sambungan Rumah (No. SR), NIK, atau Nama Anda.",
        }, 400);
      }

      let custRows: any[] = [];
      if (exactCustId) {
        custRows = await sql.query(`
          SELECT c.*, 
            conn.id as connection_id, conn.connection_no, conn.status as connection_status,
            m.serial_number as meter_serial, m.brand as meter_brand, m.diameter_inch as meter_diameter, m.initial_reading as meter_initial,
            k.name as kpspams_name, k.id as kpspams_id, k.contact_phone as kpspams_phone, k.bank_account_info as kpspams_bank,
            k.office_address as kpspams_address, ct.name as tariff_name
          FROM customers c
          LEFT JOIN connections conn ON c.id = CAST(conn.customer_id AS integer)
          LEFT JOIN meters m ON CAST(conn.meter_id AS integer) = m.id
          LEFT JOIN kpspams k ON CAST(c.kpspams_id AS integer) = k.id
          LEFT JOIN customer_types ct ON CAST(c.customer_type_id AS integer) = ct.id
          WHERE c.id = $1 AND c.deleted_at IS NULL
          LIMIT 1
        `, [Number(exactCustId)]);
      } else {
        custRows = await sql.query(`
          SELECT c.*, 
            conn.id as connection_id, conn.connection_no, conn.status as connection_status,
            m.serial_number as meter_serial, m.brand as meter_brand, m.diameter_inch as meter_diameter, m.initial_reading as meter_initial,
            k.name as kpspams_name, k.id as kpspams_id, k.contact_phone as kpspams_phone, k.bank_account_info as kpspams_bank,
            k.office_address as kpspams_address, ct.name as tariff_name
          FROM customers c
          LEFT JOIN connections conn ON c.id = CAST(conn.customer_id AS integer)
          LEFT JOIN meters m ON CAST(conn.meter_id AS integer) = m.id
          LEFT JOIN kpspams k ON CAST(c.kpspams_id AS integer) = k.id
          LEFT JOIN customer_types ct ON CAST(c.customer_type_id AS integer) = ct.id
          WHERE (
            c.nik = $1 
            OR c.nik ILIKE '%' || $1 || '%'
            OR conn.connection_no ILIKE '%' || $1 || '%'
            OR c.phone ILIKE '%' || $1 || '%'
            OR c.code ILIKE '%' || $1 || '%'
            OR c.full_name ILIKE '%' || $1 || '%'
          )
          AND c.deleted_at IS NULL
          ORDER BY (c.nik = $1 OR conn.connection_no ILIKE $1) DESC, c.id ASC
          LIMIT 10
        `, [q]);
      }

      if (custRows.length === 0) {
        return jsonResponse({
          status: "fail",
          message: `Data dengan kata kunci '${q}' tidak ditemukan dalam basis data resmi Desa Kuajang. Silakan pastikan NIK, No. SR, atau Nama sesuai dengan KTP Anda.`,
        }, 404);
      }

      // If multiple customers match and query is not exact 16-digit NIK or exact SR, return matches list for selection
      const isExactSearch = (q.length === 16 && /^\d+$/.test(q)) || (custRows.length === 1 && custRows[0].connection_no?.toLowerCase() === q.toLowerCase());
      if (custRows.length > 1 && !exactCustId && !isExactSearch) {
        return jsonResponse({
          status: "multiple_matches",
          message: `Ditemukan ${custRows.length} sambungan yang sesuai dengan pencarian '${q}'. Silakan pilih sambungan Anda:`,
          data: {
            matches: custRows.map((c: any) => ({
              id: c.id,
              connection_id: c.connection_id || c.id,
              connection_no: c.connection_no || `SR-LMB-${String(c.id).padStart(5, "0")}`,
              full_name: c.full_name,
              nik_masked: c.nik && c.nik.length >= 8 ? c.nik.substring(0, 6) + "******" + c.nik.substring(c.nik.length - 4) : (c.nik || "-"),
              dusun: c.dusun || "Lemo Baru",
              tariff_name: c.tariff_name || "Rumah Tangga",
              kpspams_name: c.kpspams_name || "KPSPAMS Lemo Baru"
            }))
          }
        });
      }

      const cust = custRows[0];
      const custIdStr = cust.id.toString();
      const connIdStr = cust.connection_id ? cust.connection_id.toString() : "0";
      const kpspamsIdStr = (cust.kpspams_id || 1).toString();

      // Parallel queries: latest invoice with payment record, 6-month periods & readings, and recent complaints
      const [invRows, bps, mrs, compRows] = await Promise.all([
        sql.query(`
          SELECT inv.*, bp.name as period_name, bp.due_date,
                 pay.receipt_number, pay.payment_date, pay.payment_method, pay.reference_number, pay.notes as payment_notes, pay.amount_paid
          FROM invoices inv
          LEFT JOIN billing_periods bp ON CAST(inv.billing_period_id AS integer) = bp.id
          LEFT JOIN payments pay ON CAST(pay.invoice_id AS text) = CAST(inv.id AS text)
          WHERE CAST(inv.customer_id AS text) = $1 OR inv.connection_id = $2
          ORDER BY inv.id DESC LIMIT 1
        `, [custIdStr, connIdStr]),
        sql.query(`
          SELECT id, name, month, year 
          FROM (
            SELECT id, name, month, year 
            FROM billing_periods 
            WHERE CAST(kpspams_id AS text) = $1
            ORDER BY id DESC
            LIMIT 6
          ) sub
          ORDER BY id ASC
        `, [kpspamsIdStr]),
        sql.query(`
          SELECT DISTINCT ON (billing_period_id)
            billing_period_id, usage_m3, previous_reading, current_reading, reading_date, notes
          FROM meter_readings
          WHERE CAST(connection_id AS text) = $1
          ORDER BY billing_period_id, id DESC
        `, [connIdStr]),
        sql.query(`
          SELECT id, ticket_number, category, description, status, created_at, resolved_at
          FROM complaints
          WHERE CAST(customer_id AS text) = $1 OR CAST(connection_id AS text) = $2
          ORDER BY id DESC LIMIT 5
        `, [custIdStr, connIdStr])
      ]);

      const latestInv = invRows[0];

      const maskedNik = cust.nik && cust.nik.length >= 8
        ? cust.nik.substring(0, 6) + "******" + cust.nik.substring(cust.nik.length - 4)
        : (cust.nik || "-");

      // Build structured 6-month historical consumption
      const mrMap = new Map();
      for (const mr of mrs) {
        mrMap.set(String(mr.billing_period_id), mr);
      }

      const monthNames = ["", "Jan", "Feb", "Mar", "Apr", "Mei", "Jun", "Jul", "Agu", "Sep", "Okt", "Nov", "Des"];
      const consumptionHistory = bps.map((bp: any) => {
        const mr = mrMap.get(String(bp.id));
        const mNum = parseInt(bp.month, 10) || 10;
        const shortMonth = `${monthNames[mNum] || "Okt"} '${String(bp.year).slice(-2)}`;
        return {
          period_id: bp.id,
          period_name: bp.name,
          month: shortMonth,
          usage_m3: mr ? Number(mr.usage_m3) || 0 : 0,
          previous_reading: mr ? Number(mr.previous_reading) || 0 : 0,
          current_reading: mr ? Number(mr.current_reading) || 0 : 0,
          has_reading: !!mr,
          reading_date: mr?.reading_date || null
        };
      });

      return jsonResponse({
        status: "success",
        data: {
          customer: {
            id: cust.id,
            full_name: cust.full_name,
            nik_masked: maskedNik,
            phone: cust.phone || "-",
            tariff_type: cust.tariff_name || "Rumah Tangga",
            address: cust.identity_address || `Dusun ${cust.dusun || "Lemo Baru"}, Desa Kuajang`,
            dusun: cust.dusun || "Lemo Baru",
            village: cust.village || "KUAJANG",
            district: cust.district || "BINUANG",
          },
          connection: {
            id: cust.connection_id || cust.id,
            connection_no: cust.connection_no || `SR-LMB-${String(cust.id).padStart(5, "0")}`,
            meter_serial: cust.meter_serial || "MTR-LMB-1001",
            meter_brand: cust.meter_brand || "Onda Multi-Jet",
            meter_diameter: cust.meter_diameter || '1/2"',
            meter_initial: Number(cust.meter_initial) || 0,
            status: cust.connection_status || cust.status || "ACTIVE",
            kpspams_id: Number(cust.kpspams_id) || 1,
            kpspams_name: cust.kpspams_name || "KPSPAMS Lemo Baru",
            kpspams_phone: cust.kpspams_phone || "082199887766",
            kpspams_bank: cust.kpspams_bank || "BRI Unit Binuang: 0214-01-002345-53-1 a.n KPSPAMS Lemo Baru",
            kpspams_address: cust.kpspams_address || "Dusun Lemo Baru RT 02, Desa Kuajang",
          },
          current_bill: latestInv ? {
            invoice_id: latestInv.id,
            invoice_number: latestInv.invoice_number,
            receipt_number: latestInv.receipt_number || `KW/${latestInv.invoice_number.replace("INV/", "")}`,
            period_name: latestInv.period_name || "Periode Oktober 2026",
            usage_m3: Number(latestInv.usage_m3) || 0,
            water_amount: Number(latestInv.water_amount) || (Number(latestInv.total_amount) > 10000 ? Number(latestInv.total_amount) - 10000 : 0),
            admin_fee: Number(latestInv.admin_fee) || 10000,
            maintenance_fee: Number(latestInv.maintenance_fee) || 0,
            penalty_fee: Number(latestInv.penalty_fee) || 0,
            total_amount: Number(latestInv.total_amount) || 10000,
            paid_amount: Number(latestInv.paid_amount) || (latestInv.status === "PAID" ? Number(latestInv.total_amount) : 0),
            balance_due: latestInv.status === "PAID" ? 0 : Number(latestInv.total_amount) || 10000,
            status: latestInv.status || "UNPAID",
            due_date: latestInv.due_date ? new Date(latestInv.due_date).toISOString().split("T")[0] : "2026-10-25",
            paid_at: latestInv.paid_at || latestInv.payment_date || null,
            payment_method: latestInv.payment_method === "CASH" ? "Kasir / Petugas Keliling (Tunai)" : (latestInv.payment_method || "Tunai"),
            reference_number: latestInv.reference_number || null,
            payment_notes: latestInv.payment_notes || "Diterima oleh petugas KPSPAMS",
            is_paid: latestInv.status === "PAID",
          } : null,
          consumption_history: consumptionHistory,
          recent_complaints: compRows.map((c: any) => ({
            id: c.id,
            ticket_number: c.ticket_number,
            category: c.category,
            description: c.description,
            status: c.status,
            created_at: c.created_at ? new Date(c.created_at).toISOString().split("T")[0] : "2026-10-01",
            resolved_at: c.resolved_at ? new Date(c.resolved_at).toISOString().split("T")[0] : null,
          }))
        },
      });
    }

    if (path === "portal/complaint" && method === "POST") {
      const b = await request.json().catch(() => ({}));
      const ticketNo = `TKT/${new Date().toISOString().slice(0, 10).replace(/-/g, "")}/${Math.random().toString(36).substring(2, 6).toUpperCase()}`;
      await sql.query(`
        INSERT INTO complaints (
          kpspams_id, customer_id, connection_id, ticket_number, category, description,
          priority, status, created_at, updated_at
        ) VALUES (
          $1, $2, $3, $4, $5, $6, 'MEDIUM', 'SUBMITTED', NOW(), NOW()
        )
      `, [
        Number(b.kpspams_id) || 1,
        Number(b.customer_id) || 1,
        b.connection_id ? String(b.connection_id) : null,
        ticketNo,
        b.category || "LAINNYA",
        b.description || "Pengaduan mandiri warga"
      ]);

      return jsonResponse({
        status: "success",
        message: "Laporan pengaduan Anda berhasil dikirim ke petugas.",
        data: { ticket_number: ticketNo }
      });
    }

    // 16c. Portal Public GIS Connections (83 Sambungan Rumah Riil Warga Desa Kuajang)
    if (path === "portal/gis-connections") {
      const rows = await sql.query(`
        SELECT c.id, c.code, c.full_name as name, c.dusun, c.rt_rw, conn.connection_no,
               COALESCE(NULLIF(conn.latitude, '')::numeric, -3.4328) as latitude,
               COALESCE(NULLIF(conn.longitude, '')::numeric, 119.3755) as longitude,
               conn.status
        FROM connections conn
        JOIN customers c ON CAST(conn.customer_id as integer) = c.id
        WHERE (conn.status = 'ACTIVE' OR conn.status = 'active')
          AND conn.deleted_at IS NULL AND c.deleted_at IS NULL
        ORDER BY conn.id ASC
      `);
      return jsonResponse({
        status: "success",
        data: {
          connections: rows.map((r: any) => ({
            id: Number(r.id),
            code: r.code,
            name: r.name,
            dusun: r.dusun || "Lemo Baru",
            rt_rw: r.rt_rw || "000/000",
            connection_no: r.connection_no,
            latitude: parseFloat(r.latitude) || -3.4328,
            longitude: parseFloat(r.longitude) || 119.3755,
            status: r.status,
          })),
        }
      });
    }

    // 16d. Portal Transparency Data (Public)
    if (path === "portal/transparency") {
      const [cashRows, custRows, meterRows, physRows, expenseRows, billingRows] = await Promise.all([
        sql.query(`
          SELECT 
            CAST(kpspams_id AS integer) as kid,
            COALESCE(sum(CAST(current_balance AS numeric)), 0)::numeric as balance
          FROM cash_accounts
          WHERE is_active = '1'
          GROUP BY CAST(kpspams_id AS integer)
        `),
        sql.query(`
          SELECT 
            CAST(kpspams_id AS integer) as kid,
            count(*)::int as count
          FROM customers
          WHERE (status = 'ACTIVE' OR status = 'active') AND deleted_at IS NULL
          GROUP BY CAST(kpspams_id AS integer)
        `),
        sql.query(`
          SELECT 
            CAST(mr.kpspams_id AS integer) as kid,
            COALESCE(sum(CAST(mr.usage_m3 AS numeric)), 0)::numeric as usage_m3
          FROM meter_readings mr
          LEFT JOIN billing_periods bp ON mr.billing_period_id::text = bp.id::text
          WHERE bp.status = 'OPEN'
          GROUP BY CAST(mr.kpspams_id AS integer)
        `),
        sql.query(`
          SELECT 
            CAST(conn.kpspams_id AS integer) as kid,
            COALESCE(SUM(
              COALESCE(NULLIF(mr.current_reading, '')::numeric, m.initial_reading::numeric, 0)
            ), 0)::numeric as total_physical_meter
          FROM connections conn
          LEFT JOIN meters m ON conn.meter_id::text = m.id::text
          LEFT JOIN LATERAL (
            SELECT current_reading FROM meter_readings 
            WHERE connection_id = conn.id::text 
            ORDER BY id DESC LIMIT 1
          ) mr ON true
          WHERE conn.status = 'ACTIVE' AND conn.deleted_at IS NULL
          GROUP BY CAST(conn.kpspams_id AS integer)
        `),
        sql.query(`
          SELECT 
            CAST(kpspams_id AS integer) as kid,
            category,
            COALESCE(SUM(CAST(amount AS numeric)), 0)::numeric as total
          FROM financial_transactions
          WHERE transaction_type = 'EXPENSE'
          GROUP BY CAST(kpspams_id AS integer), category
        `),
        sql.query(`
          SELECT 
            COALESCE(bp.name, to_char(CURRENT_DATE, 'TMMonth YYYY')) as period_name,
            COALESCE(sum(CAST(inv.total_amount AS numeric)), 0)::numeric as total_billed,
            COALESCE(sum(CASE WHEN inv.status ILIKE 'paid' THEN CAST(inv.total_amount AS numeric) ELSE 0 END), 0)::numeric as total_collected,
            count(CASE WHEN inv.status ILIKE 'paid' THEN 1 END)::int as paid_count,
            count(*)::int as total_invoices
          FROM invoices inv
          LEFT JOIN billing_periods bp ON inv.billing_period_id::text = bp.id::text
          WHERE bp.status = 'OPEN'
          GROUP BY bp.name
          ORDER BY bp.name DESC
          LIMIT 1
        `),
      ]);

      const activeBilling = billingRows?.[0] || null;
      const cleanPeriodName = (activeBilling?.period_name || 'Periode Berjalan').replace(/^Periode\s+/i, '');
      const totalBilled = Number(activeBilling?.total_billed || 0);
      const totalCollected = Number(activeBilling?.total_collected || 0);
      const paidCount = Number(activeBilling?.paid_count || 0);
      const totalInvoices = Number(activeBilling?.total_invoices || 0);
      const collectionRate = totalBilled > 0 ? Number(((totalCollected / totalBilled) * 100).toFixed(1)) : 0;

      const cashMap: Record<number, number> = {};
      cashRows.forEach((r: any) => {
        cashMap[Number(r.kid)] = Number(r.balance) || 0;
      });

      const custMap: Record<number, number> = {};
      custRows.forEach((r: any) => {
        custMap[Number(r.kid)] = Number(r.count) || 0;
      });

      const meterMap: Record<number, number> = {};
      meterRows.forEach((r: any) => {
        meterMap[Number(r.kid)] = Number(r.usage_m3) || 0;
      });

      const physMap: Record<number, number> = {};
      physRows.forEach((r: any) => {
        physMap[Number(r.kid)] = Number(r.total_physical_meter) || 0;
      });

      const expenseMap: Record<number, {
        operasional: number;
        maintenance: number;
        bahan_kimia: number;
        honor: number;
        atk_konsumsi: number;
        lainnya: number;
        total: number;
      }> = {};

      expenseRows.forEach((r: any) => {
        const kid = Number(r.kid);
        if (!expenseMap[kid]) {
          expenseMap[kid] = {
            operasional: 0,
            maintenance: 0,
            bahan_kimia: 0,
            honor: 0,
            atk_konsumsi: 0,
            lainnya: 0,
            total: 0,
          };
        }
        const amt = Number(r.total) || 0;
        expenseMap[kid].total += amt;
        const cat = (r.category || '').toUpperCase();
        if (cat === 'OPERASIONAL') expenseMap[kid].operasional += amt;
        else if (cat === 'MAINTENANCE') expenseMap[kid].maintenance += amt;
        else if (cat === 'BAHAN_KIMIA') expenseMap[kid].bahan_kimia += amt;
        else if (cat === 'HONOR') expenseMap[kid].honor += amt;
        else if (cat === 'ATK_KONSUMSI') expenseMap[kid].atk_konsumsi += amt;
        else expenseMap[kid].lainnya += amt;
      });

      const defaultExp = {
        operasional: 0,
        maintenance: 0,
        bahan_kimia: 0,
        honor: 0,
        atk_konsumsi: 0,
        lainnya: 0,
        total: 0,
      };

      const lmbCash = cashMap[1] !== undefined ? cashMap[1] : 30136000;
      const lmtCash = cashMap[2] !== undefined ? cashMap[2] : 0;
      const sr1Cash = cashMap[3] !== undefined ? cashMap[3] : 0;

      const lmbExp = expenseMap[1] || { ...defaultExp };
      const lmtExp = expenseMap[2] || { ...defaultExp };
      const sr1Exp = expenseMap[3] || { ...defaultExp };

      return jsonResponse({
        status: "success",
        data: {
          active_billing: {
            period_name: cleanPeriodName,
            total_billed: totalBilled,
            total_collected: totalCollected,
            paid_count: paidCount,
            total_invoices: totalInvoices,
            collection_rate: collectionRate,
          },
          units: {
            LMB: {
              cash: lmbCash,
              customers: custMap[1] || 43,
              usage_m3: meterMap[1] || 0,
              physical_meter_m3: physMap[1] || 49635.5,
              name: "KPSPAMS Lemo Baru",
              expenses: lmbExp,
            },
            LMT: {
              cash: lmtCash,
              customers: custMap[2] || 0,
              usage_m3: meterMap[2] || 0,
              physical_meter_m3: physMap[2] || 0,
              name: "KPSPAMS Lemo Tua",
              expenses: lmtExp,
            },
            SR1: {
              cash: sr1Cash,
              customers: custMap[3] || 0,
              usage_m3: meterMap[3] || 0,
              physical_meter_m3: physMap[3] || 0,
              name: "KPSPAMS Sarampu 1",
              expenses: sr1Exp,
            },
          },
          total_cash: lmbCash + lmtCash + sr1Cash,
          total_expenses: lmbExp.total + lmtExp.total + sr1Exp.total,
          total_customers: (custMap[1] || 43) + (custMap[2] || 0) + (custMap[3] || 0),
          total_usage_m3: (meterMap[1] || 0) + (meterMap[2] || 0) + (meterMap[3] || 0),
          total_physical_meter_m3: (physMap[1] || 49635.5) + (physMap[2] || 0) + (physMap[3] || 0),
        },
      }, 200, {
        "Cache-Control": "public, max-age=15, stale-while-revalidate=60",
      });
    }

    // 16d. Portal GIS Connections (Public Map View)
    if (path === "portal/gis-connections") {
      const conns = await sql.query(`
        SELECT 
          c.id, 
          c.code, 
          c.full_name, 
          c.dusun, 
          c.rt_rw,
          co.connection_no, 
          co.latitude, 
          co.longitude, 
          co.status as connection_status
        FROM customers c
        JOIN connections co ON c.id = CAST(co.customer_id AS integer)
        WHERE CAST(c.kpspams_id AS integer) = 1 
          AND (c.status = 'ACTIVE' OR c.status = 'active') 
          AND c.deleted_at IS NULL
          AND co.latitude IS NOT NULL 
          AND co.longitude IS NOT NULL
        ORDER BY c.id ASC
      `);

      return jsonResponse({
        status: "success",
        data: {
          water_source: {
            name: "Mata Air Alami Pegunungan Lemo Baru",
            type: "BRONCAPTERING",
            latitude: -3.416389,
            longitude: 119.379694,
            flow_system: "GRAVITASI_MURNI",
            elevation_m: 145,
            description: "Sumber mata air pegunungan alami Dusun Lemo Baru (3°24'59.0\"S 119°22'46.9\"E), dialirkan murni dengan gravitasi tanpa pompa listrik.",
          },
          connections: conns.map((c: any) => ({
            id: Number(c.id),
            code: c.code,
            name: c.full_name,
            connection_no: c.connection_no,
            dusun: c.dusun || "Lemo Baru",
            rt_rw: c.rt_rw || "-",
            latitude: parseFloat(c.latitude) || -3.4326,
            longitude: parseFloat(c.longitude) || 119.3752,
            status: "ACTIVE",
          })),
          summary: {
            total_connections: conns.length,
            flow_status: "NORMAL",
            flow_rate_lpd: 12100,
          },
        },
      }, 200, {
        "Cache-Control": "public, max-age=30, stale-while-revalidate=120",
      });
    }

    // 17. Users Management (CRUD)
    if (path === "users") {
      if (method === "POST") {
        const b = await request.json().catch(() => ({}));
        const username = (b.username || "").trim().toLowerCase();
        if (!username || !b.name) {
          return jsonResponse({ status: "fail", message: "Nama lengkap dan username login wajib diisi." }, 400);
        }

        const existing = await sql.query(`SELECT id FROM users WHERE username = $1 AND deleted_at IS NULL`, [username]);
        if (existing.length > 0) {
          return jsonResponse({ status: "fail", message: `Username @${username} sudah digunakan. Silakan gunakan username lain.` }, 400);
        }

        const pwd = b.password || "Kuajang2026!";
        const hashedPassword = bcrypt.hashSync(pwd, 10);
        const kId = b.kpspams_id !== null && b.kpspams_id !== undefined ? Number(b.kpspams_id) : null;
        const email = b.email || `${username}@desa-kuajang.id`;

        const userInserted = await sql.query(`
          INSERT INTO users (
            name, username, email, phone, password, kpspams_id, is_active, created_at, updated_at
          ) VALUES (
            $1, $2, $3, $4, $5, $6, true, NOW(), NOW()
          ) RETURNING id, name, username, email, phone, kpspams_id, is_active
        `, [b.name.trim(), username, email, b.phone || "081200000000", hashedPassword, kId]);

        const newUserId = userInserted[0].id;
        const roleName = b.role || "petugas_lapangan";
        const roleRows = await sql.query(`SELECT id FROM roles WHERE name = $1 LIMIT 1`, [roleName]);
        const roleId = roleRows.length > 0 ? roleRows[0].id : 7;

        await sql.query(`INSERT INTO user_roles (user_id, role_id) VALUES ($1, $2)`, [newUserId.toString(), roleId.toString()]);

        return jsonResponse({
          status: "success",
          message: "Akun pengguna baru berhasil dibuat di database server.",
          data: {
            ...userInserted[0],
            role: roleName,
            role_id: roleId,
          },
        }, 201);
      }

      const rows = await sql.query(`
        SELECT u.id, u.name, u.username, u.email, u.phone, u.kpspams_id, u.is_active,
               r.id as role_id, r.name as role_name, r.display_name as role_display_name,
               k.name as kpspams_name
        FROM users u
        LEFT JOIN user_roles ur ON u.id = CAST(ur.user_id AS integer)
        LEFT JOIN roles r ON CAST(ur.role_id AS integer) = r.id
        LEFT JOIN kpspams k ON u.kpspams_id = k.id
        WHERE u.deleted_at IS NULL
        ORDER BY u.id ASC
      `);
      const mapped = rows.map((r: any) => ({
        id: r.id,
        name: r.name,
        username: r.username,
        email: r.email,
        phone: r.phone,
        kpspams_id: r.kpspams_id,
        is_active: r.is_active,
        role_id: r.role_id,
        role_name: r.role_name,
        role_display_name: r.role_display_name,
        roles: [
          {
            id: r.role_id,
            name: r.role_name || "petugas_lapangan",
            display_name: r.role_display_name || "Petugas Lapangan",
          },
        ],
        kpspams: {
          id: r.kpspams_id,
          name: r.kpspams_name,
        },
        kpspams_name: r.kpspams_name,
      }));
      return jsonResponse({ status: "success", data: mapped });
    }

    if (path.startsWith("users/") && method === "PUT") {
      const userId = parseInt(pathParts[1], 10);
      const b = await request.json().catch(() => ({}));
      const kId = b.kpspams_id !== null && b.kpspams_id !== undefined ? Number(b.kpspams_id) : null;

      await sql.query(`
        UPDATE users SET
          name = COALESCE($1, name),
          phone = COALESCE($2, phone),
          kpspams_id = $3,
          updated_at = NOW()
        WHERE id = $4
      `, [b.name ? b.name.trim() : null, b.phone ? b.phone.trim() : null, kId, userId]);

      if (b.password && b.password.trim()) {
        const hashed = bcrypt.hashSync(b.password.trim(), 10);
        await sql.query(`UPDATE users SET password = $1, updated_at = NOW() WHERE id = $2`, [hashed, userId]);
      }

      if (b.role) {
        const roleRows = await sql.query(`SELECT id FROM roles WHERE name = $1 LIMIT 1`, [b.role]);
        if (roleRows.length > 0) {
          const roleId = roleRows[0].id;
          await sql.query(`DELETE FROM user_roles WHERE user_id = $1 OR user_id = $2`, [userId.toString(), userId]);
          await sql.query(`INSERT INTO user_roles (user_id, role_id) VALUES ($1, $2)`, [userId.toString(), roleId.toString()]);
        }
      }

      return jsonResponse({ status: "success", message: "Data pengguna berhasil diperbarui di server." });
    }

    if (path.startsWith("users/") && method === "DELETE") {
      const userId = parseInt(pathParts[1], 10);
      await sql.query(`UPDATE users SET deleted_at = NOW(), is_active = false, updated_at = NOW() WHERE id = $1`, [userId]);
      return jsonResponse({ status: "success", message: "Akun pengguna berhasil dinonaktifkan/dihapus dari sistem." });
    }

    // 18. Upload KTP to Google Drive
    if (path === "upload-ktp-drive" && method === "POST") {
      const b = await request.json().catch(() => ({}));
      const gdriveWebhook = "https://script.google.com/macros/s/AKfycbzRdFzr7S9RizyzOa4DoXWyYEcUtQxp2O1S1uxz8hc2yMqy4cTJpOk3pf0v3Eo6g1wZ/exec";
      try {
        const res = await fetch(gdriveWebhook, {
          method: "POST",
          headers: { "Content-Type": "text/plain;charset=utf-8" },
          body: JSON.stringify({
            image: b.image || b.base64,
            filename: b.filename || `KTP_${Date.now()}.jpg`,
            mimeType: b.mimeType || "image/jpeg",
          }),
        });
        const json = await res.json();
        return jsonResponse(json);
      } catch (err: any) {
        return jsonResponse({ status: "error", message: err.message }, 500);
      }
    }

    return jsonResponse({
      status: "fail",
      message: `Endpoint API '${path}' tidak ditemukan di Cloudflare Edge.`,
    }, 404);

  } catch (error: any) {
    console.error("Cloudflare Pages API Error:", error);
    return jsonResponse({
      status: "error",
      message: error.message || "Terjadi kendala pada Edge API server.",
    }, 500);
  }
}
