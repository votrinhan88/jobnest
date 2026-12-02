"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useToast } from "@/shared/ui/toast";

export default function ProfilePage() {
  const [profiles, setProfiles] = useState<string[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(false);
  const [active, setActive] = useState<string | null>(null);
  const [newName, setNewName] = useState("");
  const [creating, setCreating] = useState(false);
  const [switching, setSwitching] = useState<string | null>(null);
  const [deleting, setDeleting] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null);
  const [editing, setEditing] = useState<string | null>(null);
  const [editName, setEditName] = useState("");
  const [editAutosave, setEditAutosave] = useState(true);
  const editCard = useRef<HTMLLIElement>(null);
  const renameInput = useRef<HTMLInputElement>(null);
  const editFetchController = useRef<AbortController | null>(null);
  const [renaming, setRenaming] = useState(false);
  const showToast = useToast();
  const notify = useCallback((kind: "success" | "error", msg: string) => {
    showToast({ kind, message: msg });
  }, [showToast]);

  const load = useCallback(() => fetch("/api/profiles")
    .then(async (res) => {
      if (!res.ok) throw new Error("Could not load profiles");
      const data: { profiles: string[]; active: string | null } = await res.json();
      setProfiles(data.profiles);
      setActive(data.active);
    })
    .catch(() => setLoadError(true))
    .finally(() => setLoading(false)), []);

  useEffect(() => { void load(); }, [load]);

  useEffect(() => {
    const pending = sessionStorage.getItem("profile_notif");
    if (pending) {
      sessionStorage.removeItem("profile_notif");
      try {
        const parsed = JSON.parse(pending);
        notify(parsed.kind, parsed.msg);
      } catch {}
    }
  }, [notify]);

  useEffect(() => {
    if (editing) renameInput.current?.focus();
  }, [editing]);

  useEffect(() => {
    if (!editing) return;
    const outside = (event: PointerEvent) => {
      if (!editCard.current?.contains(event.target as Node)) cancelEdit();
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      editCard.current?.querySelector<HTMLButtonElement>('[aria-label="Rename profile"]')?.focus();
      cancelEdit();
    };
    document.addEventListener("pointerdown", outside);
    document.addEventListener("keydown", escape);
    return () => { document.removeEventListener("pointerdown", outside); document.removeEventListener("keydown", escape); };
  }, [editing]);

  async function handleSwitch(name: string) {
    if (switching) return;
    setSwitching(name);
    try {
      const res = await fetch("/api/profiles/switch", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name }),
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        notify("error", data.error ?? "Failed to switch profile");
        return;
      }
      setActive(name);
      sessionStorage.setItem("profile_notif", JSON.stringify({ kind: "success", msg: `Switched to "${name}"` }));
      window.location.reload();
    } catch {
      notify("error", "Failed to switch profile");
    } finally {
      setSwitching(null);
    }
  }

  async function handleCreate(e: React.FormEvent) {
    e.preventDefault();
    setCreating(true);
    try {
      const res = await fetch("/api/profiles", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: newName }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        notify("error", data.error ?? "Failed to create profile");
        return;
      }
      setProfiles((prev) => [...prev, data.name].sort());
      setNewName("");
      // auto-switch to the newly created profile
      await fetch("/api/profiles/switch", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: data.name }),
      });
      sessionStorage.setItem("profile_notif", JSON.stringify({ kind: "success", msg: `Profile "${data.name}" created and activated` }));
      window.location.reload();
    } catch {
      notify("error", "Failed to create profile");
    } finally {
      setCreating(false);
    }
  }

  async function handleDelete(name: string) {
    setDeleting(name);
    setConfirmDelete(null);
    try {
      const res = await fetch(`/api/profiles/${encodeURIComponent(name)}`, { method: "DELETE" });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        notify("error", data.error ?? "Failed to delete profile");
        return;
      }
      const wasActive = active === name;
      if (wasActive) {
        const msg = data.newActive
          ? `Deleted "${name}", switched to "${data.newActive}"`
          : `Deleted "${name}"`;
        sessionStorage.setItem("profile_notif", JSON.stringify({ kind: "success", msg }));
        window.location.reload();
      } else {
        setProfiles((prev) => prev.filter((p) => p !== name));
        notify("success", `Deleted "${name}"`);
      }
    } catch {
      notify("error", "Failed to delete profile");
    } finally {
      setDeleting(null);
    }
  }

  async function startEdit(name: string) {
    editFetchController.current?.abort();
    const controller = new AbortController();
    editFetchController.current = controller;
    setEditing(name);
    setEditName(name);
    try {
      const res = await fetch(`/api/profile-settings?profile=${encodeURIComponent(name)}`, { signal: controller.signal });
      if (res.ok && !controller.signal.aborted) {
        setEditAutosave((await res.json() as { autosave: boolean }).autosave);
      }
    } catch {
      // Aborted or transient settings read error leaves current toggle value.
    }
  }

  async function toggleAutosave(value: boolean, name: string) {
    const previous = editAutosave;
    setEditAutosave(value);
    try {
      const res = await fetch(`/api/profile-settings?profile=${encodeURIComponent(name)}`, {
        method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ autosave: value }),
      });
      if (!res.ok) {
        setEditAutosave(previous);
        notify("error", "Failed to update profile settings");
      }
    } catch {
      setEditAutosave(previous);
      notify("error", "Failed to update profile settings");
    }
  }

  function cancelEdit() {
    setEditing(null);
    setEditName("");
  }

  async function handleRename(oldName: string) {
    const trimmed = editName.trim();
    if (!trimmed || trimmed === oldName) { cancelEdit(); return; }
    setRenaming(true);
    try {
      const res = await fetch(`/api/profiles/${encodeURIComponent(oldName)}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: trimmed }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        notify("error", data.error ?? "Failed to rename profile");
        return;
      }
      if (active === oldName) {
        sessionStorage.setItem("profile_notif", JSON.stringify({ kind: "success", msg: `Renamed to "${data.name}"` }));
        window.location.reload();
        return;
      }
      setProfiles((prev) => [...prev.filter((p) => p !== oldName), data.name].sort());
      cancelEdit();
      notify("success", `Renamed to "${data.name}"`);
    } catch {
      notify("error", "Failed to rename profile");
    } finally {
      setRenaming(false);
    }
  }

  return (
    <div className="page-content page-content--small">
      <header className="page-header">
        <h1 className="page-title">Profiles</h1>
      </header>

      <form onSubmit={handleCreate} className="create-form">
        <input
          className="input"
          type="text"
          placeholder="e.g. ai-engineer-au"
          value={newName}
          onChange={(e) => setNewName(e.target.value)}
          required
          pattern="[a-zA-Z0-9_\-]{1,64}"
          title="Letters, digits, hyphens, underscores. Max 64 characters."
        />
        <button className="btn btn-primary" type="submit" disabled={creating || loading || loadError}>
          {creating ? "Creating..." : "Create"}
        </button>
      </form>

      {profiles.length > 0 && (
        <section className="section" style={{ marginTop: "32px" }}>
          <h2 className="section-title">Your profiles</h2>
          <ul className="profile-list">
            {profiles.map((name) => (
              <li
                key={name}
                ref={editing === name ? editCard : undefined}
                className={`profile-item profile-item--clickable${switching === name ? " profile-item--switching" : ""}`}
                tabIndex={editing !== name ? 0 : undefined}
                onClick={() => editing !== name && handleSwitch(name)}
                onKeyDown={(e) => {
                  if (editing !== name && (e.key === "Enter" || e.key === " ")) {
                    e.preventDefault();
                    void handleSwitch(name);
                  }
                }}
                title={editing !== name ? `Switch to "${name}"` : undefined}
              >
                <div className="profile-row">
                  <span className="profile-name">{name}</span>
                  <div className="profile-actions" onClick={(e) => e.stopPropagation()}>
                    {active === name && <span className="active-tag">Active</span>}
                    {switching === name && <span className="profile-switching-label">Switching…</span>}
                    {confirmDelete === name ? (
                      <>
                        <span className="delete-confirm-label">Delete?</span>
                        <button
                          className="btn btn-sm btn-danger"
                          onClick={() => handleDelete(name)}
                          disabled={deleting === name}
                        >
                          Yes
                        </button>
                        <button
                          className="btn btn-sm btn-secondary"
                          onClick={() => setConfirmDelete(null)}
                        >
                          Cancel
                        </button>
                      </>
                    ) : (
                      <>
                        <button
                          className="icon-btn"
                          title="Rename"
                          onClick={() => startEdit(name)}
                          aria-label="Rename profile"
                        >
                          <PencilIcon />
                        </button>
                        <button
                          className="icon-btn icon-btn--danger"
                          title="Delete"
                          onClick={() => setConfirmDelete(name)}
                          disabled={deleting === name}
                          aria-label="Delete profile"
                        >
                          <TrashIcon />
                        </button>
                      </>
                    )}
                  </div>
                </div>

                <div
                  className={`profile-edit${editing === name ? " profile-edit--open" : ""}`}
                  aria-hidden={editing !== name}
                  inert={editing !== name}
                  onClick={(e) => e.stopPropagation()}
                >
                  <div className="profile-edit-inner">
                    <form onSubmit={(e) => { e.preventDefault(); void handleRename(name); }}>
                      <input
                        ref={editing === name ? renameInput : undefined}
                        className="input input--inline"
                        value={editing === name ? editName : ""}
                        onChange={(e) => setEditName(e.target.value)}
                        pattern="[a-zA-Z0-9_\-]{1,64}"
                        aria-label="New profile name"
                        readOnly={renaming}
                      />
                    </form>
                    <div className="profile-autosave">
                      <span>Autosave</span>
                      <button
                        type="button"
                        role="switch"
                        aria-label="Autosave"
                        aria-checked={editing === name && editAutosave}
                        className="switch-row"
                        onClick={() => void toggleAutosave(!editAutosave, name)}
                      >
                        <span className="switch-track" aria-hidden="true">
                          <span className="switch-knob" />
                        </span>
                      </button>
                    </div>
                  </div>
                </div>
              </li>
            ))}
          </ul>
        </section>
      )}

      {loadError ? (
        <div className="alert alert-error" role="alert">
          Could not load profiles
          <button type="button" className="link-btn" onClick={() => {
            setLoadError(false);
            setLoading(true);
            void load();
          }}>Retry</button>
        </div>
      ) : loading ? (
        <p className="loading-row">Loading…</p>
      ) : profiles.length === 0 && (
        <p className="empty-state" style={{ marginTop: "24px" }}>No profiles yet.</p>
      )}
    </div>
  );
}

function PencilIcon() {
  return (
    <svg width="14" height="14" viewBox="0 0 14 14" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
      <path d="M9.5 1.5l3 3L4 13H1v-3L9.5 1.5z" />
    </svg>
  );
}

function TrashIcon() {
  return (
    <svg width="14" height="14" viewBox="0 0 14 14" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
      <polyline points="1 3.5 13 3.5" />
      <path d="M4.5 3.5V2a.5.5 0 01.5-.5h4a.5.5 0 01.5.5v1.5" />
      <path d="M2.5 3.5l.9 8.1a.5.5 0 00.5.4h5.2a.5.5 0 00.5-.4l.9-8.1" />
    </svg>
  );
}
