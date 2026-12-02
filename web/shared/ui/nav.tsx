"use client";

import { useEffect, useRef, useState } from "react";
import Image from "next/image";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { NotificationBell } from "@/shared/ui/notification-bell";
import { ThemeToggle } from "@/shared/ui/theme-toggle";

const PROFILE_ITEM = { label: "Profile", href: "/profile" };

const NAV_ITEMS = [
  { label: "Scrape", href: "/scrape" },
  { label: "Jobs", href: "/jobs" },
  { label: "Resume", href: "/resume" },
  { label: "Cover letter", href: "/cover-letters" },
  { label: "Applications", href: "/applications" },
  { label: "Archived", href: "/archived" },
  { label: "Statistics", href: "/statistics" },
];

const PANEL_ID = "app-nav-panel";

interface NavProps {
  activeProfile: string | null;
}

export function Nav({ activeProfile }: NavProps) {
  const pathname = usePathname();
  const [open, setOpen] = useState(false);
  const menuButtonRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLElement>(null);

  function close() {
    setOpen(false);
    menuButtonRef.current?.focus();
  }

  useEffect(() => {
    if (!open) return;
    const panel = panelRef.current;
    const links = panel?.querySelectorAll<HTMLElement>("a");
    if (!links?.length) return;
    const first = links[0];
    const last = links[links.length - 1];
    const main = panel?.closest(".app-shell")?.querySelector<HTMLElement>(":scope > main");
    const wasInert = main?.hasAttribute("inert") ?? false;
    main?.setAttribute("inert", "");
    first.focus();
    const mobile = window.matchMedia?.("(max-width: 768px)");
    function onResize() {
      if (!mobile?.matches) setOpen(false);
    }
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") {
        setOpen(false);
        menuButtonRef.current?.focus();
      }
      if (e.key !== "Tab") return;
      if (!panel?.contains(document.activeElement) || document.activeElement === (e.shiftKey ? first : last)) {
        e.preventDefault();
        (e.shiftKey ? last : first).focus();
      }
    }
    mobile?.addEventListener("change", onResize);
    document.addEventListener("keydown", onKey);
    return () => {
      if (!wasInert) main?.removeAttribute("inert");
      mobile?.removeEventListener("change", onResize);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  const chip = activeProfile ? (
    <span className="profile-chip">{activeProfile}</span>
  ) : (
    <span className="profile-chip profile-chip--none">none</span>
  );

  function renderLink({ label, href }: { label: string; href: string }) {
    const isActive = pathname === href || pathname.startsWith(href + "/");
    return (
      <Link
        href={href}
        className={`sidebar-link${isActive ? " sidebar-link--active" : ""}`}
        onClick={() => open && close()}
      >
        {label}
        {href === PROFILE_ITEM.href && chip}
      </Link>
    );
  }

  return (
    <header className="topbar">
      <span className="sidebar-logo topbar-logo">
        <Image src="/icon.svg" alt="" width={24} height={24} unoptimized />
        <span className="topbar-wordmark">JobNest</span>
      </span>
      <button
        ref={menuButtonRef}
        type="button"
        className="menu-btn"
        aria-expanded={open}
        aria-controls={PANEL_ID}
        onClick={() => (open ? close() : setOpen(true))}
      >
        <svg width="18" height="18" viewBox="0 0 18 18" aria-hidden="true">
          {open ? (
            <path d="M4 4l10 10M14 4L4 14" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
          ) : (
            <path d="M3 5h12M3 9h12M3 13h12" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
          )}
        </svg>
        Menu
      </button>
      {open && <div className="nav-backdrop" onClick={close} aria-hidden="true" />}

      <nav
        ref={panelRef}
        id={PANEL_ID}
        className={`sidebar${open ? " sidebar--open" : ""}`}
        aria-label="Main"
      >
        <div className="sidebar-brand">
          <span className="sidebar-logo">
            <Image src="/icon.svg" alt="" width={24} height={24} unoptimized />
            JobNest
          </span>
        </div>

        <ul className="sidebar-nav">
          {NAV_ITEMS.map((item) => (
            <li key={item.href}>{renderLink(item)}</li>
          ))}
        </ul>
      </nav>

      <div className="sidebar-profile">
        <NotificationBell key={activeProfile} profile={activeProfile} />
        <ThemeToggle />
        {renderLink(PROFILE_ITEM)}
      </div>
    </header>
  );
}
