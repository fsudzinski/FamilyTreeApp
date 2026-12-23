import { useEffect, useState } from "react";
import { checkInvite, register } from "../api/auth";
import { useAuth } from "../auth/AuthContext";
import { Link, Navigate, useNavigate, useSearchParams } from "react-router-dom";
import { useTranslation } from "react-i18next";
import LanguageSwitcher from "../components/LanguageSwitcher";
import { getErrorMessage } from "../utils/apiError";

type Form = {
  email: string;
  password: string;
};

/** Registration needs an invite link: /register?invite=<token>. */
type InviteState = "checking" | "valid" | "invalid" | "unavailable";

export default function Register() {
  const [form, setForm] = useState<Form>({
    email: "",
    password: "",
  });

  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const { t } = useTranslation();
  const navigate = useNavigate();
  const { status, refreshUser } = useAuth();
  const [searchParams] = useSearchParams();
  const inviteToken = searchParams.get("invite")?.trim() ?? "";
  const [inviteState, setInviteState] = useState<InviteState>(inviteToken ? "checking" : "invalid");

  useEffect(() => {
    if (!inviteToken) return;
    let active = true;
    checkInvite(inviteToken)
      .then((valid) => { if (active) setInviteState(valid ? "valid" : "invalid"); })
      // E.g. too many attempts: still show the form, the server checks the invite again on submit.
      .catch(() => { if (active) setInviteState("unavailable"); });
    return () => { active = false; };
  }, [inviteToken]);

  const handleChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    setForm((prev) => ({
      ...prev,
      [e.target.name]: e.target.value,
    }));
  };

  const handleSubmit = async (e: React.SubmitEvent) => {
    e.preventDefault();

    try {
      setLoading(true);
      setError(null);

      await register({ ...form, inviteToken });
      await refreshUser();
      navigate("/trees");

    } catch (err) {
      setError(getErrorMessage(err, t("auth.registerFailed")));
    } finally {
      setLoading(false);
    }
  };

  if (status === "loading") {
    return <main className="status-page"><p>{t("common.checkingSession")}</p></main>;
  }

  if (status === "authenticated") {
    return <Navigate to="/trees" replace />;
  }

  return (
    <main className="auth-page">
      <section className="auth-panel">
        <LanguageSwitcher className="auth-language-switcher" />
        <p className="eyebrow">{t("auth.eyebrow")}</p>
        <h1>{t("auth.registerTitle")}</h1>
        <p className="page-intro">{t("auth.registerIntro")}</p>

        {inviteState === "checking" && <p>{t("auth.checkingInvite")}</p>}

        {inviteState === "invalid" && (
          <p className="form-error" role="alert">
            {inviteToken ? t("auth.inviteInvalid") : t("auth.inviteRequired")}
          </p>
        )}

        {(inviteState === "valid" || inviteState === "unavailable") && (
        <form className="form-stack" onSubmit={handleSubmit}>
          <div className="field">
            <label htmlFor="register-email">{t("auth.email")}</label>
            <input
              id="register-email"
              type="email"
              name="email"
              autoComplete="email"
              value={form.email}
              onChange={handleChange}
              required
            />
          </div>
          <div className="field">
            <label htmlFor="register-password">{t("auth.password")}</label>
            <input
              id="register-password"
              type="password"
              name="password"
              autoComplete="new-password"
              value={form.password}
              onChange={handleChange}
              minLength={8}
              maxLength={100}
              required
            />
            <small className="field-hint">{t("auth.passwordHint")}</small>
          </div>

          {error && <p className="form-error" role="alert">{error}</p>}

          <button className="primary-button" type="submit" disabled={loading}>
            {loading ? t("auth.creatingAccount") : t("auth.createAccount")}
          </button>
        </form>
        )}

        <p className="auth-switch">
          {t("auth.haveAccount")} <Link to="/login">{t("auth.signInLink")}</Link>
        </p>
      </section>
    </main>
  );
}