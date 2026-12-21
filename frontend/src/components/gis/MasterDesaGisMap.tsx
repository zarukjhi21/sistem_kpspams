"use client";

import React, { useEffect, useRef, useState, useMemo } from "react";
import Link from "next/link";
import {
  MapPin,
  Layers,
  Satellite,
  Compass,
  Droplets,
  Search,
  X,
  Sparkles,
  ExternalLink,
  CheckCircle2,
  AlertCircle,
  Activity,
  Maximize2,
  Minimize2,
  Filter,
  Phone,
  MessageCircle,
  Wrench,
  AlertTriangle,
  Info,
  Sliders,
  ChevronRight,
  Gauge,
  Check,
  RotateCcw,
  Zap,
} from "lucide-react";
import L from "leaflet";
import { Badge } from "@/components/ui/Badge";
import { MasterGisCustomer } from "@/types/gis";
import { apiClient } from "@/lib/api-client";

interface MasterDesaGisMapProps {
  customers: MasterGisCustomer[];
  reservoirs?: any[]; // Kept optional for backward compatibility
  selectedCustomerId?: number | null;
  onSelectCustomer?: (customer: MasterGisCustomer) => void;
  onSelectReservoir?: (reservoir: any) => void;
  onCustomerUpdated?: () => void;
}

export function MasterDesaGisMap({
  customers,
  selectedCustomerId,
  onSelectCustomer,
  onCustomerUpdated,
}: MasterDesaGisMapProps) {
  const mapContainerRef = useRef<HTMLDivElement>(null);
  const mapInstanceRef = useRef<L.Map | null>(null);
  const markersLayerRef = useRef<L.LayerGroup | null>(null);
  const tileLayerRef = useRef<L.TileLayer | null>(null);

  // States
  const [mapType, setMapType] = useState<"google-hybrid" | "google-streets" | "esri-topo">(
    "google-hybrid"
  );
  const [filterLayer, setFilterLayer] = useState<
    "ALL" | "PAID" | "UNPAID" | "OCTOBER_ARREARS" | "NOVEMBER_CURRENT" | "STUCK" | "COMPLAINT"
  >("ALL");
  const [filterDusun, setFilterDusun] = useState<string>("ALL");
  const [searchQuery, setSearchQuery] = useState("");
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [activeCustomer, setActiveCustomer] = useState<MasterGisCustomer | null>(null);
  const [showMeterAnalysis, setShowMeterAnalysis] = useState(false);

  // State Pemutihan Tagihan (Waiver)
  const [waiveModalOpen, setWaiveModalOpen] = useState(false);
  const [waiveReason, setWaiveReason] = useState("KEMARAU_AIR_MATI");
  const [waiveNotes, setWaiveNotes] = useState("");
  const [isWaiving, setIsWaiving] = useState(false);

  // Dusun list from customers
  const dusunList = useMemo(() => {
    const set = new Set<string>();
    customers.forEach((c) => {
      if (c.dusun) set.add(c.dusun);
    });
    return Array.from(set);
  }, [customers]);

  // Evaluasi Spasial Kondisi Meteran & Tagihan Real-time
  const spatialMetrics = useMemo(() => {
    const totalCustomers = customers.length;
    const meterDamagedCount = customers.filter(
      (c) => c.meterCondition === "STUCK" || c.meterCondition === "DAMAGED" || c.isMeterDamaged
    ).length;
    const meterGoodCount = Math.max(0, totalCustomers - meterDamagedCount);

    const paidCount = customers.filter(
      (c) => c.billingStatus === "PAID"
    ).length;
    const unpaidCount = customers.filter(
      (c) => c.billingStatus === "UNPAID"
    ).length;

    // Diferensiasi Tunggakan Riil Oktober (75 SR) vs Tagihan Berjalan November (218 SR)
    const octoberArrearsCount = customers.filter(
      (c) => Boolean(c.hasOctoberArrears)
    ).length;
    const novemberCurrentCount = customers.filter(
      (c) => c.billingStatus === "UNPAID" && !c.hasOctoberArrears
    ).length;

    const complaintCount = customers.filter((c) => !!c.activeComplaint).length;

    // Keluhan per dusun
    const complaintsByDusun: Record<string, number> = {};
    customers.forEach((c) => {
      if (c.activeComplaint) {
        complaintsByDusun[c.dusun] = (complaintsByDusun[c.dusun] || 0) + 1;
      }
    });

    return {
      totalCustomers,
      meterDamagedCount,
      meterGoodCount,
      paidCount,
      unpaidCount,
      octoberArrearsCount,
      novemberCurrentCount,
      complaintCount,
      complaintsByDusun,
    };
  }, [customers]);

  // Filter Data yang ditampilkan di Peta
  const filteredCustomers = useMemo(() => {
    let custs = customers.filter((c) => {
      if (filterDusun !== "ALL" && c.dusun !== filterDusun) return false;

      const isDamaged =
        c.meterCondition === "STUCK" || c.meterCondition === "DAMAGED" || c.isMeterDamaged;

      if (filterLayer === "STUCK") {
        return isDamaged;
      }
      if (filterLayer === "PAID") {
        return c.billingStatus === "PAID";
      }
      if (filterLayer === "OCTOBER_ARREARS") {
        return Boolean(c.hasOctoberArrears);
      }
      if (filterLayer === "NOVEMBER_CURRENT") {
        return c.billingStatus === "UNPAID" && !c.hasOctoberArrears;
      }
      if (filterLayer === "UNPAID") {
        return c.billingStatus === "UNPAID";
      }
      if (filterLayer === "COMPLAINT") {
        return !!c.activeComplaint;
      }
      return true;
    });

    if (searchQuery.trim()) {
      const q = searchQuery.toLowerCase().trim();
      custs = custs.filter(
        (c) =>
          c.name.toLowerCase().includes(q) ||
          c.connectionNo.toLowerCase().includes(q) ||
          c.dusun.toLowerCase().includes(q) ||
          (c.meterSerial && c.meterSerial.toLowerCase().includes(q)) ||
          (c.phone && c.phone.includes(q)) ||
          (c.activeComplaint?.ticketNumber &&
            c.activeComplaint.ticketNumber.toLowerCase().includes(q))
      );
    }

    return custs;
  }, [customers, filterLayer, filterDusun, searchQuery]);

  // Inisialisasi Peta Leaflet
  useEffect(() => {
    if (!mapContainerRef.current) return;
    if (mapInstanceRef.current) return;

    // Titik Pusat Pemukiman Warga Dusun Lemo Baru Desa Kuajang
    const initialCenterLat = -3.4328;
    const initialCenterLng = 119.3755;

    const map = L.map(mapContainerRef.current, {
      center: [initialCenterLat, initialCenterLng],
      zoom: 17,
      zoomControl: false,
      scrollWheelZoom: true,
    });

    // Zoom control kanan atas
    L.control.zoom({ position: "topright" }).addTo(map);

    // Google Hybrid Tile (Satelit Tajam + Nama Jalan & Rumah Warga)
    const tileLayer = L.tileLayer("https://mt{s}.google.com/vt/lyrs=y&x={x}&y={y}&z={z}", {
      maxZoom: 20,
      subdomains: ["0", "1", "2", "3"],
      attribution: "&copy; Google Maps Satelit • Desa Kuajang",
      updateWhenIdle: false,
      keepBuffer: 6,
    }).addTo(map);

    tileLayerRef.current = tileLayer;

    // Markers Layer
    const markersLayer = L.layerGroup().addTo(map);
    markersLayerRef.current = markersLayer;

    mapInstanceRef.current = map;

    // Invalidate size fix
    setTimeout(() => {
      map.invalidateSize();
    }, 250);

    return () => {
      map.remove();
      mapInstanceRef.current = null;
    };
  }, []);

  // Render Marker Pins di Peta dengan Indikator Kondisi Meteran & Tagihan
  useEffect(() => {
    if (!mapInstanceRef.current || !markersLayerRef.current) return;
    const mLayer = markersLayerRef.current;
    mLayer.clearLayers();

    filteredCustomers.forEach((cust) => {
      const isSelected = activeCustomer?.id === cust.id;
      const isMeterDamaged =
        cust.meterCondition === "STUCK" || cust.meterCondition === "DAMAGED" || cust.isMeterDamaged;

      // Logika Penentuan Tipe dan Warna Pin
      let pinColor = "#10b981"; // 🟢 Default: Hijau (Lunas & Normal)
      let pinType: "METER_DAMAGED" | "COMPLAINT" | "OCTOBER_ARREARS" | "NOVEMBER_CURRENT" | "PAID" = "PAID";
      let pinSymbol = "✓";
      let pulseRing = "";

      if (isMeterDamaged) {
        // 🟠 Pin Oranye/Amber: Meteran Rusak / Jarum Macet (Air Mengalir)
        pinColor = "#ea580c";
        pinType = "METER_DAMAGED";
        pinSymbol = "⚙️";
        pulseRing = `
          <div style="
            position: absolute;
            inset: -4px;
            border-radius: 50%;
            background: rgba(234, 88, 12, 0.45);
            animation: ping 1.5s cubic-bezier(0, 0, 0.2, 1) infinite;
          "></div>
        `;
      } else if (cust.activeComplaint) {
        // 🟡 Pin Kuning: Pengaduan Gangguan
        pinColor = "#f59e0b";
        pinType = "COMPLAINT";
        pinSymbol = cust.activeComplaint.category === "PIPA_BOCOR" ? "🔧" : "⚠️";
        pulseRing = `
          <div style="
            position: absolute;
            inset: -4px;
            border-radius: 50%;
            background: rgba(245, 158, 11, 0.45);
            animation: ping 1.8s cubic-bezier(0, 0, 0.2, 1) infinite;
          "></div>
        `;
      } else if (cust.hasOctoberArrears) {
        // 🔴 Pin Merah Pekat Berdenyut: Tunggakan Riil Periode Sebelumnya
        pinColor = "#dc2626";
        pinType = "OCTOBER_ARREARS";
        pinSymbol = `!${cust.unpaidMonths || 2}`;
        pulseRing = `
          <div style="
            position: absolute;
            inset: -4px;
            border-radius: 50%;
            background: rgba(220, 38, 38, 0.45);
            animation: ping 1.4s cubic-bezier(0, 0, 0.2, 1) infinite;
          "></div>
        `;
      } else if (cust.billingStatus === "UNPAID") {
        // 🔵 Pin Biru Langit: Tagihan Normal Berjalan (Periode Lalu Sudah Lunas)
        pinColor = "#0284c7";
        pinType = "NOVEMBER_CURRENT";
        pinSymbol = "Bln";
      }

      const customerIcon = L.divIcon({
        className: `gis-pin-${pinType.toLowerCase()}`,
        html: `
          <div style="position: relative; width: 24px; height: 24px; display: flex; align-items: center; justify-content: center;">
            ${pulseRing}
            ${
              isSelected
                ? `<div style="position: absolute; inset: -4px; border-radius: 50%; border: 2.5px solid #fef08a; animation: ping 1.2s infinite;"></div>`
                : ""
            }
            <div style="
              width: 24px;
              height: 24px;
              background: ${pinColor};
              border: 2px solid ${isSelected ? "#fef08a" : "#ffffff"};
              border-radius: 50% 50% 50% 0;
              transform: rotate(-45deg);
              box-shadow: 0 3px 8px rgba(0,0,0,0.4);
              display: flex;
              align-items: center;
              justify-content: center;
              cursor: pointer;
            ">
              <div style="
                transform: rotate(45deg);
                color: #ffffff;
                font-size: ${pinType === "METER_DAMAGED" ? "10px" : pinType === "COMPLAINT" ? "9px" : pinType === "NOVEMBER_CURRENT" ? "8px" : "9px"};
                font-weight: 900;
                display: flex;
                align-items: center;
                justify-content: center;
                line-height: 1;
              ">
                ${pinSymbol}
              </div>
            </div>
          </div>
        `,
        iconSize: [24, 24],
        iconAnchor: [12, 24],
      });

      const zIndex =
        pinType === "METER_DAMAGED"
          ? 400
          : pinType === "COMPLAINT"
          ? 350
          : pinType === "OCTOBER_ARREARS"
          ? 300
          : pinType === "NOVEMBER_CURRENT"
          ? 200
          : 100;

      const marker = L.marker([cust.latitude, cust.longitude], {
        icon: customerIcon,
        zIndexOffset: zIndex,
      });

      const statusBadgeText = isMeterDamaged
        ? "⚠️ Jarum Meteran Macet (Air Mengalir)"
        : pinType === "COMPLAINT"
        ? `🟡 Gangguan: ${cust.activeComplaint?.category.replace(/_/g, " ")}`
        : pinType === "OCTOBER_ARREARS"
        ? `🔴 Menunggak ${cust.unpaidMonths || 2} Bln (${cust.arrearsPeriodLabels || "Lalu"} • Total: Rp ${(cust.totalArrears || 20000).toLocaleString("id-ID")})`
        : pinType === "NOVEMBER_CURRENT"
        ? `🔵 Berjalan ${cust.activePeriodName?.replace(/^Periode\s+/i, "") || ""} (Rp 10.000)`
        : "🟢 Lunas & Meter Normal";

      marker.bindTooltip(
        `
        <div style="font-family: inherit; font-size: 11px; padding: 2px;">
          <strong style="color: #f8fafc; font-size: 12px;">${cust.name}</strong><br/>
          <span style="font-family: monospace; color: #94a3b8;">${cust.connectionNo} • ${cust.dusun}</span><br/>
          <span style="font-weight: 700; color: ${
            isMeterDamaged
              ? "#fb923c"
              : pinType === "COMPLAINT"
              ? "#fcd34d"
              : pinType === "OCTOBER_ARREARS"
              ? "#f87171"
              : pinType === "NOVEMBER_CURRENT"
              ? "#38bdf8"
              : "#6ee7b7"
          };">
            ${statusBadgeText}
          </span>
        </div>
      `,
        { direction: "top", className: "gis-custom-tooltip" }
      );

      marker.on("click", () => {
        setActiveCustomer(cust);
        onSelectCustomer?.(cust);
        mapInstanceRef.current?.setView([cust.latitude, cust.longitude], 18, { animate: true });
      });

      mLayer.addLayer(marker);
    });
  }, [filteredCustomers, activeCustomer, onSelectCustomer]);

  // Center ke pelanggan yang dipilih dari luar
  useEffect(() => {
    if (selectedCustomerId && customers.length > 0) {
      const match = customers.find((c) => c.id === selectedCustomerId);
      if (match && mapInstanceRef.current) {
        setActiveCustomer(match);
        mapInstanceRef.current.setView([match.latitude, match.longitude], 18, { animate: true });
      }
    }
  }, [selectedCustomerId, customers]);

  // Switch Base Map Tiles
  const switchMapType = (type: "google-hybrid" | "google-streets" | "esri-topo") => {
    setMapType(type);
    if (!mapInstanceRef.current || !tileLayerRef.current) return;
    tileLayerRef.current.remove();

    let url = "https://mt{s}.google.com/vt/lyrs=y&x={x}&y={y}&z={z}";
    let attr = "&copy; Google Maps Satelit";
    let maxZoom = 20;

    if (type === "google-streets") {
      url = "https://mt{s}.google.com/vt/lyrs=m&x={x}&y={y}&z={z}";
      attr = "&copy; Google Maps Streets";
    } else if (type === "esri-topo") {
      url =
        "https://server.arcgisonline.com/ArcGIS/rest/services/World_Topo_Map/MapServer/tile/{z}/{y}/{x}";
      attr = "&copy; Esri &mdash; Topo Map & Relief Bukit";
      maxZoom = 18;
    }

    const newLayer = L.tileLayer(url, {
      maxZoom,
      subdomains: ["0", "1", "2", "3"],
      attribution: attr,
    }).addTo(mapInstanceRef.current);

    tileLayerRef.current = newLayer;
  };

  // Fullscreen Handler
  const toggleFullscreen = () => {
    setIsFullscreen(!isFullscreen);
    setTimeout(() => {
      mapInstanceRef.current?.invalidateSize();
    }, 200);
  };

  // Kirim WhatsApp Pengingat Tagihan
  const handleSendCustomerWa = (cust: MasterGisCustomer) => {
    if (!cust.phone) {
      alert(`Nomor WhatsApp untuk ${cust.name} belum terdaftar.`);
      return;
    }
    const cleanPhone = cust.phone.replace(/^0/, "62").replace(/\D/g, "");
    const msg = encodeURIComponent(
      `Yth. Bpk/Ibu ${cust.name}, tagihan air bersih ${cust.kpspamsName || "KPSPAMS Lemo Baru"} ` +
        `sebesar Rp 10.000,- telah terbit. Silakan lakukan pembayaran ke petugas lapangan kami atau via kas KPSPAMS.`
    );
    window.open(`https://wa.me/${cleanPhone}?text=${msg}`, "_blank");
  };

  // Hubungi Petugas Mengenai Pengaduan Gangguan
  const handleContactCustomerIssue = (cust: MasterGisCustomer) => {
    if (!cust.phone) {
      alert(`Nomor kontak untuk ${cust.name} belum terdaftar.`);
      return;
    }
    const cleanPhone = cust.phone.replace(/^0/, "62").replace(/\D/g, "");
    const msg = encodeURIComponent(
      `Yth. Bpk/Ibu ${cust.name}, menindaklanjuti status sambungan air Anda (${cust.connectionNo}), tim teknisi KPSPAMS siap melakukan pengecekan ke lokasi rumah Anda.`
    );
    window.open(`https://wa.me/${cleanPhone}?text=${msg}`, "_blank");
  };

  // Eksekusi Pemutihan Tagihan Resmi (Bansos / Kompensasi Kemarau)
  const handleConfirmWaiver = async () => {
    if (!activeCustomer) return;
    setIsWaiving(true);
    try {
      const res = await apiClient("/billing/waive-invoice", {
        method: "POST",
        body: JSON.stringify({
          customer_id: activeCustomer.id,
          connection_no: activeCustomer.connectionNo,
          invoice_id: activeCustomer.octoberInvoiceId || undefined,
          reason_category: waiveReason,
          notes: waiveNotes,
        }),
      });

      if (res?.status === "success") {
        alert(`Sukses: Tagihan tunggakan untuk ${activeCustomer.name} berhasil diputihkan (Rp 0).`);
        setWaiveModalOpen(false);
        setWaiveNotes("");
        // Update state lokal active customer langsung di drawer
        setActiveCustomer((prev) =>
          prev
            ? {
                ...prev,
                hasOctoberArrears: false,
                unpaidMonths: Math.max(0, (prev.unpaidMonths || 1) - 1),
                totalArrears: Math.max(0, (prev.totalArrears || 10000) - 10000),
              }
            : null
        );
        onCustomerUpdated?.();
      } else {
        alert(res?.message || "Gagal memproses pemutihan tagihan.");
      }
    } catch (err: any) {
      alert("Terjadi kesalahan saat memproses pemutihan: " + (err?.message || err));
    } finally {
      setIsWaiving(false);
    }
  };

  return (
    <div
      className={
        isFullscreen
          ? "fixed inset-0 z-[9999] w-screen h-screen bg-slate-950 p-2 sm:p-4 flex flex-col overflow-hidden"
          : "space-y-4"
      }
    >
      {/* Top Controls Toolbar */}
      <div className="bg-white border border-slate-200 p-3 sm:p-4 rounded-3xl shadow-xs space-y-3">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          {/* Legend & Filter Cepat Berdasarkan Kondisi Riil */}
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-[11px] font-extrabold uppercase tracking-wider text-slate-500 mr-1 flex items-center space-x-1">
              <Compass className="w-3.5 h-3.5 text-sky-600" />
              <span>Status SR:</span>
            </span>

            {/* Tombol Tampilkan Semua */}
            <button
              type="button"
              onClick={() => setFilterLayer("ALL")}
              className={`px-3 py-1.5 rounded-xl text-xs font-bold transition border ${
                filterLayer === "ALL"
                  ? "bg-slate-900 border-slate-900 text-white shadow-xs"
                  : "bg-slate-50 border-slate-200 text-slate-700 hover:bg-slate-100"
              }`}
            >
              Semua ({customers.length})
            </button>

            {/* 🔴 Pin Merah Pekat: Tunggakan Riil Oktober */}
            <button
              type="button"
              onClick={() => setFilterLayer(filterLayer === "OCTOBER_ARREARS" ? "ALL" : "OCTOBER_ARREARS")}
              className={`flex items-center space-x-1.5 px-3 py-1.5 rounded-xl text-xs font-bold transition border ${
                filterLayer === "OCTOBER_ARREARS"
                  ? "bg-rose-700 border-rose-700 text-white shadow-xs"
                  : "bg-rose-50 border-rose-200/80 text-rose-800 hover:bg-rose-100/70"
              }`}
              title="Filter 75 warga yang menunggak tagihan bulan Oktober 2026"
            >
              <span className="w-2.5 h-2.5 rounded-full bg-rose-600 animate-pulse"></span>
              <span>Menunggak ({spatialMetrics.octoberArrearsCount})</span>
            </button>

            {/* 🔵 Pin Biru: Tagihan Berjalan */}
            <button
              type="button"
              onClick={() => setFilterLayer(filterLayer === "NOVEMBER_CURRENT" ? "ALL" : "NOVEMBER_CURRENT")}
              className={`flex items-center space-x-1.5 px-3 py-1.5 rounded-xl text-xs font-bold transition border ${
                filterLayer === "NOVEMBER_CURRENT"
                  ? "bg-sky-600 border-sky-600 text-white shadow-xs"
                  : "bg-sky-50 border-sky-200/80 text-sky-800 hover:bg-sky-100/70"
              }`}
              title="Filter warga yang periode lalunya sudah lunas, hanya tagihan periode berjalan"
            >
              <span className="w-2.5 h-2.5 rounded-full bg-sky-500"></span>
              <span>Berjalan ({spatialMetrics.novemberCurrentCount})</span>
            </button>

            {/* 🟢 Pin Hijau: Lunas */}
            <button
              type="button"
              onClick={() => setFilterLayer(filterLayer === "PAID" ? "ALL" : "PAID")}
              className={`flex items-center space-x-1.5 px-3 py-1.5 rounded-xl text-xs font-bold transition border ${
                filterLayer === "PAID"
                  ? "bg-emerald-600 border-emerald-600 text-white shadow-xs"
                  : "bg-emerald-50 border-emerald-200/80 text-emerald-800 hover:bg-emerald-100/70"
              }`}
            >
              <span className="w-2.5 h-2.5 rounded-full bg-emerald-500"></span>
              <span>Lunas ({spatialMetrics.paidCount})</span>
            </button>

            {/* 🟠 Pin Oranye: Meteran Rusak / Jarum Macet */}
            <button
              type="button"
              onClick={() => setFilterLayer(filterLayer === "STUCK" ? "ALL" : "STUCK")}
              className={`flex items-center space-x-1.5 px-3 py-1.5 rounded-xl text-xs font-bold transition border ${
                filterLayer === "STUCK"
                  ? "bg-amber-600 border-amber-600 text-white shadow-xs"
                  : "bg-amber-50 border-amber-200/80 text-amber-800 hover:bg-amber-100/70"
              }`}
              title="Filter rumah warga yang jarum meterannya macet tetapi air tetap mengalir"
            >
              <span className="w-2.5 h-2.5 rounded-full bg-amber-500 animate-pulse"></span>
              <span>Meteran Macet ({spatialMetrics.meterDamagedCount})</span>
            </button>

            {/* 🟡 Pin Kuning: Pengaduan Gangguan Air */}
            {spatialMetrics.complaintCount > 0 && (
              <button
                type="button"
                onClick={() => setFilterLayer(filterLayer === "COMPLAINT" ? "ALL" : "COMPLAINT")}
                className={`flex items-center space-x-1.5 px-3 py-1.5 rounded-xl text-xs font-bold transition border ${
                  filterLayer === "COMPLAINT"
                    ? "bg-yellow-600 border-yellow-600 text-white shadow-xs"
                    : "bg-yellow-50 border-yellow-200/80 text-yellow-800 hover:bg-yellow-100/70"
                }`}
              >
                <span className="w-2.5 h-2.5 rounded-full bg-yellow-500 animate-pulse"></span>
                <span>Gangguan Air ({spatialMetrics.complaintCount})</span>
              </button>
            )}
          </div>

          {/* Action Buttons: Pantau Kondisi Fisik Meteran, Base Map, Fullscreen */}
          <div className="flex flex-wrap items-center gap-2">
            {/* Tombol Panel Pemantauan Fisik Meteran */}
            <button
              type="button"
              onClick={() => setShowMeterAnalysis(!showMeterAnalysis)}
              className={`flex items-center space-x-1.5 px-3 py-1.5 rounded-xl text-xs font-bold transition border ${
                showMeterAnalysis
                  ? "bg-sky-600 text-white border-sky-600 shadow-xs"
                  : "bg-white text-slate-700 hover:bg-slate-50 border-slate-200 shadow-2xs"
              }`}
              title="Buka panel pemantauan kondisi meteran air warga (normal vs macet)"
            >
              <Gauge className="w-3.5 h-3.5 text-sky-600" />
              <span>Pantau Kondisi Meteran</span>
              {spatialMetrics.meterDamagedCount > 0 && (
                <span className="px-1.5 py-0.5 rounded-full bg-amber-500 text-white text-[10px] font-black">
                  {spatialMetrics.meterDamagedCount}
                </span>
              )}
            </button>

            {/* Base Map Switcher */}
            <div className="inline-flex rounded-xl bg-slate-100 p-0.5 border border-slate-200 text-xs">
              <button
                type="button"
                onClick={() => switchMapType("google-hybrid")}
                className={`px-2.5 py-1 rounded-lg font-bold transition ${
                  mapType === "google-hybrid"
                    ? "bg-white text-slate-900 shadow-xs border border-slate-200/60"
                    : "text-slate-600 hover:text-slate-900"
                }`}
                title="Peta Satelit Tajam Google dengan Label Jalan"
              >
                Satelit
              </button>
              <button
                type="button"
                onClick={() => switchMapType("esri-topo")}
                className={`px-2.5 py-1 rounded-lg font-bold transition ${
                  mapType === "esri-topo"
                    ? "bg-white text-slate-900 shadow-xs border border-slate-200/60"
                    : "text-slate-600 hover:text-slate-900"
                }`}
                title="Peta Kontur & Ketinggian Bukit Esri Topo"
              >
                Kontur Topo
              </button>
            </div>

            {/* Fullscreen Button */}
            <button
              type="button"
              onClick={toggleFullscreen}
              className="p-2 rounded-xl bg-white hover:bg-slate-50 text-slate-700 border border-slate-200 shadow-2xs transition"
              title={isFullscreen ? "Keluar dari Layar Penuh (Esc)" : "Mode Presentasi Layar Penuh"}
            >
              {isFullscreen ? <Minimize2 className="w-4 h-4" /> : <Maximize2 className="w-4 h-4" />}
            </button>
          </div>
        </div>

        {/* Filter Bar: Dusun Selector & Search Box */}
        <div className="flex flex-col sm:flex-row items-center justify-between gap-3 pt-2 border-t border-slate-100">
          <div className="relative w-full sm:w-80">
            <Search className="absolute left-3.5 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Cari nama warga, nomor SR, atau nomor meter..."
              className="w-full pl-10 pr-8 py-2 text-xs bg-slate-50 border border-slate-200 rounded-xl text-slate-900 placeholder-slate-400 focus:outline-none focus:ring-2 focus:ring-sky-500/20 focus:border-sky-500 transition font-medium"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => setSearchQuery("")}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>

          <div className="flex items-center space-x-2 w-full sm:w-auto justify-end text-xs">
            <span className="text-slate-500 font-bold flex items-center space-x-1">
              <Filter className="w-3 h-3 text-slate-400" />
              <span>Wilayah Dusun:</span>
            </span>
            <select
              value={filterDusun}
              onChange={(e) => setFilterDusun(e.target.value)}
              className="px-3 py-1.5 bg-slate-50 border border-slate-200 rounded-xl text-xs font-semibold text-slate-800 focus:outline-none focus:ring-2 focus:ring-sky-500/20 focus:border-sky-500"
            >
              <option value="ALL">Semua Dusun ({customers.length} SR)</option>
              {dusunList.map((d) => (
                <option key={d} value={d}>
                  {d}
                </option>
              ))}
            </select>
          </div>
        </div>
      </div>

      {/* Panel Pemantauan Fisik Meteran Air Desa Kuajang */}
      {showMeterAnalysis && (
        <div className="p-5 rounded-3xl bg-slate-50 text-slate-900 border border-slate-200 shadow-xs space-y-4 animate-in fade-in slide-in-from-top-4 duration-300">
          <div className="flex items-start justify-between">
            <div className="space-y-1">
              <div className="inline-flex items-center space-x-2 px-3 py-0.5 rounded-full bg-sky-50 text-sky-800 text-[11px] font-bold border border-sky-200">
                <Sparkles className="w-3 h-3 text-sky-600" />
                <span>Panel Pemantauan Fisik Meteran Air Desa Kuajang</span>
              </div>
              <h3 className="text-lg font-black text-slate-900 flex items-center space-x-2">
                <Gauge className="w-5 h-5 text-amber-600" />
                <span>Monitoring Kelancaran Jarum Meter &amp; Deteksi Kerusakan Fisik</span>
              </h3>
            </div>
            <button
              type="button"
              onClick={() => setShowMeterAnalysis(false)}
              className="p-1 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-200/60 transition-colors"
            >
              <X className="w-5 h-5" />
            </button>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-3 text-xs">
            {/* Card 1: Distribusi Kondisi Meteran */}
            <div className="p-4 rounded-2xl bg-white border border-slate-200 shadow-2xs space-y-2">
              <div className="font-extrabold text-emerald-700 flex items-center space-x-1.5">
                <CheckCircle2 className="w-4 h-4 text-emerald-600" />
                <span>Status Kelancaran Meteran</span>
              </div>
              <p className="text-slate-600 text-[11px] leading-relaxed">
                Dari total <strong>{spatialMetrics.totalCustomers} Sambungan Rumah</strong>:
              </p>
              <div className="space-y-1.5 pt-1">
                <div className="flex items-center justify-between p-2 rounded-xl bg-emerald-50 border border-emerald-100 text-[11px] text-emerald-800">
                  <span>✓ Berfungsi Normal (Jarum Berputar):</span>
                  <strong className="font-mono">{spatialMetrics.meterGoodCount} Unit</strong>
                </div>
                <div className="flex items-center justify-between p-2 rounded-xl bg-amber-50 border border-amber-100 text-[11px] text-amber-800">
                  <span>⚠️ Jarum Macet (Air Mengalir):</span>
                  <strong className="font-mono">{spatialMetrics.meterDamagedCount} Unit</strong>
                </div>
              </div>
            </div>

            {/* Card 2: Prosedur Penandaan Petugas di Lapangan */}
            <div className="p-4 rounded-2xl bg-white border border-slate-200 shadow-2xs space-y-2">
              <div className="font-extrabold text-amber-700 flex items-center space-x-1.5">
                <AlertTriangle className="w-4 h-4 text-amber-600" />
                <span>Panduan Petugas Lapangan</span>
              </div>
              <p className="text-slate-600 text-[11px] leading-relaxed">
                Saat berkeliling menagih, jika petugas mendapati <strong>air mengalir ke kran warga tetapi jarum meteran tidak bergerak</strong>:
              </p>
              <div className="p-2.5 rounded-xl bg-slate-50 border border-slate-200 text-[10px] text-slate-700 space-y-1">
                <div className="flex items-start space-x-1.5">
                  <span className="text-amber-600 font-bold">1.</span>
                  <span>Di menu <strong>Catat &amp; Tagih Lapangan</strong>, aktifkan centang <em>&quot;Tandai: Jarum Meteran Macet&quot;</em>.</span>
                </div>
                <div className="flex items-start space-x-1.5">
                  <span className="text-amber-600 font-bold">2.</span>
                  <span>Sistem secara otomatis akan memberi pin oranye ⚙️ pada peta GIS ini.</span>
                </div>
              </div>
            </div>

            {/* Card 3: Rekomendasi Tindak Lanjut Pengurus KPSPAMS */}
            <div className="p-4 rounded-2xl bg-white border border-slate-200 shadow-2xs space-y-2">
              <div className="font-extrabold text-sky-700 flex items-center space-x-1.5">
                <Wrench className="w-4 h-4 text-sky-600" />
                <span>Rekomendasi Tindak Lanjut</span>
              </div>
              <ul className="text-slate-600 text-[11px] space-y-1.5 list-disc list-inside">
                <li>Jarum meteran yang macet menyebabkan pemakaian warga tidak terukur secara akurat.</li>
                <li>Pengurus dapat merekap data SR ber-pin oranye untuk jadwal pergantian unit meteran Onda/SNI baru.</li>
                <li>Tetap terapkan iuran beban dasar bulanan Rp 10.000,- hingga unit meteran selesai diganti.</li>
              </ul>
            </div>
          </div>
        </div>
      )}

      {/* Main Map Box & Side Detail Card */}
      <div className="relative w-full rounded-3xl overflow-hidden border border-slate-200 shadow-md bg-slate-950 flex-1">
        {/* Leaflet Map Canvas */}
        <div
          ref={mapContainerRef}
          className={`w-full ${
            isFullscreen ? "h-[calc(100vh-180px)]" : "h-[490px] sm:h-[620px]"
          } z-10`}
        />

        {/* Floating Quick Stats Pills (Kiri Atas Peta) */}
        <div className="absolute top-4 left-4 z-20 hidden sm:flex flex-wrap items-center gap-2 pointer-events-none">
          <div className="pointer-events-auto px-3.5 py-1.5 rounded-2xl bg-white/95 backdrop-blur-md border border-slate-200 text-slate-800 text-xs font-bold shadow-lg flex items-center space-x-2">
            <span className="w-2.5 h-2.5 rounded-full bg-emerald-500"></span>
            <span>{filteredCustomers.length} Titik Sambungan Rumah Warga</span>
          </div>

          {spatialMetrics.meterDamagedCount > 0 && (
            <div className="pointer-events-auto px-3.5 py-1.5 rounded-2xl bg-amber-50/95 backdrop-blur-md border border-amber-200 text-amber-800 text-xs font-bold shadow-lg flex items-center space-x-2">
              <span className="w-2.5 h-2.5 rounded-full bg-amber-500 animate-pulse"></span>
              <span>{spatialMetrics.meterDamagedCount} Meteran Jarum Macet</span>
            </div>
          )}
        </div>

        {/* Detail Drawer Card (Kanan Bawah Peta saat Titik Sambungan Diklik) */}
        {activeCustomer && (
          <div className="absolute bottom-3 sm:bottom-4 right-3 sm:right-4 left-3 sm:left-auto sm:w-96 z-30 bg-white/95 backdrop-blur-md border border-slate-200 text-slate-900 p-3.5 sm:p-4 rounded-3xl shadow-2xl space-y-3 max-h-[80vh] overflow-y-auto animate-in fade-in slide-in-from-bottom-3 duration-200">
            {/* Header Drawer */}
            <div className="flex items-start justify-between">
              <div className="flex items-center space-x-2.5">
                <span className="text-2xl">
                  {activeCustomer.meterCondition === "STUCK" ||
                  activeCustomer.meterCondition === "DAMAGED" ||
                  activeCustomer.isMeterDamaged
                    ? "⚙️"
                    : activeCustomer.activeComplaint
                    ? "🟡"
                    : activeCustomer.hasOctoberArrears
                    ? "🔴"
                    : activeCustomer.billingStatus === "UNPAID"
                    ? "🔵"
                    : "🟢"}
                </span>
                <div>
                  <h4 className="text-sm font-black text-slate-900">{activeCustomer.name}</h4>
                  <div className="text-[10px] text-slate-500 font-mono">
                    {activeCustomer.connectionNo} • Dusun {activeCustomer.dusun}
                  </div>
                </div>
              </div>

              <button
                type="button"
                onClick={() => setActiveCustomer(null)}
                className="p-1 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 transition-colors"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Content Drawer */}
            <div className="space-y-3 text-xs">
              {/* Status Badges */}
              <div className="flex flex-wrap items-center gap-1.5">
                {activeCustomer.hasOctoberArrears ? (
                  <Badge variant="danger" size="sm" className="font-bold text-[10px] bg-rose-700 text-white animate-pulse">
                    🔴 Menunggak {activeCustomer.unpaidMonths || 2} Bln ({activeCustomer.arrearsPeriodLabels || "Lalu"})
                  </Badge>
                ) : activeCustomer.billingStatus === "UNPAID" ? (
                  <Badge variant="info" size="sm" className="font-bold text-[10px] bg-sky-100 text-sky-800 border-sky-300">
                    🔵 Berjalan (1 Bln)
                  </Badge>
                ) : (
                  <Badge variant="success" size="sm" className="font-bold text-[10px]">
                    🟢 Tagihan Lunas
                  </Badge>
                )}

                {activeCustomer.meterCondition === "STUCK" ||
                activeCustomer.meterCondition === "DAMAGED" ||
                activeCustomer.isMeterDamaged ? (
                  <Badge variant="warning" size="sm" className="font-bold text-[10px] bg-amber-600 text-white border-amber-400 animate-pulse">
                    ⚠️ Jarum Meteran Macet
                  </Badge>
                ) : (
                  <Badge variant="success" size="sm" className="font-bold text-[10px] bg-emerald-50 text-emerald-800 border-emerald-200">
                    ✓ Jarum Berputar Normal
                  </Badge>
                )}

                {activeCustomer.activeComplaint && (
                  <Badge variant="warning" size="sm" className="font-bold text-[10px] animate-pulse">
                    🟡 Ada Pengaduan Gangguan
                  </Badge>
                )}
              </div>

              {/* Alert Khusus jika Menunggak Bulan Oktober (Fitur Pemutihan Tagihan) */}
              {activeCustomer.hasOctoberArrears && (
                <div className="p-3 rounded-2xl bg-rose-50 border border-rose-200 text-rose-950 space-y-2">
                  <div className="flex items-center justify-between font-bold text-xs text-rose-800">
                    <span className="flex items-center space-x-1.5">
                      <AlertCircle className="w-4 h-4 text-rose-600" />
                      <span>Tunggakan Periode Lalu</span>
                    </span>
                    <span className="px-2 py-0.5 rounded-full bg-rose-200/80 text-rose-900 text-[10px] font-black">
                      {activeCustomer.unpaidMonths || 2} Bulan Belum Bayar
                    </span>
                  </div>
                  <p className="text-[11px] text-rose-700 leading-relaxed">
                    Warga ini memiliki tunggakan periode <strong>{activeCustomer.arrearsPeriodLabels || "sebelumnya"}</strong> (Rp {(activeCustomer.pastArrearsAmount || 10000).toLocaleString("id-ID")}) dan tagihan berjalan. Total: <strong>Rp {(activeCustomer.totalArrears || 20000).toLocaleString("id-ID")}</strong>.
                  </p>
                  <button
                    type="button"
                    onClick={() => {
                      setWaiveReason("KEMARAU_AIR_MATI");
                      setWaiveNotes("");
                      setWaiveModalOpen(true);
                    }}
                    className="w-full py-2 px-3 rounded-xl bg-gradient-to-r from-amber-600 to-orange-600 hover:from-amber-700 hover:to-orange-700 text-white font-extrabold text-xs shadow-xs transition flex items-center justify-center space-x-1.5 active:scale-95"
                  >
                    <Sparkles className="w-3.5 h-3.5" />
                    <span>✨ Putihkan Tunggakan Terlama (Kompensasi)</span>
                  </button>
                </div>
              )}

              {/* Alert Khusus jika Jarum Meteran Macet */}
              {(activeCustomer.meterCondition === "STUCK" ||
                activeCustomer.meterCondition === "DAMAGED" ||
                activeCustomer.isMeterDamaged) && (
                <div className="p-3 rounded-2xl bg-amber-50 border border-amber-200 text-amber-900 space-y-1">
                  <div className="flex items-center space-x-1.5 font-bold text-[11px] text-amber-800">
                    <AlertTriangle className="w-4 h-4 text-amber-600" />
                    <span>Perhatian: Jarum Meter Air Macet!</span>
                  </div>
                  <p className="text-[11px] text-amber-700 leading-relaxed">
                    Air bersih tetap mengalir lancar ke rumah warga, namun jarum meteran tidak bergerak.
                    Disarankan untuk segera menjadwalkan penggantian unit meteran baru.
                  </p>
                </div>
              )}

              {/* Complaint Alert if any */}
              {activeCustomer.activeComplaint && (
                <div className="p-3 rounded-2xl bg-yellow-50 border border-yellow-200 text-yellow-900 space-y-1">
                  <div className="flex items-center justify-between text-[11px] font-bold">
                    <span className="flex items-center space-x-1">
                      <Wrench className="w-3.5 h-3.5 text-yellow-600" />
                      <span>{activeCustomer.activeComplaint.category.replace(/_/g, " ")}</span>
                    </span>
                    <span className="font-mono text-[10px] text-yellow-700">
                      {activeCustomer.activeComplaint.ticketNumber}
                    </span>
                  </div>
                  <p className="text-[11px] text-yellow-700 leading-relaxed">
                    &quot;{activeCustomer.activeComplaint.description}&quot;
                  </p>
                </div>
              )}

              {/* Customer Metrics */}
              <div className="grid grid-cols-2 gap-2 p-2.5 rounded-xl bg-slate-50 border border-slate-200 text-[11px]">
                <div>
                  <span className="text-slate-400 text-[10px]">No. Seri Meter:</span>
                  <p className="font-mono font-bold text-amber-700">
                    {activeCustomer.meterSerial}
                  </p>
                </div>
                <div>
                  <span className="text-slate-400 text-[10px]">Stand Meter Terakhir:</span>
                  <p className="font-mono font-bold text-emerald-700">
                    {activeCustomer.lastReading.toFixed(2)} m³
                  </p>
                </div>
                <div>
                  <span className="text-slate-400 text-[10px]">No. WhatsApp:</span>
                  <p className="font-mono text-slate-700">
                    {activeCustomer.phone || "(Belum terdaftar)"}
                  </p>
                </div>
                <div>
                  <span className="text-slate-400 text-[10px]">Total Tagihan Tertagih:</span>
                  <p className="font-black text-slate-900">
                    Rp {(activeCustomer.totalArrears || (activeCustomer.hasOctoberArrears ? 20000 : 10000)).toLocaleString("id-ID")},-
                    <span className="text-[10px] text-slate-500 font-normal ml-1">
                      ({activeCustomer.unpaidMonths || (activeCustomer.hasOctoberArrears ? 2 : 1)} Bln)
                    </span>
                  </p>
                </div>
              </div>

              {/* Action Buttons */}
              <div className="flex items-center space-x-2 pt-1">
                {activeCustomer.activeComplaint ? (
                  <button
                    type="button"
                    onClick={() => handleContactCustomerIssue(activeCustomer)}
                    className="flex-1 py-2 px-3 rounded-xl bg-amber-600 hover:bg-amber-700 text-white font-bold text-xs shadow-xs transition flex items-center justify-center space-x-1.5"
                  >
                    <MessageCircle className="w-3.5 h-3.5" />
                    <span>Kabari Warga via WA</span>
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => handleSendCustomerWa(activeCustomer)}
                    className="flex-1 py-2 px-3 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-xs shadow-xs transition flex items-center justify-center space-x-1.5"
                  >
                    <MessageCircle className="w-3.5 h-3.5" />
                    <span>Kirim WA Tagihan</span>
                  </button>
                )}

                <a
                  href={`https://www.google.com/maps?q=${activeCustomer.latitude},${activeCustomer.longitude}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="p-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 border border-slate-200 transition"
                  title="Buka rute navigasi di Google Maps"
                >
                  <ExternalLink className="w-4 h-4" />
                </a>
              </div>
            </div>
          </div>
        )}
      </div>

      {/* Summary Footer Bar 4 Kotak */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
        <div className="p-3.5 rounded-2xl bg-white border border-slate-200 shadow-xs flex items-center justify-between">
          <div>
            <span className="text-[10px] font-bold text-slate-500 uppercase tracking-wider">
              Total Sambungan Warga
            </span>
            <div className="text-xl font-black text-slate-900 mt-0.5">
              {customers.length} SR
            </div>
          </div>
          <span className="text-2xl">🏡</span>
        </div>

        <div className="p-3.5 rounded-2xl bg-white border border-slate-200 shadow-xs flex items-center justify-between">
          <div>
            <span className="text-[10px] font-bold text-slate-500 uppercase tracking-wider">
              🔴 Tunggakan Periode Lalu
            </span>
            <div className="text-xl font-black text-rose-600 mt-0.5">
              {spatialMetrics.octoberArrearsCount} SR
            </div>
          </div>
          <span className="text-2xl">⏳</span>
        </div>

        <div className="p-3.5 rounded-2xl bg-white border border-slate-200 shadow-xs flex items-center justify-between">
          <div>
            <span className="text-[10px] font-bold text-slate-500 uppercase tracking-wider">
              🔵 Berjalan Periode Aktif
            </span>
            <div className="text-xl font-black text-sky-600 mt-0.5">
              {spatialMetrics.novemberCurrentCount} SR
            </div>
          </div>
          <span className="text-2xl">💧</span>
        </div>

        <div className="p-3.5 rounded-2xl bg-white border border-slate-200 shadow-xs flex items-center justify-between">
          <div>
            <span className="text-[10px] font-bold text-slate-500 uppercase tracking-wider">
              🟠 Jarum Meter Macet
            </span>
            <div className="text-xl font-black text-orange-600 mt-0.5">
              {spatialMetrics.meterDamagedCount} SR
            </div>
          </div>
          <span className="text-2xl">⚙️</span>
        </div>
      </div>

      {/* Modal Dialog Pemutihan Tagihan (Waiver) */}
      {waiveModalOpen && activeCustomer && (
        <div className="fixed inset-0 z-[10000] bg-slate-950/70 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-3xl p-5 sm:p-6 max-w-lg w-full shadow-2xl border border-slate-200 space-y-4 animate-in fade-in zoom-in-95 duration-200">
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
                onClick={() => setWaiveModalOpen(false)}
                className="p-1 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-3 rounded-2xl bg-slate-50 border border-slate-200 text-xs space-y-1.5">
              <div className="flex justify-between">
                <span className="text-slate-500">Nama Warga:</span>
                <strong className="text-slate-900">{activeCustomer.name}</strong>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-500">Nomor Sambungan:</span>
                <span className="font-mono font-bold text-sky-700">{activeCustomer.connectionNo}</span>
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
                    name="waiveReason"
                    value="KEMARAU_AIR_MATI"
                    checked={waiveReason === "KEMARAU_AIR_MATI"}
                    onChange={(e) => setWaiveReason(e.target.value)}
                    className="mt-0.5 text-amber-600 focus:ring-amber-500"
                  />
                  <div>
                    <strong className="text-slate-800 block">Kompensasi Kemarau / Air Tidak Mengalir</strong>
                    <span className="text-slate-500 text-[11px]">Air tidak mengalir di pipa distribusi warga selama bulan Oktober karena kemarau.</span>
                  </div>
                </label>

                <label className="flex items-start space-x-2.5 p-2.5 rounded-xl border border-slate-200 hover:bg-slate-50 cursor-pointer">
                  <input
                    type="radio"
                    name="waiveReason"
                    value="WARGA_KURANG_MAMPU"
                    checked={waiveReason === "WARGA_KURANG_MAMPU"}
                    onChange={(e) => setWaiveReason(e.target.value)}
                    className="mt-0.5 text-amber-600 focus:ring-amber-500"
                  />
                  <div>
                    <strong className="text-slate-800 block">Warga Kurang Mampu / Bansos Desa</strong>
                    <span className="text-slate-500 text-[11px]">Bantuan sosial kemanusiaan bagi warga tidak mampu atau lansia sebatang kara.</span>
                  </div>
                </label>

                <label className="flex items-start space-x-2.5 p-2.5 rounded-xl border border-slate-200 hover:bg-slate-50 cursor-pointer">
                  <input
                    type="radio"
                    name="waiveReason"
                    value="KOREKSI_ADMINISTRASI"
                    checked={waiveReason === "KOREKSI_ADMINISTRASI"}
                    onChange={(e) => setWaiveReason(e.target.value)}
                    className="mt-0.5 text-amber-600 focus:ring-amber-500"
                  />
                  <div>
                    <strong className="text-slate-800 block">Koreksi Administrasi / Rumah Kosong</strong>
                    <span className="text-slate-500 text-[11px]">Rumah tidak berpenghuni sementara waktu atau penyesuaian data.</span>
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
              <button
                type="button"
                onClick={() => setWaiveModalOpen(false)}
                disabled={isWaiving}
                className="px-4 py-2 rounded-xl border border-slate-200 text-slate-600 hover:bg-slate-50 font-bold text-xs"
              >
                Batal
              </button>
              <button
                type="button"
                onClick={handleConfirmWaiver}
                disabled={isWaiving}
                className="px-4 py-2 rounded-xl bg-gradient-to-r from-amber-600 to-orange-600 hover:from-amber-700 hover:to-orange-700 text-white font-extrabold text-xs shadow-md flex items-center space-x-1.5 active:scale-95 disabled:opacity-50"
              >
                {isWaiving ? (
                  <>
                    <span className="w-3.5 h-3.5 rounded-full border-2 border-white border-t-transparent animate-spin" />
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
    </div>
  );
}
