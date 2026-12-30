import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import type { Database } from "@/lib/supabase/types";
import { getUserFacingError } from "@/lib/user-facing-error";
import { getSupabaseAdminClient } from "@backend/index";

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function getErrorMessage(error: unknown, fallback: string) {
  return getUserFacingError(error, fallback);
}

function getAdminClient() {
  return getSupabaseAdminClient();
}

async function resolveCallerBusiness(
  adminClient: ReturnType<typeof getAdminClient>,
  callerId: string,
  callerRole: string,
  callerName: string,
  existingBusinessId?: string | null,
): Promise<string | null> {
  if (existingBusinessId) return existingBusinessId;

  if (callerRole === "owner") {
    const { data: biz, error: bizError } = await adminClient
      .from("businesses")
      .upsert(
        { owner_id: callerId, name: `${callerName.trim() || "Fluxa"} Store` },
        { onConflict: "owner_id" },
      )
      .select("id")
      .maybeSingle();

    if (bizError) {
      console.error("Unable to resolve/create business:", bizError);
      return null;
    }

    if (biz?.id) {
      const { error: linkErr } = await adminClient
        .from("profiles")
        .update({ business_id: biz.id })
        .eq("id", callerId);
      if (linkErr) {
        console.error("Unable to link business_id to owner profile:", linkErr);
      }
      return biz.id;
    }
  }

  return null;
}

// GET: Ambil daftar staf milik bisnis pemanggil saja
export async function GET() {
  try {
    const supabase = await createClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();

    if (!user) {
      return NextResponse.json(
        { error: "Unauthorized: Silakan login terlebih dahulu." },
        { status: 401 },
      );
    }

    const adminClient = getAdminClient();
    const { data: callerProfile, error: callerErr } = await adminClient
      .from("profiles")
      .select("id, role, full_name, approval_status, business_id")
      .eq("id", user.id)
      .maybeSingle();

    if (
      callerErr ||
      !callerProfile ||
      callerProfile.approval_status !== "approved" ||
      !["admin", "owner", "super_admin"].includes(callerProfile.role)
    ) {
      return NextResponse.json(
        { error: "Forbidden: Hak akses ditolak." },
        { status: 403 },
      );
    }

    if (callerProfile.role === "super_admin") {
      const { data: allUsers, error: allErr } = await adminClient
        .from("profiles")
        .select("id, full_name, role, phone, email, created_at, business_id")
        .order("created_at", { ascending: false })
        .limit(200);
      if (allErr) throw allErr;
      return NextResponse.json(
        { users: allUsers || [] },
        { headers: { "Cache-Control": "private, no-store" } },
      );
    }

    const { data: hasAccess, error: accessErr } = await supabase.rpc("is_admin_or_owner");
    if (accessErr || !hasAccess) {
      return NextResponse.json(
        { error: "Masa aktif atau langganan usaha telah berakhir." },
        { status: 403 },
      );
    }

    const businessId = await resolveCallerBusiness(
      adminClient,
      user.id,
      callerProfile.role,
      callerProfile.full_name,
      callerProfile.business_id,
    );

    let query = adminClient
      .from("profiles")
      .select("id, full_name, role, phone, email, created_at, business_id")
      .order("created_at", { ascending: false })
      .limit(200);

    if (callerProfile.role === "admin") {
      query = query.eq("role", "kasir");
    }

    if (businessId) {
      query = query.eq("business_id", businessId);
    } else {
      query = query.eq("id", user.id);
    }

    const { data: users, error: fetchError } = await query;
    if (fetchError) throw fetchError;

    return NextResponse.json(
      { users: users || [] },
      { headers: { "Cache-Control": "private, no-store" } },
    );
  } catch (error: unknown) {
    console.error("API Error get users:", error);
    return NextResponse.json(
      { error: getErrorMessage(error, "Terjadi kesalahan server.") },
      { status: 500 },
    );
  }
}

// POST: Tambah akun staf (Admin hanya boleh buat kasir untuk bisnisnya)
export async function POST(req: Request) {
  try {
    const supabase = await createClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();

    if (!user) {
      return NextResponse.json(
        { error: "Unauthorized: Silakan login terlebih dahulu." },
        { status: 401 },
      );
    }

    const adminClient = getAdminClient();
    const { data: callerProfile, error: callerErr } = await adminClient
      .from("profiles")
      .select("id, role, approval_status, full_name, business_id")
      .eq("id", user.id)
      .maybeSingle();

    if (
      callerErr ||
      !callerProfile ||
      callerProfile.approval_status !== "approved" ||
      !["admin", "owner", "super_admin"].includes(callerProfile.role)
    ) {
      return NextResponse.json(
        { error: "Forbidden: Hanya Admin atau Owner yang dapat membuat pengguna." },
        { status: 403 },
      );
    }

    if (callerProfile.role !== "super_admin") {
      const { data: hasAccess, error: accessErr } = await supabase.rpc("is_admin_or_owner");
      if (accessErr || !hasAccess) {
        return NextResponse.json(
          { error: "Masa aktif atau langganan usaha telah berakhir." },
          { status: 403 },
        );
      }
    }

    let body: Record<string, unknown>;
    try {
      const parsed = await req.json();
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
        return NextResponse.json({ error: "Format data tidak valid." }, { status: 400 });
      }
      body = parsed as Record<string, unknown>;
    } catch {
      return NextResponse.json({ error: "Format JSON tidak valid." }, { status: 400 });
    }

    let businessId: string | null = null;
    if (callerProfile.role === "super_admin") {
      const requestedBizId = typeof body.business_id === "string" ? body.business_id.trim() : "";
      if (!requestedBizId || !UUID_REGEX.test(requestedBizId)) {
        return NextResponse.json(
          { error: "Akun staf wajib ditautkan ke business_id yang valid." },
          { status: 400 },
        );
      }
      const { data: biz, error: bizErr } = await adminClient
        .from("businesses")
        .select("id")
        .eq("id", requestedBizId)
        .maybeSingle();
      if (bizErr) throw bizErr;
      if (!biz) {
        return NextResponse.json({ error: "Bisnis tujuan tidak ditemukan." }, { status: 404 });
      }
      businessId = biz.id;
    } else {
      businessId = await resolveCallerBusiness(
        adminClient,
        user.id,
        callerProfile.role,
        callerProfile.full_name,
        callerProfile.business_id,
      );
      if (!businessId) {
        return NextResponse.json(
          { error: "Akun Anda belum terhubung ke data bisnis aktif." },
          { status: 422 },
        );
      }
    }

    const fullName = typeof body.full_name === "string" ? body.full_name.trim() : "";
    const email = typeof body.email === "string" ? body.email.trim().toLowerCase() : "";
    const password = typeof body.password === "string" ? body.password : "";
    const phone = body.phone === undefined || body.phone === null ? null : typeof body.phone === "string" ? body.phone.trim() || null : undefined;

    if (fullName.length < 2 || fullName.length > 120) {
      return NextResponse.json({ error: "Nama lengkap wajib diisi (2–120 karakter)." }, { status: 400 });
    }
    if (email.length > 254 || !EMAIL_REGEX.test(email)) {
      return NextResponse.json({ error: "Format email tidak valid." }, { status: 400 });
    }
    if (password.trim().length < 8 || password.length > 72) {
      return NextResponse.json({ error: "Password minimal 8 dan maksimal 72 karakter." }, { status: 400 });
    }
    if (phone === undefined || (phone !== null && phone.length > 32)) {
      return NextResponse.json({ error: "Nomor telepon tidak valid (maks 32 karakter)." }, { status: 400 });
    }

    // Guard: Admin HANYA boleh menambahkan akun kasir
    let targetRole: "kasir" | "admin" = "kasir";
    if (
      (callerProfile.role === "owner" || callerProfile.role === "super_admin") &&
      (body.role === "kasir" || body.role === "admin")
    ) {
      targetRole = body.role;
    }

    const { data: authData, error: authError } = await adminClient.auth.admin.createUser({
      email,
      password,
      email_confirm: true,
      user_metadata: {
        full_name: fullName,
        role: targetRole,
        phone,
        business_id: businessId,
        onboarding_tour_pending: true,
      },
    });

    if (authError) {
      const authErrorMessage = authError.message.toLowerCase();
      if (
        authError.code === "user_already_exists" ||
        authErrorMessage.includes("already been registered") ||
        authErrorMessage.includes("already registered")
      ) {
        return NextResponse.json(
          { error: "Email tersebut sudah terdaftar. Gunakan email lain atau edit akun yang sudah ada." },
          { status: 409 },
        );
      }

      return NextResponse.json(
        { error: getErrorMessage(authError, "Akun belum dapat dibuat. Silakan periksa data dan coba lagi.") },
        { status: 400 },
      );
    }

    const createdUser = authData.user;
    const nowIso = new Date().toISOString();

    const { error: profileError } = await adminClient
      .from("profiles")
      .upsert({
        id: createdUser.id,
        full_name: fullName,
        role: targetRole,
        phone,
        email,
        business_id: businessId,
        approval_status: "approved",
        approved_at: nowIso,
        updated_at: nowIso,
      })
      .select("id")
      .single();

    if (profileError) {
      const { error: cleanupError } = await adminClient.auth.admin.deleteUser(createdUser.id);
      if (cleanupError) {
        console.error("Unable to remove user after profile upsert failed.", cleanupError);
      }
      console.error("Unable to save staff profile.", profileError);
      return NextResponse.json({ error: "Profil pengguna belum dapat disimpan." }, { status: 500 });
    }

    return NextResponse.json({
      success: true,
      user: {
        id: createdUser.id,
        full_name: fullName,
        role: targetRole,
        phone,
        email,
        business_id: businessId,
        created_at: nowIso,
      },
    });
  } catch (error: unknown) {
    console.error("API Error create user:", error);
    return NextResponse.json(
      { error: getErrorMessage(error, "Terjadi kesalahan server.") },
      { status: 500 },
    );
  }
}

// PUT: Edit akun staf (Terikat ketat ke bisnis pemanggil)
export async function PUT(req: Request) {
  try {
    const supabase = await createClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();

    if (!user) {
      return NextResponse.json({ error: "Unauthorized: Silakan login." }, { status: 401 });
    }

    const adminClient = getAdminClient();
    const { data: callerProfile, error: callerErr } = await adminClient
      .from("profiles")
      .select("id, role, approval_status, full_name, business_id")
      .eq("id", user.id)
      .maybeSingle();

    if (
      callerErr ||
      !callerProfile ||
      callerProfile.approval_status !== "approved" ||
      !["admin", "owner", "super_admin"].includes(callerProfile.role)
    ) {
      return NextResponse.json({ error: "Forbidden: Hak akses ditolak." }, { status: 403 });
    }

    if (callerProfile.role !== "super_admin") {
      const { data: hasAccess, error: accessErr } = await supabase.rpc("is_admin_or_owner");
      if (accessErr || !hasAccess) {
        return NextResponse.json(
          { error: "Masa aktif atau langganan usaha telah berakhir." },
          { status: 403 },
        );
      }
    }

    const businessId = await resolveCallerBusiness(
      adminClient,
      user.id,
      callerProfile.role,
      callerProfile.full_name,
      callerProfile.business_id,
    );

    let body: Record<string, unknown>;
    try {
      const parsed = await req.json();
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
        return NextResponse.json({ error: "Format data tidak valid." }, { status: 400 });
      }
      body = parsed as Record<string, unknown>;
    } catch {
      return NextResponse.json({ error: "Format JSON tidak valid." }, { status: 400 });
    }

    const id = typeof body.id === "string" ? body.id.trim() : "";
    const fullName = typeof body.full_name === "string" ? body.full_name.trim() : "";
    const phone = body.phone === undefined || body.phone === null ? null : typeof body.phone === "string" ? body.phone.trim() || null : undefined;
    const rawPassword = body.password;

    if (!UUID_REGEX.test(id)) {
      return NextResponse.json({ error: "ID pengguna tidak valid." }, { status: 400 });
    }
    if (fullName.length < 2 || fullName.length > 120) {
      return NextResponse.json({ error: "Nama lengkap wajib diisi (2–120 karakter)." }, { status: 400 });
    }
    if (phone === undefined || (phone !== null && phone.length > 32)) {
      return NextResponse.json({ error: "Nomor telepon tidak valid (maks 32 karakter)." }, { status: 400 });
    }

    let nextPassword: string | undefined;
    if (rawPassword !== undefined && rawPassword !== null && rawPassword !== "") {
      if (typeof rawPassword !== "string" || rawPassword.trim().length < 8 || rawPassword.length > 72) {
        return NextResponse.json(
          { error: "Password baru harus terdiri dari 8–72 karakter." },
          { status: 400 },
        );
      }
      nextPassword = rawPassword;
    }

    const { data: targetProfile, error: targetError } = await adminClient
      .from("profiles")
      .select("id, full_name, email, phone, role, business_id, approval_status")
      .eq("id", id)
      .maybeSingle();

    if (targetError) throw targetError;
    if (!targetProfile) {
      return NextResponse.json({ error: "Pengguna tidak ditemukan." }, { status: 404 });
    }

    if (targetProfile.role === "super_admin") {
      return NextResponse.json(
        { error: "Akun Super Admin hanya dapat dikelola melalui proses Super Admin." },
        { status: 403 },
      );
    }

    if (callerProfile.role !== "super_admin") {
      if (!businessId || !targetProfile.business_id || targetProfile.business_id !== businessId) {
        return NextResponse.json(
          { error: "Akses ditolak: Staf ini bukan anggota bisnis Anda." },
          { status: 403 },
        );
      }
      if (targetProfile.role === "owner" && targetProfile.id !== user.id) {
        return NextResponse.json(
          { error: "Akses ditolak: Anda tidak dapat mengubah akun pemilik lain." },
          { status: 403 },
        );
      }
    }

    if (callerProfile.role === "admin" && targetProfile.role !== "kasir") {
      return NextResponse.json(
        { error: "Akses ditolak: Admin hanya berwenang mengelola akun kasir." },
        { status: 403 },
      );
    }

    let nextRole = targetProfile.role;
    if (
      body.role !== undefined &&
      body.role !== targetProfile.role
    ) {
      // Cegah self-demotion dan perubahan role owner lewat endpoint staf
      if (targetProfile.role === "owner" || targetProfile.id === user.id) {
        return NextResponse.json(
          { error: "Role akun Owner atau akun Anda sendiri tidak dapat diubah melalui menu staf." },
          { status: 403 },
        );
      }
      if (
        (callerProfile.role === "owner" || callerProfile.role === "super_admin") &&
        (body.role === "kasir" || body.role === "admin")
      ) {
        nextRole = body.role;
      } else {
        return NextResponse.json({ error: "Perubahan role tidak diizinkan." }, { status: 403 });
      }
    }

    const updateProfileData: Database["public"]["Tables"]["profiles"]["Update"] = {
      full_name: fullName,
      phone,
      role: nextRole,
      updated_at: new Date().toISOString(),
    };

    const { error: updateProfErr } = await adminClient
      .from("profiles")
      .update(updateProfileData)
      .eq("id", id);

    if (updateProfErr) {
      console.error("Unable to update user profile:", updateProfErr);
      return NextResponse.json(
        { error: "Data profil belum dapat diperbarui. Silakan coba lagi." },
        { status: 400 },
      );
    }

    const authUpdatePayload: {
      user_metadata: Record<string, unknown>;
      password?: string;
    } = {
      user_metadata: {
        full_name: fullName,
        phone,
        role: nextRole,
      },
    };
    if (nextPassword) {
      authUpdatePayload.password = nextPassword;
    }

    const { error: authUpdateError } = await adminClient.auth.admin.updateUserById(
      id,
      authUpdatePayload,
    );
    if (authUpdateError) {
      // Rollback profile so auth & profile stay in sync
      await adminClient
        .from("profiles")
        .update({
          full_name: targetProfile.full_name,
          phone: targetProfile.phone,
          role: targetProfile.role,
          updated_at: new Date().toISOString(),
        })
        .eq("id", id);
      console.error("Auth account update failed; profile rolled back:", authUpdateError);
      return NextResponse.json(
        { error: "Perubahan akun gagal diselesaikan. Data dikembalikan seperti semula." },
        { status: 502 },
      );
    }

    return NextResponse.json({
      success: true,
      user: {
        id: targetProfile.id,
        full_name: fullName,
        email: targetProfile.email,
        phone,
        role: nextRole,
        business_id: targetProfile.business_id,
        approval_status: targetProfile.approval_status,
      },
    });
  } catch (error: unknown) {
    console.error("API Error update user:", error);
    return NextResponse.json(
      { error: getErrorMessage(error, "Terjadi kesalahan server.") },
      { status: 500 },
    );
  }
}

// DELETE: Hapus akun staf (soft-deactivate bila masih terikat riwayat transaksi)
export async function DELETE(req: Request) {
  try {
    const supabase = await createClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();

    if (!user) {
      return NextResponse.json({ error: "Unauthorized: Silakan login." }, { status: 401 });
    }

    const adminClient = getAdminClient();
    const { data: callerProfile, error: callerErr } = await adminClient
      .from("profiles")
      .select("id, role, approval_status, full_name, business_id")
      .eq("id", user.id)
      .maybeSingle();

    if (
      callerErr ||
      !callerProfile ||
      callerProfile.approval_status !== "approved" ||
      !["admin", "owner", "super_admin"].includes(callerProfile.role)
    ) {
      return NextResponse.json({ error: "Forbidden: Hak akses ditolak." }, { status: 403 });
    }

    if (callerProfile.role !== "super_admin") {
      const { data: hasAccess, error: accessErr } = await supabase.rpc("is_admin_or_owner");
      if (accessErr || !hasAccess) {
        return NextResponse.json(
          { error: "Masa aktif atau langganan usaha telah berakhir." },
          { status: 403 },
        );
      }
    }

    const businessId = await resolveCallerBusiness(
      adminClient,
      user.id,
      callerProfile.role,
      callerProfile.full_name,
      callerProfile.business_id,
    );

    const { searchParams } = new URL(req.url);
    const id = searchParams.get("id") || "";

    if (!UUID_REGEX.test(id)) {
      return NextResponse.json({ error: "ID pengguna tidak valid." }, { status: 400 });
    }

    if (id === user.id) {
      return NextResponse.json({ error: "Tidak dapat menghapus akun Anda sendiri." }, { status: 400 });
    }

    const { data: targetProfile, error: targetError } = await adminClient
      .from("profiles")
      .select("id, full_name, role, business_id")
      .eq("id", id)
      .maybeSingle();

    if (targetError) throw targetError;
    if (!targetProfile) {
      return NextResponse.json({ error: "Pengguna tidak ditemukan." }, { status: 404 });
    }

    if (targetProfile.role === "super_admin") {
      return NextResponse.json({ error: "Akun Super Admin tidak dapat dihapus." }, { status: 403 });
    }
    if (targetProfile.role === "owner") {
      return NextResponse.json(
        { error: "Akses ditolak: Akun Owner tidak dapat dihapus melalui menu staf." },
        { status: 403 },
      );
    }

    if (callerProfile.role !== "super_admin") {
      if (!businessId || !targetProfile.business_id || targetProfile.business_id !== businessId) {
        return NextResponse.json(
          { error: "Akses ditolak: Staf ini bukan anggota bisnis Anda." },
          { status: 403 },
        );
      }
    }

    if (callerProfile.role === "admin" && targetProfile.role !== "kasir") {
      return NextResponse.json(
        { error: "Akses ditolak: Admin hanya berwenang menghapus akun kasir." },
        { status: 403 },
      );
    }

    const { error: delAuthErr } = await adminClient.auth.admin.deleteUser(id);
    if (delAuthErr) {
      // Kemungkinan akun memiliki riwayat shift/penjualan/biaya (FK NOT NULL ON DELETE NO ACTION).
      // Lakukan soft-deactivate agar histori tetap utuh dan akses langsung dicabut.
      const { error: banErr } = await adminClient.auth.admin.updateUserById(id, {
        ban_duration: "876000h",
      });
      const { error: deactivateProfErr } = await adminClient
        .from("profiles")
        .update({ approval_status: "rejected", updated_at: new Date().toISOString() })
        .eq("id", id);

      if (banErr || deactivateProfErr) {
        console.error("Failed to delete or deactivate staff user:", { delAuthErr, banErr, deactivateProfErr });
        return NextResponse.json(
          { error: "Akun staf belum dapat dihapus atau dinonaktifkan. Silakan coba lagi." },
          { status: 409 },
        );
      }

      return NextResponse.json({
        success: true,
        deactivated: true,
        message: `Akun ${targetProfile.full_name} memiliki riwayat transaksi sehingga dinonaktifkan dan akses masuk dicabut.`,
      });
    }

    return NextResponse.json({
      success: true,
      message: `Akun ${targetProfile.full_name} berhasil dihapus.`,
    });
  } catch (error: unknown) {
    console.error("API Error delete user:", error);
    return NextResponse.json(
      { error: getErrorMessage(error, "Terjadi kesalahan server.") },
      { status: 500 },
    );
  }
}
