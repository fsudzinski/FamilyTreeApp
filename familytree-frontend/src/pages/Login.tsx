import { useState } from "react";
import { login } from "../api/auth";
import { useAuth } from "../auth/AuthContext";
import { Link, Navigate, useNavigate } from "react-router-dom";
import { useTranslation } from "react-i18next";
import LanguageSwitcher from "../components/LanguageSwitcher";
import { getErrorMessage } from "../utils/apiError";

type Form = {
  email: string;
  password: string;
};

export default function Login() {
  const [form, setForm] = useState<Form>({
    email: "",
    password: "",
  });

  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const { t } = useTranslation();
  const navigate = useNavigate();
  const { status, refreshUser } = useAuth();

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

      await login(form);
      await refreshUser();
      navigate("/trees");

    } catch (err) {
      setError(getErrorMessage(err, t("auth.loginFailed")));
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
        <h1>{t("auth.loginTitle")}</h1>
        <p className="page-intro">{t("auth.loginIntro")}</p>

        <form className="form-stack" onSubmit={handleSubmit}>
          <div className="field">
            <label htmlFor="login-email">{t("auth.email")}</label>
            <input
              id="login-email"
              type="email"
              name="email"
              autoComplete="email"
              value={form.email}
              onChange={handleChange}
              required
            />
          </div>
          <div className="field">
            <label htmlFor="login-password">{t("auth.password")}</label>
            <input
              id="login-password"
              type="password"
              name="password"
              autoComplete="current-password"
              value={form.password}
              onChange={handleChange}
              minLength={6}
              maxLength={100}
              required
            />
          </div>

          {error && <p className="form-error" role="alert">{error}</p>}

          <button className="primary-button" type="submit" disabled={loading}>
            {loading ? t("auth.signingIn") : t("auth.signIn")}
          </button>
        </form>

        <p className="auth-switch">
          {t("auth.newHere")} <Link to="/register">{t("auth.createAccountLink")}</Link>
        </p>
      </section>
    </main>
  );

}