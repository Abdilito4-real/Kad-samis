"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { useTheme } from "next-themes";
import { toast } from "sonner";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { ResponsiveGrid } from "@/components/layout/ResponsiveGrid";
import { MetricCard } from "@/components/layout/MetricCard";
import { Sun, Moon, User as UserIcon, KeyRound, LayoutDashboard, Save, ShieldCheck, ArrowLeft, Eye, EyeOff } from "lucide-react";
import { useAuth } from "@/components/auth-provider";
import { createClient } from "@/lib/supabase/client";
import { displayIdentity } from "@/lib/displayIdentity";
import { PushNotificationsCard } from "@/components/notifications/PushNotificationsCard";
import { PasskeysCard } from "@/components/settings/PasskeysCard";
import { cn } from "@/lib/utils";
import { canViewOverview } from "@/lib/roleLanding";

const USERNAME_ROLES = new Set(["super_admin", "operational_manager"]);

const formatRole = (role: string | null | undefined) =>
  (role || "read_only_user").replace(/_/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());

const DEFAULT_VIEW_KEY = "kadsamis-default-view";

export default function SettingsPage() {
  const router = useRouter();
  const { user, refreshProfile } = useAuth();
  const { theme, setTheme } = useTheme();
  const [mounted, setMounted] = useState(false);

  const usesUsername = user?.roleId ? USERNAME_ROLES.has(user.roleId) : false;
  const canChooseDashboard = canViewOverview(user?.roleId);
  const [username, setUsername] = useState("");
  const [savingUsername, setSavingUsername] = useState(false);

  const [defaultView, setDefaultView] = useState("dashboard");

  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [showCurrentPassword, setShowCurrentPassword] = useState(false);
  const [showNewPassword, setShowNewPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);
  const [changingPassword, setChangingPassword] = useState(false);

  useEffect(() => {
    setMounted(true);
    const stored = window.localStorage.getItem(DEFAULT_VIEW_KEY);
    if (canChooseDashboard && stored) setDefaultView(stored);
    else if (!canChooseDashboard) setDefaultView("dashboard");
  }, [canChooseDashboard]);

  useEffect(() => {
    setUsername(user?.username ?? "");
  }, [user?.username]);

  const handleSaveUsername = async () => {
    if (!user) return;
    if (!username.trim()) {
      toast.error("Username can't be empty");
      return;
    }

    setSavingUsername(true);
    try {
      const supabase = createClient();
      if (!supabase) throw new Error("Supabase client not initialized");
      const { data: { session } } = await supabase.auth.getSession();
      if (!session) throw new Error("No authenticated session");

      const response = await fetch(`/api/admin/profiles/${user.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${session.access_token}` },
        body: JSON.stringify({ username: username.trim() }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Failed to save username");

      await refreshProfile();
      toast.success("Username saved");
    } catch (err: any) {
      toast.error(err?.message || "Failed to save username");
    } finally {
      setSavingUsername(false);
    }
  };

  const handleDefaultViewChange = (value: string) => {
    if (value === "dashboard" && !canChooseDashboard) {
      toast.error("Only admins can use the dashboard overview");
      return;
    }
    setDefaultView(value);
    window.localStorage.setItem(DEFAULT_VIEW_KEY, value);
    toast.success("Landing page updated", { description: "Applies the next time you sign in." });
  };

  const handleChangePassword = async () => {
    if (newPassword.length < 8) {
      toast.error("New password must be at least 8 characters");
      return;
    }
    if (newPassword !== confirmPassword) {
      toast.error("Passwords don't match");
      return;
    }

    setChangingPassword(true);
    try {
      const supabase = createClient();
      if (!supabase) throw new Error("Supabase client not initialized");

      // Re-authenticate with the current password first — updateUser alone
      // would let anyone with a live session change the password without
      // proving they know the current one.
      if (user?.email) {
        const { error: reauthError } = await supabase.auth.signInWithPassword({
          email: user.email,
          password: currentPassword,
        });
        if (reauthError) throw new Error("Current password is incorrect");
      }

      const { error } = await supabase.auth.updateUser({ password: newPassword });
      if (error) throw error;

      setCurrentPassword("");
      setNewPassword("");
      setConfirmPassword("");
      setShowCurrentPassword(false);
      setShowNewPassword(false);
      setShowConfirmPassword(false);
      toast.success("Password updated");
    } catch (err: any) {
      toast.error(err?.message || "Failed to update password");
    } finally {
      setChangingPassword(false);
    }
  };

  return (
    <div className="space-y-6">
      <div>
        <Button type="button" variant="outline" size="sm" onClick={() => router.back()} className="mb-4 gap-2">
          <ArrowLeft className="h-4 w-4" />
          Back
        </Button>
        <h1 className="text-2xl font-bold tracking-tight sm:text-3xl">Settings</h1>
        <p className="text-muted-foreground">Manage your profile, appearance, and account security.</p>
      </div>

      <ResponsiveGrid cols={{ base: 1, md: 3, xl: 3 }}>
        <MetricCard title="Role" value={formatRole(user?.roleId)} icon={ShieldCheck} />
        <MetricCard
          title="Theme"
          value={mounted ? (theme === "dark" ? "Dark" : "Light") : "—"}
          icon={mounted && theme === "dark" ? Moon : Sun}
        />
        <MetricCard
          title="Signed in as"
          value={user ? displayIdentity({ email: user.email, username: user.username, role: user.roleId }) : "—"}
          icon={UserIcon}
        />
      </ResponsiveGrid>

      {/* Profile */}
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2"><UserIcon className="h-4 w-4" /> Profile</CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-2">
              <Label>Email address</Label>
              <Input value={user?.email ?? ""} disabled readOnly />
              <p className="text-xs text-muted-foreground">Your email is your sign-in credential and cannot be changed here.</p>
            </div>
            {usesUsername && (
              <div className="space-y-2">
                <Label htmlFor="settings-username">Username</Label>
                <div className="flex gap-2">
                  <Input
                    id="settings-username"
                    value={username}
                    onChange={(e) => setUsername(e.target.value)}
                    placeholder="Set a username"
                  />
                  <Button
                    onClick={handleSaveUsername}
                    disabled={username.trim() === (user?.username ?? "")}
                    isLoading={savingUsername}
                    loadingText="Save"
                    className="shrink-0 gap-2"
                  >
                    <Save className="h-4 w-4" />
                    Save
                  </Button>
                </div>
                <p className="text-xs text-muted-foreground">
                  Shown across Kadsamis instead of your email, since {formatRole(user?.roleId).toLowerCase()} accounts are identified by username.
                </p>
              </div>
            )}
          </div>
        </CardContent>
      </Card>

      {/* Appearance */}
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2"><Sun className="h-4 w-4" /> Appearance</CardTitle>
        </CardHeader>
        <CardContent>
          <div className="flex items-center justify-between rounded-2xl border border-border bg-background/70 p-4">
            <div>
              <p className="font-medium">Theme</p>
              <p className="text-sm text-muted-foreground">Light is the default for every new sign-in — switch anytime, it stays remembered on this device.</p>
            </div>
            <div className="inline-flex rounded-xl border border-border bg-muted/40 p-1">
              <button
                type="button"
                onClick={() => setTheme("light")}
                className={cn(
                  "flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-sm font-medium transition",
                  mounted && theme === "light" ? "bg-background text-foreground shadow-sm" : "text-muted-foreground"
                )}
              >
                <Sun className="h-4 w-4" /> Light
              </button>
              <button
                type="button"
                onClick={() => setTheme("dark")}
                className={cn(
                  "flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-sm font-medium transition",
                  mounted && theme === "dark" ? "bg-background text-foreground shadow-sm" : "text-muted-foreground"
                )}
              >
                <Moon className="h-4 w-4" /> Dark
              </button>
            </div>
          </div>
        </CardContent>
      </Card>

      {/* Notifications */}
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2"><LayoutDashboard className="h-4 w-4" /> {canChooseDashboard ? "Notifications & landing page" : "Notifications"}</CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          <PushNotificationsCard />
          {canChooseDashboard && (
            <div className="flex flex-col gap-3 rounded-2xl border border-border bg-background/70 p-4 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <p className="font-medium">Landing page after sign-in</p>
              <p className="text-sm text-muted-foreground">Where Kadsamis takes you right after you log in.</p>
            </div>
            <Select value={defaultView} onValueChange={handleDefaultViewChange}>
              <SelectTrigger className="w-full sm:w-48">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="dashboard">Dashboard</SelectItem>
                <SelectItem value="assets">Assets</SelectItem>
                <SelectItem value="requests">Requests</SelectItem>
              </SelectContent>
            </Select>
            </div>
          )}
        </CardContent>
      </Card>

      {/* Biometric sign-in */}
      <PasskeysCard />

      {/* Security */}
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2"><KeyRound className="h-4 w-4" /> Security</CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          <p className="text-sm text-muted-foreground">Change your password. You will need to confirm your current one first.</p>
          <div className="grid gap-4 sm:grid-cols-3">
            <div className="space-y-2">
              <Label htmlFor="current-password">Current password</Label>
              <div className="relative">
                <Input
                  id="current-password"
                  type={showCurrentPassword ? "text" : "password"}
                  value={currentPassword}
                  onChange={(e) => setCurrentPassword(e.target.value)}
                  autoComplete="current-password"
                  className="pr-10"
                />
                <button
                  type="button"
                  onClick={() => setShowCurrentPassword((visible) => !visible)}
                  className="absolute right-2 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground"
                  aria-label={showCurrentPassword ? "Hide current password" : "Show current password"}
                  aria-pressed={showCurrentPassword}
                >
                  {showCurrentPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                </button>
              </div>
            </div>
            <div className="space-y-2">
              <Label htmlFor="new-password">New password</Label>
              <div className="relative">
                <Input
                  id="new-password"
                  type={showNewPassword ? "text" : "password"}
                  value={newPassword}
                  onChange={(e) => setNewPassword(e.target.value)}
                  autoComplete="new-password"
                  className="pr-10"
                />
                <button
                  type="button"
                  onClick={() => setShowNewPassword((visible) => !visible)}
                  className="absolute right-2 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground"
                  aria-label={showNewPassword ? "Hide new password" : "Show new password"}
                  aria-pressed={showNewPassword}
                >
                  {showNewPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                </button>
              </div>
            </div>
            <div className="space-y-2">
              <Label htmlFor="confirm-password">Confirm new password</Label>
              <div className="relative">
                <Input
                  id="confirm-password"
                  type={showConfirmPassword ? "text" : "password"}
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                  autoComplete="new-password"
                  className="pr-10"
                />
                <button
                  type="button"
                  onClick={() => setShowConfirmPassword((visible) => !visible)}
                  className="absolute right-2 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground"
                  aria-label={showConfirmPassword ? "Hide confirmation password" : "Show confirmation password"}
                  aria-pressed={showConfirmPassword}
                >
                  {showConfirmPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                </button>
              </div>
            </div>
          </div>
          <Button
            onClick={handleChangePassword}
            disabled={!currentPassword || !newPassword || !confirmPassword}
            isLoading={changingPassword}
            loadingText="Update password"
            className="gap-2"
          >
            <KeyRound className="h-4 w-4" />
            Update password
          </Button>
        </CardContent>
      </Card>
    </div>
  );
}
