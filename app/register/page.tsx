"use client";

import { FormEvent, useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Button } from "@/components/ui/button";
import { Loader2, UserPlus } from "lucide-react";

export default function RegisterPage() {
  const router = useRouter();
  const [fullName, setFullName] = useState("");
  const [role, setRole] = useState<"Student" | "Landlord">("Student");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [studentId, setStudentId] = useState("");
  const [course, setCourse] = useState("");
  const [fatherName, setFatherName] = useState("");
  const [motherName, setMotherName] = useState("");
  const [street, setStreet] = useState("");
  const [province, setProvince] = useState("");
  const [city, setCity] = useState("");
  const [zipCode, setZipCode] = useState("");
  const [contactPhone, setContactPhone] = useState("");
  const [emergencyName, setEmergencyName] = useState("");
  const [emergencyPhone, setEmergencyPhone] = useState("");
  const [profileFile, setProfileFile] = useState<File | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    setError(null);
    setSuccess(null);
    if (role === "Student" && !profileFile) {
      setError("Profile picture is required.");
      return;
    }
    setLoading(true);
    try {
      const form = new FormData();
      form.set("fullName", fullName);
      form.set("email", email);
      form.set("password", password);
      form.set("role", role);
      if (role === "Student") {
        form.set("studentId", studentId);
        form.set("course", course);
        form.set("fatherName", fatherName);
        form.set("motherName", motherName);
        form.set("street", street.trim());
        form.set("province", province.trim());
        form.set("city", city.trim());
        form.set("zipCode", zipCode.trim());
        form.set("contactPhone", contactPhone.trim());
        form.set("emergencyContactName", emergencyName);
        form.set("emergencyContactPhone", emergencyPhone);
        if (profileFile) form.set("profileImage", profileFile);
      }

      const res = await fetch("/api/auth/register", {
        method: "POST",
        body: form,
        credentials: "include",
      });
      const data = (await res.json()) as {
        ok?: boolean;
        redirect?: string;
        error?: string;
        message?: string;
        pendingApproval?: boolean;
      };
      if (!res.ok) {
        setError(data.error ?? "Registration failed.");
        return;
      }
      if (data.pendingApproval) {
        setSuccess(
          data.message ??
            "Your landlord registration was submitted. You can sign in after ICT approves and activates your account."
        );
        return;
      }
      if (data.redirect) {
        router.push(data.redirect);
        router.refresh();
      }
    } catch {
      setError("Network error. Try again.");
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen flex items-center justify-center bg-gradient-to-br from-slate-50 via-slate-100 to-slate-200 px-4 py-10">
      <Card className="w-full max-w-lg border-primary/10 shadow-lg">
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-lg">
            <span className="inline-flex h-8 w-8 items-center justify-center rounded-full bg-primary/10 text-primary">
              <UserPlus className="h-4 w-4" />
            </span>
            {role === "Student"
              ? "Student / tenant registration"
              : "Landlord registration"}
          </CardTitle>
          <CardDescription className="text-xs sm:text-sm">
            {role === "Student"
              ? "Create your DormConnect account. ICT will verify your details; you can browse accredited listings while pending, but booking opens only after verification."
              : "Create a landlord account. ICT must approve and activate your account before you can sign in."}
          </CardDescription>
        </CardHeader>
        <CardContent>
          <form onSubmit={(e) => void handleSubmit(e)} className="space-y-3">
            {success && (
              <div className="rounded-md border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs text-emerald-800">
                {success}{" "}
                <Link href="/login" className="font-medium underline">
                  Sign in
                </Link>
              </div>
            )}
            {error && (
              <div className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-800">
                {error}
              </div>
            )}
            <div className="grid gap-2 sm:grid-cols-2">
              <div className="space-y-1 sm:col-span-2">
                <Label htmlFor="role">Account type</Label>
                <select
                  id="role"
                  value={role}
                  onChange={(e) =>
                    setRole(
                      e.target.value === "Landlord" ? "Landlord" : "Student"
                    )
                  }
                  disabled={loading}
                  className="flex h-9 w-full rounded-md border border-input bg-background px-3 py-1 text-sm shadow-sm"
                >
                  <option value="Student">Student / Tenant</option>
                  <option value="Landlord">Landlord</option>
                </select>
              </div>
              <div className="space-y-1 sm:col-span-2">
                <Label htmlFor="fullName">Full name</Label>
                <Input
                  id="fullName"
                  value={fullName}
                  onChange={(e) => setFullName(e.target.value)}
                  required
                  disabled={loading}
                />
              </div>
              <div className="space-y-1 sm:col-span-2">
                <Label htmlFor="email">Email</Label>
                <Input
                  id="email"
                  type="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  required
                  disabled={loading}
                />
              </div>
              <div className="space-y-1 sm:col-span-2">
                <Label htmlFor="password">Password (8+ characters)</Label>
                <Input
                  id="password"
                  type="password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  required
                  minLength={8}
                  disabled={loading}
                />
              </div>
              {role === "Student" && (
                <>
                  <div className="space-y-1">
                    <Label htmlFor="studentId">Student ID</Label>
                    <Input
                      id="studentId"
                      value={studentId}
                      onChange={(e) => setStudentId(e.target.value)}
                      required
                      disabled={loading}
                    />
                  </div>
                  <div className="space-y-1">
                    <Label htmlFor="course">Course</Label>
                    <Input
                      id="course"
                      value={course}
                      onChange={(e) => setCourse(e.target.value)}
                      required
                      disabled={loading}
                    />
                  </div>
                  <div className="space-y-1">
                    <Label htmlFor="fatherName">Father name</Label>
                    <Input
                      id="fatherName"
                      value={fatherName}
                      onChange={(e) => setFatherName(e.target.value)}
                      required
                      disabled={loading}
                    />
                  </div>
                  <div className="space-y-1">
                    <Label htmlFor="motherName">Mother name</Label>
                    <Input
                      id="motherName"
                      value={motherName}
                      onChange={(e) => setMotherName(e.target.value)}
                      required
                      disabled={loading}
                    />
                  </div>
                  <div className="space-y-1 sm:col-span-2">
                    <p className="text-sm font-medium">Home address</p>
                  </div>
                  <div className="space-y-1 sm:col-span-2">
                    <Label htmlFor="street">Street</Label>
                    <Input
                      id="street"
                      value={street}
                      onChange={(e) => setStreet(e.target.value)}
                      required
                      disabled={loading}
                      maxLength={120}
                      autoComplete="address-line1"
                      placeholder="House number and street"
                    />
                  </div>
                  <div className="space-y-1">
                    <Label htmlFor="province">Province</Label>
                    <Input
                      id="province"
                      value={province}
                      onChange={(e) => setProvince(e.target.value)}
                      required
                      disabled={loading}
                      maxLength={80}
                      autoComplete="address-level1"
                    />
                  </div>
                  <div className="space-y-1">
                    <Label htmlFor="city">City</Label>
                    <Input
                      id="city"
                      value={city}
                      onChange={(e) => setCity(e.target.value)}
                      required
                      disabled={loading}
                      maxLength={80}
                      autoComplete="address-level2"
                    />
                  </div>
                  <div className="space-y-1">
                    <Label htmlFor="zipCode">ZIP Code</Label>
                    <Input
                      id="zipCode"
                      value={zipCode}
                      onChange={(e) => setZipCode(e.target.value)}
                      required
                      disabled={loading}
                      maxLength={4}
                      inputMode="numeric"
                      pattern="[0-9]{4}"
                      autoComplete="postal-code"
                      placeholder="e.g. 9000"
                    />
                  </div>
                  <div className="space-y-1">
                    <Label htmlFor="contactPhone">Contact number</Label>
                    <Input
                      id="contactPhone"
                      type="tel"
                      value={contactPhone}
                      onChange={(e) => setContactPhone(e.target.value)}
                      disabled={loading}
                      maxLength={32}
                      autoComplete="tel"
                      placeholder="Your phone number"
                    />
                  </div>
                  <div className="space-y-1">
                    <Label htmlFor="ecName">Emergency contact name</Label>
                    <Input
                      id="ecName"
                      value={emergencyName}
                      onChange={(e) => setEmergencyName(e.target.value)}
                      required
                      disabled={loading}
                    />
                  </div>
                  <div className="space-y-1">
                    <Label htmlFor="ecPhone">Emergency contact phone</Label>
                    <Input
                      id="ecPhone"
                      value={emergencyPhone}
                      onChange={(e) => setEmergencyPhone(e.target.value)}
                      required
                      disabled={loading}
                    />
                  </div>
                  <div className="space-y-1 sm:col-span-2">
                    <Label htmlFor="profile">Profile picture</Label>
                    <Input
                      id="profile"
                      type="file"
                      accept="image/jpeg,image/png,image/webp,image/gif"
                      onChange={(e) =>
                        setProfileFile(e.target.files?.[0] ?? null)
                      }
                      disabled={loading}
                      required
                    />
                  </div>
                </>
              )}
            </div>
            <Button type="submit" className="w-full" disabled={loading}>
              {loading ? (
                <>
                  <Loader2 className="mr-2 h-4 w-4 animate-spin inline" />
                  Creating account…
                </>
              ) : (
                "Register"
              )}
            </Button>
            <p className="text-center text-xs text-muted-foreground">
              Already have an account?{" "}
              <Link href="/login" className="text-primary underline">
                Sign in
              </Link>
            </p>
          </form>
        </CardContent>
      </Card>
    </div>
  );
}
