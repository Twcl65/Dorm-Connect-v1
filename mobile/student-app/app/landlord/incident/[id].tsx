import { useLocalSearchParams, useRouter } from "expo-router";
import { useCallback, useState } from "react";
import {
  Image,
  KeyboardAvoidingView,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from "react-native";
import { useFocusEffect } from "expo-router";
import {
  apiRequest,
  formatSignInError,
  type LandlordIncident,
} from "@/lib/api";
import { resolveMediaUrl } from "@/lib/config";
import { pickImagesFromLibrary, uploadMobileImages } from "@/lib/landlord-rooms";
import {
  Badge,
  Button,
  Card,
  CenteredLoader,
  Input,
  Screen,
  colors,
} from "@/components/ui";
import { useAuth } from "@/context/AuthContext";

export default function IncidentDetailScreen() {
  const { token } = useAuth();
  const router = useRouter();
  const { id } = useLocalSearchParams<{ id: string }>();
  const [report, setReport] = useState<LandlordIncident | null>(null);
  const [loading, setLoading] = useState(true);
  const [updating, setUpdating] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [reply, setReply] = useState("");
  const [replyPhotoFiles, setReplyPhotoFiles] = useState<
    { uri: string; fileName: string; mimeType: string }[]
  >([]);

  const load = useCallback(async () => {
    if (!token || !id) return;
    const res = await apiRequest<{ reports: LandlordIncident[] }>(
      "/api/landlord/incidents",
      { token }
    );
    const found = (res.reports ?? []).find((r) => r.id === id) ?? null;
    setReport(found);
  }, [token, id]);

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

  const submitReply = async () => {
    if (!token || !id) return;
    const trimmed = reply.trim();
    if (!trimmed && replyPhotoFiles.length === 0) {
      setError("Write a reply or attach an image before sending.");
      return;
    }
    setUpdating(true);
    setError(null);
    try {
      const imageUrls =
        replyPhotoFiles.length > 0
          ? await uploadMobileImages(token, replyPhotoFiles)
          : [];
      await apiRequest(`/api/landlord/incidents/${id}`, {
        token,
        method: "PATCH",
        body: { reply: trimmed, imageUrls },
      });
      setReply("");
      setReplyPhotoFiles([]);
      await load();
    } catch (e) {
      setError(formatSignInError(e));
    } finally {
      setUpdating(false);
    }
  };

  const setStatus = async (status: "Acknowledged" | "Resolved") => {
    if (!token || !id) return;
    setUpdating(true);
    setError(null);
    try {
      await apiRequest(`/api/landlord/incidents/${id}`, {
        token,
        method: "PATCH",
        body: { status },
      });
      await load();
      if (status === "Resolved") router.back();
    } catch (e) {
      setError(formatSignInError(e));
    } finally {
      setUpdating(false);
    }
  };

  if (loading) return <CenteredLoader />;
  if (!report) {
    return (
      <Screen>
        <Text style={styles.error}>Incident not found.</Text>
      </Screen>
    );
  }

  return (
    <Screen>
      <KeyboardAvoidingView
        style={styles.flex}
        behavior={undefined}
      >
        <ScrollView keyboardShouldPersistTaps="handled">
          <View style={styles.top}>
            <Text style={styles.title}>{report.title}</Text>
            <Badge
              label={report.status}
              tone={
                report.status === "Resolved"
                  ? "success"
                  : report.status === "Acknowledged"
                    ? "warning"
                    : report.status === "Open"
                      ? "danger"
                      : "default"
              }
            />
          </View>
          <Text style={styles.meta}>
            {new Date(report.createdAt).toLocaleString()}
          </Text>
          <Text style={styles.meta}>
            {report.reporterName} · {report.propertyName ?? "—"} · Room{" "}
            {report.roomNo ?? "—"}
          </Text>

          <Card>
            <Text style={styles.label}>Student report</Text>
            <Text style={styles.body}>{report.description}</Text>
          </Card>

          {report.imageUrls.length > 0 ? (
            <Card>
              <Text style={styles.label}>Photos</Text>
              <ScrollView horizontal showsHorizontalScrollIndicator={false}>
                {report.imageUrls.map((url) => {
                  const uri = resolveMediaUrl(url);
                  if (!uri) return null;
                  return (
                    <Image key={url} source={{ uri }} style={styles.photo} />
                  );
                })}
              </ScrollView>
            </Card>
          ) : null}

          <Card>
            <Text style={styles.label}>Conversation</Text>
            {report.messages.length === 0 ? (
              <Text style={styles.meta}>No replies yet.</Text>
            ) : (
              report.messages.map((message) => (
                <View key={message.id} style={styles.message}>
                  <Text style={styles.label}>
                    {message.senderRole === "Landlord" ? "You" : "Tenant"} ·{" "}
                    {new Date(message.createdAt).toLocaleString()}
                  </Text>
                  {message.message ? (
                    <Text style={styles.body}>{message.message}</Text>
                  ) : null}
                  {message.imageUrls.map((url) => {
                    const uri = resolveMediaUrl(url);
                    return uri ? (
                      <Image key={url} source={{ uri }} style={styles.photo} />
                    ) : null;
                  })}
                </View>
              ))
            )}
          </Card>

          {report.status !== "Resolved" ? (
            <Card>
              <Text style={styles.label}>Reply to student</Text>
              <Input
                placeholder="Write your response to the student…"
                value={reply}
                onChangeText={setReply}
                multiline
                numberOfLines={4}
                style={styles.textArea}
                editable={!updating}
              />
              <Button
                label="Attach photos"
                variant="outline"
                onPress={() => {
                  void pickImagesFromLibrary(6).then((photos) => {
                    if (photos.length > 0) {
                      setReplyPhotoFiles((current) => [...current, ...photos]);
                    }
                  });
                }}
              />
              {replyPhotoFiles.map((photo, index) => (
                <View
                  key={`${photo.uri}-${index}`}
                  style={styles.photoPreview}
                >
                  <Image source={{ uri: photo.uri }} style={styles.photo} />
                  <Text style={styles.meta}>{photo.fileName}</Text>
                </View>
              ))}
              <View style={styles.actions}>
                <Button
                  label="Send reply"
                  variant="brand"
                  loading={updating}
                  onPress={() => void submitReply()}
                  disabled={!reply.trim() && replyPhotoFiles.length === 0}
                />
                {report.status !== "Acknowledged" ? (
                  <Button
                    label="Acknowledge"
                    variant="outline"
                    loading={updating}
                    onPress={() => void setStatus("Acknowledged")}
                  />
                ) : null}
                <Button
                  label="Mark as resolved"
                  variant="outline"
                  loading={updating}
                  onPress={() => void setStatus("Resolved")}
                />
              </View>
            </Card>
          ) : (
            <Text style={styles.meta}>
              Replies are closed because this incident is resolved.
            </Text>
          )}

          {error ? <Text style={styles.error}>{error}</Text> : null}
        </ScrollView>
      </KeyboardAvoidingView>
    </Screen>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  top: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "flex-start",
    gap: 8,
    marginBottom: 8,
  },
  title: { flex: 1, fontSize: 18, fontWeight: "700", color: colors.text },
  meta: { fontSize: 12, color: colors.muted, marginBottom: 4 },
  body: { fontSize: 14, color: colors.text, lineHeight: 21 },
  label: {
    fontSize: 12,
    fontWeight: "600",
    color: colors.muted,
    marginBottom: 8,
  },
  photo: {
    width: 120,
    height: 90,
    borderRadius: 8,
    marginRight: 8,
    backgroundColor: "#f1f5f9",
  },
  photoPreview: { flexDirection: "row", alignItems: "center", gap: 8 },
  message: { borderTopWidth: 1, borderTopColor: colors.border, paddingTop: 10, marginTop: 10 },
  textArea: {
    minHeight: 100,
    textAlignVertical: "top",
    paddingTop: 12,
  },
  error: { color: colors.red, fontSize: 13, marginVertical: 8 },
  actions: { gap: 10, marginTop: 12, marginBottom: 24 },
});
