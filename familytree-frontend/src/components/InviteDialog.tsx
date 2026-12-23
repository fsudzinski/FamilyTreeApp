import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { createInvite, getInvites, inviteLink, revokeInvite, type Invite } from "../api/invites";
import { getErrorMessage } from "../utils/apiError";

type InviteStatus = "pending" | "used" | "expired";

function statusOf(invite: Invite, now: number): InviteStatus {
  if (invite.usedAt) return "used";
  return new Date(invite.expiresAt).getTime() <= now ? "expired" : "pending";
}

/**
 * Lets an admin create single-use invite links and see or revoke earlier ones.
 * A link is only shown right after it's created, because the server keeps just a hash of it.
 */
export default function InviteDialog({ onClose }: { onClose: () => void }) {
  const { t, i18n } = useTranslation();
  const dialogRef = useRef<HTMLDialogElement>(null);
  const linkInputRef = useRef<HTMLInputElement>(null);
  const [invites, setInvites] = useState<Invite[]>([]);
  const [loading, setLoading] = useState(true);
  const [creating, setCreating] = useState(false);
  const [newLink, setNewLink] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [now] = useState(() => Date.now());

  useEffect(() => {
    dialogRef.current?.showModal();
  }, []);

  useEffect(() => {
    let active = true;
    getInvites()
      .then((result) => { if (active) setInvites(result); })
      .catch((requestError: unknown) => { if (active) setError(getErrorMessage(requestError)); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, []);

  async function handleCreate() {
    setCreating(true);
    setError(null);
    setCopied(false);
    try {
      const { token, ...invite } = await createInvite();
      setNewLink(inviteLink(token));
      setInvites((current) => [invite, ...current]);
    } catch (requestError) {
      setError(getErrorMessage(requestError));
    } finally {
      setCreating(false);
    }
  }

  async function handleCopy() {
    if (!newLink) return;
    try {
      await navigator.clipboard.writeText(newLink);
      setCopied(true);
    } catch {
      // Clipboard access can be blocked: select the text so it can be copied by hand.
      linkInputRef.current?.select();
    }
  }

  async function handleRevoke(invite: Invite) {
    setError(null);
    try {
      await revokeInvite(invite.id);
      setInvites((current) => current.filter((item) => item.id !== invite.id));
    } catch (requestError) {
      setError(getErrorMessage(requestError));
    }
  }

  const formatDate = (value: string) =>
    new Date(value).toLocaleString(i18n.language, { dateStyle: "medium", timeStyle: "short" });

  return (
    <dialog
      ref={dialogRef}
      className="invite-dialog"
      aria-labelledby="invite-dialog-title"
      onClose={onClose}
      onClick={(event) => { if (event.target === dialogRef.current) dialogRef.current?.close(); }}
    >
      <div className="invite-dialog-body">
        <div className="invite-dialog-header">
          <h2 id="invite-dialog-title">{t("invites.title")}</h2>
          <button
            className="invite-dialog-close"
            type="button"
            aria-label={t("common.close")}
            onClick={() => dialogRef.current?.close()}
          >
            ×
          </button>
        </div>
        <p className="invite-dialog-intro">{t("invites.intro")}</p>

        <button className="primary-button" type="button" onClick={() => void handleCreate()} disabled={creating}>
          {creating ? t("invites.creating") : t("invites.create")}
        </button>

        {newLink && (
          <div className="invite-new-link">
            <label htmlFor="invite-link">{t("invites.newLinkLabel")}</label>
            <div className="invite-link-row">
              <input
                id="invite-link"
                ref={linkInputRef}
                type="text"
                value={newLink}
                readOnly
                onFocus={(event) => event.target.select()}
              />
              <button className="layout-reset-button" type="button" onClick={() => void handleCopy()}>
                {copied ? t("invites.copied") : t("invites.copy")}
              </button>
            </div>
            <small className="field-hint">{t("invites.newLinkHint")}</small>
          </div>
        )}

        {error && <p className="form-error" role="alert">{error}</p>}

        <h3>{t("invites.listTitle")}</h3>
        {loading ? (
          <p>{t("invites.loading")}</p>
        ) : invites.length === 0 ? (
          <p className="invite-empty">{t("invites.none")}</p>
        ) : (
          <ul className="invite-list">
            {invites.map((invite) => {
              const status = statusOf(invite, now);
              return (
                <li key={invite.id} className={`invite-item invite-${status}`}>
                  <div>
                    <strong>{t(`invites.status.${status}`)}</strong>
                    <span>
                      {status === "used"
                        ? t("invites.usedBy", { email: invite.usedByEmail ?? "?", date: formatDate(invite.usedAt!) })
                        : status === "pending"
                          ? t("invites.expires", { date: formatDate(invite.expiresAt) })
                          : t("invites.expired", { date: formatDate(invite.expiresAt) })}
                    </span>
                  </div>
                  {status !== "used" && (
                    <button className="layout-reset-button" type="button" onClick={() => void handleRevoke(invite)}>
                      {status === "pending" ? t("invites.revoke") : t("invites.remove")}
                    </button>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </dialog>
  );
}
