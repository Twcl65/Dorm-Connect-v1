import { useCallback, useState } from "react";
import { FlatList, RefreshControl, StyleSheet, Text, View } from "react-native";
import { useFocusEffect } from "expo-router";
import { ReservationDetailModal } from "@/components/reservation-detail-modal";
import { InfoGrid } from "@/components/info-grid";
import {
  apiRequest,
  formatSignInError,
  type StudentReservation,
} from "@/lib/api";
import {
  Badge,
  Button,
  Card,
  CenteredLoader,
  Screen,
  Subtitle,
  Title,
  colors,
} from "@/components/ui";
import { useAuth } from "@/context/AuthContext";
import { formatLeaseEndLabel } from "@/lib/listing-utils";

type TabView = "reservations" | "history";

export default function ReservationsScreen() {
  const { token } = useAuth();
  const [items, setItems] = useState<StudentReservation[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [selected, setSelected] = useState<StudentReservation | null>(null);
  const [activeTab, setActiveTab] = useState<TabView>("reservations");
  const [historyItems, setHistoryItems] = useState<
    Array<{
      id: string;
      reservationId: string;
      tenantName: string;
      roomNo: string;
      propertyName: string;
      leaseStart: string;
      leaseEnd: string;
      moveOutDate: string;
      status: string;
      rentPaymentStatus: string;
      advanceAmount: number;
      depositAmount: number;
      balanceRemaining: number;
      endedBy: string;
      endedReason: string;
      endedAt: string;
    }>
  >([]);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [historyError, setHistoryError] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!token) return;
    setError(null);
    const res = await apiRequest<{ reservations: StudentReservation[] }>(
      "/api/student/reservations",
      { token }
    );
    const next = res.reservations ?? [];
    setItems(next);
    setSelected((prev) =>
      prev ? next.find((r) => r.id === prev.id) ?? prev : prev
    );
  }, [token]);

  const loadHistory = useCallback(async () => {
    if (!token) return;
    setHistoryError(null);
    setHistoryLoading(true);
    try {
      const res = await apiRequest<{
        history: Array<{
          id: string;
          reservationId: string;
          tenantName: string;
          roomNo: string;
          propertyName: string;
          leaseStart: string;
          leaseEnd: string;
          moveOutDate: string;
          status: string;
          rentPaymentStatus: string;
          advanceAmount: number;
          depositAmount: number;
          balanceRemaining: number;
          endedBy: string;
          endedReason: string;
          endedAt: string;
        }>;
      }>("/api/student/reservations/history", { token });
      setHistoryItems(res.history ?? []);
    } catch (e) {
      setHistoryError(formatSignInError(e));
      setHistoryItems([]);
    } finally {
      setHistoryLoading(false);
    }
  }, [token]);

  useFocusEffect(
    useCallback(() => {
      void (async () => {
        setLoading(true);
        try {
          if (activeTab === "reservations") {
            await load();
          } else {
            await loadHistory();
          }
        } catch (e) {
          setError(formatSignInError(e));
        } finally {
          setLoading(false);
        }
      })();
    }, [load, loadHistory, activeTab])
  );

  if (loading && items.length === 0 && historyItems.length === 0)
    return <CenteredLoader />;

  return (
    <Screen>
      <Title>My reservations</Title>
      <Subtitle>Active stays and move-out history</Subtitle>

      <View style={styles.tabRow}>
        <Button
          label="Reservations"
          variant={activeTab === "reservations" ? "sky" : "outline"}
          onPress={() => setActiveTab("reservations")}
        />
        <Button
          label="History"
          variant={activeTab === "history" ? "sky" : "outline"}
          onPress={() => setActiveTab("history")}
        />
      </View>

      {activeTab === "reservations" && error ? (
        <Text style={styles.error}>{error}</Text>
      ) : null}
      {activeTab === "history" && historyError ? (
        <Text style={styles.error}>{historyError}</Text>
      ) : null}

      {activeTab === "reservations" ? (
        <FlatList
          data={items}
          keyExtractor={(x) => x.id}
          refreshControl={
            <RefreshControl
              refreshing={refreshing}
              onRefresh={async () => {
                setRefreshing(true);
                try {
                  await load();
                } catch (e) {
                  setError(formatSignInError(e));
                } finally {
                  setRefreshing(false);
                }
              }}
            />
          }
          ListEmptyComponent={
            <Card>
              <Text style={styles.empty}>No active reservations yet.</Text>
            </Card>
          }
          renderItem={({ item }) => {
            const isCancelled = item.status === "Cancelled";
            const cancellationReason = item.notes?.trim();
            const stayLabel =
              item.status === "Pending"
                ? "Wait for landlord confirmation"
                : item.stayLabel ?? item.status;
            return (
            <Card>
              <InfoGrid
                rows={[
                  [
                    { label: "Dorm name", value: item.dorm },
                    { label: "Room #", value: `Room ${item.room}` },
                  ],
                  ...(!isCancelled
                    ? [[
                          {
                            label: "Lease duration",
                            value: `${item.leaseMonths} ${item.leaseMonths === 1 ? "month" : "months"}`,
                          },
                          {
                            label: "Move-out date",
                            value: item.leaseEndDate
                              ? formatLeaseEndLabel(item.leaseEndDate)
                              : "—",
                          },
                        ]]
                    : []),
                  ...(isCancelled || item.status === "Pending"
                    ? []
                    : [[
                        { label: "Stay", value: stayLabel },
                        { label: "Rent", value: item.rentLabel ?? "—" },
                      ]]),
                ]}
              />
              {isCancelled ? (
                <View style={styles.cancelledNotice}>
                  <Text style={styles.cancelledNoticeTitle}>
                    {cancellationReason
                      ? "Landlord has not approved your reservation."
                      : "Reservation cancelled."}
                  </Text>
                  {cancellationReason ? (
                    <Text style={styles.cancelledNoticeReason}>
                      <Text style={styles.cancelledNoticeTitle}>Reason: </Text>
                      {cancellationReason}
                    </Text>
                  ) : null}
                </View>
              ) : null}
              {item.status === "Pending" ? (
                <View style={styles.pendingStatusRow}>
                  <View style={styles.pendingStatus}>
                    <Text style={styles.pendingStatusLabel}>STATUS</Text>
                    <Text style={styles.pendingStatusValue}>Pending</Text>
                  </View>
                  <View style={styles.confirmationNotice}>
                    <Text style={styles.confirmationNoticeText}>
                      Wait for landlord confirmation
                    </Text>
                  </View>
                </View>
              ) : null}
              <View style={styles.badges}>
                {!isCancelled && item.status !== "Pending" ? (
                  <Badge
                    label={stayLabel}
                    tone={
                      item.status === "Approved" || item.status === "Active"
                        ? "success"
                        : item.status === "Cancelled"
                          ? "danger"
                          : "warning"
                    }
                  />
                ) : null}
                {!isCancelled && item.paymentSent ? (
                  <Badge label="Payment submitted" tone="success" />
                ) : null}
                {!isCancelled && item.leaseExtension?.status === "Pending" ? (
                  <Badge label="Extension pending" tone="warning" />
                ) : null}
              </View>
              <View style={styles.actions}>
                <Button
                  label="View details"
                  variant="sky"
                  onPress={() => setSelected(item)}
                />
              </View>
            </Card>
            );
          }}
        />
      ) : (
        <FlatList
          data={historyItems}
          keyExtractor={(x) => x.id}
          refreshControl={
            <RefreshControl
              refreshing={refreshing}
              onRefresh={async () => {
                setRefreshing(true);
                try {
                  await loadHistory();
                } catch (e) {
                  setHistoryError(formatSignInError(e));
                } finally {
                  setRefreshing(false);
                }
              }}
            />
          }
          ListEmptyComponent={
            <Card>
              <Text style={styles.empty}>
                {historyLoading ? "Loading history…" : "No move-out history yet."}
              </Text>
            </Card>
          }
          renderItem={({ item }) => (
            <Card>
              <InfoGrid
                rows={[
                  [
                    { label: "Dorm", value: item.propertyName },
                    { label: "Room", value: item.roomNo },
                  ],
                  [
                    { label: "Lease start", value: item.leaseStart },
                    { label: "Lease end", value: item.leaseEnd },
                  ],
                  [
                    { label: "Move-out date", value: item.moveOutDate || "—" },
                    {
                      label: "Ended",
                      value: item.endedAt
                        ? new Date(item.endedAt).toLocaleString()
                        : "—",
                    },
                  ],
                  [
                    {
                      label: "Advance",
                      value:
                        item.advanceAmount > 0
                          ? `₱${item.advanceAmount.toLocaleString()}`
                          : "—",
                    },
                    {
                      label: "Deposit",
                      value:
                        item.depositAmount > 0
                          ? `₱${item.depositAmount.toLocaleString()}`
                          : "—",
                    },
                  ],
                ]}
              />
              <View style={styles.badges}>
                <Badge
                  label={item.status}
                  tone={item.status === "MoveOut" ? "success" : "warning"}
                />
                <Badge
                  label={item.rentPaymentStatus || "—"}
                  tone={
                    item.rentPaymentStatus === "Paid"
                      ? "success"
                      : item.rentPaymentStatus === "Overdue"
                        ? "danger"
                        : "warning"
                  }
                />
              </View>
              {!!item.endedReason && (
                <Text style={styles.note}>Note: {item.endedReason}</Text>
              )}
            </Card>
          )}
        />
      )}

      <ReservationDetailModal
        visible={selected != null}
        reservation={selected}
        onClose={() => setSelected(null)}
        onChanged={() => {
          void load();
        }}
      />
    </Screen>
  );
}

const styles = StyleSheet.create({
  error: { color: "#dc2626", fontSize: 13, marginBottom: 8 },
  empty: { fontSize: 13, color: "#64748b" },
  tabRow: {
    flexDirection: "row",
    gap: 8,
    marginBottom: 12,
  },
  badges: { flexDirection: "row", flexWrap: "wrap", gap: 6, marginTop: 8 },
  pendingStatusRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 10,
    marginTop: 10,
  },
  pendingStatus: { flex: 1 },
  pendingStatusLabel: {
    fontSize: 11,
    fontWeight: "700",
    color: colors.muted,
    letterSpacing: 0.3,
  },
  pendingStatusValue: {
    fontSize: 14,
    fontWeight: "600",
    color: colors.text,
    marginTop: 3,
  },
  confirmationNotice: {
    flex: 1.4,
    alignItems: "center",
    justifyContent: "center",
    borderWidth: 1,
    borderColor: "#facc15",
    borderRadius: 10,
    backgroundColor: "#fefce8",
    paddingHorizontal: 10,
    paddingVertical: 8,
  },
  confirmationNoticeText: {
    color: "#854d0e",
    fontSize: 12,
    fontWeight: "700",
    textAlign: "center",
  },
  cancelledNotice: {
    marginTop: 10,
    borderWidth: 1,
    borderColor: "#fecaca",
    borderRadius: 10,
    backgroundColor: "#fef2f2",
    paddingHorizontal: 12,
    paddingVertical: 10,
  },
  cancelledNoticeTitle: {
    color: "#991b1b",
    fontSize: 12,
    fontWeight: "700",
  },
  cancelledNoticeReason: {
    color: "#991b1b",
    fontSize: 12,
    lineHeight: 18,
    marginTop: 4,
  },
  actions: { marginTop: 12 },
  note: { fontSize: 12, color: "#475569", marginTop: 8 },
});
