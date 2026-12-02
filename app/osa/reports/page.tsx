"use client";

import { useEffect, useState } from "react";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Download, FileText, FileSpreadsheet, Building2, ShieldCheck, AlertTriangle, Users, CalendarClock } from "lucide-react";
import jsPDF from "jspdf";
import autoTable from "jspdf-autotable";
import * as XLSX from "xlsx";

type ReportType =
  | "registered"
  | "accredited"
  | "accreditation-statuses"
  | "noncompliant"
  | "students"
  | "property-tenants"
  | "inspections";
type PropertyOption = { id: string; name: string };

const REPORTS = [
  {
    type: "registered" as ReportType,
    title: "Registered Properties",
    description: "Full list of all dormitories and boarding houses registered in the system.",
    icon: Building2,
    color: "text-blue-500",
    bg: "bg-blue-50",
  },
  {
    type: "accredited" as ReportType,
    title: "Accredited Properties",
    description: "List of properties that have successfully passed the OSA accreditation process.",
    icon: ShieldCheck,
    color: "text-emerald-500",
    bg: "bg-emerald-50",
  },
  {
    type: "accreditation-statuses" as ReportType,
    title: "Accredited, Ongoing, Rejected & On-hold Properties",
    description: "One combined list of properties grouped by their accreditation status.",
    icon: ShieldCheck,
    color: "text-violet-500",
    bg: "bg-violet-50",
  },
  {
    type: "noncompliant" as ReportType,
    title: "Non-Compliant Properties",
    description: "Properties flagged with warnings or non-compliant accreditation status.",
    icon: AlertTriangle,
    color: "text-red-500",
    bg: "bg-red-50",
  },
  {
    type: "students" as ReportType,
    title: "Students Renting",
    description: "List of all active student tenant leases across all properties.",
    icon: Users,
    color: "text-brand",
    bg: "bg-brand/10",
  },
  {
    type: "property-tenants" as ReportType,
    title: "Tenants by Property",
    description: "Generate an active tenant list for a selected property.",
    icon: Users,
    color: "text-indigo-500",
    bg: "bg-indigo-50",
  },
  {
    type: "inspections" as ReportType,
    title: "Scheduled Inspections",
    description: "List of properties currently scheduled for upcoming OSA inspections.",
    icon: CalendarClock,
    color: "text-amber-500",
    bg: "bg-amber-50",
  },
];

export default function GenerateReportsPage() {
  const [loadingType, setLoadingType] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [properties, setProperties] = useState<PropertyOption[]>([]);
  const [selectedPropertyId, setSelectedPropertyId] = useState("");
  const [loadingProperties, setLoadingProperties] = useState(true);

  useEffect(() => {
    void (async () => {
      try {
        const res = await fetch("/api/osa/reports?type=tenant-properties", {
          credentials: "include",
        });
        const json = (await res.json()) as {
          properties?: PropertyOption[];
          error?: string;
        };
        if (!res.ok) throw new Error(json.error || "Failed to load properties");
        setProperties(json.properties ?? []);
      } catch (e) {
        setError(e instanceof Error ? e.message : "Failed to load properties");
      } finally {
        setLoadingProperties(false);
      }
    })();
  }, []);

  const fetchReportData = async (type: ReportType, propertyId?: string) => {
    try {
      const query = new URLSearchParams({ type });
      if (propertyId) query.set("propertyId", propertyId);
      const res = await fetch(`/api/osa/reports?${query.toString()}`, {
        credentials: "include",
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || "Failed to fetch report data");
      return json.data as Record<string, string | number>[];
    } catch (e) {
      setError(e instanceof Error ? e.message : "Error generating report");
      return null;
    }
  };

  const generatePDF = async (report: typeof REPORTS[number]) => {
    const property = properties.find((item) => item.id === selectedPropertyId);
    const title =
      report.type === "property-tenants" && property
        ? `${report.title} - ${property.name}`
        : report.title;
    setLoadingType(`pdf-${report.type}`);
    setError(null);
    const data = await fetchReportData(
      report.type,
      report.type === "property-tenants" ? selectedPropertyId : undefined
    );
    setLoadingType(null);
    
    if (!data || data.length === 0) {
      setError(`No data available for ${title}`);
      return;
    }

    const doc = new jsPDF();
    doc.setFontSize(18);
    const headingLines = doc.splitTextToSize(`OSA Report: ${title}`, 180);
    doc.text(headingLines, 14, 22);
    
    doc.setFontSize(11);
    doc.setTextColor(100);
    const detailsY = 30 + (headingLines.length - 1) * 7;
    doc.text(`Generated on: ${new Date().toLocaleDateString()}`, 14, detailsY);
    doc.text(`Total Records: ${data.length}`, 14, detailsY + 6);

    const headers = Object.keys(data[0]);
    const body = data.map(row => headers.map(key => String(row[key] || "")));

    autoTable(doc, {
      startY: detailsY + 15,
      head: [headers],
      body: body,
      theme: "grid",
      headStyles: { fillColor: [41, 128, 185] },
      styles: { fontSize: 9 },
    });

    doc.save(`OSA_${title.replace(/\s+/g, '_')}_${new Date().toISOString().split("T")[0]}.pdf`);
  };

  const generateExcel = async (report: typeof REPORTS[number]) => {
    const property = properties.find((item) => item.id === selectedPropertyId);
    const title =
      report.type === "property-tenants" && property
        ? `${report.title} - ${property.name}`
        : report.title;
    setLoadingType(`excel-${report.type}`);
    setError(null);
    const data = await fetchReportData(
      report.type,
      report.type === "property-tenants" ? selectedPropertyId : undefined
    );
    setLoadingType(null);

    if (!data || data.length === 0) {
      setError(`No data available for ${title}`);
      return;
    }

    const wb = XLSX.utils.book_new();
    const ws = XLSX.utils.json_to_sheet(data);
    
    // Auto-size columns roughly based on header length
    const cols = Object.keys(data[0]).map(key => ({ wch: Math.max(key.length + 5, 15) }));
    ws['!cols'] = cols;

    XLSX.utils.book_append_sheet(wb, ws, "Report Data");
    XLSX.writeFile(wb, `OSA_${title.replace(/\s+/g, '_')}_${new Date().toISOString().split("T")[0]}.xlsx`);
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-3xl font-bold tracking-tight">Generate Detailed Reports</h1>
        <p className="text-muted-foreground mt-1">
          Export itemized, formatted lists in PDF or Excel format for record keeping and analysis.
        </p>
      </div>

      {error && (
        <div className="bg-red-50 border border-red-200 text-red-600 px-4 py-3 rounded-lg text-sm">
          {error}
        </div>
      )}

      <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
        {REPORTS.map((report) => {
          const Icon = report.icon;
          const isPdfLoading = loadingType === `pdf-${report.type}`;
          const isExcelLoading = loadingType === `excel-${report.type}`;

          return (
            <Card key={report.type} className="flex flex-col">
              <CardHeader className="pb-4 border-b-0">
                <div className="flex items-center gap-3 mb-2">
                  <div className={`p-2 rounded-lg ${report.bg}`}>
                    <Icon className={`w-5 h-5 ${report.color}`} />
                  </div>
                  <CardTitle className="text-lg">{report.title}</CardTitle>
                </div>
                <CardDescription className="min-h-[40px]">
                  {report.description}
                </CardDescription>
              </CardHeader>
              <CardContent className="mt-auto pt-0">
                {report.type === "property-tenants" ? (
                  <label className="mb-3 block space-y-1">
                    <span className="text-xs font-medium text-slate-700">
                      Property
                    </span>
                    <select
                      className="h-9 w-full rounded-md border border-input bg-background px-3 text-sm"
                      value={selectedPropertyId}
                      onChange={(event) =>
                        setSelectedPropertyId(event.target.value)
                      }
                      disabled={loadingProperties}
                    >
                      <option value="">
                        {loadingProperties
                          ? "Loading properties..."
                          : "Select a property"}
                      </option>
                      {properties.map((property) => (
                        <option key={property.id} value={property.id}>
                          {property.name}
                        </option>
                      ))}
                    </select>
                  </label>
                ) : null}
                <div className="flex gap-2">
                  <Button 
                    onClick={() => void generateExcel(report)} 
                    variant="outline" 
                    className="flex-1 gap-2 bg-green-50/50 hover:bg-green-100 hover:text-green-700 border-green-200"
                    disabled={
                      isExcelLoading ||
                      isPdfLoading ||
                      (report.type === "property-tenants" &&
                        (!selectedPropertyId || loadingProperties))
                    }
                  >
                    <FileSpreadsheet className="h-4 w-4 text-green-600" />
                    {isExcelLoading ? "Wait..." : "Excel"}
                  </Button>
                  <Button 
                    onClick={() => void generatePDF(report)} 
                    className="flex-1 gap-2"
                    disabled={
                      isPdfLoading ||
                      isExcelLoading ||
                      (report.type === "property-tenants" &&
                        (!selectedPropertyId || loadingProperties))
                    }
                  >
                    <FileText className="h-4 w-4" />
                    {isPdfLoading ? "Wait..." : "PDF"}
                  </Button>
                </div>
              </CardContent>
            </Card>
          );
        })}
      </div>
    </div>
  );
}
