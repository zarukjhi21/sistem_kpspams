"use client";

import React, { useState } from "react";
import Link from "next/link";
import Image from "next/image";
import { DashboardLayout } from "@/components/layout/DashboardLayout";
import { Card, CardHeader } from "@/components/ui/Card";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { DEMO_CUSTOMERS, DemoCustomer, calculateWaterBill } from "@/lib/demo-data";
import { apiClient } from "@/lib/api-client";
import { useAuth } from "@/context/AuthContext";
import dynamic from "next/dynamic";

const mapApiCustomerToDemo = (item: any): DemoCustomer => {
  const primaryConn = item.connections?.[0];
  const rawReading =
    item.last_reading !== undefined && item.last_reading !== null
      ? item.last_reading
      : item.lastReading !== undefined && item.lastReading !== null
      ? item.lastReading
      : item.initial_reading !== undefined && item.initial_reading !== null
      ? item.initial_reading
      : primaryConn?.meter?.current_reading !== undefined && primaryConn?.meter?.current_reading !== null
      ? primaryConn.meter.current_reading
      : primaryConn?.meter?.initial_reading !== undefined && primaryConn?.meter?.initial_reading !== null
      ? primaryConn.meter.initial_reading
      : 0;
  const lastReadingNum = Number(rawReading);

  return {
    id: item.id,
    connectionNo: primaryConn?.connection_no || primaryConn?.connection_number || item.connection_no || item.code || `SR-${item.id}`,
    name: item.full_name || item.name,
    nik: item.nik || "",
    birthPlaceDate: item.birth_place_date,
    gender: item.gender,
    address: item.identity_address || item.address,
    rtRw: item.rt_rw,
    village: item.village || "KUAJANG",
    district: item.district || "BINUANG",
    religion: item.religion,
    maritalStatus: item.marital_status,
    occupation: item.occupation,
    phone: item.phone,
    dusun: item.dusun || primaryConn?.dusun?.name || "Lemo Baru",
    kpspamsId: Number(item.kpspams_id || item.kpspams?.id || 1),
    kpspamsName: item.kpspams_name || item.kpspams?.name || (Number(item.kpspams_id) === 1 ? "KPSPAMS Lemo Baru" : `KPSPAMS Unit ${item.kpspams_id}`),
    meterSerial: item.meter_serial || primaryConn?.meter?.serial_number || "MTR-1001",
    lastReading: isNaN(lastReadingNum) ? 0 : lastReadingNum,
    status: ((item.connection_status || item.status) === "ACTIVE" ? "ACTIVE" : (item.connection_status || item.status) === "SEALED" ? "SEALED" : "DISCONNECTED") as any,
    tariffType: item.customer_type?.name || "Rumah Tangga",
    latitude: (() => {
      const rawLat = item.latitude !== null && item.latitude !== undefined ? Number(item.latitude) : (primaryConn?.latitude ? Number(primaryConn.latitude) : null);
      const rawLng = item.longitude !== null && item.longitude !== undefined ? Number(item.longitude) : (primaryConn?.longitude ? Number(primaryConn.longitude) : null);
      if (rawLat === null || rawLng === null || rawLat === 0 || rawLng === 0 || (rawLat <= -3.45 && rawLng <= 119.35)) return -3.4349;
      return rawLat;
    })(),
    longitude: (() => {
      const rawLat = item.latitude !== null && item.latitude !== undefined ? Number(item.latitude) : (primaryConn?.latitude ? Number(primaryConn.latitude) : null);
      const rawLng = item.longitude !== null && item.longitude !== undefined ? Number(item.longitude) : (primaryConn?.longitude ? Number(primaryConn.longitude) : null);
      if (rawLat === null || rawLng === null || rawLat === 0 || rawLng === 0 || (rawLat <= -3.45 && rawLng <= 119.35)) return 119.3768;
      return rawLng;
    })(),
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
    ktpPhotoUrl: item.ktp_photo_path,
    meterCondition: item.meter_condition || primaryConn?.meter?.condition || "GOOD",
    isMeterDamaged: item.meter_condition === "STUCK" || item.is_meter_damaged || primaryConn?.meter?.condition === "STUCK",
  };
};
import {
  Camera,
  Share2,
  CheckCircle2,
  ArrowRight,
  ArrowLeft,
  RotateCcw,
  Check,
  Building2,
  MapPin,
  Clock,
  Phone,
  DollarSign,
  User,
  Search,
  Activity,
  Plus,
  Sparkles,
  Info,
  Shield,
  Lock,
  AlertTriangle,
  Map,
  List,
  Mountain,
  Zap,
  MessageCircle,
  RefreshCw,
  Wallet,
  Receipt,
} from "lucide-react";
import { WaBroadcastModal, BroadcastCustomer } from "@/components/billing/WaBroadcastModal";

const GisBillingRouteMap = dynamic(
  () => import("@/components/gis/GisBillingRouteMap").then((m) => m.GisBillingRouteMap),
  {
    ssr: false,
    loading: () => (
      <div className="h-[460px] rounded-3xl bg-slate-900 border border-slate-800 flex flex-col items-center justify-center text-slate-400 text-xs space-y-3">
        <div className="w-8 h-8 rounded-full border-2 border-sky-500 border-t-transparent animate-spin" />
        <span className="animate-pulse font-medium">Memuat Peta Satelit Rute Penagihan GIS Desa Kuajang...</span>
      </div>
    ),
  }
);

export default function PenagihanLapanganPage() {
  const { user } = useAuth();

  // Proteksi Akses: Bendahara tidak menangani input teknis catat meter di lapangan
  if (user?.role === "bendahara_kpspams") {
    return (
      <DashboardLayout>
        <div className="max-w-2xl mx-auto py-16 px-4 text-center">
          <div className="w-16 h-16 rounded-2xl bg-amber-500/10 border border-amber-500/30 text-amber-500 flex items-center justify-center mx-auto mb-4">
            <Lock className="w-8 h-8" />
          </div>
          <h2 className="text-xl font-black text-slate-900 mb-2">Akses Khusus Petugas Lapangan</h2>
          <p className="text-sm text-slate-600 mb-6 leading-relaxed">
            Modul <strong>Catat &amp; Tagih di Tempat</strong> diperuntukkan khusus bagi <strong>Petugas Lapangan</strong> (pencatat meter fisik dan penagih dusun). Sebagai <strong>Bendahara KPSPAMS</strong>, tugas Anda difokuskan pada pengelolaan kas operasional dan penerimaan iuran di kasir kantor.
          </p>
          <div className="flex flex-wrap justify-center gap-3">
            <Link href="/dashboard/keuangan">
              <Button variant="primary" icon={<Wallet className="w-4 h-4" />}>
                Buka Buku Kas Unit
              </Button>
            </Link>
            <Link href="/dashboard/billing">
              <Button variant="secondary" icon={<Receipt className="w-4 h-4" />}>
                Buka Billing &amp; Tagihan
              </Button>
            </Link>
          </div>
        </div>
      </DashboardLayout>
    );
  }

  return (
    <DashboardLayout>
      <PenagihanLapanganContent />
    </DashboardLayout>
  );
}

function PenagihanLapanganContent() {
  const { user, activeKpspamsId, isDesaLevel } = useAuth();

  // Wizard Step:
  // 1 = Pilih Rumah Pelanggan
  // 2 = Catat Meteran & Hitung Tagihan
  // 3 = Terima Pembayaran Tunai
  // 4 = Kirim Struk Otomatis via WhatsApp (Tanpa Cetak Fisik)
  const [currentStep, setCurrentStep] = useState<1 | 2 | 3 | 4>(1);

  // Mode Tampilan Step 1: Peta GIS Rute vs Daftar Antrean Warga (Default: List agar render instan tanpa loading spinner GIS)
  const [viewMode, setViewMode] = useState<"map" | "list">("list");

  // State Pelanggan (mendukung perubahan dinamis status lunas realtime & sinkronisasi data riil)
  const [customers, setCustomers] = useState<DemoCustomer[]>(() => {
    if (typeof window !== "undefined") {
      const saved = localStorage.getItem("kpspams_customers");
      if (saved) {
        try {
          const parsed = JSON.parse(saved);
          if (Array.isArray(parsed) && !parsed.some((c: any) => c.name === "Baharuddin S." || c.connectionNo === "SR-LMB-00005")) {
            return parsed;
          }
        } catch {
          // fallback
        }
      }
    }
    return DEMO_CUSTOMERS;
  });

  // Simpan data invoice aktif per sambungan agar bisa langsung dilunasi di backend
  // Simpan data invoice aktif per sambungan agar bisa langsung dilunasi di backend
  const [unpaidInvoices, setUnpaidInvoices] = useState<Record<string, any>>({});
  const [activePeriods, setActivePeriods] = useState<Record<number, any>>({});
  const [isSubmittingPayment, setIsSubmittingPayment] = useState(false);

  const fetchCustomersAndInvoices = async () => {
    try {
      const custRes = await apiClient("/customers?per_page=1000");
      if (custRes?.status === "success" && Array.isArray(custRes.data) && custRes.data.length > 0) {
        const mapped = custRes.data.map(mapApiCustomerToDemo);
        setCustomers(mapped);
        if (typeof window !== "undefined") {
          localStorage.setItem("kpspams_customers", JSON.stringify(mapped));
        }
      }
    } catch (err) {
      console.warn("Gagal fetch pelanggan dari server:", err);
    }

    try {
      const invRes = await apiClient("/invoices?status=UNPAID&per_page=1000");
      if (invRes?.status === "success" && Array.isArray(invRes.data)) {
        const invMap: Record<string, any> = {};
        invRes.data.forEach((inv: any) => {
          const connNo = inv.connection_no || inv.connection?.connection_no || inv.connection?.connection_number;
          if (connNo) {
            invMap[connNo] = inv;
          }
          if (inv.customer_id) {
            invMap[`CUST_${inv.customer_id}`] = inv;
          }
          if (inv.connection_id) {
            invMap[`CONN_${inv.connection_id}`] = inv;
          }
        });
        setUnpaidInvoices(invMap);
      }
    } catch (err) {
      console.warn("Gagal fetch invoices:", err);
    }

    try {
      const bpRes = await apiClient("/billing-periods");
      if (bpRes?.status === "success" && Array.isArray(bpRes.data)) {
        const bpMap: Record<number, any> = {};
        bpRes.data.forEach((bp: any) => {
          const kId = Number(bp.kpspams_id) || 1;
          if (bp.status === "OPEN" || !bpMap[kId]) {
            bpMap[kId] = bp;
          }
        });
        setActivePeriods(bpMap);
      }
    } catch (err) {
      console.warn("Gagal fetch billing periods:", err);
    }
  };

  React.useEffect(() => {
    fetchCustomersAndInvoices();
  }, [activeKpspamsId]);

  // Multi-tenant Isolation: Petugas Lapangan terisolasi secara ketat ke KPSPAMS miliknya
  const effectiveKpspamsId = !isDesaLevel && user?.kpspamsId ? Number(user.kpspamsId) : (activeKpspamsId !== null && activeKpspamsId !== undefined ? Number(activeKpspamsId) : 1);

  // Filter pelanggan berdasarkan KPSPAMS efektif (Petugas dusun lain tidak bisa diakses)
  const availableCustomers =
    effectiveKpspamsId === null
      ? customers
      : customers.filter((c) => Number(c.kpspamsId) === Number(effectiveKpspamsId));

  // Modal WhatsApp Broadcast Massal
  const [broadcastModalOpen, setBroadcastModalOpen] = useState(false);

  const broadcastList: BroadcastCustomer[] = availableCustomers.map((c) => {
    const inv = unpaidInvoices[c.connectionNo] || unpaidInvoices[`CUST_${c.id}`];
    const kId = Number(c.kpspamsId) || 1;
    const activePeriodName = activePeriods[kId]?.name || "Periode Berjalan";
    return {
      id: c.id,
      name: c.name,
      connectionNo: c.connectionNo,
      phone: c.phone,
      dusun: c.dusun,
      kpspamsName: c.kpspamsName || (Number(c.kpspamsId) === 1 ? "KPSPAMS Lemo Baru" : `KPSPAMS Unit ${c.kpspamsId}`),
      billingStatus: c.billingStatus,
      totalAmount: inv?.total_amount ? Number(inv.total_amount) : 10000,
      periodName: inv?.period_name || activePeriodName,
      dueDate: inv?.due_date ? new Date(inv.due_date).toLocaleDateString("id-ID", { day: "numeric", month: "long", year: "numeric" }) : "tanggal 20 bulan berjalan",
    };
  });

  // Step 1: Pemilihan Pelanggan
  const [searchQuery, setSearchQuery] = useState("");
  const [debouncedSearchQuery, setDebouncedSearchQuery] = useState("");

  React.useEffect(() => {
    const handler = setTimeout(() => {
      setDebouncedSearchQuery(searchQuery);
    }, 200);
    return () => clearTimeout(handler);
  }, [searchQuery]);

  const [selectedCustomerId, setSelectedCustomerId] = useState<number>(
    availableCustomers[0]?.id || 1
  );

  const selectedCustomer: DemoCustomer =
    availableCustomers.find((c) => c.id === selectedCustomerId) ||
    availableCustomers[0] ||
    DEMO_CUSTOMERS[0];

  // Pastikan ID pelanggan terpilih sinkron jika petugas berpindah persona/wilayah
  React.useEffect(() => {
    if (availableCustomers.length > 0 && !availableCustomers.some((c) => c.id === selectedCustomerId)) {
      setSelectedCustomerId(availableCustomers[0].id);
      setCurrentReading(availableCustomers[0].lastReading > 0 ? availableCustomers[0].lastReading.toFixed(2) : "");
      setCustomerPhone(availableCustomers[0].phone || "");
    }
  }, [effectiveKpspamsId, availableCustomers, selectedCustomerId]);

  // Step 2: Pencatatan Meteran (Default ke stand meter fisik terakhir yang tercatat, tidak menambah angka fiktif)
  const [currentReading, setCurrentReading] = useState<string>(
    selectedCustomer.lastReading > 0 ? selectedCustomer.lastReading.toFixed(2) : ""
  );
  // Opsi Khusus: Reset stand titik nol jika meteran fisik baru dipasang / baru diganti di lapangan
  const [isInitialSetup, setIsInitialSetup] = useState<boolean>(false);
  // Opsi Penanda Meteran Rusak / Jarum Macet tapi air mengalir
  const [isMeterDamaged, setIsMeterDamaged] = useState<boolean>(false);

  // Step 3: Pembayaran Tunai
  const [tenderAmount, setTenderAmount] = useState<number>(10000);

  // Step 4: Struk & WhatsApp State
  const [generatedReceiptNo, setGeneratedReceiptNo] = useState<string>("");
  const [transactionTime, setTransactionTime] = useState<string>("");
  const [customerPhone, setCustomerPhone] = useState<string>(
    selectedCustomer?.phone || ""
  );

  // Sinkronkan nomor WhatsApp, stand meter riil & status stand awal otomatis saat pelanggan berganti
  React.useEffect(() => {
    if (selectedCustomer) {
      setCustomerPhone(selectedCustomer.phone || "");
      setCurrentReading(selectedCustomer.lastReading > 0 ? selectedCustomer.lastReading.toFixed(2) : "");
      // Default: Selalu mode penagihan reguler bulanan (false). Petugas hanya mencentang secara manual jika ada pergantian fisik meter
      setIsInitialSetup(false);
      const cond = (selectedCustomer as any).meter_condition || (selectedCustomer as any).meterCondition;
      setIsMeterDamaged(cond === "STUCK" || cond === "DAMAGED");
      setPaymentScope("ALL");
    }
  }, [selectedCustomerId, selectedCustomer]);

  // Kalkulasi Kubikasi & Tagihan Otomatis
  const previousReading = selectedCustomer.lastReading;
  const currentNum = parseFloat(currentReading) || 0;
  const usageM3 = isInitialSetup ? 0 : Math.max(0, currentNum - previousReading);
  const rawBillCalc = calculateWaterBill(selectedCustomer.kpspamsId, usageM3);
  const billCalc = isInitialSetup
    ? {
        ...rawBillCalc,
        totalAmount: rawBillCalc.baseFee,
        excessM3: 0,
        excessFee: 0,
        formulaDescription: `Reset Stand Titik Nol (${currentNum.toFixed(2)} m³) — Paket Beban Dasar: Rp ${rawBillCalc.baseFee.toLocaleString("id-ID")}`,
      }
    : rawBillCalc;

  // Tunggakan Periode Lalu (Dinamis: bisa 1, 2, atau lebih bulan)
  const hasArrears = Boolean(selectedCustomer.hasArrears ?? selectedCustomer.hasOctoberArrears);
  const custTotalArrears = Number(selectedCustomer.totalArrears) || 0;
  const pastArrearsCount = Number(selectedCustomer.pastArrearsCount) || (hasArrears ? Math.max(1, (selectedCustomer.unpaidMonths || 2) - 1) : 0);
  const pastPeriodLabel = selectedCustomer.arrearsPeriodLabels || "Periode Lalu";
  const activePeriodShort = (selectedCustomer.activePeriodName || activePeriods[selectedCustomer.kpspamsId || 1]?.name || "Berjalan").replace(/^Periode\s+/i, "");
  const arrearsAmount = hasArrears
    ? (Number(selectedCustomer.pastArrearsAmount) > 0
        ? Number(selectedCustomer.pastArrearsAmount)
        : (custTotalArrears > 10000 ? custTotalArrears - 10000 : 10000))
    : 0;
  const currentBillAmount = billCalc.totalAmount;

  // Opsi Cakupan Pembayaran Saat Menagih (ALL = Lunas Semua, ARREARS_ONLY = Hanya Tunggakan, CURRENT_ONLY = Hanya Berjalan)
  const [paymentScope, setPaymentScope] = useState<"ALL" | "ARREARS_ONLY" | "CURRENT_ONLY">("ALL");

  const totalDue = !hasArrears
    ? currentBillAmount
    : paymentScope === "ALL"
    ? currentBillAmount + arrearsAmount
    : paymentScope === "ARREARS_ONLY"
    ? arrearsAmount
    : currentBillAmount;

  const changeDue = Math.max(0, tenderAmount - totalDue);

  // Handler Pilih Pelanggan Baru
  const handleSelectCustomer = (cust: DemoCustomer) => {
    setSelectedCustomerId(cust.id);
    setCurrentReading(cust.lastReading > 0 ? cust.lastReading.toFixed(2) : "");
    setCustomerPhone(cust.phone || "");
    setIsInitialSetup(false);
  };

  // Step 1 -> Step 2
  const handleProceedToMeter = () => {
    if (selectedCustomer?.phone) {
      setCustomerPhone(selectedCustomer.phone);
    }
    setCurrentStep(2);
  };

  // Update nomor WhatsApp warga dan simpan otomatis ke storage
  const handlePhoneChange = (newVal: string) => {
    setCustomerPhone(newVal);
    selectedCustomer.phone = newVal;
    const updated = customers.map((c) =>
      c.id === selectedCustomer.id ? { ...c, phone: newVal } : c
    );
    setCustomers(updated);
    if (typeof window !== "undefined") {
      localStorage.setItem("kpspams_customers", JSON.stringify(updated));
    }
  };

  // Step 2 -> Step 3
  const handleProceedToPayment = (e: React.FormEvent) => {
    e.preventDefault();
    setTenderAmount(totalDue); // Default ke uang pas
    setCurrentStep(3);
  };

  // Step 3 -> Step 4 (Konfirmasi Lunas & Buka WhatsApp)
  const handleConfirmPayment = async () => {
    setIsSubmittingPayment(true);

    const currentYearMonth = new Date().toISOString().slice(0, 7).replace("-", ""); // e.g. "202611"
    let receiptNo = `KW/${currentYearMonth}/KP0${selectedCustomer.kpspamsId}/${Math.floor(1000 + Math.random() * 9000)}`;
    const nowTime = new Date().toLocaleTimeString("id-ID", { hour: "2-digit", minute: "2-digit" }) + " WITA";
    setTransactionTime(nowTime);

    // Cari data invoice aktif untuk sambungan ini
    const activeInvoice =
      unpaidInvoices[selectedCustomer.connectionNo] ||
      unpaidInvoices[`CUST_${selectedCustomer.id}`] ||
      unpaidInvoices[`CONN_${selectedCustomer.id}`];

    let invoiceId = activeInvoice?.id;
    const connectionId = activeInvoice?.connection_id || selectedCustomer.id;

    // Default billing period ID: dari invoice, open billing period, atau fallback resmi Kuajang November 2026 (KP1: 19, KP2: 20, KP3: 21)
    const kId = Number(selectedCustomer.kpspamsId) || 1;
    const defaultBpId = kId === 1 ? 19 : kId === 2 ? 20 : 21;
    const billingPeriodId = activeInvoice?.billing_period_id || activePeriods[kId]?.id || defaultBpId;

    // Petakan Akun Kas Tunai Resmi KPSPAMS
    // KPSPAMS 1 (Lemo Baru) -> ID: 1 (Kas Tunai Bendahara Lemo Baru)
    // KPSPAMS 2 (Lemo Tua) -> ID: 3 (Kas Tunai Bendahara Lemo Tua)
    // KPSPAMS 3 (Sarampu 1) -> ID: 5 (Kas Tunai Bendahara Sarampu 1)
    const cashAccountMapping: Record<number, number> = {
      1: 1,
      2: 3,
      3: 5,
    };
    const cashAccountId = cashAccountMapping[selectedCustomer.kpspamsId] || 1;

    try {
      // 1. Rekam Pembacaan Stand Meter Air Resmi ke Backend API (Database Neon PostgreSQL)
      let targetInvoiceId = invoiceId;
      try {
        const mrRes: any = await apiClient("/meter-readings", {
          method: "POST",
          body: JSON.stringify({
            connection_id: connectionId,
            customer_id: selectedCustomer.id,
            billing_period_id: billingPeriodId,
            kpspams_id: selectedCustomer.kpspamsId,
            current_reading: currentNum,
            is_initial_setup: isInitialSetup,
            meter_condition: isMeterDamaged ? "STUCK" : "GOOD",
            is_meter_damaged: isMeterDamaged,
            reading_date: new Date().toISOString().split("T")[0],
            notes: isMeterDamaged
              ? `Jarum meteran macet / tidak berputar (air tetap mengalir). Dicatat oleh ${user?.name || "Petugas Lapangan"}`
              : isInitialSetup
              ? `Reset stand awal / pasang baru (${currentNum.toFixed(2)} m³)`
              : `Dicatat tunai di tempat oleh ${user?.name || "Petugas Lapangan"}`,
          }),
        });

        if (mrRes?.data?.invoice_id || mrRes?.data?.invoice?.id) {
          targetInvoiceId = mrRes.data.invoice_id || mrRes.data.invoice.id;
        }
      } catch (mrErr) {
        console.warn("Pencatatan meter notice:", mrErr);
      }

      // 2. Eksekusi Pembayaran Kasir Atomik ke Backend API (Database Neon PostgreSQL)
      const isOnlyPayArrears = hasArrears && paymentScope === "ARREARS_ONLY";
      const isPayBoth = hasArrears && paymentScope === "ALL";
      const allPastInvoiceIds =
        selectedCustomer.arrearsInvoiceIds && selectedCustomer.arrearsInvoiceIds.length > 0
          ? selectedCustomer.arrearsInvoiceIds
          : selectedCustomer.octoberInvoiceId
          ? [selectedCustomer.octoberInvoiceId]
          : [];

      const paymentPayload = {
        invoice_id: isOnlyPayArrears ? allPastInvoiceIds[0] : (targetInvoiceId || undefined),
        secondary_invoice_id: isPayBoth ? allPastInvoiceIds[0] : undefined,
        secondary_invoice_ids: (isPayBoth || isOnlyPayArrears) ? allPastInvoiceIds : undefined,
        only_pay_arrears: isOnlyPayArrears,
        customer_id: selectedCustomer.id,
        connection_id: connectionId,
        kpspams_id: selectedCustomer.kpspamsId,
        billing_period_id: billingPeriodId,
        cash_account_id: cashAccountId,
        amount_paid: totalDue,
        payment_method: "CASH",
        reference_number: `FIELD-${Date.now().toString().slice(-6)}`,
      };

      const payRes: any = await apiClient("/payments", {
        method: "POST",
        body: JSON.stringify(paymentPayload),
      });

      if (payRes?.status === "success" && payRes.data?.receipt_number) {
        receiptNo = payRes.data.receipt_number;
      }

      // 3. Sinkronkan data terbaru langsung dari server
      await fetchCustomersAndInvoices();
    } catch (apiErr: any) {
      console.warn("Gagal memproses transaksi kasir di server, menggunakan fallback:", apiErr);
    } finally {
      setIsSubmittingPayment(false);
    }

    setGeneratedReceiptNo(receiptNo);

    // Update stand meter, phone & status tagihan Lunas secara realtime
    selectedCustomer.lastReading = currentNum;
    selectedCustomer.phone = customerPhone;

    if (paymentScope === "ALL") {
      selectedCustomer.hasOctoberArrears = false;
      selectedCustomer.hasArrears = false;
      selectedCustomer.pastArrearsCount = 0;
      selectedCustomer.pastArrearsAmount = 0;
      selectedCustomer.arrearsInvoiceIds = [];
      selectedCustomer.arrearsPeriodLabels = "";
      selectedCustomer.billingStatus = "PAID";
      selectedCustomer.totalArrears = 0;
      selectedCustomer.unpaidMonths = 0;
    } else if (paymentScope === "ARREARS_ONLY") {
      selectedCustomer.hasOctoberArrears = false;
      selectedCustomer.hasArrears = false;
      selectedCustomer.pastArrearsCount = 0;
      selectedCustomer.pastArrearsAmount = 0;
      selectedCustomer.arrearsInvoiceIds = [];
      selectedCustomer.arrearsPeriodLabels = "";
      selectedCustomer.billingStatus = "UNPAID";
      selectedCustomer.totalArrears = currentBillAmount;
      selectedCustomer.unpaidMonths = 1;
    } else {
      // CURRENT_ONLY
      selectedCustomer.billingStatus = "PAID";
      selectedCustomer.totalArrears = arrearsAmount;
      selectedCustomer.unpaidMonths = pastArrearsCount;
    }

    const updatedCustList = customers.map((c) =>
      c.id === selectedCustomer.id
        ? {
            ...c,
            lastReading: currentNum,
            billingStatus: selectedCustomer.billingStatus,
            hasOctoberArrears: selectedCustomer.hasOctoberArrears,
            hasArrears: selectedCustomer.hasArrears,
            pastArrearsCount: selectedCustomer.pastArrearsCount,
            pastArrearsAmount: selectedCustomer.pastArrearsAmount,
            arrearsInvoiceIds: selectedCustomer.arrearsInvoiceIds,
            arrearsPeriodLabels: selectedCustomer.arrearsPeriodLabels,
            totalArrears: selectedCustomer.totalArrears,
            unpaidMonths: selectedCustomer.unpaidMonths,
            phone: customerPhone,
          }
        : c
    );
    setCustomers(updatedCustList);

    // Simpan ke persistent storage dan catat mutasi kas masuk ke Buku Kas Resmi KPSPAMS
    if (typeof window !== "undefined") {
      localStorage.setItem("kpspams_customers", JSON.stringify(updatedCustList));

      try {
        const existingTxStr = localStorage.getItem("kpspams_cash_transactions");
        let txList = [];
        if (existingTxStr) {
          txList = JSON.parse(existingTxStr);
        }
        const newTx = {
          id: Date.now(),
          kpspamsId: selectedCustomer.kpspamsId,
          kpspamsName: selectedCustomer.kpspamsName,
          txNumber: receiptNo,
          date: new Date().toISOString().split("T")[0],
          type: "INCOME" as const,
          category: "AIR_PAYMENT",
          amount: totalDue,
          description: `Penerimaan tagihan air tunai di tempat - ${selectedCustomer.name} (${selectedCustomer.connectionNo})`,
          accountName: `Kas Operasional Tunai ${selectedCustomer.kpspamsName.replace("KPSPAMS ", "")}`,
        };
        txList.unshift(newTx);
        localStorage.setItem("kpspams_cash_transactions", JSON.stringify(txList));

        // Update saldo kas tunai KPSPAMS di localStorage
        const existingAccStr = localStorage.getItem("kpspams_cash_accounts");
        if (existingAccStr) {
          let accList = JSON.parse(existingAccStr);
          accList = accList.map((a: { kpspamsId: number; bankName: string; currentBalance: number }) => {
            if (a.kpspamsId === selectedCustomer.kpspamsId && a.bankName === "Kasir Tunai") {
              return { ...a, currentBalance: a.currentBalance + totalDue };
            }
            return a;
          });
          localStorage.setItem("kpspams_cash_accounts", JSON.stringify(accList));
        }
      } catch (err) {
        console.error("Gagal sinkronisasi buku kas:", err);
      }
    }

    setCurrentStep(4);
  };

  // Kembali ke Step 1 untuk rumah berikutnya
  const handleNextHouse = () => {
    const nextIdx = availableCustomers.findIndex((c) => c.id === selectedCustomerId) + 1;
    if (nextIdx < availableCustomers.length) {
      handleSelectCustomer(availableCustomers[nextIdx]);
    }
    setCurrentStep(1);
  };

  // Teks Resmi Kwitansi WhatsApp SI-KPSPAMS
  const getWhatsAppMessage = () => {
    const kId = Number(selectedCustomer.kpspamsId) || 1;
    const activePeriodObj = activePeriods[kId];
    const invoiceForCustomer = unpaidInvoices[selectedCustomer.connectionNo] || unpaidInvoices[`CUST_${selectedCustomer.id}`];
    const displayPeriodName = invoiceForCustomer?.period_name || activePeriodObj?.name || "Periode November 2026";

    if (isInitialSetup) {
      return encodeURIComponent(
        `*KWITANSI PEMBAYARAN AIR BERSIH RESMI*\n` +
        `*SI-KPSPAMS KUAJANG*\n` +
        `Unit: ${selectedCustomer.kpspamsName} (Desa Kuajang)\n` +
        `----------------------------------------\n` +
        `No. Kwitansi  : ${generatedReceiptNo}\n` +
        `No. Sambungan : ${selectedCustomer.connectionNo}\n` +
        `Nama Warga    : ${selectedCustomer.name}\n` +
        `Wilayah       : ${selectedCustomer.dusun}\n` +
        `Periode       : ${displayPeriodName} (Reset Titik Nol Baru)\n` +
        `Stand Meter Fisik: ${currentNum.toFixed(2)} m³ (Titik Dasar Baru)\n` +
        `Status Catat  : *STAND AWAL BARU / METERAN BARU*\n` +
        `Paket Dasar   : Rp ${totalDue.toLocaleString("id-ID")},- (Beban Dasar Pemakaian Awal)\n` +
        `Total Bayar   : Rp ${totalDue.toLocaleString("id-ID")},-\n` +
        `Uang Diterima : Rp ${tenderAmount.toLocaleString("id-ID")},-\n` +
        `Kembalian     : Rp ${changeDue.toLocaleString("id-ID")},-\n` +
        `Status        : *LUNAS* (Diterima Tunai Petugas di Tempat)\n` +
        `Petugas Kasir : ${user?.name || "Petugas Lapangan"}\n` +
        `Waktu Transaksi: ${transactionTime}\n` +
        `----------------------------------------\n` +
        `*Catatan*: Angka meteran ${currentNum.toFixed(2)} m³ telah resmi terekam di sistem sebagai Stand Awal Baru. Tagihan bulan depan akan dihitung murni dari selisih kubikasi di atas angka ini.\n` +
        `_Terima kasih telah berpartisipasi menjaga kelestarian & operasional air bersih Desa Kuajang._`
      );
    }

    const isPayBoth = hasArrears && paymentScope === "ALL";
    const isPayArrearsOnly = hasArrears && paymentScope === "ARREARS_ONLY";

    let rincianText = 
      `Stand Lalu    : ${previousReading.toFixed(2)} m³\n` +
      `Stand Kini    : ${currentNum.toFixed(2)} m³\n` +
      `Pemakaian Air : ${usageM3.toFixed(2)} m³\n` +
      `Rincian Tarif : ${billCalc.formulaDescription}\n`;

    if (isPayBoth) {
      rincianText =
        `Stand Lalu    : ${previousReading.toFixed(2)} m³\n` +
        `Stand Kini    : ${currentNum.toFixed(2)} m³\n` +
        `Berjalan (${activePeriodShort}): ${usageM3.toFixed(2)} m³ (Rp ${currentBillAmount.toLocaleString("id-ID")})\n` +
        `Tunggakan (${pastPeriodLabel}): Rp ${arrearsAmount.toLocaleString("id-ID")} (LUNAS)\n` +
        `Keterangan    : *Pelunasan Tunggakan & Tagihan Berjalan*\n`;
    } else if (isPayArrearsOnly) {
      rincianText =
        `Keterangan    : *Pelunasan Khusus Tunggakan (${pastPeriodLabel})*\n` +
        `Nominal       : Rp ${arrearsAmount.toLocaleString("id-ID")}\n` +
        `Catatan       : Tagihan berjalan (${activePeriodShort}) akan ditagihkan berikutnya.\n`;
    }

    return encodeURIComponent(
      `*KWITANSI PEMBAYARAN AIR BERSIH RESMI*\n` +
      `*SI-KPSPAMS KUAJANG*\n` +
      `Unit: ${selectedCustomer.kpspamsName} (Desa Kuajang)\n` +
      `----------------------------------------\n` +
      `No. Kwitansi  : ${generatedReceiptNo}\n` +
      `No. Sambungan : ${selectedCustomer.connectionNo}\n` +
      `Nama Warga    : ${selectedCustomer.name}\n` +
      `Wilayah       : ${selectedCustomer.dusun}\n` +
      `Periode       : ${displayPeriodName}\n` +
      rincianText +
      `Total Bayar   : Rp ${totalDue.toLocaleString("id-ID")},-\n` +
      `Uang Diterima : Rp ${tenderAmount.toLocaleString("id-ID")},-\n` +
      `Kembalian     : Rp ${changeDue.toLocaleString("id-ID")},-\n` +
      `Status        : *LUNAS* (Diterima Tunai Petugas di Tempat)\n` +
      `Petugas Kasir : ${user?.name || "Petugas Lapangan"}\n` +
      `Waktu Transaksi: ${transactionTime}\n` +
      `----------------------------------------\n` +
      `Terima kasih telah berpartisipasi menjaga kelestarian & operasional air bersih Desa Kuajang.\n` +
      `_Bukti pembayaran digital sah tercatat di Buku Kas Resmi SI-KPSPAMS Kuajang._`
    );
  };

  const cleanPhone = customerPhone.replace(/^0/, "62").replace(/\D/g, "");
  const whatsappUrl = `https://api.whatsapp.com/send?phone=${cleanPhone || "6281234567890"}&text=${getWhatsAppMessage()}`;

  return (
    <div className="space-y-3.5 sm:space-y-5 max-w-3xl mx-auto pb-32 md:pb-12">
      {/* Top Banner Mode Lapangan */}
      <div className="bg-gradient-to-r from-slate-950 via-slate-900 to-blue-950 text-white p-4 sm:p-5 rounded-2xl shadow-lg border border-slate-800">
        <div className="flex items-center justify-between gap-2">
          <h1 className="text-lg sm:text-xl font-black tracking-tight">
            Catat Meter &amp; Penagihan di Tempat
          </h1>
          <Badge variant="brand" size="sm" className="text-[9px] sm:text-[10px] flex-shrink-0">
            {selectedCustomer.kpspamsName}
          </Badge>
        </div>
        <p className="text-[11px] sm:text-xs text-slate-300 mt-1">
          Pencatatan meteran fisik warga dan penerimaan iuran air langsung di lapangan.
        </p>

        {/* Stepper Progress (Sleek Compact Bar) */}
        <div className="grid grid-cols-4 gap-1.5 sm:gap-2 pt-3 mt-2 border-t border-slate-800 text-center text-xs">
          <div
            className={`py-1 px-1.5 rounded-lg sm:rounded-xl border transition ${
              currentStep >= 1
                ? "bg-sky-600/90 border-sky-400 text-white font-bold"
                : "bg-slate-800/40 border-slate-700 text-slate-500"
            }`}
          >
            <span className="block text-[8px] sm:text-[9px] opacity-75">1. Rumah</span>
            <span className="truncate block text-[10px] sm:text-xs">Pilih Warga</span>
          </div>
          <div
            className={`py-1 px-1.5 rounded-lg sm:rounded-xl border transition ${
              currentStep >= 2
                ? "bg-sky-600/90 border-sky-400 text-white font-bold"
                : "bg-slate-800/40 border-slate-700 text-slate-500"
            }`}
          >
            <span className="block text-[8px] sm:text-[9px] opacity-75">2. Meter</span>
            <span className="truncate block text-[10px] sm:text-xs">Catat & Tarif</span>
          </div>
          <div
            className={`py-1 px-1.5 rounded-lg sm:rounded-xl border transition ${
              currentStep >= 3
                ? "bg-sky-600/90 border-sky-400 text-white font-bold"
                : "bg-slate-800/40 border-slate-700 text-slate-500"
            }`}
          >
            <span className="block text-[8px] sm:text-[9px] opacity-75">3. Bayar</span>
            <span className="truncate block text-[10px] sm:text-xs">Terima Tunai</span>
          </div>
          <div
            className={`py-1 px-1.5 rounded-lg sm:rounded-xl border transition ${
              currentStep >= 4
                ? "bg-sky-600/90 border-sky-400 text-white font-bold"
                : "bg-slate-800/40 border-slate-700 text-slate-500"
            }`}
          >
            <span className="block text-[8px] sm:text-[9px] opacity-75">4. Struk</span>
            <span className="truncate block text-[10px] sm:text-xs">Kirim WA</span>
          </div>
        </div>
      </div>

      {/* ========================================================================= */}
      {/* LANGKAH 1: PILIH RUMAH PELANGGAN / ANTREAN RUTE                            */}
      {/* ========================================================================= */}
      {currentStep === 1 && (
        <Card className="animate-in fade-in duration-150">
          <CardHeader
            title="Langkah 1: Pilih Rumah Pelanggan yang Dikunjungi"
            subtitle="Pilih dari daftar rute antrean atau cari berdasarkan nama / nomor sambungan"
          />

          <div className="space-y-4">
            {/* Field Officer Territory Lock Indicator */}
            {!isDesaLevel && (
              <div className="p-3.5 rounded-2xl bg-amber-50 border border-amber-300 text-amber-900 text-xs flex items-center justify-between shadow-sm">
                <div className="flex items-center space-x-2.5">
                  <Shield className="w-4 h-4 text-amber-700 flex-shrink-0" />
                  <div>
                    <span className="font-bold">Wilayah Penugasan: {user?.kpspamsName}</span>
                    <p className="text-[11px] text-amber-800 mt-0.5">
                      Daftar rute kunjungan dibatasi khusus untuk warga di wilayah tugas Anda. Anda tidak dapat mengakses atau menagih warga di dusun lain.
                    </p>
                  </div>
                </div>
                <span className="px-2 py-1 rounded-lg bg-amber-200/80 text-amber-900 font-bold text-[10px] flex items-center space-x-1 flex-shrink-0">
                  <Lock className="w-3 h-3" />
                  <span>Dusun Terisolasi</span>
                </span>
              </div>
            )}

            {/* View Mode Toggle: Peta GIS Rute vs Daftar Antrean */}
            <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2.5 pb-1">
              <div className="flex items-center space-x-1.5 p-1 bg-slate-100 rounded-2xl border border-slate-200 self-start">
                <button
                  type="button"
                  onClick={() => setViewMode("map")}
                  className={`flex items-center space-x-1.5 px-3.5 py-2 rounded-xl text-xs font-bold transition ${
                    viewMode === "map"
                      ? "bg-sky-600 text-white shadow-sm"
                      : "text-slate-600 hover:text-slate-900"
                  }`}
                >
                  <Map className="w-3.5 h-3.5" />
                  <span>Peta GIS Rute</span>
                  <span
                    className={`text-[10px] px-1.5 py-0.5 rounded-full font-bold ${
                      viewMode === "map"
                        ? "bg-sky-100 text-sky-900"
                        : "bg-slate-200 text-slate-700"
                    }`}
                  >
                    GPS
                  </span>
                </button>
                <button
                  type="button"
                  onClick={() => setViewMode("list")}
                  className={`flex items-center space-x-1.5 px-3.5 py-2 rounded-xl text-xs font-bold transition ${
                    viewMode === "list"
                      ? "bg-sky-600 text-white shadow-sm"
                      : "text-slate-600 hover:text-slate-900"
                  }`}
                >
                  <List className="w-3.5 h-3.5" />
                  <span>Daftar Antrean</span>
                  <span
                    className={`text-[10px] px-1.5 py-0.5 rounded-full font-bold ${
                      viewMode === "list"
                        ? "bg-sky-100 text-sky-900"
                        : "bg-slate-200 text-slate-700"
                    }`}
                  >
                    {availableCustomers.length}
                  </span>
                </button>
              </div>

              {/* Broadcast WA Button */}
              <div className="flex items-center gap-2 self-start sm:self-auto">
                <button
                  type="button"
                  onClick={() => setBroadcastModalOpen(true)}
                  className="flex items-center space-x-1.5 px-3 py-1.5 sm:px-3.5 sm:py-2 rounded-xl text-xs font-bold transition bg-emerald-600 hover:bg-emerald-700 text-white shadow-sm active:scale-95"
                  title="Kirim pengingat tagihan massal via WhatsApp ke warga"
                >
                  <MessageCircle className="w-3.5 h-3.5 text-emerald-200" />
                  <span>Broadcast WA Tagihan</span>
                </button>
              </div>
            </div>

            {/* PETA GIS RUTE ATAU DAFTAR ANTREAN */}
            {viewMode === "map" ? (
              <div className="space-y-2">
                <GisBillingRouteMap
                  customers={availableCustomers}
                  selectedCustomerId={selectedCustomerId}
                  onSelectCustomer={(cust) => handleSelectCustomer(cust)}
                  onProceedToRecord={(cust) => {
                    handleSelectCustomer(cust);
                    handleProceedToMeter();
                  }}
                />
              </div>
            ) : (
              <div className="space-y-3">
                {/* Quick Search */}
                <div className="relative">
                  <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-3" />
                  <input
                    type="text"
                    placeholder="Cari nama warga, dusun, atau No. SR..."
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    className="w-full pl-10 pr-4 py-2.5 text-xs border border-slate-300 rounded-xl focus:ring-2 focus:ring-sky-600 focus:outline-none"
                  />
                </div>

                {/* Customer List Selector */}
                <div className="space-y-2 max-h-72 overflow-y-auto pr-1">
                  {availableCustomers
                    .filter(
                      (c) =>
                        !debouncedSearchQuery ||
                        c.name.toLowerCase().includes(debouncedSearchQuery.toLowerCase()) ||
                        c.connectionNo.toLowerCase().includes(debouncedSearchQuery.toLowerCase()) ||
                        c.dusun.toLowerCase().includes(debouncedSearchQuery.toLowerCase())
                    )
                    .map((cust) => {
                      const isSelected = cust.id === selectedCustomerId;
                      const isPaid = cust.billingStatus === "PAID";
                      return (
                        <div
                          key={cust.id}
                          onClick={() => handleSelectCustomer(cust)}
                          className={`p-3.5 rounded-2xl border cursor-pointer transition flex items-center justify-between ${
                            isSelected
                              ? "bg-sky-50/80 border-sky-600 ring-2 ring-sky-500/30"
                              : "bg-white hover:bg-slate-50 border-slate-200"
                          }`}
                        >
                          <div className="flex items-center space-x-3">
                            <div
                              className={`w-10 h-10 rounded-xl flex items-center justify-center font-bold text-sm ${
                                isSelected
                                  ? "bg-sky-600 text-white"
                                  : "bg-slate-100 text-slate-700"
                              }`}
                            >
                              {cust.name.charAt(0)}
                            </div>
                            <div>
                              <div className="flex items-center space-x-2">
                                <span className="text-xs font-black text-slate-900">
                                  {cust.name}
                                </span>
                                <Badge
                                  variant={
                                    isPaid
                                      ? "success"
                                      : cust.hasOctoberArrears
                                      ? "danger"
                                      : "info"
                                  }
                                  size="sm"
                                  className="text-[9px] px-1.5 py-0"
                                >
                                  {isPaid ? "✓ Lunas" : cust.hasOctoberArrears ? `🔴 Menunggak ${cust.unpaidMonths || 2} Bln` : "🔵 Berjalan"}
                                </Badge>
                              </div>
                              <div className="text-[10px] text-slate-500 font-mono mt-0.5">
                                {cust.connectionNo} • {cust.dusun}
                              </div>
                            </div>
                          </div>

                          <div className="flex items-center space-x-2">
                            <div className="text-right">
                              <div className="text-xs font-black font-tabular text-slate-800">
                                {cust.lastReading.toFixed(2)} m³
                              </div>
                              <div className="text-[10px] text-slate-400">Stand lalu</div>
                            </div>
                            {cust.phone ? (
                              <button
                                type="button"
                                title="Kirim Pengingat WA Tagihan ke Warga"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  const clean = cust.phone?.replace(/^0/, "62").replace(/\D/g, "");
                                  const kName = cust.kpspamsName || "KPSPAMS Lemo Baru";
                                  const amount = (cust.totalArrears || (cust.hasOctoberArrears ? 20000 : 10000)).toLocaleString("id-ID");
                                  const text = encodeURIComponent(
                                    `Yth. Bpk/Ibu ${cust.name}, tagihan air bersih ${kName} (${cust.activePeriodName || "periode berjalan"}) sebesar Rp ${amount},- telah terbit. Cek rincian di: sikpspams-kuajang.pages.dev/portal?sr=${cust.connectionNo}`
                                  );
                                  window.open(`https://wa.me/${clean}?text=${text}`, "_blank");
                                }}
                                className="p-1.5 rounded-lg bg-emerald-50 hover:bg-emerald-100 text-emerald-600 hover:text-emerald-700 transition border border-emerald-200"
                              >
                                <MessageCircle className="w-3.5 h-3.5" />
                              </button>
                            ) : null}
                          </div>
                        </div>
                      );
                    })}
                </div>
              </div>
            )}

            {/* Selected Customer Preview Card */}
            <div className="p-4 rounded-2xl bg-slate-900 text-white border border-slate-800 space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-[10px] font-extrabold uppercase tracking-wider text-sky-400">
                    Rumah Pelanggan Terpilih
                  </span>
                  <Badge
                    variant={
                      selectedCustomer.billingStatus === "PAID"
                        ? "success"
                        : selectedCustomer.hasOctoberArrears
                        ? "danger"
                        : "info"
                    }
                    size="sm"
                    className="whitespace-nowrap font-bold"
                  >
                    {selectedCustomer.billingStatus === "PAID"
                      ? "✓ Lunas"
                      : selectedCustomer.hasOctoberArrears
                      ? `🔴 Menunggak ${selectedCustomer.unpaidMonths || 2} Bln (${selectedCustomer.arrearsPeriodLabels || "Lalu"})`
                      : `🔵 Berjalan ${activePeriodShort} (1 Bln)`}
                  </Badge>
                </div>
                <Badge variant="brand" size="sm" className="whitespace-nowrap font-mono font-bold">
                  {selectedCustomer.connectionNo}
                </Badge>
              </div>

              <div className="grid grid-cols-2 gap-2 text-xs">
                <div>
                  <div className="text-[10px] text-slate-400">Nama Pelanggan</div>
                  <div className="font-bold text-white text-sm">{selectedCustomer.name}</div>
                </div>
                <div>
                  <div className="text-[10px] text-slate-400">Wilayah / Dusun</div>
                  <div className="font-bold text-white">{selectedCustomer.dusun}</div>
                </div>
                <div>
                  <div className="text-[10px] text-slate-400">Nomor Seri Meter</div>
                  <div className="font-mono text-amber-300 font-bold">
                    {selectedCustomer.meterSerial}
                  </div>
                </div>
                <div>
                  <div className="text-[10px] text-slate-400">Stand Bulan Lalu</div>
                  <div className="font-mono text-emerald-400 font-bold">
                    {previousReading.toFixed(2)} m³
                  </div>
                </div>
                <div>
                  <div className="text-[10px] text-slate-400">No. WhatsApp Warga</div>
                  <div className="flex items-center space-x-2 mt-0.5">
                    <span className="font-mono text-emerald-400 font-bold flex items-center space-x-1">
                      <Phone className="w-3 h-3 text-emerald-400" />
                      <span>{selectedCustomer.phone || "(Belum ada WA)"}</span>
                    </span>
                    {selectedCustomer.phone ? (
                      <button
                        type="button"
                        onClick={() => {
                          const clean = selectedCustomer.phone?.replace(/^0/, "62").replace(/\D/g, "");
                          const kName = selectedCustomer.kpspamsName || "KPSPAMS Lemo Baru";
                          const hasOktArrears = Boolean(selectedCustomer.hasArrears ?? selectedCustomer.hasOctoberArrears);
                          const text = encodeURIComponent(
                            hasOktArrears
                              ? `Yth. Bpk/Ibu ${selectedCustomer.name}, tagihan air bersih ${kName} terdapat tunggakan (${selectedCustomer.arrearsPeriodLabels || "periode lalu"}) dan tagihan berjalan ${activePeriodShort}. Total: Rp ${(selectedCustomer.totalArrears || 20000).toLocaleString("id-ID")},-. Cek rincian di: sikpspams-kuajang.pages.dev/portal?sr=${selectedCustomer.connectionNo}`
                              : `Yth. Bpk/Ibu ${selectedCustomer.name}, tagihan air bersih ${kName} ${activePeriodShort} sebesar Rp 10.000,- telah terbit. Cek rincian di: sikpspams-kuajang.pages.dev/portal?sr=${selectedCustomer.connectionNo}`
                          );
                          window.open(`https://wa.me/${clean}?text=${text}`, "_blank");
                        }}
                        className="px-2 py-0.5 rounded-md bg-emerald-600 hover:bg-emerald-500 text-white text-[10px] font-bold flex items-center space-x-1 shadow-xs transition"
                        title="Kirim Pesan Pengingat Tagihan WhatsApp Langsung"
                      >
                        <MessageCircle className="w-3 h-3" />
                        <span>Kirim WA</span>
                      </button>
                    ) : null}
                  </div>
                </div>
                {selectedCustomer.latitude && selectedCustomer.longitude && (
                  <div className="col-span-2 pt-2 border-t border-slate-800/80 flex items-center justify-between text-[11px]">
                    <span className="text-slate-400 flex items-center space-x-1">
                      <MapPin className="w-3 h-3 text-sky-400" />
                      <span>Koordinat GPS:</span>
                    </span>
                    <a
                      href={`https://www.google.com/maps?q=${selectedCustomer.latitude},${selectedCustomer.longitude}`}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="text-sky-400 hover:underline font-mono text-[10px]"
                    >
                      {selectedCustomer.latitude.toFixed(5)}, {selectedCustomer.longitude.toFixed(5)} (Google Maps ↗)
                    </a>
                  </div>
                )}
              </div>
            </div>

            {/* Proceed to Meter */}
            <div className="pt-2">
              <Button
                type="button"
                variant="primary"
                size="lg"
                className="w-full font-bold shadow-lg py-3.5 text-sm"
                onClick={handleProceedToMeter}
                icon={<ArrowRight className="w-4 h-4" />}
              >
                Lanjut: Catat Meteran Air di Rumah Warga &rarr;
              </Button>
            </div>
          </div>
        </Card>
      )}

      {/* ========================================================================= */}
      {/* LANGKAH 2: CATAT METERAN & HITUNG TAGIHAN OTOMATIS                          */}
      {/* ========================================================================= */}
      {currentStep === 2 && (
        <Card className="animate-in fade-in duration-150">
          <CardHeader
            title="Langkah 2: Catat Stand Meteran & Hitung Tagihan"
            subtitle={`Warga: ${selectedCustomer.name} (${selectedCustomer.connectionNo})`}
          />

          <form onSubmit={handleProceedToPayment} className="space-y-4">
            {/* Input Stand Meter Angka */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
              <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200">
                <div className="flex items-center justify-between">
                  <span className="text-[10px] text-slate-500 uppercase font-bold">Stand Lalu (Oktober 2026):</span>
                  <span className="text-[9px] font-bold px-1.5 py-0.5 rounded bg-sky-100 text-sky-800">
                    Titik Dasar Riil
                  </span>
                </div>
                <div className="text-xl font-black font-tabular text-slate-700 mt-1">
                  {previousReading.toFixed(2)} m³
                </div>
                <span className="text-[10px] text-slate-500 block mt-1">
                  Angka stand meter fisik resmi periode sebelumnya sebagai dasar hitung pemakaian November.
                </span>
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 uppercase tracking-wider mb-1">
                  Stand Meter Fisik Saat Ini (m³) <span className="text-rose-500">*</span>
                </label>
                <div className="relative">
                  <input
                    type="number"
                    step="0.01"
                    required
                    value={currentReading}
                    onFocus={(e) => e.target.select()}
                    onChange={(e) => setCurrentReading(e.target.value)}
                    placeholder={previousReading > 0 ? (previousReading + 5).toFixed(2) : "0.00"}
                    className="w-full px-3.5 py-2.5 text-xl font-black font-tabular border border-slate-300 rounded-xl focus:ring-2 focus:ring-sky-600"
                  />
                  <span className="absolute right-3.5 top-3 text-xs font-bold text-slate-400">m³</span>
                </div>
                <span className="text-[10px] text-slate-500 mt-1 block">
                  Ketik angka yang tertera pada meteran fisik rumah warga saat penagihan.
                </span>
              </div>
            </div>

            {/* Opsi Khusus: Reset Titik Nol Baru (Khusus Sambungan Baru / Ganti Meter Rusak) */}
            <div className={`p-3.5 rounded-2xl border transition-all ${
              isInitialSetup 
                ? "bg-amber-50/90 border-amber-300 ring-2 ring-amber-400/40" 
                : "bg-slate-50 border-slate-200 hover:bg-slate-100/60"
            }`}>
              <label className="flex items-start space-x-3 cursor-pointer">
                <input
                  type="checkbox"
                  checked={isInitialSetup}
                  onChange={(e) => setIsInitialSetup(e.target.checked)}
                  className="mt-1 w-4 h-4 rounded text-slate-900 border-slate-300 focus:ring-slate-900"
                />
                <div className="space-y-0.5">
                  <div className="flex items-center space-x-2">
                    <span className="text-xs font-bold text-slate-900">
                      Khusus: Pasang Meteran Baru / Ganti Meter Rusak (Reset Titik Nol Baru)
                    </span>
                    <Badge variant="warning" size="sm" className="text-[9px]">Khusus</Badge>
                  </div>
                  <p className="text-[11px] text-slate-600 leading-relaxed">
                    Jangan centang untuk penagihan bulanan normal. Hanya centang jika sambungan rumah ini baru pertama kali dipasang meteran baru atau baru saja diganti meteran fisiknya di lapangan, sehingga angka ({parseFloat(currentReading) || 0} m³) dijadikan titik nol baru dan tagihan bulan ini otomatis Paket Beban Dasar (Rp 10.000).
                  </p>
                </div>
              </label>
            </div>

            {/* Opsi Penanda Meteran Rusak / Jarum Macet */}
            <div className={`p-3.5 rounded-2xl border transition-all ${
              isMeterDamaged 
                ? "bg-rose-50/90 border-rose-300 ring-2 ring-rose-400/30" 
                : "bg-slate-50 border-slate-200 hover:bg-slate-100/60"
            }`}>
              <label className="flex items-start space-x-3 cursor-pointer">
                <input
                  type="checkbox"
                  checked={isMeterDamaged}
                  onChange={(e) => setIsMeterDamaged(e.target.checked)}
                  className="mt-1 w-4 h-4 rounded text-rose-600 border-slate-300 focus:ring-rose-500"
                />
                <div className="space-y-0.5">
                  <div className="flex items-center space-x-2">
                    <span className="text-xs font-bold text-slate-900">
                      Tandai: Jarum Meteran Macet / Tidak Berfungsi (Air Tetap Mengalir)
                    </span>
                    <Badge variant="danger" size="sm" className="text-[9px]">Perlu Ganti</Badge>
                  </div>
                  <p className="text-[11px] text-slate-600 leading-relaxed">
                    Centang ini jika air mengalir normal ke rumah warga namun jarum angka meteran fisik tidak bergerak. Sistem akan mencatat meteran ini rusak dan menandainya di Peta GIS untuk ditindaklanjuti penggantian oleh KPSPAMS.
                  </p>
                </div>
              </label>
            </div>

            {/* Kotak Kalkulasi Tagihan Sesuai Sistem Air (Gravitasi vs Sumur Bor) */}
            <div className={`p-5 rounded-2xl border-2 space-y-2.5 ${
              selectedCustomer.kpspamsId === 1
                ? "bg-gradient-to-br from-sky-50/60 via-white to-emerald-50/60 border-sky-200"
                : "bg-gradient-to-br from-blue-50 via-white to-amber-50/60 border-blue-300"
            }`}>
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-1.5">
                <div>
                  <span className="text-xs font-extrabold uppercase tracking-wider text-slate-900 block">
                    Perhitungan Pemakaian & Tagihan Warga
                  </span>
                  <span className="text-[11px] text-slate-500 font-medium">
                    {billCalc.systemLabel}
                  </span>
                </div>
                {selectedCustomer.kpspamsId === 1 ? (
                  <span className="text-[10px] font-bold text-emerald-800 bg-emerald-100 border border-emerald-300 px-2.5 py-1 rounded-full flex items-center space-x-1.5 w-fit shadow-sm">
                    <Mountain className="w-3.5 h-3.5 text-emerald-700 stroke-[2.3]" />
                    <span>Sistem Gravitasi Alami (0% Beban Listrik)</span>
                  </span>
                ) : (
                  <span className="text-[10px] font-bold text-blue-800 bg-blue-100 border border-blue-300 px-2.5 py-1 rounded-full flex items-center space-x-1.5 w-fit shadow-sm">
                    <Zap className="w-3.5 h-3.5 text-amber-600 stroke-[2.3]" />
                    <span>Sumur Bor (Pompa Submersible Listrik)</span>
                  </span>
                )}
              </div>

              <div className="p-3 rounded-xl bg-white border border-slate-200/80 space-y-1.5 text-xs">
                {isInitialSetup ? (
                  <div className="p-2.5 rounded-xl bg-amber-100/90 border border-amber-300 text-amber-950 text-[11px] font-medium leading-relaxed">
                    ⚡ <strong>Mode Pasang Baru / Reset Stand:</strong> Angka stand meter fisik ({currentNum.toFixed(2)} m³) akan disimpan resmi sebagai <strong>titik nol baru (baseline)</strong>. Tagihan bulan ini dipatok Beban Dasar Rp 10.000.
                  </div>
                ) : (
                  <div className="p-2.5 rounded-xl bg-sky-50 border border-sky-200 text-sky-950 text-[11px] font-medium leading-relaxed flex items-center justify-between">
                    <div>
                      <strong>Siklus Penagihan Reguler Bulanan (November 2026)</strong>
                      <div className="text-[10px] text-sky-800 mt-0.5">
                        Stand Lalu ({previousReading.toFixed(2)} m³) → Stand Kini ({currentNum.toFixed(2)} m³)
                      </div>
                    </div>
                    <span className="px-2 py-0.5 bg-sky-200/80 text-sky-900 font-bold rounded text-[10px]">
                      Pemakaian: {usageM3.toFixed(2)} m³
                    </span>
                  </div>
                )}

                <div className="flex justify-between">
                  <span className="text-slate-600">Kubikasi Pemakaian Air:</span>
                  <span className="font-tabular font-bold text-emerald-800 text-sm">
                    {isInitialSetup ? "0.00 m³ (Stand Awal)" : `${usageM3.toFixed(2)} m³`}
                  </span>
                </div>

                {selectedCustomer.kpspamsId === 1 ? (
                  <>
                    <div className="flex justify-between">
                      <span className="text-slate-600">Paket Beban Dasar (s.d 35 m³):</span>
                      <span className="font-tabular font-bold">Rp 10.000</span>
                    </div>
                    {billCalc.excessM3 > 0 ? (
                      <div className="flex justify-between text-amber-900 font-medium">
                        <span>Kelebihan ({billCalc.excessM3.toFixed(2)} m³ × Rp 1.000):</span>
                        <span className="font-tabular font-bold">Rp {billCalc.excessFee.toLocaleString("id-ID")}</span>
                      </div>
                    ) : (
                      <div className="flex justify-between text-emerald-700 text-[11px]">
                        <span>Kelebihan di atas 35 m³:</span>
                        <span>Rp 0 (Termasuk paket dasar)</span>
                      </div>
                    )}
                  </>
                ) : (
                  <>
                    <div className="flex justify-between">
                      <span className="text-slate-600">Biaya Abonemen Pemeliharaan:</span>
                      <span className="font-tabular font-bold">Rp 7.500</span>
                    </div>
                    <div className="flex justify-between text-slate-700">
                      <span>Tarif Air ({usageM3.toFixed(2)} m³ × Rp 2.000):</span>
                      <span className="font-tabular font-bold">Rp {(usageM3 * 2000).toLocaleString("id-ID")}</span>
                    </div>
                  </>
                )}

                {hasArrears && (
                  <div className="p-3.5 rounded-xl bg-amber-50/90 border border-amber-300 space-y-1.5 animate-in fade-in">
                    <div className="flex items-center justify-between">
                      <div className="flex items-center space-x-1.5 text-amber-950 font-bold text-xs">
                        <AlertTriangle className="w-4 h-4 text-amber-600 flex-shrink-0" />
                        <span>Tunggakan Iuran Periode Lalu (Oktober 2026):</span>
                      </div>
                      <Badge variant="danger" size="sm">Menunggak</Badge>
                    </div>
                    <div className="flex justify-between items-center text-xs font-bold text-rose-700 bg-white p-2 rounded-lg border border-amber-200">
                      <span>Tagihan Iuran Belum Dibayar:</span>
                      <span className="font-tabular text-sm">+ Rp {arrearsAmount.toLocaleString("id-ID")}</span>
                    </div>
                    <p className="text-[10px] text-amber-800">
                      Total di bawah otomatis mengakumulasi tagihan berjalan dan tunggakan agar dapat ditagihkan langsung ke warga.
                    </p>
                  </div>
                )}

                <div className="pt-2 border-t border-slate-200 flex justify-between items-baseline">
                  <div>
                    <span className="font-extrabold text-slate-900 text-xs block">TOTAL YANG HARUS DIBAYAR:</span>
                    {hasArrears && (
                      <span className="text-[10px] text-slate-500">
                        (Akumulasi Berjalan {activePeriodShort} + Tunggakan {pastPeriodLabel})
                      </span>
                    )}
                  </div>
                  <span className="font-black text-slate-900 text-xl font-tabular">
                    Rp {((hasArrears ? currentBillAmount + arrearsAmount : currentBillAmount)).toLocaleString("id-ID")}
                  </span>
                </div>
              </div>

              <div className="text-[10px] text-slate-500 italic flex items-center space-x-1">
                <Info className="w-3.5 h-3.5 text-slate-400 flex-shrink-0" />
                <span>{billCalc.electricityNote}</span>
              </div>
            </div>

            {/* Input No HP / WhatsApp Pelanggan untuk Pengiriman Struk */}
            <div>
              <div className="flex items-center justify-between mb-1">
                <label className="text-xs font-bold text-slate-700 uppercase tracking-wider">
                  No. WhatsApp Warga (Untuk Mengirim Struk Digital) <span className="text-rose-500">*</span>
                </label>
                {selectedCustomer.phone && customerPhone === selectedCustomer.phone && (
                  <span className="text-[10px] text-emerald-800 font-bold bg-emerald-100 px-2 py-0.5 rounded-full border border-emerald-300 flex items-center space-x-1 animate-in fade-in duration-150">
                    <Check className="w-3 h-3 text-emerald-600" />
                    <span>Terisi Otomatis dari Data Pelanggan</span>
                  </span>
                )}
              </div>
              <input
                type="text"
                required
                value={customerPhone}
                onChange={(e) => handlePhoneChange(e.target.value)}
                placeholder="08xxxxxxxxxx"
                className="w-full px-3.5 py-2.5 text-xs font-mono font-bold border border-emerald-300 bg-emerald-50/40 rounded-xl focus:ring-2 focus:ring-emerald-600 text-slate-800"
              />
              <p className="text-[11px] text-slate-500 mt-1">
                Nomor ini terisi otomatis dari data pendaftaran pelanggan. Jika warga berganti nomor, ubah di sini dan data akan otomatis diperbarui.
              </p>
            </div>

            <div className="flex items-center justify-between pt-2">
              <Button
                type="button"
                variant="secondary"
                size="sm"
                onClick={() => setCurrentStep(1)}
              >
                &larr; Ganti Warga
              </Button>
              {selectedCustomer.billingStatus === "PAID" ? (
                <Button
                  type="button"
                  variant="gold"
                  size="lg"
                  className="font-bold shadow-lg"
                  onClick={() => setCurrentStep(4)}
                  icon={<CheckCircle2 className="w-4 h-4" />}
                >
                  Warga Sudah Lunas &rarr; Lihat Struk WA
                </Button>
              ) : (
                <Button
                  type="submit"
                  variant="primary"
                  size="lg"
                  className="font-bold shadow-lg"
                  icon={<ArrowRight className="w-4 h-4" />}
                >
                  Lanjut: Terima Pembayaran Tunai &rarr;
                </Button>
              )}
            </div>
          </form>
        </Card>
      )}

      {/* ========================================================================= */}
      {/* LANGKAH 3: TERIMA PEMBAYARAN TUNAI DI TEMPAT                               */}
      {/* ========================================================================= */}
      {currentStep === 3 && (
        <Card className="animate-in fade-in duration-150">
          <CardHeader
            title="Langkah 3: Penerimaan Pembayaran Tunai"
            subtitle={`Tagihkan ke warga: ${selectedCustomer.name} (${selectedCustomer.connectionNo})`}
          />

          <div className="space-y-4">
            {selectedCustomer.billingStatus === "PAID" && (
              <div className="p-4 rounded-2xl bg-emerald-50 border border-emerald-300 text-emerald-900 text-xs flex items-center space-x-3 shadow-sm">
                <CheckCircle2 className="w-5 h-5 text-emerald-600 flex-shrink-0" />
                <div>
                  <div className="font-bold text-sm">Warga Ini Sudah LUNAS untuk Periode Berjalan</div>
                  <p className="text-[11px] text-emerald-700 mt-0.5">
                    Tagihan warga {selectedCustomer.name} ({selectedCustomer.connectionNo}) sudah lunas tercatat di buku kas. Klik tombol di bawah untuk melihat/mengirim struk WhatsApp tanpa mencatat pembayaran ganda.
                  </p>
                </div>
              </div>
            )}

            {/* Pilihan Skema Pelunasan Jika Warga Memiliki Tunggakan */}
            {hasArrears && (
              <div className="p-4 rounded-2xl bg-amber-50/90 border-2 border-amber-300 space-y-2.5 animate-in fade-in">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-black text-amber-950 uppercase tracking-wider flex items-center space-x-1.5">
                    <AlertTriangle className="w-4 h-4 text-amber-600" />
                    <span>Pilihan Pelunasan Tagihan Warga:</span>
                  </span>
                  <Badge variant="warning" size="sm">Tunggakan Terdeteksi</Badge>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setPaymentScope("ALL");
                      setTenderAmount(currentBillAmount + arrearsAmount);
                    }}
                    className={`p-3 rounded-xl border-2 text-left transition flex flex-col justify-between ${
                      paymentScope === "ALL"
                        ? "bg-white border-emerald-600 shadow-sm ring-2 ring-emerald-500/20"
                        : "bg-white/70 border-slate-200 hover:bg-white"
                    }`}
                  >
                    <div className="flex items-center justify-between">
                      <span className="text-[11px] font-extrabold text-slate-900">Bayar Lunas Semua</span>
                      {paymentScope === "ALL" && <CheckCircle2 className="w-4 h-4 text-emerald-600" />}
                    </div>
                    <span className="text-base font-black text-emerald-700 mt-1 font-tabular">
                      Rp {(currentBillAmount + arrearsAmount).toLocaleString("id-ID")}
                    </span>
                    <span className="text-[10px] text-slate-500 mt-0.5">
                      Tunggakan ({pastPeriodLabel}) + Berjalan
                    </span>
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      setPaymentScope("ARREARS_ONLY");
                      setTenderAmount(arrearsAmount);
                    }}
                    className={`p-3 rounded-xl border-2 text-left transition flex flex-col justify-between ${
                      paymentScope === "ARREARS_ONLY"
                        ? "bg-white border-amber-600 shadow-sm ring-2 ring-amber-500/20"
                        : "bg-white/70 border-slate-200 hover:bg-white"
                    }`}
                  >
                    <div className="flex items-center justify-between">
                      <span className="text-[11px] font-extrabold text-slate-900">Hanya Tunggakan ({pastArrearsCount} Bln)</span>
                      {paymentScope === "ARREARS_ONLY" && <CheckCircle2 className="w-4 h-4 text-amber-600" />}
                    </div>
                    <span className="text-base font-black text-amber-700 mt-1 font-tabular">
                      Rp {arrearsAmount.toLocaleString("id-ID")}
                    </span>
                    <span className="text-[10px] text-slate-500 mt-0.5">{pastPeriodLabel} (berjalan nanti)</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      setPaymentScope("CURRENT_ONLY");
                      setTenderAmount(currentBillAmount);
                    }}
                    className={`p-3 rounded-xl border-2 text-left transition flex flex-col justify-between ${
                      paymentScope === "CURRENT_ONLY"
                        ? "bg-white border-sky-600 shadow-sm ring-2 ring-sky-500/20"
                        : "bg-white/70 border-slate-200 hover:bg-white"
                    }`}
                  >
                    <div className="flex items-center justify-between">
                      <span className="text-[11px] font-extrabold text-slate-900">Hanya Berjalan ({activePeriodShort})</span>
                      {paymentScope === "CURRENT_ONLY" && <CheckCircle2 className="w-4 h-4 text-sky-600" />}
                    </div>
                    <span className="text-base font-black text-sky-700 mt-1 font-tabular">
                      Rp {currentBillAmount.toLocaleString("id-ID")}
                    </span>
                    <span className="text-[10px] text-slate-500 mt-0.5">Tunggakan {pastPeriodLabel} tetap tercatat</span>
                  </button>
                </div>
              </div>
            )}

            {/* Total Due Big Card */}
            <div className="p-5 rounded-2xl bg-gradient-to-r from-slate-950 via-slate-900 to-blue-950 text-white text-center space-y-1 border border-slate-800 shadow-md">
              <span className="text-[10px] font-extrabold uppercase tracking-wider text-sky-300">
                {hasArrears && paymentScope === "ALL"
                  ? "Total Tagihan Akumulasi (Tunggakan + Berjalan):"
                  : hasArrears && paymentScope === "ARREARS_ONLY"
                  ? `Pelunasan Khusus Tunggakan (${pastPeriodLabel}):`
                  : `Total Tagihan Periode Berjalan (${activePeriodShort}):`}
              </span>
              <div className="text-3xl sm:text-4xl font-black text-white font-tabular">
                Rp {totalDue.toLocaleString("id-ID")}
              </div>
              <p className="text-xs text-slate-300">
                {hasArrears && paymentScope === "ALL"
                  ? `Berjalan (${activePeriodShort}): ${usageM3.toFixed(2)} m³ (Rp ${currentBillAmount.toLocaleString("id-ID")}) + Tunggakan (${pastPeriodLabel}): Rp ${arrearsAmount.toLocaleString("id-ID")}`
                  : `Pemakaian: ${usageM3.toFixed(2)} m³ • (${billCalc.formulaDescription})`}
              </p>
            </div>

            {/* Input Uang Tunai Diterima */}
            <div>
              <label className="block text-xs font-bold text-slate-700 uppercase tracking-wider mb-1.5">
                Uang Tunai Diterima dari Warga:
              </label>

              <div className="grid grid-cols-4 gap-2 mb-2">
                <button
                  type="button"
                  onClick={() => setTenderAmount(totalDue)}
                  className={`py-2 rounded-xl text-xs font-bold transition border ${
                    tenderAmount === totalDue
                      ? "bg-slate-900 text-white border-slate-900 shadow-sm"
                      : "bg-slate-100 text-slate-700 border-slate-200 hover:bg-slate-200"
                  }`}
                >
                  Uang Pas
                </button>
                <button
                  type="button"
                  onClick={() => setTenderAmount(totalDue <= 20000 ? 20000 : 50000)}
                  className={`py-2 rounded-xl text-xs font-bold transition border ${
                    tenderAmount === (totalDue <= 20000 ? 20000 : 50000)
                      ? "bg-slate-900 text-white border-slate-900 shadow-sm"
                      : "bg-slate-100 text-slate-700 border-slate-200 hover:bg-slate-200"
                  }`}
                >
                  Rp {(totalDue <= 20000 ? 20000 : 50000).toLocaleString("id-ID")}
                </button>
                <button
                  type="button"
                  onClick={() => setTenderAmount(50000)}
                  className={`py-2 rounded-xl text-xs font-bold transition border ${
                    tenderAmount === 50000
                      ? "bg-slate-900 text-white border-slate-900 shadow-sm"
                      : "bg-slate-100 text-slate-700 border-slate-200 hover:bg-slate-200"
                  }`}
                >
                  Rp 50.000
                </button>
                <button
                  type="button"
                  onClick={() => setTenderAmount(100000)}
                  className={`py-2 rounded-xl text-xs font-bold transition border ${
                    tenderAmount === 100000
                      ? "bg-slate-900 text-white border-slate-900 shadow-sm"
                      : "bg-slate-100 text-slate-700 border-slate-200 hover:bg-slate-200"
                  }`}
                >
                  Rp 100.000
                </button>
              </div>

              <input
                type="number"
                value={tenderAmount || ""}
                onChange={(e) => setTenderAmount(Number(e.target.value))}
                placeholder="Masukkan nominal uang tunai..."
                className="w-full px-3.5 py-3 text-lg font-black font-tabular border border-slate-300 rounded-xl focus:ring-2 focus:ring-sky-600"
              />
            </div>

            {/* Tampilan Kembalian */}
            <div className="p-4 rounded-2xl bg-emerald-50 border border-emerald-200 flex items-center justify-between">
              <div>
                <div className="text-[10px] text-emerald-800 font-bold uppercase">Uang Kembalian Warga:</div>
                <div className="text-xl font-black font-tabular text-emerald-900 mt-0.5">
                  Rp {changeDue.toLocaleString("id-ID")}
                </div>
              </div>
              <CheckCircle2 className="w-7 h-7 text-emerald-600" />
            </div>

            <div className="flex items-center justify-between pt-2">
              <Button
                type="button"
                variant="secondary"
                size="sm"
                onClick={() => setCurrentStep(2)}
              >
                &larr; Koreksi Stand Meter
              </Button>
              {selectedCustomer.billingStatus === "PAID" ? (
                <Button
                  type="button"
                  variant="gold"
                  size="lg"
                  className="font-bold shadow-lg"
                  onClick={() => setCurrentStep(4)}
                  icon={<CheckCircle2 className="w-4 h-4" />}
                >
                  Sudah Lunas &rarr; Kirim Ulang Struk WA
                </Button>
              ) : (
                <Button
                  type="button"
                  variant="gold"
                  size="lg"
                  className="font-bold shadow-lg"
                  disabled={isSubmittingPayment}
                  onClick={handleConfirmPayment}
                  icon={isSubmittingPayment ? <RefreshCw className="w-4 h-4 animate-spin" /> : <Check className="w-4 h-4" />}
                >
                  {isSubmittingPayment ? "Menyimpan Pembayaran..." : "Konfirmasi Lunas & Kirim Struk WA"}
                </Button>
              )}
            </div>
          </div>
        </Card>
      )}

      {/* ========================================================================= */}
      {/* LANGKAH 4: KIRIM STRUK OTOMATIS KE WHATSAPP (TANPA FITUR CETAK FISIK)       */}
      {/* ========================================================================= */}
      {currentStep === 4 && (
        <div className="space-y-5 animate-in zoom-in-95 duration-150">
          {/* Success Banner */}
          <div className="p-4 rounded-3xl bg-emerald-600 text-white flex items-center justify-between shadow-lg">
            <div className="flex items-center space-x-3">
              <div className="w-10 h-10 rounded-2xl bg-white/20 flex items-center justify-center">
                <CheckCircle2 className="w-6 h-6 text-white" />
              </div>
              <div>
                <div className="font-extrabold text-sm">Pembayaran Lunas & Tercatat di Buku Kas!</div>
                <div className="text-xs text-emerald-100">
                  Kwitansi {generatedReceiptNo} telah diterbitkan untuk {selectedCustomer.name}.
                </div>
              </div>
            </div>
            <Badge variant="brand" size="sm">LUNAS</Badge>
          </div>

          {/* Struk Kwitansi Digital (Pratinjau Layar) */}
          <Card className="max-w-md mx-auto p-5 sm:p-6 border border-slate-300 shadow-xl font-mono text-xs">
            <div className="text-center pb-3 border-b-2 border-dashed border-slate-300 space-y-1">
              <div className="w-12 h-12 mx-auto rounded-xl overflow-hidden border border-sky-500/50 shadow-sm bg-slate-950 flex items-center justify-center mb-1">
                <Image
                  src="/logo.jpg"
                  alt="Logo SI-KPSPAMS Kuajang"
                  width={48}
                  height={48}
                  className="w-full h-full object-cover"
                />
              </div>
              <div className="font-extrabold text-sm text-slate-900">SI-KPSPAMS KUAJANG</div>
              <div className="text-[10px] text-slate-500">Unit: {selectedCustomer.kpspamsName}</div>
              <div className="text-[10px] text-slate-400">Desa Kuajang, Kec. Binuang, Kab. Polewali Mandar</div>
              <div className="mt-2 inline-block px-2.5 py-1 rounded bg-slate-100 text-slate-800 font-bold text-[11px] border border-slate-200">
                {generatedReceiptNo}
              </div>
            </div>

            <div className="py-4 space-y-1.5 text-[11px]">
              <div className="flex justify-between">
                <span className="text-slate-500">No. Sambungan:</span>
                <span className="font-bold text-slate-900">{selectedCustomer.connectionNo}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-500">Pelanggan:</span>
                <span className="font-bold text-slate-900">{selectedCustomer.name}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-500">Wilayah / Dusun:</span>
                <span>{selectedCustomer.dusun}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-500">Stand Meter:</span>
                <span className="font-bold">{previousReading.toFixed(2)} &rarr; {currentNum.toFixed(2)} m³</span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-500">Pemakaian:</span>
                <span className="font-bold text-emerald-700">{usageM3.toFixed(2)} m³</span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-500">Rincian Tarif:</span>
                <span className="font-bold text-slate-800 text-right">{billCalc.formulaDescription}</span>
              </div>
              {hasArrears && paymentScope === "ALL" && (
                <div className="p-2 rounded-lg bg-amber-50 border border-amber-200 text-[10px] space-y-0.5">
                  <div className="flex justify-between text-slate-700">
                    <span>Tagihan Berjalan (Nov 2026):</span>
                    <span>Rp {currentBillAmount.toLocaleString("id-ID")}</span>
                  </div>
                  <div className="flex justify-between text-rose-700 font-bold">
                    <span>Pelunasan Tunggakan (Okt 2026):</span>
                    <span>Rp {arrearsAmount.toLocaleString("id-ID")}</span>
                  </div>
                </div>
              )}
              {hasArrears && paymentScope === "ARREARS_ONLY" && (
                <div className="p-2 rounded-lg bg-amber-50 border border-amber-200 text-[10px] space-y-0.5">
                  <div className="flex justify-between text-rose-700 font-bold">
                    <span>Pelunasan Tunggakan (Okt 2026):</span>
                    <span>Rp {arrearsAmount.toLocaleString("id-ID")}</span>
                  </div>
                  <div className="text-[9px] text-slate-500 italic">
                    Tagihan berjalan periode November akan ditagihkan berikutnya.
                  </div>
                </div>
              )}
              <div className="flex justify-between pt-2 border-t border-dashed border-slate-200 font-black text-xs text-slate-900">
                <span>TOTAL LUNAS:</span>
                <span>Rp {totalDue.toLocaleString("id-ID")}</span>
              </div>
              <div className="flex justify-between text-slate-600">
                <span>Uang Diterima:</span>
                <span>Rp {tenderAmount.toLocaleString("id-ID")}</span>
              </div>
              <div className="flex justify-between text-slate-600">
                <span>Kembalian:</span>
                <span>Rp {changeDue.toLocaleString("id-ID")}</span>
              </div>
            </div>

            <div className="p-2.5 rounded-xl bg-emerald-50 border border-emerald-200 text-center text-[10px] text-emerald-800 font-bold">
              ✓ LUNAS - DITERIMA PETUGAS DI TEMPAT SECARA TUNAI
            </div>

            <div className="pt-3 text-center text-[9px] text-slate-400">
              Waktu: {transactionTime} • Petugas: {user?.name || "Petugas Lapangan"}
            </div>
          </Card>

          {/* Tombol Utama: Kirim WhatsApp Otomatis Langsung */}
          <div className="space-y-3">
            <a
              href={whatsappUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="w-full py-4 px-4 rounded-2xl bg-emerald-600 hover:bg-emerald-700 text-white font-black text-sm shadow-xl shadow-emerald-900/30 transition flex items-center justify-center space-x-2.5 active:scale-95"
            >
              <Share2 className="w-5 h-5" />
              <span>Kirim Struk ke WhatsApp Pelanggan Sekarang</span>
            </a>

            <div className="text-center text-[11px] text-slate-500">
              Kwitansi digital akan otomatis terkirim ke No. WA: <strong>{customerPhone}</strong>
            </div>

            {/* Tombol Lanjut ke Rumah Warga Berikutnya */}
            <div className="pt-2 text-center">
              <Button
                variant="primary"
                size="lg"
                className="w-full font-bold shadow-xl py-3.5"
                onClick={handleNextHouse}
                icon={<RotateCcw className="w-4 h-4" />}
              >
                ⚡ Selesai! Kunjungi Rumah Warga Berikutnya &rarr;
              </Button>
            </div>
          </div>
        </div>
      )}

      {/* Modal Broadcast WhatsApp Massal Tagihan */}
      <WaBroadcastModal
        isOpen={broadcastModalOpen}
        onClose={() => setBroadcastModalOpen(false)}
        customers={broadcastList}
        defaultKpspamsName={selectedCustomer?.kpspamsName || "KPSPAMS Lemo Baru"}
        defaultPeriodName={activePeriods[Number(selectedCustomer?.kpspamsId) || 1]?.name || "Periode November 2026"}
        defaultDueDate="Tanggal 20 Bulan Berjalan"
      />
    </div>
  );
}
