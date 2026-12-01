"use client";

import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { createClient } from "@/lib/supabase/client";
import { asRequestWorkflowClient } from "@/lib/requests/workflowClient";
import { useAuth } from "@/components/auth-provider";
import { useSessionDraft, useSessionFiles, useUnsavedChanges } from "@/hooks/useSessionDraft";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";

const categories = [
  { value: "maintenance_approval", label: "Maintenance and Repairs" },
] as const;

const priorities = [
  { value: "low", label: "Low" },
  { value: "medium", label: "Normal" },
  { value: "high", label: "High" },
  { value: "urgent", label: "Urgent" },
] as const;

export interface CreatedRequest {
  id: string;
  title: string;
  description: string;
  type: string;
  priority: string;
  status: "pending";
  notes: null;
  created_at: string;
  updated_at: string;
  organization_id: string;
  created_by: string;
  registered_by: string;
  registered_at: string;
  lifecycle_stage: "director_operations_review";
  workflow_stage: "director_operations";
  organizations?: { name: string } | null;
}

interface CreateRequestDraft {
  open: boolean;
  requestingAgency: string;
  requestingAgencyEdited: boolean;
  title: string;
  description: string;
  category: (typeof categories)[number]["value"];
  priority: (typeof priorities)[number]["value"];
}

const INITIAL_DRAFT: CreateRequestDraft = {
  open: false,
  requestingAgency: "",
  requestingAgencyEdited: false,
  title: "",
  description: "",
  category: "maintenance_approval",
  priority: "medium",
};

export function AgencyAdminCreateRequestDialog({
  onCreated,
}: {
  onCreated: (request: CreatedRequest) => void;
}) {
  const { user } = useAuth();
  const organizationId = user?.organizationId;
  const draftKey = `kadsamis:agency-request:${user?.id ?? "guest"}:${organizationId ?? "none"}`;
  const [draft, setDraft, clearDraft, draftReady] = useSessionDraft(draftKey, INITIAL_DRAFT);
  const [attachments, setAttachments, clearAttachments, filesReady] = useSessionFiles(draftKey);
  const [loadingAgency, setLoadingAgency] = useState(false);
  const [saving, setSaving] = useState(false);
  const agencyLookupRef = useRef<string | null>(null);
  const { open, requestingAgency, requestingAgencyEdited, title, description, category, priority } = draft;

  const updateDraft = <K extends keyof CreateRequestDraft>(key: K, value: CreateRequestDraft[K]) => {
    setDraft((current) => ({ ...current, [key]: value }));
  };
  const isDirty = requestingAgencyEdited || Boolean(title.trim() || description.trim()) ||
    category !== "maintenance_approval" || priority !== "medium" || attachments.length > 0;
  useUnsavedChanges(isDirty);

  useEffect(() => {
    if (!open || !organizationId || !draftReady || requestingAgency || agencyLookupRef.current === organizationId) return;
    let active = true;
    agencyLookupRef.current = organizationId;

    const loadAgencyName = async () => {
      setLoadingAgency(true);
      try {
        const supabase = createClient();
        if (!supabase) throw new Error("Supabase client not initialized");
        const { data, error } = await asRequestWorkflowClient(supabase)
          .from("organizations")
          .select("name")
          .eq("id", organizationId)
          .single();
        if (error) throw error;
        if (active) {
          setDraft((current) => current.requestingAgency
            ? current
            : { ...current, requestingAgency: data.name });
        }
      } catch (error) {
        agencyLookupRef.current = null;
        console.error("Unable to load requesting agency", error);
        if (active) toast.error("Unable to load your agency", {
          description: error instanceof Error ? error.message : "Try again later.",
        });
      } finally {
        if (active) setLoadingAgency(false);
      }
    };

    void loadAgencyName();
    return () => {
      active = false;
    };
  }, [open, organizationId, draftReady, requestingAgency, setDraft]);

  const submit = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!draftReady || !filesReady) return;
    setSaving(true);
    try {
      const supabase = createClient();
      if (!supabase) throw new Error("Supabase client not initialized");
      const { data: { session } } = await supabase.auth.getSession();
      if (!session?.access_token) throw new Error("Please sign in again to continue.");

      const body = new FormData();
      body.set("requestingAgency", requestingAgency);
      body.set("title", title);
      body.set("description", description);
      body.set("category", category);
      body.set("priority", priority);
      attachments.forEach((file) => body.append("attachments", file));

      const response = await fetch("/api/admin/requests", {
        method: "POST",
        credentials: "include",
        headers: { Authorization: `Bearer ${session.access_token}` },
        body,
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "Unable to register request.");

      onCreated(result.request as CreatedRequest);
      clearDraft();
      clearAttachments();
      if (result.notificationsSent === false) {
        toast.warning("Request registered, but Director of Operations could not be notified.");
      } else {
        toast.success("Request registered", {
          description: `Request ${String(result.request.id).slice(0, 8).toUpperCase()} sent to Director of Operations.`,
        });
      }
    } catch (error) {
      toast.error("Unable to register request", {
        description: error instanceof Error ? error.message : "Try again later.",
      });
    } finally {
      setSaving(false);
    }
  };

  const discardDraft = () => {
    if (isDirty && !window.confirm("Discard this unfinished request?")) return;
    clearDraft();
    clearAttachments();
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(nextOpen) => {
        if (!saving) updateDraft("open", nextOpen);
      }}
    >
      <DialogTrigger asChild>
        <Button type="button" disabled={!draftReady || !filesReady} className="bg-emerald-600 hover:bg-emerald-700">
          Add New Request
        </Button>
      </DialogTrigger>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>Register a new request</DialogTitle>
          <DialogDescription>
            Requests are registered by the Agency Administrator and routed to Director of Operations for review.
          </DialogDescription>
        </DialogHeader>
        <form onSubmit={submit} className="space-y-4">
          <div className="space-y-2">
            <Label htmlFor="requesting-agency">Requesting agency</Label>
            <Input
              id="requesting-agency"
              value={requestingAgency}
              onChange={(event) => setDraft((current) => ({
                ...current,
                requestingAgency: event.target.value,
                requestingAgencyEdited: true,
              }))}
              maxLength={200}
              required
              disabled={loadingAgency || saving || !draftReady}
            />
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-2">
              <Label htmlFor="request-category">Category</Label>
              <Select value={category} disabled={!draftReady || saving} onValueChange={(value) => updateDraft("category", value as typeof category)}>
                <SelectTrigger id="request-category" disabled={!draftReady || saving}><SelectValue /></SelectTrigger>
                <SelectContent>
                  {categories.map((option) => (
                    <SelectItem key={option.value} value={option.value}>{option.label}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-2">
              <Label htmlFor="request-priority">Priority</Label>
              <Select value={priority} disabled={!draftReady || saving} onValueChange={(value) => updateDraft("priority", value as typeof priority)}>
                <SelectTrigger id="request-priority" disabled={!draftReady || saving}><SelectValue /></SelectTrigger>
                <SelectContent>
                  {priorities.map((option) => (
                    <SelectItem key={option.value} value={option.value}>{option.label}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </div>
          <div className="space-y-2">
            <Label htmlFor="request-title">Request title</Label>
            <Input
              id="request-title"
              value={title}
              onChange={(event) => updateDraft("title", event.target.value)}
              maxLength={200}
              required
              disabled={!draftReady || saving}
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor="request-description">Description</Label>
            <Textarea
              id="request-description"
              value={description}
              onChange={(event) => updateDraft("description", event.target.value)}
              rows={5}
              required
              disabled={!draftReady || saving}
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor="request-attachments">Supporting documents and photographs</Label>
            <Input
              id="request-attachments"
              type="file"
              multiple
              accept=".jpg,.jpeg,.png,.webp,.pdf,.doc,.docx"
              onChange={(event) => {
                const selectedFiles = Array.from(event.target.files ?? []);
                setAttachments((current) => [...current, ...selectedFiles]);
                event.target.value = "";
              }}
              disabled={saving || !filesReady}
            />
            <p className="text-xs text-muted-foreground">
              Up to 8 files; 10 MB per file, 40 MB total. Draft attachments are saved in this browser.
            </p>
            {attachments.length > 0 && (
              <ul className="space-y-1 text-sm text-muted-foreground">
                {attachments.map((file, index) => <li key={`${file.name}-${file.size}-${index}`}>{file.name}</li>)}
              </ul>
            )}
          </div>
          <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" onClick={discardDraft} disabled={saving}>
              Cancel
            </Button>
            <Button type="submit" isLoading={saving} loadingText="Registering request" disabled={!draftReady || !filesReady}>
              Register Request
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
