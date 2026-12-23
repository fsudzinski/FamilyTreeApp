import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Link, NavLink } from "react-router-dom";
import { useAuth } from "../auth/AuthContext";
import InviteDialog from "./InviteDialog";
import LanguageSwitcher from "./LanguageSwitcher";

/** Green bar shared by the signed-in pages: brand, page links, language and the user menu. */
export default function AppTopBar() {
  const { t } = useTranslation();

  return (
    <header className="app-top-bar">
      <Link className="app-top-bar-brand" to="/trees">
        <span className="brand-mark" aria-hidden="true">F</span>
        <span>{t("common.appName")}</span>
      </Link>
      <nav className="app-top-bar-nav" aria-label={t("common.pagesNav")}>
        <NavLink to="/trees">{t("common.yourTrees")}</NavLink>
        <NavLink to="/compare">{t("common.compareTrees")}</NavLink>
      </nav>
      <div className="app-top-bar-end">
        <LanguageSwitcher className="language-switcher-on-dark" />
        <UserMenu />
      </div>
    </header>
  );
}

function UserMenu() {
  const { t } = useTranslation();
  const { user, logout } = useAuth();
  const [open, setOpen] = useState(false);
  const [loggingOut, setLoggingOut] = useState(false);
  const [inviteOpen, setInviteOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!open) return;
    const handlePointerDown = (event: PointerEvent) => {
      if (!menuRef.current?.contains(event.target as Node)) setOpen(false);
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      setOpen(false);
      buttonRef.current?.focus();
    };
    document.addEventListener("pointerdown", handlePointerDown);
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("pointerdown", handlePointerDown);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [open]);

  const email = user?.email ?? "";
  const initial = email.trim().charAt(0).toUpperCase() || "?";

  async function handleLogout() {
    setLoggingOut(true);
    try {
      await logout();
    } finally {
      setLoggingOut(false);
    }
  }

  return (
    <div className="user-menu" ref={menuRef}>
      <button
        ref={buttonRef}
        className="user-menu-button"
        type="button"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls="user-menu-list"
        aria-label={t("common.userMenu")}
        title={email}
        onClick={() => setOpen((current) => !current)}
      >
        <span className="user-avatar" aria-hidden="true">{initial}</span>
        <span className="user-menu-arrow" aria-hidden="true" />
      </button>
      {open && (
        <div className="user-menu-dropdown" id="user-menu-list" role="menu">
          <div className="user-menu-identity">
            <span>{t("common.signedInAs")}</span>
            <strong>{email}</strong>
          </div>
          {user?.isAdmin && (
            <button
              className="user-menu-item"
              type="button"
              role="menuitem"
              onClick={() => {
                setOpen(false);
                setInviteOpen(true);
              }}
            >
              {t("invites.menuItem")}
            </button>
          )}
          <button
            className="user-menu-item"
            type="button"
            role="menuitem"
            onClick={() => void handleLogout()}
            disabled={loggingOut}
          >
            {loggingOut ? t("common.loggingOut") : t("common.logOut")}
          </button>
        </div>
      )}
      {inviteOpen && <InviteDialog onClose={() => setInviteOpen(false)} />}
    </div>
  );
}
