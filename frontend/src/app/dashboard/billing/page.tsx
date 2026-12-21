"use client";

import React, { useState, useEffect, useMemo } from "react";
import Link from "next/link";
import { DashboardLayout } from "@/components/layout/DashboardLayout";
import { Card } from "@/components/ui/Card";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { DEMO_CUSTOMERS, DemoCustomer } from "@/lib/demo-data";
import { apiClient } from "@/lib/api-client";
import { useAuth } from "@/context/AuthContext";
import { WaBroadcastModal, BroadcastCustomer } from "@/components/billing/WaBroadcastModal";
import {
  MessageCircle,
  Smartphone,
  Search,
  Filter,
  Users,
  CheckCircle2,
  Clock,
  Phone,
  Copy,
  Check,
  Send,
  Sparkles,
  ExternalLink,
  DollarSign,
  AlertCircle,
  Calendar,
  Building2,
  ChevronRight,
  RefreshCw,
  Lock,
  ShieldCheck,
  CheckCircle,
  FileText,
  AlertTriangle,
  Undo2,
  RotateCcw,
} from "lucide-react";

export default function BillingPage() {
  const { user, isDesaLevel, activeKpspamsId } = useAuth();

  // State Pelanggan
  const [customers, setCustomers] = useState<DemoCustomer[]>(() => {
    if (typeof window !== "undefined") {
      const saved = localStorage.getItem("kpspams_customers");
      if (saved) {
        try {
          const parsed = JSON.parse(saved);
          if (
            Array.isArray(parsed) &&
            !parsed.some((c: any) => c.name === "Baharuddin S." || c.connectionNo === "SR-LMB-00005")
          ) {
            return parsed;
          }
        } catch {
          // fallback
        }
      }
    }
    return DEMO_CUSTOMERS;
  });

  const [unpaidInvoices, setUnpaidInvoices] = useState<Record<string, any>>({});
  const [searchQuery, setSearchQuery] = useState("");
  const [filterDusun, setFilterDusun] = useState("ALL");
  const [filterStatus, setFilterStatus] = useState<"ALL" | "UNPAID" | "OCTOBER_ARREARS" | "NOVEMBER_CURRENT" | "PAID">("ALL");
  const [isBroadcastOpen, setIsBroadcastOpen] = useState(false);
  const [copiedId, setCopiedId] = useState<number | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [currentPage, setCurrentPage] = useState(1);
  const [pageSize, setPageSize] = useState(15);

  // State Billing Cycle Rollover (Tutup Buku Akhir Bulan)
  const [rolloverStatus, setRolloverStatus] = useState<any>(null);
  const [isRolloverModalOpen, setIsRolloverModalOpen] = useState(false);
  const [isRolloverConfirmChecked, setIsRolloverConfirmChecked] = useState(false);
  const [isExecutingRollover, setIsExecutingRollover] = useState(false);
  const [rolloverSuccessMsg, setRolloverSuccessMsg] = useState<string | null>(null);

  // State Pemutihan Tagihan (Waiver Tagihan Oktober)
  const [waiveCustomer, setWaiveCustomer] = useState<DemoCustomer | null>(null);
  const [waiveReason, setWaiveReason] = useState<string>("KEMARAU_AIR_MATI");
  const [waiveNotes, setWaiveNotes] = useState<string>("");
  const [isWaiving, setIsWaiving] = useState<boolean>(false);
  const [waiveSuccessMsg, setWaiveSuccessMsg] = useState<string | null>(null);

  // State Revert / Anulir Pembayaran (Koreksi Salah Klik - Bendahara & Super Admin)
  const [revertCustomer, setRevertCustomer] = useState<DemoCustomer | null>(null);
  const [revertReason, setRevertReason] = useState<string>("Petugas lapangan salah klik pelunasan (uang belum diterima)");
  const [isReverting, setIsReverting] = useState<boolean>(false);
  const [revertSuccessMsg, setRevertSuccessMsg] = useState<string | null>(null);

  const canRevertPayment =
    user?.role === "bendahara_kpspams" ||
    user?.role === "super_admin" ||
    user?.role === "admin_desa";

  const handleExecuteWaiveInvoice = async () => {
    if (!waiveCustomer) return;
    setIsWaiving(true);
    try {
      const res = await apiClient("/billing/waive-invoice", {
        method: "POST",
        body: JSON.stringify({
          customer_id: waiveCustomer.id,
          connection_no: waiveCustomer.connectionNo,
          invoice_id: waiveCustomer.octoberInvoiceId || undefined,
          reason_category: waiveReason,
          notes: waiveNotes,
        }),
      });

      if (res?.status === "success") {
        setWaiveSuccessMsg(`Tagihan tunggakan untuk ${waiveCustomer.name} berhasil diputihkan (Rp 0).`);
        setWaiveCustomer(null);
        setWaiveNotes("");
        await fetchData();
        setTimeout(() => setWaiveSuccessMsg(null), 6000);
      } else {
        alert(res?.message || "Gagal memproses pemutihan tagihan.");
      }
    } catch (err: any) {
      alert("Terjadi kesalahan saat memproses pemutihan: " + (err?.message || err));
    } finally {
      setIsWaiving(false);
    }
  };

  const handleExecuteRevertPayment = async () => {
    if (!revertCustomer) return;
    setIsReverting(true);
    const activeInv = unpaidInvoices[revertCustomer.connectionNo] || unpaidInvoices[`CUST_${revertCustomer.id}`];
    try {
      const res = await apiClient("/billing/revert-payment", {
        method: "POST",
        body: JSON.stringify({
          invoice_id: activeInv?.id,
          customer_id: revertCustomer.id,
          connection_no: revertCustomer.connectionNo,
          reason: revertReason,
        }),
      });
      if (res?.status === "success") {
        setRevertSuccessMsg(res.message);
        setRevertCustomer(null);
        if (typeof window !== "undefined") {
          try {
            const cached = localStorage.getItem("kpspams_customers");
            if (cached) {
              let list = JSON.parse(cached);
              list = list.map((c: any) => {
                if (c.id === revertCustomer.id || c.connectionNo === revertCustomer.connectionNo) {
                  return { ...c, billingStatus: "UNPAID" };
                }
                return c;
              });
              localStorage.setItem("kpspams_customers", JSON.stringify(list));
            }
          } catch (e) {
            console.warn("Local storage update error:", e);
          }
        }
        await fetchData();
        setTimeout(() => setRevertSuccessMsg(null), 6000);
      } else {
        alert(res?.message || "Gagal membatalkan pelunasan.");
      }
    } catch (err: any) {
      alert("Terjadi kesalahan saat membatalkan pelunasan: " + (err?.message || err));
    } finally {
      setIsReverting(false);
    }
  };

  // Multi-tenant Isolation: Filter sesuai KPSPAMS aktif / user tenant
  const effectiveKpspamsId =
    !isDesaLevel && user?.kpspamsId
      ? Number(user.kpspamsId)
      : activeKpspamsId !== null && activeKpspamsId !== undefined
      ? Number(activeKpspamsId)
      : 1;

  const filteredByTenant = useMemo(() => {
    if (effectiveKpspamsId === null) return customers;
    return customers.filter((c) => Number(c.kpspamsId) === Number(effectiveKpspamsId));
  }, [customers, effectiveKpspamsId]);

  // Fetch data terbaru dari API
  const fetchData = async () => {
    setIsLoading(true);
    try {
      const custRes = await apiClient("/customers?per_page=1000");
      if (custRes?.status === "success" && Array.isArray(custRes.data) && custRes.data.length > 0) {
        const mapped: DemoCustomer[] = custRes.data.map((item: any) => {
          const primaryConn = item.connections?.[0];
          const rawReading =
            item.last_reading ??
            item.lastReading ??
            item.initial_reading ??
            primaryConn?.meter?.current_reading ??
            primaryConn?.meter?.initial_reading ??
            0;

          return {
            id: item.id,
            connectionNo:
              primaryConn?.connection_no ||
              primaryConn?.connection_number ||
              item.connection_no ||
              `SR-${item.id}`,
            name: item.full_name || item.name,
            nik: item.nik || "",
            address: item.identity_address || item.address,
            phone: item.phone,
            dusun: item.dusun || primaryConn?.dusun?.name || "Lemo Baru",
            kpspamsId: Number(item.kpspams_id || item.kpspams?.id || 1),
            kpspamsName:
              item.kpspams_name ||
              item.kpspams?.name ||
              (Number(item.kpspams_id) === 1 ? "KPSPAMS Lemo Baru" : `KPSPAMS Unit ${item.kpspams_id}`),
            meterSerial: item.meter_serial || primaryConn?.meter?.serial_number || "MTR-1001",
            lastReading: Number(rawReading) || 0,
            status: ((item.connection_status || item.status) === "ACTIVE"
              ? "ACTIVE"
              : "INACTIVE") as any,
            tariffType: item.customer_type?.name || "Rumah Tangga",
            billingStatus: item.billing_status || "UNPAID",
            hasOctoberArrears: Boolean(item.has_arrears ?? item.has_october_arrears),
            hasArrears: Boolean(item.has_arrears ?? item.has_october_arrears),
            pastArrearsCount: Number(item.past_arrears_count || 0),
            pastArrearsAmount: Number(item.past_arrears_amount || 0),
            currentUnpaidAmount: Number(item.current_unpaid_amount || 0),
            arrearsInvoiceIds: Array.isArray(item.arrears_invoice_ids) ? item.arrears_invoice_ids.map(Number) : [],
            arrearsPeriodLabels: item.arrears_period_labels || "",
            activePeriodName: item.active_period_name || "",
            unpaidMonths: Number(item.unpaid_months || (item.billing_status === "UNPAID" ? 1 : 0)),
            totalArrears: Number(item.total_arrears || (item.billing_status === "UNPAID" ? 10000 : 0)),
            octoberInvoiceId: item.october_invoice_id ? Number(item.october_invoice_id) : null,
          };
        });
        setCustomers(mapped);
      }
    } catch (err) {
      console.warn("Gagal fetch pelanggan:", err);
    }

    try {
      const invRes = await apiClient("/invoices?per_page=1000");
      if (invRes?.status === "success" && Array.isArray(invRes.data)) {
        const invMap: Record<string, any> = {};
        invRes.data.forEach((inv: any) => {
          const connNo = inv.connection_no || inv.connection?.connection_no;
          if (connNo) invMap[connNo] = inv;
          if (inv.customer_id) invMap[`CUST_${inv.customer_id}`] = inv;
        });
        setUnpaidInvoices(invMap);
      }
    } catch (err) {
      console.warn("Gagal fetch tagihan:", err);
    }

    try {
      const roRes = await apiClient("/billing/rollover-status");
      if (roRes?.status === "success") {
        setRolloverStatus(roRes.data);
      }
    } catch (err) {
      console.warn("Gagal fetch status rollover:", err);
    } finally {
      setIsLoading(false);
    }
  };

  useEffect(() => {
    fetchData();
  }, [activeKpspamsId]);

  // Dusun unik
  const dusunList = useMemo(() => {
    const set = new Set<string>();
    filteredByTenant.forEach((c) => {
      if (c.dusun) set.add(c.dusun);
    });
    return Array.from(set);
  }, [filteredByTenant]);

  // Statistik Ringkas
  const stats = useMemo(() => {
    const total = filteredByTenant.length;
    const paid = filteredByTenant.filter((c) => c.billingStatus === "PAID").length;
    const unpaid = total - paid;
    const octoberArrears = filteredByTenant.filter((c) => Boolean(c.hasOctoberArrears)).length;
    const novemberCurrent = filteredByTenant.filter((c) => c.billingStatus === "UNPAID" && !c.hasOctoberArrears).length;
    const withPhone = filteredByTenant.filter((c) => !!c.phone).length;
    const totalAmount = total * 10000;
    const paidAmount = paid * 10000;
    const unpaidAmount = unpaid * 10000;
    return {
      total,
      paid,
      unpaid,
      octoberArrears,
      novemberCurrent,
      withPhone,
      totalAmount,
      paidAmount,
      unpaidAmount,
      collectionRate: total > 0 ? Math.round((paid / total) * 100) : 0,
    };
  }, [filteredByTenant]);

  // List untuk Broadcast Modal
  const broadcastList: BroadcastCustomer[] = useMemo(() => {
    const activePeriod = rolloverStatus?.current_period_name || "Periode Berjalan";
    return filteredByTenant.map((c) => {
      const inv = unpaidInvoices[c.connectionNo] || unpaidInvoices[`CUST_${c.id}`];
      return {
        id: c.id,
        name: c.name,
        connectionNo: c.connectionNo,
        phone: c.phone,
        dusun: c.dusun,
        kpspamsName:
          c.kpspamsName ||
          (Number(c.kpspamsId) === 1 ? "KPSPAMS Lemo Baru" : `KPSPAMS Unit ${c.kpspamsId}`),
        billingStatus: c.billingStatus,
        totalAmount: inv?.total_amount ? Number(inv.total_amount) : (c.totalArrears || 10000),
        periodName: inv?.period_name || activePeriod,
        dueDate: inv?.due_date ? new Date(inv.due_date).toLocaleDateString("id-ID", { day: "numeric", month: "long", year: "numeric" }) : "Tanggal 20 Bulan Berjalan",
      };
    });
  }, [filteredByTenant, unpaidInvoices, rolloverStatus]);

  // Filter Table
  const tableData = useMemo(() => {
    return filteredByTenant.filter((c) => {
      if (filterDusun !== "ALL" && c.dusun !== filterDusun) return false;
      if (filterStatus === "PAID" && c.billingStatus !== "PAID") return false;
      if (filterStatus === "UNPAID" && c.billingStatus === "PAID") return false;
      if (filterStatus === "OCTOBER_ARREARS" && !c.hasOctoberArrears) return false;
      if (filterStatus === "NOVEMBER_CURRENT" && (c.billingStatus === "PAID" || c.hasOctoberArrears)) return false;
      if (searchQuery.trim()) {
        const q = searchQuery.toLowerCase();
        const mName = c.name.toLowerCase().includes(q);
        const mConn = c.connectionNo.toLowerCase().includes(q);
        const mPhone = (c.phone || "").toLowerCase().includes(q);
        const mDusun = c.dusun.toLowerCase().includes(q);
        if (!mName && !mConn && !mPhone && !mDusun) return false;
      }
      return true;
    });
  }, [filteredByTenant, filterDusun, filterStatus, searchQuery]);

  // Reset pagination ke halaman 1 saat filter atau pageSize berubah
  useEffect(() => {
    setCurrentPage(1);
  }, [searchQuery, filterDusun, filterStatus, pageSize]);

  const totalPages = Math.ceil(tableData.length / (pageSize > 0 ? pageSize : 15)) || 1;

  const paginatedData = useMemo(() => {
    if (pageSize >= 100) return tableData;
    const start = (currentPage - 1) * pageSize;
    return tableData.slice(start, start + pageSize);
  }, [tableData, currentPage, pageSize]);

  // Build Personalized WA Draft Message
  const getPersonalWaMessage = (customer: DemoCustomer) => {
    const kName = customer.kpspamsName || "KPSPAMS Lemo Baru";
    const periodName = rolloverStatus?.current_period_name || customer.activePeriodName || "Periode Berjalan";
    const hasPastArrears = Boolean(customer.hasArrears ?? customer.hasOctoberArrears);
    const periodLabels = customer.arrearsPeriodLabels || "periode sebelumnya";
    if (hasPastArrears) {
      return (
        `Yth. Bpk/Ibu ${customer.name}, tagihan air bersih ${kName} terdapat tunggakan (${periodLabels}) dan tagihan berjalan ${periodName}. ` +
        `Total kewajiban: Rp ${(customer.totalArrears || 20000).toLocaleString("id-ID")},-. ` +
        `Mohon segera melakukan pembayaran. Cek rincian di: sikpspams-kuajang.pages.dev/portal?sr=${customer.connectionNo}`
      );
    }
    return (
      `Yth. Bpk/Ibu ${customer.name}, tagihan air bersih ${kName} ${periodName} ` +
      `sebesar Rp 10.000,- telah terbit. Jatuh tempo: tanggal 20. ` +
      `Cek rincian di: sikpspams-kuajang.pages.dev/portal?sr=${customer.connectionNo}`
    );
  };

  const handleSendWa = (customer: DemoCustomer) => {
    if (!customer.phone) {
      alert(`Nomor WhatsApp untuk ${customer.name} belum terdaftar.`);
      return;
    }
    const clean = customer.phone.replace(/^0/, "62").replace(/\D/g, "");
    const msg = encodeURIComponent(getPersonalWaMessage(customer));
    window.open(`https://wa.me/${clean}?text=${msg}`, "_blank");
  };

  const handleCopyMessage = (customer: DemoCustomer) => {
    const msg = getPersonalWaMessage(customer);
    navigator.clipboard.writeText(msg);
    setCopiedId(customer.id);
    setTimeout(() => setCopiedId(null), 2500);
  };

  const handleExecuteRollover = async () => {
    if (!isRolloverConfirmChecked) {
      alert("Silakan centang persetujuan konfirmasi terlebih dahulu.");
      return;
    }
    setIsExecutingRollover(true);
    try {
      const res = await apiClient("/billing/rollover-execute", { method: "POST" });
      if (res?.status === "success") {
        setRolloverSuccessMsg(res.message);
        setIsRolloverModalOpen(false);
        await fetchData();
      } else {
        alert(res?.message || "Gagal melakukan tutup buku.");
      }
    } catch (err: any) {
      alert("Terjadi kesalahan saat memproses tutup buku: " + (err?.message || err));
    } finally {
      setIsExecutingRollover(false);
    }
  };

  return (
    <DashboardLayout>
      <div className="space-y-6 max-w-7xl mx-auto pb-24">
        {/* Header Section (Clean & Sleek) */}
        <div className="bg-gradient-to-r from-slate-950 via-slate-900 to-blue-950 text-white p-4 sm:p-5 md:p-6 rounded-2xl sm:rounded-3xl shadow-lg border border-slate-800 flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div>
            <h1 className="text-xl sm:text-2xl font-black tracking-tight text-white">
              Billing &amp; Pengingat Tagihan (Broadcast WA)
            </h1>
            <p className="text-xs text-slate-300 mt-1 max-w-xl">
              Monitoring status pelunasan 293 sambungan rumah dan pengiriman notifikasi WhatsApp massal.
            </p>
          </div>

          {/* Action Buttons */}
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setIsBroadcastOpen(true)}
              className="flex-1 sm:flex-initial inline-flex items-center justify-center space-x-2 px-4 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white font-bold text-xs shadow-md transition active:scale-95 border border-emerald-400/30"
            >
              <MessageCircle className="w-4 h-4 text-emerald-100" />
              <span>Broadcast WA</span>
            </button>

            <Link
              href="/dashboard/penagihan-lapangan"
              className="flex-1 sm:flex-initial inline-flex items-center justify-center space-x-1.5 px-3.5 py-2.5 rounded-xl bg-white/10 hover:bg-white/20 text-white font-medium text-xs backdrop-blur-sm transition border border-white/10"
            >
              <Smartphone className="w-3.5 h-3.5 text-sky-400" />
              <span>Mode Lapangan</span>
              <ChevronRight className="w-3.5 h-3.5 text-slate-400" />
            </Link>
          </div>
        </div>

        {/* Clean Tutup Buku & Siklus Billing Bar */}
        {rolloverSuccessMsg && (
          <div className="p-3.5 rounded-2xl bg-emerald-50 border border-emerald-200 flex items-center justify-between text-emerald-900 animate-in fade-in">
            <div className="flex items-center space-x-2 text-xs">
              <CheckCircle className="w-4 h-4 text-emerald-600 flex-shrink-0" />
              <span className="font-semibold">{rolloverSuccessMsg}</span>
            </div>
            <button
              type="button"
              onClick={() => setRolloverSuccessMsg(null)}
              className="text-xs text-emerald-700 hover:text-emerald-900 font-bold ml-2"
            >
              Tutup
            </button>
          </div>
        )}

        <div className="bg-white rounded-2xl p-4 sm:px-5 border border-slate-200/90 shadow-2xs flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-center space-x-3 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-slate-900 text-sky-400 flex items-center justify-center flex-shrink-0">
              <RefreshCw className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-xs sm:text-sm font-black text-slate-900">
                  {rolloverStatus?.current_period_name || "Periode November 2026"}
                </span>
                <span className="px-2 py-0.5 rounded-full text-[10px] font-extrabold bg-emerald-50 text-emerald-700 border border-emerald-200">
                  {stats.paid}/{stats.total} Lunas ({stats.collectionRate}%)
                </span>
                <span className="hidden md:inline-flex text-[11px] text-slate-400">
                  • Target siklus: <strong className="text-slate-700 ml-1">{rolloverStatus?.target_next_period || "Periode Desember 2026"}</strong>
                </span>
              </div>
              <p className="text-[11px] text-slate-500 truncate mt-0.5">
                Otomatisasi bulanan estafet stand meter &amp; penguncian buku kas aman tanpa hapus data.
              </p>
            </div>
          </div>

          <div className="flex items-center space-x-2 flex-shrink-0">
            <button
              type="button"
              onClick={() => {
                setIsRolloverConfirmChecked(false);
                setIsRolloverModalOpen(true);
              }}
              className="w-full sm:w-auto inline-flex items-center justify-center space-x-1.5 px-4 py-2.5 rounded-xl bg-slate-900 hover:bg-slate-800 text-white font-bold text-xs shadow-2xs transition active:scale-95"
            >
              <Lock className="w-3.5 h-3.5 text-sky-400" />
              <span>Tutup Buku &amp; Buka Siklus Baru</span>
            </button>
          </div>
        </div>

        {waiveSuccessMsg && (
          <div className="p-4 rounded-2xl bg-amber-50 border border-amber-300 text-amber-900 text-xs font-semibold flex items-start space-x-2.5 shadow-sm animate-in fade-in">
            <CheckCircle className="w-4 h-4 text-amber-600 flex-shrink-0 mt-0.5" />
            <span className="leading-relaxed">{waiveSuccessMsg}</span>
          </div>
        )}

        {revertSuccessMsg && (
          <div className="p-4 rounded-2xl bg-amber-50 border border-amber-300 text-amber-900 text-xs font-semibold flex items-start space-x-2.5 shadow-sm animate-in fade-in">
            <CheckCircle className="w-4 h-4 text-amber-600 flex-shrink-0 mt-0.5" />
            <span className="leading-relaxed">{revertSuccessMsg}</span>
          </div>
        )}

        {/* Stats Grid */}
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
          <Card className="p-4 bg-white border border-slate-200/80 shadow-xs rounded-2xl">
            <div className="flex items-center justify-between">
              <div>
                <p className="text-[11px] font-bold text-slate-500 uppercase tracking-wider">
                  Total Sambungan
                </p>
                <h3 className="text-2xl font-black text-slate-900 mt-1">{stats.total} SR</h3>
              </div>
              <div className="w-10 h-10 rounded-xl bg-blue-50 text-blue-600 flex items-center justify-center">
                <Users className="w-5 h-5" />
              </div>
            </div>
            <p className="text-[11px] text-slate-500 mt-2">
              Periode Aktif: <strong>{rolloverStatus?.current_period_name || "November 2026"}</strong>
            </p>
          </Card>

          <Card className="p-4 bg-white border border-slate-200/80 shadow-xs rounded-2xl">
            <div className="flex items-center justify-between">
              <div>
                <p className="text-[11px] font-bold text-slate-500 uppercase tracking-wider">
                  Sudah Terbayar (Lunas)
                </p>
                <h3 className="text-2xl font-black text-emerald-600 mt-1">
                  {stats.paid} <span className="text-sm font-semibold text-slate-500">/ {stats.total}</span>
                </h3>
              </div>
              <div className="w-10 h-10 rounded-xl bg-emerald-50 text-emerald-600 flex items-center justify-center">
                <CheckCircle2 className="w-5 h-5" />
              </div>
            </div>
            <div className="flex items-center justify-between text-[11px] text-slate-500 mt-2">
              <span>Rp {stats.paidAmount.toLocaleString("id-ID")}</span>
              <span className="font-bold text-emerald-600">{stats.collectionRate}% Efisiensi</span>
            </div>
          </Card>

          <Card className="p-4 bg-white border border-slate-200/80 shadow-xs rounded-2xl">
            <div className="flex items-center justify-between">
              <div>
                <p className="text-[11px] font-bold text-slate-500 uppercase tracking-wider">
                  Belum Lunas (Tertagih)
                </p>
                <h3 className="text-2xl font-black text-rose-600 mt-1">
                  {stats.unpaid} <span className="text-sm font-semibold text-slate-500">SR</span>
                </h3>
              </div>
              <div className="w-10 h-10 rounded-xl bg-rose-50 text-rose-600 flex items-center justify-center">
                <Clock className="w-5 h-5" />
              </div>
            </div>
            <p className="text-[11px] text-rose-600 font-bold mt-2">
              🔴 {stats.octoberArrears} Menunggak • 🔵 {stats.novemberCurrent} Berjalan
            </p>
          </Card>

          <Card className="p-4 bg-white border border-slate-200/80 shadow-xs rounded-2xl">
            <div className="flex items-center justify-between">
              <div>
                <p className="text-[11px] font-bold text-slate-500 uppercase tracking-wider">
                  Target Kontak WhatsApp
                </p>
                <h3 className="text-2xl font-black text-slate-900 mt-1">
                  {stats.withPhone} <span className="text-sm font-semibold text-slate-500">siap broadcast</span>
                </h3>
              </div>
              <div className="w-10 h-10 rounded-xl bg-emerald-50 text-emerald-600 flex items-center justify-center">
                <Phone className="w-5 h-5" />
              </div>
            </div>
            <p className="text-[11px] text-slate-500 mt-2">
              {stats.total - stats.withPhone > 0
                ? `${stats.total - stats.withPhone} warga belum input nomor`
                : "Semua warga telah memiliki nomor"}
            </p>
          </Card>
        </div>

        {/* Message Format Info Box */}
        <div className="p-4 sm:p-5 rounded-2xl bg-emerald-50/70 border border-emerald-200 flex flex-col md:flex-row items-start md:items-center justify-between gap-4">
          <div className="space-y-1.5">
            <div className="flex items-center space-x-2 text-emerald-900 font-extrabold text-xs sm:text-sm">
              <MessageCircle className="w-4 h-4 text-emerald-600" />
              <span>Format Pesan Otomatis Pengingat WhatsApp Resmi:</span>
            </div>
            <div className="font-mono text-xs bg-white/90 p-3 rounded-xl border border-emerald-200 text-slate-800 shadow-xs">
              &quot;Yth. Bpk/Ibu [Nama], tagihan air bersih KPSPAMS Lemo Baru periode {rolloverStatus?.current_period_name || "Periode Berjalan"} sebesar Rp [Nominal],- telah terbit. Jatuh tempo: tanggal 20. Cek rincian di: sikpspams-kuajang.pages.dev/portal?sr=[NoSR]&quot;
            </div>
          </div>
          <button
            type="button"
            onClick={() => setIsBroadcastOpen(true)}
            className="flex-shrink-0 px-4 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-xs shadow-sm transition flex items-center space-x-1.5"
          >
            <Send className="w-3.5 h-3.5" />
            <span>Mulai Broadcast Sekarang</span>
          </button>
        </div>

        {/* Filter and Table Section */}
        <Card className="p-5 bg-white border border-slate-200/90 shadow-sm rounded-3xl space-y-4">
          {/* Controls */}
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            {/* Search */}
            <div className="relative flex-1 max-w-md">
              <Search className="absolute left-3.5 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Cari nama warga, nomor SR, atau dusun..."
                className="w-full pl-10 pr-4 py-2 text-xs bg-slate-50 border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-sky-600 focus:bg-white transition"
              />
            </div>

            {/* Filters */}
            <div className="flex flex-wrap items-center gap-2">
              {/* Dusun Filter */}
              <div className="flex items-center space-x-1 text-xs">
                <Filter className="w-3.5 h-3.5 text-slate-400" />
                <select
                  value={filterDusun}
                  onChange={(e) => setFilterDusun(e.target.value)}
                  className="px-2.5 py-1.5 bg-slate-50 border border-slate-200 rounded-xl text-xs font-semibold text-slate-700 focus:outline-none focus:ring-1 focus:ring-sky-600"
                >
                  <option value="ALL">Semua Dusun ({filteredByTenant.length})</option>
                  {dusunList.map((d) => (
                    <option key={d} value={d}>
                      {d}
                    </option>
                  ))}
                </select>
              </div>

              {/* Status Filter */}
              <div className="inline-flex rounded-xl bg-slate-100 p-0.5 text-xs font-bold">
                <button
                  type="button"
                  onClick={() => setFilterStatus("ALL")}
                  className={`px-3 py-1 rounded-lg transition ${
                    filterStatus === "ALL"
                      ? "bg-white text-slate-900 shadow-xs"
                      : "text-slate-500 hover:text-slate-900"
                  }`}
                >
                  Semua ({filteredByTenant.length})
                </button>
                <button
                  type="button"
                  onClick={() => setFilterStatus("OCTOBER_ARREARS")}
                  className={`px-3 py-1 rounded-lg transition ${
                    filterStatus === "OCTOBER_ARREARS"
                      ? "bg-rose-700 text-white shadow-xs"
                      : "text-rose-700 hover:text-rose-900"
                  }`}
                  title="Warga yang memiliki tunggakan periode sebelumnya"
                >
                  🔴 Menunggak ({stats.octoberArrears})
                </button>
                <button
                  type="button"
                  onClick={() => setFilterStatus("NOVEMBER_CURRENT")}
                  className={`px-3 py-1 rounded-lg transition ${
                    filterStatus === "NOVEMBER_CURRENT"
                      ? "bg-sky-600 text-white shadow-xs"
                      : "text-sky-700 hover:text-sky-900"
                  }`}
                  title="Warga tagihan berjalan periode aktif (tidak ada tunggakan lalu)"
                >
                  🔵 Berjalan ({stats.novemberCurrent})
                </button>
                <button
                  type="button"
                  onClick={() => setFilterStatus("PAID")}
                  className={`px-3 py-1 rounded-lg transition ${
                    filterStatus === "PAID"
                      ? "bg-white text-emerald-700 shadow-xs"
                      : "text-slate-500 hover:text-emerald-700"
                  }`}
                >
                  Lunas ({stats.paid})
                </button>
              </div>

              {/* Reload Button */}
              <button
                type="button"
                onClick={fetchData}
                disabled={isLoading}
                title="Muat ulang data"
                className="p-2 rounded-xl border border-slate-200 bg-slate-50 hover:bg-slate-100 text-slate-600 transition"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${isLoading ? "animate-spin text-sky-600" : ""}`} />
              </button>
            </div>
          </div>

          {/* Mobile Card View (< md) */}
          <div className="md:hidden space-y-3">
            {paginatedData.length === 0 ? (
              <div className="p-8 text-center text-slate-400 bg-slate-50 rounded-2xl border border-slate-200">
                <AlertCircle className="w-8 h-8 mx-auto mb-2 text-slate-300" />
                Tidak ada data pelanggan yang cocok dengan filter pencarian.
              </div>
            ) : (
              paginatedData.map((c) => {
                const isPaid = c.billingStatus === "PAID";
                const isCopied = copiedId === c.id;

                return (
                  <div
                    key={c.id}
                    className="bg-white rounded-2xl p-4 border border-slate-200/90 shadow-xs space-y-3"
                  >
                    {/* Header Row: SR Badge & Status */}
                    <div className="flex items-center justify-between">
                      <span className="font-mono font-extrabold text-xs text-sky-800 bg-sky-50 px-2.5 py-1 rounded-lg border border-sky-200">
                        {c.connectionNo}
                      </span>
                      <div className="flex items-center space-x-1.5">
                        <Badge
                          variant={isPaid ? "success" : c.hasOctoberArrears ? "danger" : "info"}
                          size="sm"
                          className={`font-bold text-[10px] ${
                            c.hasOctoberArrears
                              ? "bg-rose-700 text-white animate-pulse"
                              : !isPaid
                              ? "bg-sky-100 text-sky-800 border-sky-300"
                              : ""
                          }`}
                        >
                          {isPaid ? "✓ Lunas" : c.hasOctoberArrears ? `🔴 Menunggak ${c.unpaidMonths || 2} Bln` : "🔵 Berjalan"}
                        </Badge>
                        {c.hasOctoberArrears && (
                          <button
                            type="button"
                            onClick={() => {
                              setWaiveCustomer(c);
                              setWaiveReason("KEMARAU_AIR_MATI");
                              setWaiveNotes("");
                            }}
                            className="inline-flex items-center space-x-1 px-2 py-0.5 rounded-md bg-amber-100 hover:bg-amber-200 text-amber-900 border border-amber-300 text-[10px] font-bold transition active:scale-95 shadow-2xs"
                            title="Putihkan tagihan bulan Oktober (kompensasi)"
                          >
                            <Sparkles className="w-3 h-3 text-amber-700" />
                            <span>Putihkan</span>
                          </button>
                        )}
                        {isPaid && canRevertPayment && (
                          <button
                            type="button"
                            onClick={() => {
                              setRevertReason("Petugas lapangan salah klik pelunasan (uang belum diterima)");
                              setRevertCustomer(c);
                            }}
                            className="inline-flex items-center space-x-1 px-2 py-0.5 rounded-md bg-amber-100 hover:bg-amber-200 text-amber-900 border border-amber-300 text-[10px] font-bold transition active:scale-95 shadow-2xs"
                            title="Batalkan status lunas (koreksi salah klik)"
                          >
                            <Undo2 className="w-3 h-3 text-amber-700" />
                            <span>Anulir</span>
                          </button>
                        )}
                      </div>
                    </div>

                    {/* Customer Name & Info */}
                    <div>
                      <div className="font-black text-slate-900 text-sm">{c.name}</div>
                      <div className="flex items-center space-x-2 text-[11px] text-slate-500 mt-0.5">
                        <span className="px-1.5 py-0.5 bg-slate-100 rounded text-slate-700 font-medium">{c.dusun}</span>
                        <span>•</span>
                        <span className="font-mono text-slate-400">{c.meterSerial}</span>
                      </div>
                    </div>

                    {/* Meter & Bill Row */}
                    <div className="grid grid-cols-2 gap-2 p-2.5 bg-slate-50 rounded-xl border border-slate-100 text-xs">
                      <div>
                        <span className="text-[10px] text-slate-400 block uppercase font-bold">Stand Meter</span>
                        <span className="font-mono font-bold text-slate-800">{c.lastReading.toFixed(2)} m³</span>
                      </div>
                      <div className="text-right">
                        <span className="text-[10px] text-slate-400 block uppercase font-bold">Tagihan</span>
                        <span className="font-black font-tabular text-slate-900">
                          Rp {(c.totalArrears || (c.hasOctoberArrears ? 20000 : 10000)).toLocaleString("id-ID")},-
                        </span>
                        {c.hasOctoberArrears && (
                          <span className="block text-[10px] font-bold text-rose-600">
                            {c.unpaidMonths || 2} Bln ({c.arrearsPeriodLabels || "Tunggakan"} + Berjalan)
                          </span>
                        )}
                      </div>
                    </div>

                    {/* Phone & Actions */}
                    <div className="flex items-center justify-between pt-1 border-t border-slate-100 gap-2">
                      <div className="text-[11px] font-mono text-slate-600 truncate">
                        {c.phone ? (
                          <span className="text-emerald-700 font-semibold">{c.phone}</span>
                        ) : (
                          <span className="text-slate-400 italic">(Belum ada nomor WA)</span>
                        )}
                      </div>

                      <div className="flex items-center space-x-1.5 flex-shrink-0">
                        {c.phone ? (
                          <>
                            <button
                              type="button"
                              onClick={() => handleSendWa(c)}
                              className="flex items-center space-x-1 px-2.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-[11px] shadow-xs transition active:scale-95"
                              title="Kirim Pesan WhatsApp Personal"
                            >
                              <MessageCircle className="w-3.5 h-3.5 text-emerald-200" />
                              <span>Kirim WA</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => handleCopyMessage(c)}
                              className={`p-1.5 rounded-lg border text-xs transition ${
                                isCopied
                                  ? "bg-emerald-100 border-emerald-300 text-emerald-800"
                                  : "bg-slate-100 hover:bg-slate-200 border-slate-200 text-slate-600"
                              }`}
                              title="Salin Teks Pesan"
                            >
                              {isCopied ? <Check className="w-3.5 h-3.5 text-emerald-700" /> : <Copy className="w-3.5 h-3.5" />}
                            </button>
                          </>
                        ) : (
                          <button
                            type="button"
                            onClick={() => setIsBroadcastOpen(true)}
                            className="px-2.5 py-1.5 rounded-lg bg-amber-50 hover:bg-amber-100 text-amber-800 border border-amber-200 text-[11px] font-bold"
                          >
                            + Input WA
                          </button>
                        )}
                        <Link
                          href="/dashboard/penagihan-lapangan"
                          className="p-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-600 transition"
                          title="Mode Catat Lapangan"
                        >
                          <Smartphone className="w-3.5 h-3.5" />
                        </Link>
                      </div>
                    </div>
                  </div>
                );
              })
            )}
          </div>

          {/* Desktop Table View (>= md) */}
          <div className="hidden md:block overflow-x-auto border border-slate-200 rounded-2xl max-h-[620px] overflow-y-auto">
            <table className="w-full text-left text-xs">
              <thead className="sticky top-0 z-10 bg-slate-100/95 backdrop-blur-xs text-slate-700 font-bold border-b border-slate-200 shadow-2xs">
                <tr>
                  <th className="py-3 px-4">No. SR</th>
                  <th className="py-3 px-4">Nama Pelanggan</th>
                  <th className="py-3 px-4">Dusun / Wilayah</th>
                  <th className="py-3 px-4">No. WhatsApp</th>
                  <th className="py-3 px-4 text-right">Stand Meter</th>
                  <th className="py-3 px-4 text-right">Tagihan</th>
                  <th className="py-3 px-4 text-center">Status</th>
                  <th className="py-3 px-4 text-center">Aksi Pengingat WA</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 font-medium">
                {paginatedData.length === 0 ? (
                  <tr>
                    <td colSpan={8} className="py-12 text-center text-slate-400">
                      <AlertCircle className="w-8 h-8 mx-auto mb-2 text-slate-300" />
                      Tidak ada data pelanggan yang cocok dengan filter pencarian.
                    </td>
                  </tr>
                ) : (
                  paginatedData.map((c) => {
                    const isPaid = c.billingStatus === "PAID";
                    const isCopied = copiedId === c.id;

                    return (
                      <tr key={c.id} className="hover:bg-slate-50/80 transition group">
                        <td className="py-3 px-4 font-mono font-bold text-slate-800">
                          {c.connectionNo}
                        </td>
                        <td className="py-3 px-4">
                          <div className="font-bold text-slate-900">{c.name}</div>
                          <div className="text-[10px] text-slate-400">{c.meterSerial}</div>
                        </td>
                        <td className="py-3 px-4 text-slate-600">
                          <span className="px-2 py-0.5 rounded-md bg-slate-100 text-slate-700 text-[11px]">
                            {c.dusun}
                          </span>
                        </td>
                        <td className="py-3 px-4 font-mono">
                          {c.phone ? (
                            <span className="text-emerald-700 font-semibold">{c.phone}</span>
                          ) : (
                            <span className="text-slate-400 italic text-[11px]">(Belum ada)</span>
                          )}
                        </td>
                        <td className="py-3 px-4 text-right font-mono font-bold text-slate-800">
                          {c.lastReading.toFixed(2)} m³
                        </td>
                        <td className="py-3 px-4 text-right font-black font-tabular text-slate-900">
                          <div>
                            Rp {(c.totalArrears || (c.hasOctoberArrears ? 20000 : 10000)).toLocaleString("id-ID")},-
                          </div>
                          {c.hasOctoberArrears ? (
                            <span className="text-[10px] font-bold text-rose-600 block">
                              {c.unpaidMonths || 2} Bln ({c.arrearsPeriodLabels || "Tunggakan"})
                            </span>
                          ) : !isPaid ? (
                            <span className="text-[10px] font-bold text-sky-600 block">1 Bln (Berjalan)</span>
                          ) : null}
                        </td>
                        <td className="py-3 px-4 text-center">
                          <div className="flex flex-col items-center justify-center space-y-1">
                            <Badge
                              variant={isPaid ? "success" : c.hasOctoberArrears ? "danger" : "info"}
                              size="sm"
                              className={`font-bold text-[10px] ${
                                c.hasOctoberArrears
                                  ? "bg-rose-700 text-white animate-pulse"
                                  : !isPaid
                                  ? "bg-sky-100 text-sky-800 border-sky-300"
                                  : ""
                              }`}
                            >
                              {isPaid ? "✓ Lunas" : c.hasOctoberArrears ? `🔴 Menunggak ${c.unpaidMonths || 2} Bln` : "🔵 Berjalan"}
                            </Badge>
                            {c.hasOctoberArrears && (
                              <button
                                type="button"
                                onClick={() => {
                                  setWaiveCustomer(c);
                                  setWaiveReason("KEMARAU_AIR_MATI");
                                  setWaiveNotes("");
                                }}
                                className="inline-flex items-center space-x-1 px-2 py-0.5 rounded bg-amber-100 hover:bg-amber-200 text-amber-900 border border-amber-300 text-[10px] font-bold transition active:scale-95 shadow-2xs"
                                title="Putihkan tagihan tunggakan terlama (kompensasi)"
                              >
                                <Sparkles className="w-3 h-3 text-amber-700" />
                                <span>Putihkan</span>
                              </button>
                            )}
                            {isPaid && canRevertPayment && (
                              <button
                                type="button"
                                onClick={() => {
                                  setRevertReason("Petugas lapangan salah klik pelunasan (uang belum diterima)");
                                  setRevertCustomer(c);
                                }}
                                className="inline-flex items-center space-x-1 px-2 py-0.5 rounded bg-amber-50 hover:bg-amber-100 text-amber-800 border border-amber-200 text-[10px] font-semibold transition active:scale-95 shadow-2xs"
                                title="Anulir / Batalkan status lunas karena salah klik petugas"
                              >
                                <Undo2 className="w-3 h-3 text-amber-600" />
                                <span>Anulir Lunas</span>
                              </button>
                            )}
                          </div>
                        </td>
                        <td className="py-3 px-4 text-center">
                          <div className="flex items-center justify-center space-x-1.5">
                            {c.phone ? (
                              <>
                                <button
                                  type="button"
                                  onClick={() => handleSendWa(c)}
                                  className="flex items-center space-x-1 px-2.5 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-[11px] shadow-xs transition active:scale-95"
                                  title="Buka WhatsApp & Kirim Pesan Personal"
                                >
                                  <MessageCircle className="w-3.5 h-3.5 text-emerald-200" />
                                  <span>Kirim WA</span>
                                </button>

                                <button
                                  type="button"
                                  onClick={() => handleCopyMessage(c)}
                                  className={`p-1.5 rounded-lg border text-xs transition ${
                                    isCopied
                                      ? "bg-emerald-100 border-emerald-300 text-emerald-800"
                                      : "bg-slate-100 hover:bg-slate-200 border-slate-200 text-slate-600"
                                  }`}
                                  title="Salin Teks Pesan ke Clipboard"
                                >
                                  {isCopied ? (
                                    <Check className="w-3.5 h-3.5 text-emerald-700" />
                                  ) : (
                                    <Copy className="w-3.5 h-3.5" />
                                  )}
                                </button>
                              </>
                            ) : (
                              <button
                                type="button"
                                onClick={() => setIsBroadcastOpen(true)}
                                className="px-2 py-1 rounded-lg bg-amber-50 hover:bg-amber-100 text-amber-800 border border-amber-200 text-[10px] font-bold"
                              >
                                + Input WA
                              </button>
                            )}

                            <Link
                              href="/dashboard/penagihan-lapangan"
                              className="p-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-600 transition"
                              title="Buka di Mode Catat Lapangan"
                            >
                              <Smartphone className="w-3.5 h-3.5" />
                            </Link>
                          </div>
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>

          {/* Pagination Controls */}
          {tableData.length > 0 && (
            <div className="flex flex-col sm:flex-row items-center justify-between gap-3 pt-3 px-1 text-xs text-slate-500 border-t border-slate-200">
              <div>
                Menampilkan <strong>{(currentPage - 1) * pageSize + 1}</strong> -{" "}
                <strong>{Math.min(tableData.length, currentPage * pageSize)}</strong> dari{" "}
                <strong>{tableData.length}</strong> pelanggan
              </div>

              <div className="flex items-center space-x-2">
                <button
                  type="button"
                  disabled={currentPage === 1}
                  onClick={() => setCurrentPage((p) => Math.max(1, p - 1))}
                  className="px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 disabled:opacity-40 disabled:cursor-not-allowed font-medium shadow-xs transition"
                >
                  « Sebelumnya
                </button>
                <span className="font-semibold text-slate-700 px-1">
                  {currentPage} / {totalPages}
                </span>
                <button
                  type="button"
                  disabled={currentPage >= totalPages}
                  onClick={() => setCurrentPage((p) => Math.min(totalPages, p + 1))}
                  className="px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 disabled:opacity-40 disabled:cursor-not-allowed font-medium shadow-xs transition"
                >
                  Berikutnya »
                </button>

                <select
                  value={pageSize}
                  onChange={(e) => {
                    setPageSize(Number(e.target.value));
                    setCurrentPage(1);
                  }}
                  className="ml-2 px-2 py-1 text-xs border border-slate-200 rounded-lg bg-white font-medium"
                >
                  <option value={15}>15 / hal</option>
                  <option value={25}>25 / hal</option>
                  <option value={50}>50 / hal</option>
                  <option value={100}>Semua</option>
                </select>
              </div>

              <div className="hidden sm:flex items-center space-x-4">
                <span className="flex items-center space-x-1.5">
                  <span className="w-2 rounded-full h-2 bg-emerald-500"></span>
                  <span>Lunas: {stats.paid}</span>
                </span>
                <span className="flex items-center space-x-1.5">
                  <span className="w-2 rounded-full h-2 bg-rose-500"></span>
                  <span>Belum: {stats.unpaid}</span>
                </span>
              </div>
            </div>
          )}
        </Card>
      </div>

      {/* Modal Broadcast WhatsApp Massal Tagihan */}
      <WaBroadcastModal
        isOpen={isBroadcastOpen}
        onClose={() => setIsBroadcastOpen(false)}
        customers={broadcastList}
        defaultKpspamsName={user?.kpspamsName || "KPSPAMS Lemo Baru"}
        defaultPeriodName="Oktober 2026"
        defaultDueDate="20 Oktober 2026"
      />

      {/* Modal Konfirmasi Tutup Buku & Siklus Billing Roll-over */}
      {isRolloverModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/60 backdrop-blur-xs animate-in fade-in">
          <div className="bg-white rounded-3xl max-w-lg w-full overflow-hidden shadow-2xl border border-slate-200">
            <div className="p-6 bg-gradient-to-r from-slate-950 via-slate-900 to-blue-950 text-white">
              <div className="flex items-center space-x-2 text-sky-400 text-xs font-bold mb-1">
                <ShieldCheck className="w-4 h-4" />
                <span>PROSES RESMI AKHIR BULAN KPSPAMS DESA KUAJANG</span>
              </div>
              <h3 className="text-xl font-black text-white">
                Tutup Buku {rolloverStatus?.current_period_name || "Oktober 2026"} &amp; Buka {rolloverStatus?.target_next_period || "November 2026"}
              </h3>
            </div>

            <div className="p-6 space-y-4 text-xs text-slate-600 leading-relaxed">
              {/* Jaminan Integritas Data Box */}
              <div className="p-4 rounded-2xl bg-emerald-50 border border-emerald-200 text-emerald-950 space-y-1">
                <div className="flex items-center space-x-1.5 font-black text-emerald-900 text-xs">
                  <CheckCircle className="w-4 h-4 text-emerald-600" />
                  <span>JAMINAN INTEGRITAS: 0% PENGHAPUSAN DATA</span>
                </div>
                <p className="text-[11px] text-emerald-800">
                  Seluruh pembayaran warga ({stats.paid} Lunas), mutasi kas, dan pembukuan resmi <strong>tersimpan permanen</strong> sebagai arsip {rolloverStatus?.current_period_name || "Oktober 2026"}.
                </p>
              </div>

              <div className="space-y-2 bg-slate-50 p-4 rounded-2xl border border-slate-100">
                <h4 className="font-bold text-slate-800 text-xs">Rangkaian Aksi Otomatis yang Dijalankan:</h4>
                <ul className="space-y-1.5 text-[11px] text-slate-600 list-disc list-inside">
                  <li>
                    Mengubah status periode <strong>{rolloverStatus?.current_period_name || "Oktober 2026"}</strong> menjadi <span className="font-bold text-slate-800">CLOSED (Terkunci)</span>.
                  </li>
                  <li>
                    Membuka periode baru <strong>{rolloverStatus?.target_next_period || "November 2026"}</strong> dengan status <span className="font-bold text-emerald-700">OPEN (Aktif)</span>.
                  </li>
                  <li>
                    Menyalin stand meter terakhir <strong>{rolloverStatus?.total_active_connections || 293} SR</strong> menjadi stand meter awal periode baru secara otomatis.
                  </li>
                  <li>
                    Menerbitkan <strong>{rolloverStatus?.total_active_connections || 293} lembar tagihan baru</strong> periode {rolloverStatus?.target_next_period || "November 2026"} @ Rp 10.000,- (UNPAID).
                  </li>
                </ul>
              </div>

              <label className="flex items-start space-x-2.5 p-3 rounded-xl bg-amber-50/70 border border-amber-200 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={isRolloverConfirmChecked}
                  onChange={(e) => setIsRolloverConfirmChecked(e.target.checked)}
                  className="mt-0.5 rounded text-slate-900 focus:ring-slate-900 w-4 h-4"
                />
                <span className="text-[11px] font-bold text-amber-950">
                  Saya menyetujui tutup buku {rolloverStatus?.current_period_name || "Oktober 2026"} dan pembukaan siklus penagihan {rolloverStatus?.target_next_period || "November 2026"} untuk {rolloverStatus?.total_active_connections || 293} SR.
                </span>
              </label>
            </div>

            <div className="p-4 bg-slate-50 border-t border-slate-100 flex items-center justify-end space-x-3">
              <Button
                variant="outline"
                onClick={() => setIsRolloverModalOpen(false)}
                disabled={isExecutingRollover}
                className="rounded-xl text-xs font-bold"
              >
                Batal
              </Button>
              <button
                type="button"
                onClick={handleExecuteRollover}
                disabled={!isRolloverConfirmChecked || isExecutingRollover}
                className={`px-5 py-2.5 rounded-xl font-black text-xs text-white shadow-md transition flex items-center space-x-2 ${
                  !isRolloverConfirmChecked || isExecutingRollover
                    ? "bg-slate-300 cursor-not-allowed text-slate-500 shadow-none"
                    : "bg-slate-900 hover:bg-slate-800 active:scale-95"
                }`}
              >
                {isExecutingRollover ? (
                  <>
                    <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                    <span>Memproses Tutup Buku...</span>
                  </>
                ) : (
                  <>
                    <Lock className="w-3.5 h-3.5 text-sky-300" />
                    <span>Eksekusi Tutup Buku Sekarang</span>
                  </>
                )}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modal Konfirmasi Anulir / Batalkan Status Lunas (Koreksi Salah Klik) */}
      {revertCustomer && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/60 backdrop-blur-xs animate-in fade-in">
          <div className="bg-white rounded-3xl max-w-lg w-full border border-slate-200 shadow-2xl overflow-hidden animate-in zoom-in-95">
            <div className="p-5 bg-gradient-to-r from-amber-600 to-amber-700 text-white flex items-center justify-between">
              <div className="flex items-center space-x-3">
                <div className="w-10 h-10 rounded-2xl bg-white/20 flex items-center justify-center flex-shrink-0">
                  <RotateCcw className="w-5 h-5 text-white" />
                </div>
                <div>
                  <h3 className="font-black text-sm tracking-tight">Koreksi Salah Klik (Anulir Status Lunas)</h3>
                  <p className="text-[11px] text-amber-100">Otorisasi Khusus: Bendahara &amp; Super Admin</p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setRevertCustomer(null)}
                disabled={isReverting}
                className="text-white/80 hover:text-white p-1 rounded-lg text-sm font-bold"
              >
                ✕
              </button>
            </div>

            <div className="p-5 space-y-4 text-xs text-slate-600">
              <div className="p-3.5 bg-amber-50 border border-amber-200 rounded-2xl space-y-1.5">
                <div className="text-[11px] font-bold text-amber-900 uppercase tracking-wide">
                  Detail Pelanggan:
                </div>
                <div className="font-extrabold text-slate-900 text-sm">
                  {revertCustomer.name} <span className="font-mono text-xs text-slate-700">({revertCustomer.connectionNo})</span>
                </div>
                <div className="text-slate-600 text-[11px]">
                  Dusun {revertCustomer.dusun} • Tagihan: <strong className="text-slate-900">Rp 10.000,-</strong>
                </div>
              </div>

              <div className="p-3.5 bg-rose-50 border border-rose-200 rounded-2xl space-y-1 text-rose-900">
                <div className="font-bold flex items-center space-x-1 text-[11px]">
                  <AlertCircle className="w-3.5 h-3.5 text-rose-600 flex-shrink-0" />
                  <span>Dampak Pembatalan Status Lunas:</span>
                </div>
                <ul className="list-disc list-inside space-y-0.5 text-[11px] text-rose-800 pl-1">
                  <li>Status tagihan dikembalikan menjadi <strong>Belum Bayar (UNPAID)</strong>.</li>
                  <li>Saldo kas tunai bendahara dikurangi <strong>Rp 10.000,-</strong> (dikoreksi).</li>
                  <li>Tercatat resmi di audit Buku Kas sebagai pengeluaran koreksi salah klik.</li>
                </ul>
              </div>

              <div className="space-y-1.5">
                <label className="block text-[11px] font-bold text-slate-700">
                  Alasan Pembatalan / Koreksi:
                </label>
                <select
                  value={revertReason}
                  onChange={(e) => setRevertReason(e.target.value)}
                  className="w-full p-2.5 bg-slate-50 border border-slate-200 rounded-xl text-xs font-medium text-slate-900 focus:ring-2 focus:ring-amber-500"
                >
                  <option value="Petugas lapangan salah klik pelunasan (uang belum diterima)">
                    Petugas lapangan salah klik pelunasan (uang belum diterima)
                  </option>
                  <option value="Pelanggan membatalkan pembayaran tunai saat itu juga">
                    Pelanggan membatalkan pembayaran tunai saat itu juga
                  </option>
                  <option value="Uang tunai kurang / nominal tidak sesuai">
                    Uang tunai kurang / nominal tidak sesuai
                  </option>
                  <option value="Kesalahan input data sambungan rumah yang tertukar">
                    Kesalahan input data sambungan rumah yang tertukar
                  </option>
                </select>
              </div>
            </div>

            <div className="p-4 bg-slate-50 border-t border-slate-100 flex items-center justify-end space-x-3">
              <Button
                variant="outline"
                onClick={() => setRevertCustomer(null)}
                disabled={isReverting}
                className="rounded-xl text-xs font-bold"
              >
                Batal
              </Button>
              <button
                type="button"
                onClick={handleExecuteRevertPayment}
                disabled={isReverting}
                className="px-5 py-2.5 rounded-xl font-black text-xs text-white bg-amber-600 hover:bg-amber-700 shadow-md transition flex items-center space-x-2 active:scale-95 disabled:opacity-50"
              >
                {isReverting ? (
                  <>
                    <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                    <span>Memproses Pembatalan...</span>
                  </>
                ) : (
                  <>
                    <Undo2 className="w-3.5 h-3.5" />
                    <span>Konfirmasi Anulir Lunas</span>
                  </>
                )}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modal Dialog Pemutihan Tagihan Oktober (Waiver) */}
      {waiveCustomer && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/60 backdrop-blur-xs animate-in fade-in">
          <div className="bg-white rounded-3xl max-w-lg w-full border border-slate-200 shadow-2xl overflow-hidden animate-in zoom-in-95 space-y-4 p-5 sm:p-6">
            <div className="flex items-start justify-between border-b border-slate-100 pb-3">
              <div className="space-y-1">
                <div className="inline-flex items-center space-x-1.5 px-2.5 py-0.5 rounded-full bg-amber-100 text-amber-900 text-[10px] font-extrabold">
                  <Sparkles className="w-3 h-3 text-amber-700" />
                  <span>Keputusan Resmi Pengurus KPSPAMS</span>
                </div>
                <h3 className="text-base sm:text-lg font-black text-slate-900">
                  Pemutihan Tagihan Air (Kompensasi)
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setWaiveCustomer(null)}
                className="p-1 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100"
              >
                ✕
              </button>
            </div>

            <div className="p-3 rounded-2xl bg-slate-50 border border-slate-200 text-xs space-y-1.5">
              <div className="flex justify-between">
                <span className="text-slate-500">Nama Warga:</span>
                <strong className="text-slate-900">{waiveCustomer.name}</strong>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-500">Nomor Sambungan:</span>
                <span className="font-mono font-bold text-sky-700">{waiveCustomer.connectionNo}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-500">Tagihan Diputihkan:</span>
                <strong className="text-rose-700">Periode Oktober 2026 (Rp 10.000,-)</strong>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-500">Sisa Tagihan Pasca Pemutihan:</span>
                <strong className="text-emerald-700">Rp 10.000,- (Hanya Tagihan November Berjalan)</strong>
              </div>
            </div>

            <div className="space-y-2 text-xs">
              <label className="font-bold text-slate-700 block">
                Pilih Alasan Resmi Pemutihan:
              </label>
              <div className="space-y-2">
                <label className="flex items-start space-x-2.5 p-2.5 rounded-xl border border-slate-200 hover:bg-slate-50 cursor-pointer">
                  <input
                    type="radio"
                    name="billingWaiveReason"
                    value="KEMARAU_AIR_MATI"
                    checked={waiveReason === "KEMARAU_AIR_MATI"}
                    onChange={(e) => setWaiveReason(e.target.value)}
                    className="mt-0.5 text-amber-600 focus:ring-amber-500"
                  />
                  <div>
                    <strong className="text-slate-800 block">Kompensasi Kemarau / Air Tidak Mengalir</strong>
                    <span className="text-slate-500 text-[11px]">Air tidak mengalir di pipa warga selama bulan Oktober karena kemarau.</span>
                  </div>
                </label>

                <label className="flex items-start space-x-2.5 p-2.5 rounded-xl border border-slate-200 hover:bg-slate-50 cursor-pointer">
                  <input
                    type="radio"
                    name="billingWaiveReason"
                    value="WARGA_KURANG_MAMPU"
                    checked={waiveReason === "WARGA_KURANG_MAMPU"}
                    onChange={(e) => setWaiveReason(e.target.value)}
                    className="mt-0.5 text-amber-600 focus:ring-amber-500"
                  />
                  <div>
                    <strong className="text-slate-800 block">Warga Kurang Mampu / Bansos Desa</strong>
                    <span className="text-slate-500 text-[11px]">Bantuan sosial kemanusiaan desa bagi warga tidak mampu atau lansia sebatang kara.</span>
                  </div>
                </label>

                <label className="flex items-start space-x-2.5 p-2.5 rounded-xl border border-slate-200 hover:bg-slate-50 cursor-pointer">
                  <input
                    type="radio"
                    name="billingWaiveReason"
                    value="KOREKSI_ADMINISTRASI"
                    checked={waiveReason === "KOREKSI_ADMINISTRASI"}
                    onChange={(e) => setWaiveReason(e.target.value)}
                    className="mt-0.5 text-amber-600 focus:ring-amber-500"
                  />
                  <div>
                    <strong className="text-slate-800 block">Koreksi Administrasi / Rumah Kosong</strong>
                    <span className="text-slate-500 text-[11px]">Rumah tidak berpenghuni sementara waktu atau penyesuaian catatan iuran.</span>
                  </div>
                </label>
              </div>
            </div>

            <div className="space-y-1.5 text-xs">
              <label className="font-bold text-slate-700 block">
                Catatan Berita Acara (Opsional):
              </label>
              <textarea
                value={waiveNotes}
                onChange={(e) => setWaiveNotes(e.target.value)}
                placeholder="Contoh: Berdasarkan hasil musyawarah warga dusun tanggal 2 November 2026..."
                className="w-full p-2.5 bg-slate-50 border border-slate-200 rounded-xl text-xs text-slate-800 placeholder-slate-400 focus:outline-none focus:ring-2 focus:ring-amber-500/20 focus:border-amber-500"
                rows={2}
              />
            </div>

            <div className="p-2.5 rounded-xl bg-amber-50/70 border border-amber-200 text-[11px] text-amber-900 leading-relaxed">
              🔒 <strong>Prinsip Akuntansi Aman:</strong> Pemutihan ini mengubah status tagihan menjadi <em>WAIVED</em> (Rp 0). Tidak ada uang tunai semu yang dicatat di kas bendahara, sehingga buku kas fisik tetap 100% cocok dengan uang tunai riil di brankas.
            </div>

            <div className="flex items-center justify-end space-x-2 pt-2 border-t border-slate-100">
              <Button
                variant="outline"
                onClick={() => setWaiveCustomer(null)}
                disabled={isWaiving}
                className="rounded-xl text-xs font-bold"
              >
                Batal
              </Button>
              <button
                type="button"
                onClick={handleExecuteWaiveInvoice}
                disabled={isWaiving}
                className="px-4 py-2 rounded-xl bg-gradient-to-r from-amber-600 to-orange-600 hover:from-amber-700 hover:to-orange-700 text-white font-extrabold text-xs shadow-md flex items-center space-x-1.5 active:scale-95 disabled:opacity-50"
              >
                {isWaiving ? (
                  <>
                    <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                    <span>Memproses...</span>
                  </>
                ) : (
                  <>
                    <Check className="w-4 h-4" />
                    <span>Setujui Pemutihan (Rp 0)</span>
                  </>
                )}
              </button>
            </div>
          </div>
        </div>
      )}
    </DashboardLayout>
  );
}
