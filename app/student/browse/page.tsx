"use client";

import dynamic from "next/dynamic";
import { useCallback, useEffect, useMemo, useState } from "react";
import { Card, CardContent, CardFooter, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Loader2, Star, X } from "lucide-react";
import { LandlordProfileDialog } from "@/components/student/landlord-profile-dialog";
import { spreadOverlappingMarkers } from "@/lib/spread-map-markers";
import type { StudentMapMarker } from "@/components/maps/student-properties-map";

const StudentDormMap = dynamic(
  () =>
    import("@/components/maps/student-properties-map").then((m) => ({
      default: m.StudentDormMap,
    })),
  {
    ssr: false,
    loading: () => (
      <div className="flex h-[min(55vh,420px)] w-full items-center justify-center rounded-lg border bg-muted text-sm text-muted-foreground">
        <Loader2 className="mr-2 h-5 w-5 animate-spin" />
        Loading map…
      </div>
    ),
  }
);

function normWs(s: string): string {
  return s.replace(/\s+/g, " ").trim();
}

/** Avoid showing room "other details" twice when already part of the listing description. */
function showRoomDetailsAside(
  description: string,
  roomDetails: string | null | undefined
): boolean {
  if (!roomDetails?.trim()) return false;
  return !normWs(description).includes(normWs(roomDetails));
}

function occupancyLine(dorm: {
  capacity: string;
  occupied?: number;
  availableSlots?: number;
}): string {
  const capacity = Math.max(1, Number(dorm.capacity) || 1);
  const occupied = Math.max(0, dorm.occupied ?? 0);
  const available =
    dorm.availableSlots ?? Math.max(0, capacity - occupied);
  return `Capacity ${capacity} · ${occupied} occupied · ${available} available`;
}

function getDormGalleryImages(dorm: Dorm): string[] {
  const urls = dorm.images.filter(Boolean);
  if (urls.length > 0) return urls;
  if (dorm.propertyCoverImageUrl) return [dorm.propertyCoverImageUrl];
  return [];
}

type DormReview = {
  author: string;
  date: string;
  comment: string;
  rating: number;
};

type RentalType = "Bedspace" | "Whole room";

type Dorm = {
  id: string;
  name: string;
  price: number;
  location: string;
  amenities: string[];
  documentType: string;
  description: string;
  distance: string;
  landlord: string;
  roomType: string;
  capacity: string;
  occupied?: number;
  availableSlots?: number;
  roomSizeLabel?: string | null;
  roomDetails?: string | null;
  images: string[];
  reviewSummary: { avg: number | null; count: number };
  myReservationStatus?: "Pending" | "Confirmed" | null;
  propertyId: string;
  propertyName: string;
  propertyAddress: string | null;
  propertyCity: string | null;
  propertyContactPhone: string | null;
  propertyDescription: string | null;
  propertyCoverImageUrl: string | null;
  latitude: number | null;
  longitude: number | null;
};

/** Same source as /api/student/map-properties — one row per bookable property (not UI-filtered). */
type MapPropertyPin = {
  id: string;
  name: string;
  address: string;
  latitude: number;
  longitude: number;
  coverImageUrl: string | null;
  reviewSummary: { avg: number | null; count: number };
};

function formatTermSectionLabel(key: string): string {
  return key
    .replace(/([A-Z])/g, " $1")
    .replace(/^./, (str) => str.toUpperCase())
    .replace(/&amp;/g, "&")
    .trim();
}

const USTP_JASAAN = { latitude: 8.6548602, longitude: 124.7537054 };

function distanceFromUstp(latitude: number, longitude: number): number {
  const radians = (degrees: number) => (degrees * Math.PI) / 180;
  const dLat = radians(latitude - USTP_JASAAN.latitude);
  const dLon = radians(longitude - USTP_JASAAN.longitude);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(radians(USTP_JASAAN.latitude)) *
      Math.cos(radians(latitude)) *
      Math.sin(dLon / 2) ** 2;
  return 6371 * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

export default function StudentBrowseDormsPage() {
  const [listings, setListings] = useState<Dorm[]>([]);
  const [mapPins, setMapPins] = useState<MapPropertyPin[]>([]);
  const [listError, setListError] = useState<string | null>(null);
  const [listLoading, setListLoading] = useState(true);

  const [search, setSearch] = useState("");
  const [locationFilter, setLocationFilter] = useState("all");
  const [sortMode, setSortMode] = useState<"top" | "nearest" | "name">("top");
  const [docTypeFilter, setDocTypeFilter] = useState("all");
  const [maxPrice, setMaxPrice] = useState<number | null>(null);
  const [showPriceDialog, setShowPriceDialog] = useState(false);
  const [draftMaxPrice, setDraftMaxPrice] = useState("6000");
  /** Property whose rooms are shown in the map-click dialog (null = closed). */
  const [roomsDialogPropertyId, setRoomsDialogPropertyId] = useState<
    string | null
  >(null);
  const [selectedDorm, setSelectedDorm] = useState<Dorm | null>(null);
  const [showDormDialog, setShowDormDialog] = useState(false);
  const [showTermsDialog, setShowTermsDialog] = useState(false);
  const [termsData, setTermsData] = useState<{
    title: string;
    content: Record<string, string>;
  } | null>(null);
  const [termsLoading, setTermsLoading] = useState(false);
  const [reservationStep, setReservationStep] = useState<1 | 2 | 3>(1);
  const [rentalType, setRentalType] = useState<RentalType>("Bedspace");
  const [partnerName, setPartnerName] = useState("");
  const [partnerGender, setPartnerGender] = useState("");
  const [moveInDate, setMoveInDate] = useState("");
  const [leaseEndDate, setLeaseEndDate] = useState("");
  const [dialogReviews, setDialogReviews] = useState<DormReview[]>([]);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [lightboxUrl, setLightboxUrl] = useState<string | null>(null);
  const [landlordProfilePropertyId, setLandlordProfilePropertyId] = useState<
    string | null
  >(null);
  const [activeImageIndex, setActiveImageIndex] = useState(0);
  const [ictVerificationStatus, setIctVerificationStatus] = useState<
    string | null
  >(null);

  const selectedMonthlyRent = selectedDorm
    ? rentalType === "Whole room"
      ? selectedDorm.price
      : Math.round(
          (selectedDorm.price / Math.max(1, Number(selectedDorm.capacity) || 1)) *
            100
        ) / 100
    : 0;
  const selectedRentalTypeAvailable =
    !!selectedDorm &&
    (rentalType === "Bedspace"
      ? (selectedDorm.availableSlots ?? 0) > 0
      : (selectedDorm.occupied ?? 0) === 0);

  const loadListings = useCallback(async () => {
    setListError(null);
    setListLoading(true);
    try {
      const [resList, resMap] = await Promise.all([
        fetch("/api/student/listings", {
          credentials: "include",
          cache: "no-store",
        }),
        fetch("/api/student/map-properties", {
          credentials: "include",
          cache: "no-store",
        }),
      ]);
      const listJson = (await resList.json()) as {
        listings?: Dorm[];
        error?: string;
      };
      const mapJson = (await resMap.json()) as {
        properties?: {
          id: string;
          name: string;
          address: string;
          latitude: number;
          longitude: number;
          coverImageUrl: string | null;
          reviewSummary?: { avg: number | null; count: number };
        }[];
        error?: string;
      };
      if (!resList.ok) throw new Error(listJson.error ?? "Failed to load");
      setListings(listJson.listings ?? []);
      if (resMap.ok && Array.isArray(mapJson.properties)) {
        const pins: MapPropertyPin[] = [];
        for (const p of mapJson.properties) {
          const latitude = Number(p.latitude);
          const longitude = Number(p.longitude);
          if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) continue;
          pins.push({
            id: p.id,
            name: p.name,
            address: p.address,
            latitude,
            longitude,
            coverImageUrl: p.coverImageUrl?.trim() || null,
            reviewSummary: p.reviewSummary ?? { avg: null, count: 0 },
          });
        }
        setMapPins(pins);
      } else {
        setMapPins([]);
      }
    } catch (e) {
      setListError(e instanceof Error ? e.message : "Failed to load");
      setListings([]);
      setMapPins([]);
    } finally {
      setListLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadListings();
  }, [loadListings]);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const res = await fetch("/api/auth/me", { credentials: "include" });
        const json = (await res.json()) as {
          user?: { ictVerificationStatus?: string | null };
        };
        if (!cancelled) {
          setIctVerificationStatus(
            json.user?.ictVerificationStatus ?? null
          );
        }
      } catch {
        if (!cancelled) setIctVerificationStatus(null);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  const canBook = ictVerificationStatus === "Verified";

  useEffect(() => {
    if (!showDormDialog || !selectedDorm) {
      setDialogReviews([]);
      return;
    }
    let cancelled = false;
    void (async () => {
      try {
        const res = await fetch(
          `/api/student/reviews?roomId=${selectedDorm.id}`,
          { credentials: "include" }
        );
        const json = (await res.json()) as { reviews?: DormReview[] };
        if (!cancelled) setDialogReviews(json.reviews ?? []);
      } catch {
        if (!cancelled) setDialogReviews([]);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [showDormDialog, selectedDorm?.id]);

  useEffect(() => {
    if (!showDormDialog) setLightboxUrl(null);
  }, [showDormDialog]);

  useEffect(() => {
    setActiveImageIndex(0);
  }, [selectedDorm?.id]);

  useEffect(() => {
    if (!lightboxUrl) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setLightboxUrl(null);
    };
    window.addEventListener("keydown", onKey);
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      window.removeEventListener("keydown", onKey);
      document.body.style.overflow = prevOverflow;
    };
  }, [lightboxUrl]);

  useEffect(() => {
    if (!roomsDialogPropertyId) return;
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = prev;
    };
  }, [roomsDialogPropertyId]);

  useEffect(() => {
    if (!roomsDialogPropertyId) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setRoomsDialogPropertyId(null);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [roomsDialogPropertyId]);

  const filteredDorms = useMemo(
    () =>
      listings
        .filter((dorm) => {
        const q = search.trim().toLowerCase();
        const matchesSearch =
          q.length === 0 ||
          dorm.name.toLowerCase().includes(q) ||
          dorm.propertyName.toLowerCase().includes(q) ||
          dorm.location.toLowerCase().includes(q);

        const loc = dorm.location.toLowerCase();
        const matchesLocation =
          locationFilter === "all" ||
          (locationFilter === "ustp" &&
            dorm.latitude != null &&
            dorm.longitude != null &&
            distanceFromUstp(dorm.latitude, dorm.longitude) <= 10) ||
          (locationFilter === "kauswagan" && loc.includes("kauswagan")) ||
          (locationFilter === "downtown" && loc.includes("downtown"));

        const matchesDoc =
          docTypeFilter === "all" || dorm.documentType === docTypeFilter;

        const matchesPrice =
          maxPrice == null || dorm.price <= maxPrice;

          return (
            matchesSearch && matchesLocation && matchesDoc && matchesPrice
          );
        })
        .sort((a, b) => {
          if (sortMode === "nearest") {
            const distanceA =
              a.latitude == null || a.longitude == null
                ? Number.POSITIVE_INFINITY
                : distanceFromUstp(a.latitude, a.longitude);
            const distanceB =
              b.latitude == null || b.longitude == null
                ? Number.POSITIVE_INFINITY
                : distanceFromUstp(b.latitude, b.longitude);
            return distanceA - distanceB;
          }
          if (sortMode === "top") {
            const ratingDifference =
              (b.reviewSummary.avg ?? -1) - (a.reviewSummary.avg ?? -1);
            return ratingDifference || b.reviewSummary.count - a.reviewSummary.count;
          }
          return a.propertyName.localeCompare(b.propertyName);
        }),
    [listings, search, locationFilter, docTypeFilter, maxPrice, sortMode]
  );

  const topReviewedProperties = useMemo(() => {
    const bestByProperty = new Map<string, Dorm>();
    for (const dorm of listings) {
      if (dorm.reviewSummary.count === 0) continue;
      const current = bestByProperty.get(dorm.propertyId);
      if (
        !current ||
        (dorm.reviewSummary.avg ?? 0) > (current.reviewSummary.avg ?? 0)
      ) {
        bestByProperty.set(dorm.propertyId, dorm);
      }
    }
    return [...bestByProperty.values()]
      .sort(
        (a, b) =>
          (b.reviewSummary.avg ?? 0) - (a.reviewSummary.avg ?? 0) ||
          b.reviewSummary.count - a.reviewSummary.count
      )
      .slice(0, 3);
  }, [listings]);

  /** Pins from map-properties API (accredited + coords + has listed room). Not narrowed by browse UI filters. */
  const mapMarkers = useMemo((): StudentMapMarker[] => {
    const raw: StudentMapMarker[] = mapPins.map((p) => ({
      id: p.id,
      name: p.name,
      latitude: p.latitude,
      longitude: p.longitude,
      coverImageUrl: p.coverImageUrl,
      reviewSummary: p.reviewSummary,
    }));
    return spreadOverlappingMarkers(raw);
  }, [mapPins]);

  /** All listed rooms for the clicked property (full listings), so filters do not hide dialog content. */
  const roomsInPropertyDialog = useMemo(() => {
    const pid = roomsDialogPropertyId?.trim();
    if (!pid) return [];
    return listings.filter((d) => d.propertyId === pid);
  }, [listings, roomsDialogPropertyId]);

  const dialogPropertyPin = useMemo(() => {
    const pid = roomsDialogPropertyId?.trim();
    if (!pid) return null;
    return mapPins.find((p) => p.id === pid) ?? null;
  }, [mapPins, roomsDialogPropertyId]);

  return (
    <div className="space-y-6">
      {ictVerificationStatus &&
        ictVerificationStatus !== "Verified" && (
          <div
            className="rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900"
            role="status"
          >
            {ictVerificationStatus === "Pending Verification"
              ? "Your account is pending ICT verification. You can browse listings, but reservation is available only after verification."
              : "Your registration was not approved by ICT. You can browse, but you cannot reserve a room."}
          </div>
        )}

      <div className="flex flex-col gap-2 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">
            Browse Dormitories
          </h1>
          <p className="text-sm text-muted-foreground">
            Each <span className="font-medium text-slate-800">Show all properties</span> button refreshes the list of available rooms. Click a property to see its rooms.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="h-8 text-xs"
            onClick={() => void loadListings()}
            disabled={listLoading}
          >
            {listLoading ? (
              <Loader2 className="h-3 w-3 animate-spin" />
            ) : (
              "Refresh"
            )}
          </Button>
        </div>
      </div>

      {listError && (
        <div className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-800">
          {listError}
        </div>
      )}

      <Card className="border border-gray-300 bg-white">
        <CardHeader className="pb-3 border-b bg-muted/40">
          <CardTitle className="text-sm font-semibold text-slate-800">
            Search & Filters
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-4 pt-3">
          <div className="grid gap-3 md:grid-cols-4">
            <div className="flex items-center gap-2">
              <Input
                placeholder="Search dorm name or keyword..."
                className="h-8 text-xs bg-muted"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
              />
              <Button
                type="button"
                size="sm"
                className="h-8 px-3 text-xs bg-blue-500 text-white hover:bg-blue-600"
                onClick={() => {
                  setDraftMaxPrice(maxPrice?.toString() ?? "6000");
                  setShowPriceDialog(true);
                }}
              >
                Set Price Range
              </Button>
            </div>
            <select
              className="h-8 rounded-md border border-gray-300 bg-white px-2 text-xs"
              value={locationFilter}
              onChange={(e) => setLocationFilter(e.target.value)}
            >
              <option value="all">All locations</option>
              <option value="ustp">Within 10 km of USTP Jasaan</option>
              <option value="kauswagan">Kauswagan</option>
              <option value="downtown">Downtown</option>
            </select>
            <select
              className="h-8 rounded-md border border-gray-300 bg-white px-2 text-xs"
              value={docTypeFilter}
              onChange={(e) => setDocTypeFilter(e.target.value)}
            >
              <option value="all">All document types</option>
              <option value="Accredited">Accredited</option>
              <option value="For Accreditation">For Accreditation</option>
            </select>
            <select
              className="h-8 rounded-md border border-gray-300 bg-white px-2 text-xs"
              value={sortMode}
              onChange={(e) =>
                setSortMode(e.target.value as "top" | "nearest" | "name")
              }
              aria-label="Sort establishments"
            >
              <option value="top">Top reviewed</option>
              <option value="nearest">Closest to USTP Jasaan</option>
              <option value="name">Name A–Z</option>
            </select>
          </div>

          <p className="text-[0.7rem] text-muted-foreground">
            Distance estimates use USTP Jasaan Campus coordinates.
          </p>
          <div className="space-y-1">
            <p className="text-[0.7rem] text-muted-foreground">
              Price filter:{" "}
              {maxPrice == null
                ? "Any price"
                : `Up to ₱${maxPrice.toLocaleString()} / month`}
            </p>
          </div>
        </CardContent>
      </Card>

      {topReviewedProperties.length > 0 && (
        <Card className="border border-amber-200 bg-amber-50/60">
          <CardHeader className="pb-2">
            <CardTitle className="text-sm font-semibold text-slate-800">
              Top-reviewed establishments
            </CardTitle>
            <p className="text-xs text-muted-foreground">
              Highest average ratings, with review count used to break ties.
            </p>
          </CardHeader>
          <CardContent className="grid gap-2 sm:grid-cols-3">
            {topReviewedProperties.map((dorm) => (
              <button
                key={dorm.propertyId}
                type="button"
                className="rounded-lg border border-amber-200 bg-white p-3 text-left transition hover:border-amber-400"
                onClick={() => setRoomsDialogPropertyId(dorm.propertyId)}
              >
                <span className="block font-semibold text-slate-900">
                  {dorm.propertyName}
                </span>
                <span className="mt-1 block text-xs text-muted-foreground">
                  ★ {dorm.reviewSummary.avg?.toFixed(1)} ·{" "}
                  {dorm.reviewSummary.count} review(s)
                </span>
              </button>
            ))}
          </CardContent>
        </Card>
      )}

      <Card className="border border-gray-300 bg-white overflow-hidden">
        <CardHeader className="pb-3 border-b bg-muted/40">
          <CardTitle className="text-base font-semibold text-slate-800">
            Dorm locations
          </CardTitle>
          <p className="text-sm text-muted-foreground">
            Tap a pin to view rooms at that property. Names are shown on each pin.
          </p>
        </CardHeader>
        <CardContent className="relative space-y-3 p-4 pt-4 sm:p-5">
          {listLoading ? (
            <div className="flex h-[min(75vh,820px)] min-h-[480px] w-full items-center justify-center rounded-lg border bg-muted/30">
              <Loader2 className="h-8 w-8 animate-spin text-muted-foreground" />
            </div>
          ) : mapMarkers.length === 0 ? (
            <div className="flex min-h-[480px] h-[min(75vh,820px)] items-center justify-center rounded-lg border border-dashed bg-muted/40 px-4 py-10 text-center text-sm text-muted-foreground">
              {listings.length === 0 ? (
                <>
                  No listed rooms yet. Landlords post listings from{" "}
                  <span className="font-medium text-slate-700">Rooms</span>; each
                  property needs accreditation and a map pin under{" "}
                  <span className="font-medium text-slate-700">Properties</span>.
                </>
              ) : (
                <>
                  No map pins returned. Each property needs coordinates in{" "}
                  <span className="font-medium text-slate-700">
                    Property &amp; map settings
                  </span>
                  , accreditation approved, and at least one listed available room.
                </>
              )}
            </div>
          ) : (
            <div className="h-[min(75vh,820px)] min-h-[480px] w-full">
              <StudentDormMap
                markers={mapMarkers}
                onMarkerClick={(propertyId) => {
                  setRoomsDialogPropertyId(propertyId);
                }}
              />
            </div>
          )}
        </CardContent>
      </Card>

      {roomsDialogPropertyId ? (
        <div
          className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto overflow-x-hidden bg-black/40 px-4 py-6 sm:py-10"
          role="dialog"
          aria-modal="true"
          aria-labelledby="browse-property-dialog-title"
          aria-describedby={
            roomsInPropertyDialog[0] || dialogPropertyPin
              ? "browse-property-dialog-location"
              : undefined
          }
          onClick={() => setRoomsDialogPropertyId(null)}
        >
          <Card
            className="my-auto flex max-h-[min(92vh,900px)] w-full max-w-4xl flex-col overflow-hidden border border-gray-300 bg-white shadow-lg"
            onClick={(e) => e.stopPropagation()}
          >
            <CardHeader className="shrink-0 border-b bg-muted/40 pb-3">
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0 flex-1">
                  <p className="text-[0.65rem] font-medium uppercase tracking-wide text-muted-foreground">
                    Dormitory
                  </p>
                  <CardTitle
                    id="browse-property-dialog-title"
                    className="text-base font-semibold leading-snug text-slate-900"
                  >
                    {roomsInPropertyDialog[0]?.propertyName ??
                      dialogPropertyPin?.name ??
                      "Dormitory"}
                  </CardTitle>
                  <p
                    id="browse-property-dialog-location"
                    className="mt-1 text-xs leading-relaxed text-slate-700"
                  >
                    {roomsInPropertyDialog[0]
                      ? [
                          roomsInPropertyDialog[0].propertyAddress,
                          roomsInPropertyDialog[0].propertyCity,
                        ]
                          .filter(Boolean)
                          .join(", ") || roomsInPropertyDialog[0].location
                      : dialogPropertyPin?.address &&
                          dialogPropertyPin.address !== "—"
                        ? dialogPropertyPin.address
                        : "—"}
                  </p>
                  {roomsInPropertyDialog[0]?.reviewSummary.count > 0 &&
                    roomsInPropertyDialog[0]?.reviewSummary.avg != null && (
                      <div className="mt-2 inline-flex items-center gap-1.5 rounded-md bg-amber-50 px-2 py-1 text-sm font-semibold text-slate-900">
                        <span>{roomsInPropertyDialog[0].reviewSummary.avg.toFixed(1)}</span>
                        <Star className="h-4 w-4 fill-yellow-400 text-yellow-500" aria-hidden="true" />
                        <span className="text-xs font-normal text-slate-600">
                          ({roomsInPropertyDialog[0].reviewSummary.count} reviews)
                        </span>
                      </div>
                    )}
                </div>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="h-8 shrink-0 text-xs"
                  onClick={() => setRoomsDialogPropertyId(null)}
                >
                  Close
                </Button>
              </div>
            </CardHeader>
            <CardContent className="min-h-0 flex-1 space-y-3 overflow-y-auto p-4 pt-3 text-xs">
              {roomsInPropertyDialog.length === 0 ? (
                <p className="rounded-md border border-dashed border-slate-200 bg-muted/30 px-3 py-6 text-center text-muted-foreground">
                  No listed rooms for this property in browse results yet. The
                  landlord can post a room listing from{" "}
                  <span className="font-medium text-slate-700">Rooms</span> for
                  this building.
                </p>
              ) : (
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-3">
                  {roomsInPropertyDialog.map((dorm) => (
                    <Card
                      key={dorm.id}
                      className="flex flex-col overflow-hidden border border-gray-300 bg-white"
                    >
                      <div className="relative aspect-[4/2] w-full shrink-0 overflow-hidden bg-slate-200">
                        {dorm.images[0] || dorm.propertyCoverImageUrl ? (
                          <img
                            src={
                              dorm.images[0] ??
                              dorm.propertyCoverImageUrl ??
                              ""
                            }
                            alt=""
                            className="h-full w-full object-cover"
                          />
                        ) : (
                          <div className="flex h-full min-h-[4.5rem] w-full items-center justify-center text-[0.65rem] text-muted-foreground">
                            No photo
                          </div>
                        )}
                      </div>
                      <CardContent className="flex flex-1 flex-col gap-0 p-3 pt-2">
                        <p className="line-clamp-2 font-semibold leading-tight text-slate-900">
                          {dorm.name}
                        </p>
                        <p className="line-clamp-2 text-[0.65rem] leading-snug text-muted-foreground">
                          {dorm.location}
                        </p>
                        <p className="font-semibold tabular-nums text-orange-600">
                          ₱{dorm.price.toLocaleString()}
                          <span className="text-[0.65rem] font-normal text-slate-600">
                            {" "}
                            / month
                          </span>
                        </p>
                        <p className="text-[0.65rem] text-slate-600">
                          {occupancyLine(dorm)}
                        </p>
                        <div className="flex flex-wrap gap-1">
                          {dorm.amenities.slice(0, 4).map((amenity) => (
                            <Badge
                              key={amenity}
                              variant="muted"
                              className="px-1.5 py-0 text-[0.6rem]"
                            >
                              {amenity}
                            </Badge>
                          ))}
                        </div>
                        <div className="mt-auto flex flex-col gap-2 border-t border-slate-200 pt-3">
                          {dorm.myReservationStatus === "Pending" ? (
                            <Button
                              type="button"
                              className="h-8 w-full text-xs"
                              size="sm"
                              variant="secondary"
                              disabled
                            >
                              Sent booking request
                            </Button>
                          ) : dorm.myReservationStatus === "Confirmed" ? (
                            <Button
                              type="button"
                              className="h-8 w-full text-xs"
                              size="sm"
                              variant="secondary"
                              disabled
                            >
                              Booking confirmed
                            </Button>
                          ) : (
                            <Button
                              type="button"
                              className="h-8 w-full bg-orange-500 text-xs font-semibold text-white hover:bg-orange-600"
                              size="sm"
                              onClick={async () => {
                                setSelectedDorm(dorm);
                                setRentalType("Bedspace");
                                setPartnerName("");
                                setPartnerGender("");
                                setSubmitError(null);
                                setRoomsDialogPropertyId(null);
                                setTermsLoading(true);
                                try {
                                  const res = await fetch(
                                    `/api/terms?propertyId=${encodeURIComponent(dorm.propertyId)}`,
                                    { credentials: "include" }
                                  );
                                  const json = await res.json();
                                  setTermsData(json.terms ?? null);
                                } catch {
                                  setTermsData(null);
                                } finally {
                                  setTermsLoading(false);
                                }
                                setShowTermsDialog(true);
                              }}
                            >
                              Book Now
                            </Button>
                          )}
                        </div>
                      </CardContent>
                    </Card>
                  ))}
                </div>
              )}
            </CardContent>
          </Card>
        </div>
      ) : null}

      {showTermsDialog && selectedDorm && (
        <div
          className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto overflow-x-hidden bg-black/40 px-4 py-6 sm:py-10"
          role="dialog"
          aria-modal="true"
          aria-labelledby="student-booking-terms-title"
        >
          <Card className="my-auto flex max-h-[min(85vh,800px)] w-full max-w-lg flex-col overflow-hidden border border-gray-300 bg-white">
            <CardHeader className="shrink-0 pb-2 border-b bg-muted/40">
              <CardTitle className="text-base">
                <span id="student-booking-terms-title">
                  {termsData?.title || "Terms &amp; conditions"}
                </span>
              </CardTitle>
              <p className="text-xs text-muted-foreground">
                Please read before booking {selectedDorm.name}.
              </p>
            </CardHeader>
            <CardContent className="min-h-0 flex-1 space-y-3 overflow-y-auto overscroll-contain pt-3 text-xs text-slate-700">
              {termsLoading ? (
                <p className="flex items-center gap-2 text-sm text-slate-500">
                  <Loader2 className="h-4 w-4 animate-spin" />
                  Loading terms…
                </p>
              ) : termsData ? (
                Object.entries(termsData.content).map(([key, value]) => (
                  <div key={key} className="space-y-1">
                    <p className="font-semibold text-slate-900">
                      {formatTermSectionLabel(key)}
                    </p>
                    <p className="whitespace-pre-line text-slate-700">
                      {value}
                    </p>
                  </div>
                ))
              ) : (
                <p className="text-slate-500">
                  No terms available for this property.
                </p>
              )}
            </CardContent>
            <CardFooter className="shrink-0 justify-end border-t bg-white p-3">
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="h-8 text-xs"
                onClick={() => {
                  setShowTermsDialog(false);
                  setSelectedDorm(null);
                }}
              >
                Cancel
              </Button>
              <Button
                type="button"
                size="sm"
                className="h-8 text-xs"
                onClick={() => {
                  setShowTermsDialog(false);
                  setReservationStep(1);
                  setMoveInDate("");
                  setLeaseEndDate("");
                  setShowDormDialog(true);
                }}
              >
                I agree — continue
              </Button>
            </CardFooter>
          </Card>
        </div>
      )}

      {showPriceDialog && (
        <div className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto overflow-x-hidden bg-black/40 px-4 py-6 sm:py-10">
          <Card className="w-full max-w-sm border border-gray-300 bg-white">
            <CardHeader>
              <CardTitle className="text-sm">
                Set Maximum Monthly Price
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-3">
              <div className="space-y-1">
                <label
                  htmlFor="max-price"
                  className="text-[0.75rem] font-medium text-slate-700"
                >
                  Max price (₱)
                </label>
                <Input
                  id="max-price"
                  type="number"
                  min={1000}
                  max={50000}
                  step={100}
                  value={draftMaxPrice}
                  onChange={(e) => setDraftMaxPrice(e.target.value)}
                  className="h-8 text-xs"
                />
              </div>
              <div className="flex justify-end gap-2">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="h-8 px-3 text-xs"
                  onClick={() => setShowPriceDialog(false)}
                >
                  Cancel
                </Button>
                <Button
                  type="button"
                  size="sm"
                  className="h-8 px-3 text-xs"
                  onClick={() => {
                    const parsed = Number(draftMaxPrice);
                    if (!Number.isNaN(parsed) && parsed > 0) {
                      setMaxPrice(parsed);
                    } else {
                      setMaxPrice(null);
                    }
                    setShowPriceDialog(false);
                  }}
                >
                  Apply
                </Button>
              </div>
            </CardContent>
          </Card>
        </div>
      )}

      {showDormDialog && selectedDorm && !landlordProfilePropertyId && (
        <div className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto overflow-x-hidden bg-black/40 px-4 py-6 sm:py-10">
          <Card
            className="my-auto flex max-h-[min(92vh,900px)] w-full max-w-4xl flex-col overflow-hidden border border-gray-300 bg-white shadow-lg"
            onClick={(e) => e.stopPropagation()}
          >
            <CardHeader className="shrink-0 border-b bg-muted/40 pb-3">
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0 flex-1">
                  <CardTitle className="text-base font-semibold text-slate-900">
                    {reservationStep === 1 && selectedDorm.name}
                    {reservationStep === 2 && "Rental Terms Summary"}
                    {reservationStep === 3 && "Confirm Reservation"}
                  </CardTitle>
                  {reservationStep === 1 && (
                    <p className="mt-1 text-xs text-muted-foreground">
                      {selectedDorm.location} • {selectedDorm.distance}
                    </p>
                  )}
                  {reservationStep === 2 && (
                    <p className="mt-1 text-xs text-muted-foreground">
                      Review the rental terms before continuing.
                    </p>
                  )}
                  {reservationStep === 3 && (
                    <p className="mt-1 text-xs text-muted-foreground">
                      Choose your move-in date and lease duration.
                    </p>
                  )}
                </div>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="h-7 shrink-0 px-2 text-[0.7rem]"
                  onClick={() => {
                    setShowDormDialog(false);
                    setReservationStep(1);
                  }}
                >
                  Close
                </Button>
              </div>
            </CardHeader>

            <CardContent className="min-h-0 flex-1 space-y-4 overflow-y-auto pt-3">
              {submitError && (
                <div className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-800">
                  {submitError}
                </div>
              )}

              {reservationStep === 1 && (
                <>
                  <div className="grid gap-5 lg:grid-cols-[minmax(0,1.75fr)_minmax(0,1fr)]">
                    <div className="space-y-2.5">
                      {(() => {
                        const galleryImages = getDormGalleryImages(selectedDorm);
                        const activeImage =
                          galleryImages[activeImageIndex] ?? galleryImages[0] ?? null;
                        return (
                          <>
                            <button
                              type="button"
                              className="group relative flex aspect-[4/3] min-h-[280px] max-h-[min(65vh,560px)] w-full items-center justify-center overflow-hidden rounded-lg border border-slate-200 bg-slate-100 text-left outline-none ring-offset-2 focus-visible:ring-2 focus-visible:ring-primary sm:min-h-[320px]"
                              onClick={() => {
                                if (activeImage) setLightboxUrl(activeImage);
                              }}
                              aria-label="View photo larger"
                              disabled={!activeImage}
                            >
                              {activeImage ? (
                                <img
                                  src={activeImage}
                                  alt={selectedDorm.name}
                                  className="h-full w-full object-contain transition duration-200 group-hover:brightness-[0.97]"
                                />
                              ) : (
                                <div className="flex h-full w-full items-center justify-center text-sm text-muted-foreground">
                                  No photo
                                </div>
                              )}
                              {activeImage ? (
                                <span className="pointer-events-none absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/50 to-transparent px-2 py-2 text-[0.65rem] font-medium text-white opacity-0 transition group-hover:opacity-100">
                                  Click to enlarge
                                </span>
                              ) : null}
                            </button>
                            {galleryImages.length > 1 ? (
                              <div className="flex flex-wrap gap-2">
                                {galleryImages.map((src, index) => (
                                  <button
                                    key={`${src}-${index}`}
                                    type="button"
                                    className={`relative h-20 w-28 shrink-0 overflow-hidden rounded-md border outline-none ring-offset-1 focus-visible:ring-2 focus-visible:ring-primary ${
                                      index === activeImageIndex
                                        ? "border-primary ring-2 ring-primary/30"
                                        : "border-slate-200"
                                    }`}
                                    onClick={() => setActiveImageIndex(index)}
                                    aria-label={`View photo ${index + 1}`}
                                    aria-pressed={index === activeImageIndex}
                                  >
                                    <img
                                      src={src}
                                      alt=""
                                      className="h-full w-full object-cover transition hover:brightness-95"
                                    />
                                  </button>
                                ))}
                              </div>
                            ) : null}
                          </>
                        );
                      })()}
                    </div>

                    <div className="space-y-3 text-sm text-slate-700">
                      <p className="text-lg font-semibold text-primary">
                        ₱{selectedDorm.price.toLocaleString()}{" "}
                        <span className="text-xs font-normal text-muted-foreground">
                          / month
                        </span>
                      </p>
                      <p className="text-xs text-muted-foreground">
                        Landlord:{" "}
                        <button
                          type="button"
                          className="font-medium text-sky-700 underline-offset-2 hover:underline"
                          onClick={() =>
                            setLandlordProfilePropertyId(
                              selectedDorm.propertyId
                            )
                          }
                        >
                          {selectedDorm.landlord}
                        </button>
                      </p>
                      <div className="rounded-md border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-700 space-y-1.5">
                        
                        <p>
                          <span className="text-muted-foreground">Building: </span>
                          {selectedDorm.propertyName}
                        </p>
                        {(selectedDorm.propertyAddress ||
                          selectedDorm.propertyCity) && (
                          <p>
                            <span className="text-muted-foreground">Address: </span>
                            {[
                              selectedDorm.propertyAddress,
                              selectedDorm.propertyCity,
                            ]
                              .filter(Boolean)
                              .join(", ")}
                          </p>
                        )}
                        {selectedDorm.propertyContactPhone ? (
                          <p>
                            <span className="text-muted-foreground">Contact: </span>
                            {selectedDorm.propertyContactPhone}
                          </p>
                        ) : null}
                        {selectedDorm.propertyDescription ? (
                          <p className="whitespace-pre-line border-t border-slate-200 pt-2 text-[0.7rem] leading-relaxed">
                            {selectedDorm.propertyDescription}
                          </p>
                        ) : null}
                      </div>
                      <p className="text-xs text-muted-foreground">
                        Occupancy:{" "}
                        <span className="font-medium text-slate-900">
                          {occupancyLine(selectedDorm)}
                        </span>
                        {selectedDorm.roomSizeLabel ? (
                          <>
                            <br />
                            Size:{" "}
                            <span className="font-medium text-slate-900">
                              {selectedDorm.roomSizeLabel}
                            </span>
                          </>
                        ) : null}
                      </p>
                      {showRoomDetailsAside(
                        selectedDorm.description,
                        selectedDorm.roomDetails
                      ) && selectedDorm.roomDetails ? (
                        <p className="text-xs text-slate-700 border-l-2 border-primary/30 pl-2">
                          {selectedDorm.roomDetails}
                        </p>
                      ) : null}
                      <p className="text-xs text-muted-foreground">
                        Document status:{" "}
                        <Badge variant="outline" className="text-[0.65rem]">
                          {selectedDorm.documentType}
                        </Badge>
                      </p>
                      <p className="whitespace-pre-line text-sm text-slate-700">
                        {selectedDorm.description}
                      </p>
                      <div>
                        <p className="mb-1 text-xs font-semibold text-slate-800">
                          Amenities
                        </p>
                        <div className="flex flex-wrap gap-1.5">
                          {selectedDorm.amenities.map((amenity) => (
                            <Badge
                              key={amenity}
                              variant="muted"
                              className="text-[0.7rem]"
                            >
                              {amenity}
                            </Badge>
                          ))}
                        </div>
                      </div>
                    </div>
                  </div>

                  <div className="space-y-2">
                    <p className="text-xs font-semibold text-slate-800">
                      Student Reviews
                    </p>
                    {dialogReviews.length === 0 ? (
                      <p className="text-[0.7rem] text-muted-foreground">
                        No reviews yet for this room.
                      </p>
                    ) : (
                      <div className="space-y-2 max-h-40 overflow-y-auto pr-1">
                        {dialogReviews.map((review) => (
                          <div
                            key={`${review.author}-${review.date}`}
                            className="rounded-md border border-slate-200 bg-slate-50 px-3 py-2"
                          >
                            <div className="flex items-center justify-between">
                              <p className="text-[0.7rem] font-semibold text-slate-800">
                                {review.author}
                              </p>
                              <p className="text-[0.65rem] text-muted-foreground">
                                {review.date}
                              </p>
                            </div>
                            <p className="mt-1 text-[0.7rem] text-slate-700">
                              {review.comment}
                            </p>
                            <p className="mt-1 text-[0.65rem] font-semibold text-amber-600">
                              {Array.from({ length: review.rating })
                                .map(() => "★")
                                .join("")}
                              {Array.from({ length: 5 - review.rating })
                                .map(() => "☆")
                                .join("")}
                            </p>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                </>
              )}

              {reservationStep === 2 && (
                <div className="space-y-3 text-sm text-slate-800">
                  <div className="space-y-2">
                    <p className="font-semibold">Choose how you want to rent</p>
                    <label className="flex cursor-pointer items-start gap-2 rounded-md border p-3">
                      <input
                        type="radio"
                        name="rentalType"
                        value="Bedspace"
                        checked={rentalType === "Bedspace"}
                        onChange={() => {
                          setRentalType("Bedspace");
                          setPartnerName("");
                          setPartnerGender("");
                        }}
                        disabled={(selectedDorm?.availableSlots ?? 0) < 1}
                      />
                      <span>
                        <span className="block font-medium">Bedspace (shared room)</span>
                        <span className="text-xs text-muted-foreground">
                          One bed · {selectedDorm?.availableSlots ?? 0} of{" "}
                          {selectedDorm?.capacity ?? 0} beds available
                        </span>
                      </span>
                    </label>
                    <label
                      className={`flex items-start gap-2 rounded-md border p-3 ${
                        (selectedDorm?.occupied ?? 0) > 0
                          ? "cursor-not-allowed opacity-50"
                          : "cursor-pointer"
                      }`}
                    >
                      <input
                        type="radio"
                        name="rentalType"
                        value="Whole room"
                        checked={rentalType === "Whole room"}
                        onChange={() => setRentalType("Whole room")}
                        disabled={(selectedDorm?.occupied ?? 0) > 0}
                      />
                      <span>
                        <span className="block font-medium">Whole room (private)</span>
                        <span className="text-xs text-muted-foreground">
                          Reserve all {selectedDorm?.capacity ?? 0} beds
                          {(selectedDorm?.occupied ?? 0) > 0
                            ? " · unavailable while any bed is occupied"
                            : ""}
                        </span>
                      </span>
                    </label>
                  </div>
                  {rentalType === "Whole room" && (
                    <div className="space-y-1">
                      <label
                        htmlFor="partner-name"
                        className="text-xs font-medium text-slate-800"
                      >
                        Partner&apos;s name <span className="text-red-600">*</span>
                      </label>
                      <Input
                        id="partner-name"
                        required
                        aria-required="true"
                        value={partnerName}
                        onChange={(event) => setPartnerName(event.target.value)}
                        className="h-9 text-sm"
                        placeholder="Enter partner's name"
                      />
                      <label
                        htmlFor="partner-gender"
                        className="text-xs font-medium text-slate-800"
                      >
                        Partner&apos;s gender <span className="text-red-600">*</span>
                      </label>
                      <select
                        id="partner-gender"
                        required
                        aria-required="true"
                        value={partnerGender}
                        onChange={(event) => setPartnerGender(event.target.value)}
                        className="h-9 w-full rounded-md border border-input bg-background px-3 text-sm"
                      >
                        <option value="">Select partner&apos;s gender</option>
                        <option value="Male">Male</option>
                        <option value="Female">Female</option>
                        <option value="Other">Other</option>
                      </select>
                    </div>
                  )}
                  <div className="space-y-1 text-sm">
                    <p>
                      <span className="font-semibold">
                        Monthly Rent ({rentalType === "Bedspace" ? "per bed" : "whole room"}):
                      </span>{" "}
                      ₱{selectedMonthlyRent.toLocaleString()}
                    </p>
                    <p>
                      <span className="font-semibold">
                        Advance Payment (1 Month):
                      </span>{" "}
                      ₱{selectedMonthlyRent.toLocaleString()}
                    </p>
                    <p>
                      <span className="font-semibold">
                        Security Deposit (1 Month):
                      </span>{" "}
                      ₱{selectedMonthlyRent.toLocaleString()}
                    </p>
                  </div>
                  <hr className="my-2 border-slate-200" />
                  <ul className="space-y-1 text-[0.7rem] text-slate-700">
                    <li>
                      <span className="font-semibold">Advance</span> = Applied
                      to your first month&apos;s rent.
                    </li>
                    <li>
                      <span className="font-semibold">Security deposit</span> =
                      Refundable at end of lease if terms are met.
                    </li>
                    <li>
                      Utilities may be billed separately per dorm policy.
                    </li>
                  </ul>
                </div>
              )}

              {reservationStep === 3 && (
                <div className="space-y-4 text-sm text-slate-700">
                  <div className="grid gap-3 md:grid-cols-2">
                    <div className="space-y-1">
                      <label
                        htmlFor="move-in-date"
                        className="text-[0.75rem] font-medium text-slate-800"
                      >
                        Move-in Date
                      </label>
                      <Input
                        id="move-in-date"
                        type="date"
                        className="h-8 text-xs"
                        value={moveInDate}
                        onChange={(e) => {
                          setMoveInDate(e.target.value);
                          if (leaseEndDate && leaseEndDate <= e.target.value) {
                            const next = new Date(`${e.target.value}T12:00:00`);
                            next.setMonth(next.getMonth() + 1);
                            next.setDate(next.getDate() - 1);
                            setLeaseEndDate(next.toISOString().slice(0, 10));
                          }
                        }}
                      />
                    </div>
                    <div className="space-y-1">
                      <label
                        htmlFor="lease-end-date"
                        className="text-[0.75rem] font-medium text-slate-800"
                      >
                        Lease End Date
                      </label>
                      <Input
                        id="lease-end-date"
                        type="date"
                        className="h-8 text-xs"
                        value={leaseEndDate}
                        min={moveInDate ? new Date(new Date(`${moveInDate}T12:00:00`).getTime() + 86400000).toISOString().slice(0, 10) : undefined}
                        onChange={(e) => setLeaseEndDate(e.target.value)}
                      />
                    </div>
                  </div>
                  {moveInDate && leaseEndDate && (() => {
                    const start = new Date(`${moveInDate}T12:00:00`);
                    const end = new Date(`${leaseEndDate}T12:00:00`);
                    const months = (end.getFullYear() - start.getFullYear()) * 12 + (end.getMonth() - start.getMonth()) + 1;
                    const safeMonths = Math.max(1, months);
                    return (
                      <div className="rounded-md border border-slate-200 bg-slate-50 px-3 py-2 text-xs">
                        <span className="font-semibold text-slate-800">
                          {safeMonths} {safeMonths === 1 ? 'month' : 'months'}
                        </span>
                        <span className="text-muted-foreground">
                          {" "}· Last day: {end.toLocaleDateString(undefined, { month: 'long', day: 'numeric', year: 'numeric' })}
                        </span>
                      </div>
                    );
                  })()}
                  <p className="text-[0.7rem] text-muted-foreground">
                    Final terms are subject to landlord confirmation.
                  </p>
                </div>
              )}

            </CardContent>

            <CardFooter className="shrink-0 justify-end gap-2 border-t bg-white pt-3">
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="h-8 px-3 text-xs"
                onClick={() => {
                  if (reservationStep === 1) {
                    setShowDormDialog(false);
                    setReservationStep(1);
                  } else {
                    setReservationStep(
                      (prev) => (prev - 1) as typeof reservationStep
                    );
                  }
                }}
              >
                {reservationStep === 1 ? "Cancel" : "Back"}
              </Button>
              {reservationStep < 3 ? (
                <Button
                  type="button"
                  size="sm"
                  className="h-8 px-3 text-xs"
                  disabled={
                    (reservationStep === 1 && !canBook) ||
                    (reservationStep === 2 &&
                      (!selectedRentalTypeAvailable ||
                        (rentalType === "Whole room" &&
                          (!partnerName.trim() || !partnerGender))))
                  }
                  onClick={() =>
                    setReservationStep(
                      (prev) => (prev + 1) as typeof reservationStep
                    )
                  }
                >
                  Next
                </Button>
              ) : (
                <Button
                  type="button"
                  size="sm"
                  className="h-8 px-3 text-xs"
                  disabled={!moveInDate || submitting || !canBook}
                  onClick={async () => {
                    if (!selectedDorm || !moveInDate || !leaseEndDate) return;
                    setSubmitError(null);
                    setSubmitting(true);
                    try {
                      const res = await fetch("/api/student/reservations", {
                        method: "POST",
                        credentials: "include",
                        headers: { "Content-Type": "application/json" },
                        body: JSON.stringify({
                          roomId: selectedDorm.id,
                          leaseStart: moveInDate,
                          leaseEnd: leaseEndDate,
                          rentalType,
                          partnerName:
                            rentalType === "Whole room" ? partnerName.trim() : null,
                          partnerGender:
                            rentalType === "Whole room" ? partnerGender : null,
                        }),
                      });
                      const j = (await res.json()) as { error?: string };
                      if (!res.ok) throw new Error(j.error ?? "Failed");
                      setShowDormDialog(false);
                      setReservationStep(1);
                      void loadListings();
                    } catch (e) {
                      setSubmitError(
                        e instanceof Error ? e.message : "Reservation failed"
                      );
                    } finally {
                      setSubmitting(false);
                    }
                  }}
                >
                  {submitting ? "Submitting…" : "Confirm Reservation"}
                </Button>
              )}
            </CardFooter>
          </Card>
        </div>
      )}

      {lightboxUrl ? (
        <div
          className="fixed inset-0 z-[100] flex items-center justify-center bg-black/92 p-4 sm:p-6"
          role="dialog"
          aria-modal="true"
          aria-label="Photo preview"
          onClick={() => setLightboxUrl(null)}
        >
          <button
            type="button"
            className="absolute right-3 top-3 z-10 rounded-full bg-white/10 p-2 text-white backdrop-blur transition hover:bg-white/20 sm:right-6 sm:top-6"
            onClick={(e) => {
              e.stopPropagation();
              setLightboxUrl(null);
            }}
            aria-label="Close preview"
          >
            <X className="h-5 w-5" />
          </button>
          <img
            src={lightboxUrl}
            alt=""
            className="max-h-[min(90vh,900px)] max-w-[min(100%,1200px)] object-contain shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          />
        </div>
      ) : null}

      {landlordProfilePropertyId ? (
        <LandlordProfileDialog
          propertyId={landlordProfilePropertyId}
          onClose={() => setLandlordProfilePropertyId(null)}
        />
      ) : null}
    </div>
  );
}
