import { useCallback, useState } from "react";
import {
  Alert,
  FlatList,
  Image,
  Linking,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import { useFocusEffect } from "expo-router";
import { AppModal as Modal, scheduleInputAboveKeyboard } from "@/components/keyboard-lift";
import { SelectField } from "@/components/select-field";
import {
  apiRequest,
  formatSignInError,
} from "@/lib/api";
import { pickImagesFromLibrary, uploadMobileImages } from "@/lib/landlord-rooms";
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

type ChecklistItem = { key: string; label: string; category: string };
type InspectionProofPhoto = {
  fileName: string;
  url: string;
  mimeType: string;
};
type Inspection = {
  accreditationRequestId: string;
  inspectionId: string | null;
  dormName: string;
  address: string;
  ownerName: string;
  ownerEmail: string;
  applicationStatus: string;
  scheduledFor: string | null;
  scheduleStatus: "upcoming" | "completed" | "overdue";
  result: string | null;
  notes: string;
  completedAt: string | null;
  checklist: Record<string, boolean>;
  isFollowupInspection: boolean;
  inspectionProofPhotos: InspectionProofPhoto[];
  followupDocuments?: { fileName: string; url: string; mimeType: string }[];
  canRecordResult: boolean;
};
type InspectionResponse = {
  schedules: Inspection[];
  checklistTemplate: ChecklistItem[];
};
type InspectionResult =
  | "Recommended for Approval"
  | "Rejected"
  | "Hold";

const resultOptions = [
  { value: "Recommended for Approval", label: "Recommended for Approval" },
  { value: "Rejected", label: "Rejected" },
  { value: "Hold", label: "On Hold" },
];

export default function StaffInspectionsScreen() {
  const { token } = useAuth();
  const [schedules, setSchedules] = useState<Inspection[]>([]);
  const [checklistTemplate, setChecklistTemplate] = useState<ChecklistItem[]>([]);
  const [selected, setSelected] = useState<Inspection | null>(null);
  const [result, setResult] =
    useState<InspectionResult>("Recommended for Approval");
  const [checklist, setChecklist] = useState<Record<string, boolean>>({});
  const [proofPhotos, setProofPhotos] = useState<InspectionProofPhoto[]>([]);
  const [proofPhotoFiles, setProofPhotoFiles] = useState<
    { uri: string; fileName: string; mimeType: string }[]
  >([]);
  const [notes, setNotes] = useState("");
  const [holdReason, setHoldReason] = useState("");
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!token) return;
    setError(null);
    const response = await apiRequest<InspectionResponse>(
      "/api/osa/inspections",
      { token }
    );
    setSchedules(response.schedules ?? []);
    setChecklistTemplate(response.checklistTemplate ?? []);
  }, [token]);

  useFocusEffect(
    useCallback(() => {
      void (async () => {
        setLoading(true);
        try {
          await load();
        } catch (e) {
          setError(formatSignInError(e));
        } finally {
          setLoading(false);
        }
      })();
    }, [load])
  );

  const openInspection = (row: Inspection) => {
    setSelected(row);
    setResult(
      row.result === "Rejected" || row.result === "Hold"
        ? row.result
        : "Recommended for Approval"
    );
    setChecklist({ ...row.checklist });
    setProofPhotos(row.inspectionProofPhotos ?? []);
    setProofPhotoFiles([]);
    setNotes(row.notes ?? "");
    setHoldReason(
      row.notes?.match(/^On hold:\s*(.*)$/m)?.[1]?.trim() ?? ""
    );
  };

  const submitResult = async () => {
    if (!token || !selected) return;
    if (result === "Hold" && !holdReason.trim()) {
      setError("Enter a reason for placing this application on hold.");
      return;
    }
    if (result === "Rejected" && !notes.trim()) {
      setError("Enter a reason for rejecting this application.");
      return;
    }
    if (
      result === "Recommended for Approval" &&
      checklistTemplate.some((item) => !checklist[item.key])
    ) {
      setError("Verify every checklist item before recommending approval.");
      return;
    }

    setSaving(true);
    setError(null);
    try {
      let updatedProofPhotos = proofPhotos;
      if (result !== "Rejected" && proofPhotoFiles.length > 0) {
        const urls = await uploadMobileImages(token, proofPhotoFiles);
        const uploadedPhotos = proofPhotoFiles.map((photo, index) => ({
          fileName: photo.fileName,
          mimeType: photo.mimeType,
          url: urls[index],
        }));
        updatedProofPhotos = [...proofPhotos, ...uploadedPhotos];
        setProofPhotos(updatedProofPhotos);
        setProofPhotoFiles([]);
      }

      await apiRequest("/api/osa/inspections", {
        method: "POST",
        token,
        body: {
          accreditationRequestId: selected.accreditationRequestId,
          result,
          checklist,
          notes,
          holdReason,
          proofPhotos: result === "Rejected" ? [] : updatedProofPhotos,
        },
      });
      setSelected(null);
      await load();
      Alert.alert("Inspection saved", "The inspection result was recorded.");
    } catch (e) {
      setError(formatSignInError(e));
    } finally {
      setSaving(false);
    }
  };

  if (loading && schedules.length === 0) return <CenteredLoader />;

  return (
    <Screen>
      <Title style={{ color: colors.brand }}>Inspections</Title>
      <Subtitle>Review schedules and record on-site results</Subtitle>
      {error ? <Text style={styles.error}>{error}</Text> : null}
      <FlatList
        data={schedules}
        keyExtractor={(row) => row.accreditationRequestId}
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
            <Text style={styles.meta}>No inspections scheduled.</Text>
          </Card>
        }
        renderItem={({ item }) => (
          <Card>
            <View style={styles.cardHeader}>
              <Text style={styles.name}>{item.dormName}</Text>
              <Badge
                label={
                  item.scheduleStatus === "completed"
                    ? "Completed"
                    : item.scheduleStatus === "overdue"
                      ? "Overdue"
                      : "Scheduled"
                }
                tone={
                  item.scheduleStatus === "completed"
                    ? "success"
                    : item.scheduleStatus === "overdue"
                      ? "danger"
                      : "warning"
                }
              />
            </View>
            <Text style={styles.meta}>{item.address}</Text>
            <Text style={styles.meta}>
              Landlord: {item.ownerName} · {item.ownerEmail}
            </Text>
            <Text style={styles.meta}>
              Date: {item.scheduledFor ?? "Not scheduled"}
            </Text>
            <Text style={styles.meta}>
              Result: {item.result ?? "Not recorded"}
            </Text>
            <View style={styles.cardAction}>
              <Button
                label={
                  item.canRecordResult
                    ? "Review inspection"
                    : "View inspection"
                }
                variant={item.canRecordResult ? "sky" : "outline"}
                onPress={() => openInspection(item)}
              />
            </View>
          </Card>
        )}
      />

      <Modal
        visible={!!selected}
        transparent
        animationType="slide"
        onRequestClose={() => setSelected(null)}
      >
        <View style={styles.modalOverlay}>
          <Card style={styles.modalCard}>
            <ScrollView keyboardShouldPersistTaps="handled">
              <Text style={styles.modalTitle}>Inspection checklist</Text>
              {selected ? (
                <>
                  <Text style={styles.meta}>
                    {selected.dormName} · {selected.address}
                  </Text>
                  {selected.ownerName ? (
                    <Text style={styles.meta}>
                      Landlord: {selected.ownerName}
                    </Text>
                  ) : null}
                </>
              ) : null}

              {(selected?.followupDocuments ?? []).length > 0 ? (
                <View style={styles.followupSection}>
                  <Text style={styles.fieldLabel}>
                    Documents added after the staff inspection hold
                  </Text>
                  {(selected?.followupDocuments ?? []).map((document) => {
                    const file = document.url.split("?")[0]?.toLowerCase() ?? "";
                    const isImage =
                      document.mimeType.startsWith("image/") ||
                      /\.(jpg|jpeg|png|webp|gif)$/.test(file);
                    return (
                      <View key={document.url} style={styles.followupCard}>
                        <Text style={styles.checklistLabel}>{document.fileName}</Text>
                        {isImage ? (
                          <Image
                            source={{ uri: document.url }}
                            style={styles.followupImage}
                            resizeMode="contain"
                            accessibilityLabel={document.fileName}
                          />
                        ) : (
                          <Pressable onPress={() => void Linking.openURL(document.url)}>
                            <Text style={styles.link}>Open document</Text>
                          </Pressable>
                        )}
                      </View>
                    );
                  })}
                </View>
              ) : null}

              {checklistTemplate.map((item) => (
                <Pressable
                  key={item.key}
                  style={[
                    styles.checklistItem,
                    (!selected?.canRecordResult ||
                      (selected.isFollowupInspection && checklist[item.key])) &&
                      styles.readOnlyItem,
                  ]}
                  disabled={
                    !selected?.canRecordResult ||
                    (selected.isFollowupInspection && checklist[item.key])
                  }
                  onPress={() =>
                    setChecklist((current) => ({
                      ...current,
                      [item.key]: !current[item.key],
                    }))
                  }
                >
                  <View
                    style={[
                      styles.checkbox,
                      checklist[item.key] && styles.checkboxChecked,
                    ]}
                  >
                    {checklist[item.key] ? (
                      <Text style={styles.checkmark}>✓</Text>
                    ) : null}
                  </View>
                  <View style={{ flex: 1 }}>
                    <Text style={styles.checklistLabel}>{item.label}</Text>
                    <Text style={styles.meta}>{item.category}</Text>
                  </View>
                </Pressable>
              ))}

              {proofPhotos.length > 0 ||
              (selected?.canRecordResult &&
                (result === "Hold" ||
                  result === "Recommended for Approval")) ? (
                <View style={styles.followupSection}>
                  <Text style={styles.fieldLabel}>Inspection proof photos</Text>
                  <Text style={styles.meta}>
                    Attach photos documenting the checklist and property condition.
                  </Text>
                  {proofPhotos.map((photo) => (
                    <View key={photo.url} style={styles.followupCard}>
                      <Text style={styles.checklistLabel}>{photo.fileName}</Text>
                      <Image
                        source={{ uri: photo.url }}
                        style={styles.followupImage}
                        resizeMode="contain"
                        accessibilityLabel={photo.fileName}
                      />
                    </View>
                  ))}
                  {selected?.canRecordResult &&
                  (result === "Hold" ||
                    result === "Recommended for Approval") ? (
                    <>
                      <Button
                        label="Attach inspection photos"
                        variant="outline"
                        onPress={() => {
                          void pickImagesFromLibrary(6).then((photos) => {
                            if (photos.length > 0) {
                              setProofPhotoFiles((current) => [
                                ...current,
                                ...photos,
                              ]);
                            }
                          });
                        }}
                      />
                      {proofPhotoFiles.map((photo, index) => (
                        <View
                          key={`${photo.uri}-${index}`}
                          style={styles.followupCard}
                        >
                          <Text style={styles.checklistLabel}>
                            {photo.fileName}
                          </Text>
                          <Image
                            source={{ uri: photo.uri }}
                            style={styles.followupImage}
                            resizeMode="contain"
                            accessibilityLabel={photo.fileName}
                          />
                        </View>
                      ))}
                    </>
                  ) : null}
                </View>
              ) : null}

              {selected?.canRecordResult ? (
                <>
                  <SelectField
                    label="Inspection result"
                    placeholder="Select result"
                    value={result}
                    options={resultOptions}
                    onChange={(value) => setResult(value as InspectionResult)}
                  />
                  {result === "Hold" ? (
                    <>
                      <Text style={styles.fieldLabel}>Reason for hold</Text>
                      <TextInput
                        value={holdReason}
                        onChangeText={setHoldReason}
                        onFocus={scheduleInputAboveKeyboard}
                        placeholder="Explain what needs to be addressed"
                        multiline
                        style={styles.textArea}
                      />
                    </>
                  ) : null}
                  <Text style={styles.fieldLabel}>Inspection notes</Text>
                  <TextInput
                    value={notes}
                    onChangeText={setNotes}
                    onFocus={scheduleInputAboveKeyboard}
                    placeholder="Add inspection notes"
                    multiline
                    style={styles.textArea}
                  />
                  {error ? <Text style={styles.error}>{error}</Text> : null}
                  <View style={styles.modalActions}>
                    <Button
                      label="Cancel"
                      variant="outline"
                      onPress={() => setSelected(null)}
                      disabled={saving}
                    />
                    <Button
                      label="Submit result"
                      variant="sky"
                      onPress={() => void submitResult()}
                      loading={saving}
                    />
                  </View>
                </>
              ) : (
                <>
                  <Text style={styles.fieldLabel}>
                    Result: {selected?.result ?? "Not recorded"}
                  </Text>
                  {selected?.notes ? (
                    <Text style={styles.meta}>{selected.notes}</Text>
                  ) : null}
                  <View style={styles.modalActions}>
                    <Button
                      label="Close"
                      variant="outline"
                      onPress={() => setSelected(null)}
                    />
                  </View>
                </>
              )}
            </ScrollView>
          </Card>
        </View>
      </Modal>
    </Screen>
  );
}

const styles = StyleSheet.create({
  error: { color: colors.red, fontSize: 13, marginTop: 8 },
  meta: { color: colors.muted, fontSize: 12, lineHeight: 18, marginTop: 4 },
  name: { color: colors.text, flex: 1, fontSize: 15, fontWeight: "600" },
  cardHeader: {
    alignItems: "flex-start",
    flexDirection: "row",
    gap: 8,
    justifyContent: "space-between",
  },
  cardAction: { marginTop: 12 },
  modalOverlay: {
    backgroundColor: "rgba(15,23,42,0.45)",
    flex: 1,
    justifyContent: "center",
    padding: 14,
  },
  modalCard: {
    maxHeight: "92%",
    width: "100%",
  },
  modalTitle: { color: colors.text, fontSize: 18, fontWeight: "700" },
  checklistItem: {
    alignItems: "center",
    borderBottomColor: colors.border,
    borderBottomWidth: StyleSheet.hairlineWidth,
    flexDirection: "row",
    gap: 10,
    paddingVertical: 10,
  },
  readOnlyItem: { opacity: 0.8 },
  checkbox: {
    alignItems: "center",
    borderColor: colors.border,
    borderRadius: 5,
    borderWidth: 1,
    height: 22,
    justifyContent: "center",
    width: 22,
  },
  checkboxChecked: { backgroundColor: colors.emerald, borderColor: colors.emerald },
  checkmark: { color: colors.white, fontSize: 15, fontWeight: "700" },
  checklistLabel: { color: colors.text, fontSize: 13, fontWeight: "500" },
  followupSection: { marginTop: 12 },
  followupCard: {
    borderColor: colors.border,
    borderRadius: 9,
    borderWidth: 1,
    marginTop: 8,
    padding: 8,
  },
  followupImage: {
    backgroundColor: colors.white,
    height: 160,
    marginTop: 8,
    width: "100%",
  },
  link: { color: colors.sky, fontSize: 13, fontWeight: "600", marginTop: 6 },
  fieldLabel: {
    color: colors.text,
    fontSize: 13,
    fontWeight: "600",
    marginBottom: 6,
    marginTop: 12,
  },
  textArea: {
    backgroundColor: colors.white,
    borderColor: colors.border,
    borderRadius: 9,
    borderWidth: 1,
    color: colors.text,
    minHeight: 76,
    padding: 10,
    textAlignVertical: "top",
  },
  modalActions: { flexDirection: "row", gap: 8, marginTop: 14 },
});
