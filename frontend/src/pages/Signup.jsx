import { useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { ArrowRight, Lock, Mail, ShieldCheck, User } from "lucide-react";

const API_URL = "http://localhost:5000/api/auth/signup";

export default function Signup() {
  const navigate = useNavigate();
  const [form, setForm] = useState({ name: "", email: "", password: "" });
  const [error, setError] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const update = (field) => (event) => setForm({ ...form, [field]: event.target.value });

  const submit = async (event) => {
    event.preventDefault(); setError(""); setSubmitting(true);
    try {
      const response = await fetch(API_URL, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(form) });
      const data = await response.json();
      if (!response.ok) throw new Error(data.message || "Unable to create account");
      navigate("/login");
    } catch (requestError) { setError(requestError.message); } finally { setSubmitting(false); }
  };

  return <div className="login-page"><div className="login-pattern" /><div className="login-layout">
    <section className="login-intro"><div className="login-brand"><span className="brand-mark">G</span><strong>GeoReasoner</strong></div><p className="eyebrow">NATIONAL RESPONSE INTELLIGENCE</p><h1>Join the<br /><em>response network.</em></h1><p className="login-copy">Create a viewer account to access incident intelligence and operational reports.</p></section>
    <section className="login-card"><div className="login-card-heading"><div className="login-icon"><ShieldCheck size={22} /></div><div><p className="panel-kicker">RESPONSE CONTROL CENTER</p><h2>Create account</h2></div></div><p className="login-subtitle">New accounts start with Viewer access. An administrator can update your role.</p><form onSubmit={submit}><label>Full name<div className="login-input"><User size={16} /><input value={form.name} onChange={update("name")} placeholder="Your name" required minLength="2" /></div></label><label>Email address<div className="login-input"><Mail size={16} /><input type="email" value={form.email} onChange={update("email")} placeholder="you@response.gov.in" required /></div></label><label>Password<div className="login-input"><Lock size={16} /><input type="password" value={form.password} onChange={update("password")} placeholder="At least 8 characters" required minLength="8" /></div></label>{error && <p role="alert" className="text-xs text-red-600">{error}</p>}<button className="login-submit" type="submit" disabled={submitting}>{submitting ? "Creating account..." : "Create account"} <ArrowRight size={16} /></button></form><div className="login-help"><span>Already registered?</span><Link to="/login">Sign in</Link></div></section>
  </div><p className="login-footer">GeoReasoner · Emergency Intelligence System · Maharashtra Response Cell</p></div>;
}
