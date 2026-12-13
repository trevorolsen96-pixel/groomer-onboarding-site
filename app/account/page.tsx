"use client";

import Image from "next/image";
import { Suspense, useEffect, useMemo, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { supabaseClient } from "../../lib/supabase-client";
import MoeGoImporter from "./MoeGoImporter";
import StripeConnectSection from "./StripeConnectSection";
import BusinessProfileCard from "./BusinessProfileCard";

type Tab = "overview" | "billing" | "payments" | "import" | "account";

type Profile = {
  id: string;
  business_id: string;
  full_name: string | null;
  role: string;
};

type Business = {
  id: string;
  name: string;
  owner_user_id: string | null;
  subscription_status: string;
  app_access_status: string | null;
  trial_starts_at: string | null;
  trial_ends_at: string | null;
  current_period_ends_at: string | null;
  cancel_at_period_end: boolean | null;
  payment_customer_id: string | null;
  payment_subscription_id: string | null;
  plan: string;
  sms_credit_packs: number | null;
  payment_provider: string | null;
};

type BusinessSettings = {
  business_id: string;
  business_name: string | null;
  phone: string | null;
  website: string | null;
  business_mode: string;
  sms_enabled: boolean | null;
  sms_timezone: string | null;
};

type BusinessSmsSetup = {
  business_id: string;
  status: string;
  phone_number: string | null;
  telnyx_phone_number_id: string | null;
  failure_reason: string | null;
  submitted_at: string | null;
  approved_at: string | null;
};

type PaymentStatus = {
  connected: boolean;
  charges_enabled: boolean;
  payouts_enabled: boolean;
  details_submitted: boolean;
  payments_enabled: boolean;
  status: string;
};

const tabs: { key: Tab; label: string; icon: React.ReactNode }[] = [
  {
    key: "overview",
    label: "Overview",
    icon: (
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="h-4 w-4 shrink-0">
        <rect x="3" y="3" width="7" height="7" rx="1" />
        <rect x="14" y="3" width="7" height="7" rx="1" />
        <rect x="3" y="14" width="7" height="7" rx="1" />
        <rect x="14" y="14" width="7" height="7" rx="1" />
      </svg>
    ),
  },
  {
    key: "billing",
    label: "Billing",
    icon: (
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="h-4 w-4 shrink-0">
        <rect x="2" y="5" width="20" height="14" rx="3" />
        <path d="M2 10h20" />
      </svg>
    ),
  },
  {
    key: "payments",
    label: "Payments",
    icon: (
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="h-4 w-4 shrink-0">
        <circle cx="12" cy="12" r="9" />
        <path d="M9 12l2 2 4-4" />
      </svg>
    ),
  },
  {
    key: "import",
    label: "Import clients",
    icon: (
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="h-4 w-4 shrink-0">
        <path d="M21 15v4a2 2 0 01-2 2H5a2 2 0 01-2-2v-4" />
        <polyline points="7 10 12 15 17 10" />
        <line x1="12" y1="15" x2="12" y2="3" />
      </svg>
    ),
  },
  {
    key: "account",
    label: "Account & help",
    icon: (
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="h-4 w-4 shrink-0">
        <circle cx="12" cy="8" r="4" />
        <path d="M4 21v-1a6 6 0 016-6h4a6 6 0 016 6v1" />
      </svg>
    ),
  },
];

function formatDate(value: string | null) {
  if (!value) return "Not set";
  return new Intl.DateTimeFormat("en-US", {
    month: "long",
    day: "numeric",
    year: "numeric",
  }).format(new Date(value));
}

function daysLeft(value: string | null) {
  if (!value) return null;
  const end = new Date(value).getTime();
  const now = Date.now();
  return Math.max(0, Math.ceil((end - now) / (1000 * 60 * 60 * 24)));
}

// Older links (and the app) may still use the previous tab names.
function normalizeTab(value: string | null): Tab | null {
  if (value === "security" || value === "support") return "account";
  return tabs.some((tab) => tab.key === value) ? (value as Tab) : null;
}

const PLAN_PRICES: Record<"basic" | "pro", string> = {
  basic: "$39.99",
  pro: "$89.99",
};

const APPLE_MANAGE_TEXT =
  "your iPhone's Settings app → your name → Subscriptions";

const STATUS_LABELS: Record<string, string> = {
  trialing: "Free trial",
  active: "Active",
  past_due: "Payment failed",
  canceled: "Canceled",
  incomplete: "Setup incomplete",
  incomplete_expired: "Setup expired",
  unpaid: "Payment failed",
  blocked: "Access blocked",
  paused: "Paused",
};

function prettyStatus(value?: string | null) {
  if (!value) return "Unknown";
  return STATUS_LABELS[value] ?? value.replaceAll("_", " ");
}

function smsStatusTitle(status?: string | null) {
  switch (status) {
    case "needs_info":
      return "Text messaging setup needed";
    case "ready_to_submit":
      return "Text messaging ready to submit";
    case "pending":
      return "Text messaging setup in progress";
    case "active":
    case "approved":
      return "Messaging active";
    case "failed":
      return "Verification failed — action needed";
    case "disabled":
      return "Messaging disabled";
    default:
      return "Text messaging setup needed";
  }
}


export default function AccountPage() {
  return (
    <Suspense fallback={<AccountLoading />}>
      <AccountPageContent />
    </Suspense>
  );
}

function AccountPageContent() {
  const router = useRouter();
  const searchParams = useSearchParams();

  const [activeTab, setActiveTab] = useState<Tab>("overview");
  const [loading, setLoading] = useState(true);
  const [signingOut, setSigningOut] = useState(false);
  const [billingLoading, setBillingLoading] = useState(false);
  const [creditPackLoading, setCreditPackLoading] = useState(false);
  const [creditPackError, setCreditPackError] = useState("");
  const [error, setError] = useState("");
  const [billingMessage, setBillingMessage] = useState("");

  const [accessToken, setAccessToken] = useState("");
  const [profile, setProfile] = useState<Profile | null>(null);
  const [business, setBusiness] = useState<Business | null>(null);
  const [settings, setSettings] = useState<BusinessSettings | null>(null);
  const [smsSetup, setSmsSetup] = useState<BusinessSmsSetup | null>(null);
  const [paymentStatus, setPaymentStatus] = useState<PaymentStatus | null>(null);
  const [staffCount, setStaffCount] = useState(0);
  const [pendingInviteCount, setPendingInviteCount] = useState(0);
  const [justConnected, setJustConnected] = useState(false);
  const [userEmail, setUserEmail] = useState("");
  const [clientCount, setClientCount] = useState<number | null>(null);
  const [resetStatus, setResetStatus] = useState<"idle" | "sending" | "sent">("idle");

  const isTrialing = business?.subscription_status === "trialing";

  const trialDaysLeft = useMemo(
    () => daysLeft(business?.trial_ends_at ?? null),
    [business?.trial_ends_at]
  );

  useEffect(() => {
    const tab = normalizeTab(searchParams.get("tab"));
    const billing = searchParams.get("billing");

    if (tab) {
      setActiveTab(tab);
    }

    if (billing === "plan_updated") {
      setBillingMessage(
        "Your plan change was saved. It can take a minute to show up here."
      );
      router.replace("/account?tab=billing", { scroll: false });
      return;
    }

    if (billing === "reactivated") {
      setBillingMessage(
        "Billing restarted successfully. Your Wagzly access is active again."
      );
      router.replace("/account?tab=billing", { scroll: false });
      return;
    }

    if (billing === "cancelled") {
      setBillingMessage("Billing setup was cancelled. No changes were made.");
      router.replace("/account?tab=billing", { scroll: false });
    }

    const stripe = searchParams.get("stripe");
    if (stripe === "connected" || stripe === "refresh") {
      setActiveTab("payments");
      setJustConnected(true);
      router.replace("/account?tab=payments", { scroll: false });
    }
  }, [router, searchParams]);

  useEffect(() => {
    async function loadAccount() {
      setLoading(true);
      setError("");

      const { data: sessionData } = await supabaseClient.auth.getSession();

      if (!sessionData.session?.user) {
        router.push("/login");
        return;
      }

      setAccessToken(sessionData.session.access_token);
      setUserEmail(sessionData.session.user.email ?? "");
      const userId = sessionData.session.user.id;

      const { data: profileData, error: profileError } = await supabaseClient
        .from("profiles")
        .select("id, business_id, full_name, role")
        .eq("id", userId)
        .maybeSingle();

      if (profileError || !profileData || profileData.role !== "admin") {
        await supabaseClient.auth.signOut();
        router.push("/login");
        return;
      }

      setProfile(profileData);

      const businessId = profileData.business_id;

      const [
        businessResult,
        settingsResult,
        smsSetupResult,
        paymentSettingsResult,
        staffResult,
        inviteResult,
        clientResult,
      ] = await Promise.all([
        supabaseClient
          .from("businesses")
          .select(
            "id, name, owner_user_id, subscription_status, app_access_status, trial_starts_at, trial_ends_at, current_period_ends_at, cancel_at_period_end, payment_customer_id, payment_subscription_id, plan, sms_credit_packs, payment_provider"
          )
          .eq("id", businessId)
          .maybeSingle(),

        supabaseClient
          .from("business_settings")
          .select(
            "business_id, business_name, phone, website, business_mode, sms_enabled, sms_timezone"
          )
          .eq("business_id", businessId)
          .maybeSingle(),

        supabaseClient
          .from("business_sms_setup")
          .select(
            "business_id, status, phone_number, telnyx_phone_number_id, failure_reason, submitted_at, approved_at"
          )
          .eq("business_id", businessId)
          .maybeSingle(),

        supabaseClient
          .from("business_payment_settings")
          .select("stripe_connected_account_id, charges_enabled, payouts_enabled, details_submitted, payments_enabled, status")
          .eq("business_id", businessId)
          .maybeSingle(),

        supabaseClient
          .from("profiles")
          .select("id", { count: "exact", head: true })
          .eq("business_id", businessId)
          .eq("role", "worker"),

        supabaseClient
          .from("staff_invites")
          .select("id", { count: "exact", head: true })
          .eq("business_id", businessId)
          .eq("status", "pending")
          .or(`expires_at.is.null,expires_at.gt.${new Date().toISOString()}`),

        // Only used to decide whether to suggest importing clients, so a
        // failure here just hides that suggestion.
        supabaseClient
          .from("customers")
          .select("id", { count: "exact", head: true })
          .eq("business_id", businessId),
      ]);

      if (businessResult.error || !businessResult.data) {
        setError("Unable to load your business account.");
        setLoading(false);
        return;
      }

      if (
        settingsResult.error ||
        smsSetupResult.error ||
        staffResult.error ||
        inviteResult.error
      ) {
        setError("Unable to load your account details.");
        setLoading(false);
        return;
      }

      setBusiness(businessResult.data);
      setSettings(settingsResult.data);
      setSmsSetup(smsSetupResult.data);
      setStaffCount(staffResult.count ?? 0);
      setPendingInviteCount(inviteResult.count ?? 0);
      setClientCount(clientResult.error ? null : clientResult.count ?? 0);

      const ps = paymentSettingsResult.data;
      if (ps) {
        setPaymentStatus({
          connected: Boolean(ps.stripe_connected_account_id),
          charges_enabled: ps.charges_enabled ?? false,
          payouts_enabled: ps.payouts_enabled ?? false,
          details_submitted: ps.details_submitted ?? false,
          payments_enabled: ps.payments_enabled ?? false,
          status: ps.status ?? "not_connected",
        });
      }

      setLoading(false);
    }

    loadAccount();
  }, [router]);

  async function handleSignOut() {
    setSigningOut(true);
    await supabaseClient.auth.signOut();
    router.push("/");
  }

  async function getAccessToken() {
    const { data } = await supabaseClient.auth.getSession();
    return data.session?.access_token ?? "";
  }

  async function handleOpenBillingPortal() {
    setBillingLoading(true);
    setBillingMessage("");
    setError("");

    try {
      const token = await getAccessToken();

      const response = await fetch("/api/billing/portal", {
        method: "POST",
        headers: { authorization: `Bearer ${token}` },
      });

      const data = await response.json();

      if (!response.ok || !data.url) {
        throw new Error(data.error ?? "Unable to open billing portal.");
      }

      window.location.href = data.url;
    } catch (error) {
      setError(
        error instanceof Error ? error.message : "Unable to open billing portal."
      );
      setBillingLoading(false);
    }
  }

  async function handleUpgrade() {
    setBillingLoading(true);
    setBillingMessage("");
    setError("");

    try {
      const token = await getAccessToken();

      const response = await fetch("/api/billing/portal", {
        method: "POST",
        headers: {
          authorization: `Bearer ${token}`,
          "content-type": "application/json",
        },
        body: JSON.stringify({ flow: "upgrade" }),
      });

      const data = await response.json();

      if (!response.ok || !data.url) {
        throw new Error(data.error ?? "Unable to start your upgrade.");
      }

      window.location.href = data.url;
    } catch (error) {
      setError(
        error instanceof Error ? error.message : "Unable to start your upgrade."
      );
      setBillingLoading(false);
    }
  }

  async function handleSendPasswordReset() {
    if (!userEmail) return;
    setResetStatus("sending");
    try {
      await fetch("/api/auth/forgot-password", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ email: userEmail }),
      });
    } finally {
      setResetStatus("sent");
    }
  }

  async function handleReactivateBilling() {
    setBillingLoading(true);
    setBillingMessage("");
    setError("");

    try {
      const token = await getAccessToken();

      const response = await fetch("/api/billing/reactivate", {
        method: "POST",
        headers: { authorization: `Bearer ${token}` },
      });

      const data = await response.json();

      if (!response.ok || !data.url) {
        throw new Error(data.error ?? "Unable to restart billing.");
      }

      window.location.href = data.url;
    } catch (error) {
      setError(
        error instanceof Error ? error.message : "Unable to restart billing."
      );
      setBillingLoading(false);
    }
  }

  const isApple = business?.payment_provider === "apple";
  const isPro = business?.plan?.trim().toLowerCase() === "pro";
  const planName = isPro ? "Pro" : "Basic";
  const planPrice = PLAN_PRICES[isPro ? "pro" : "basic"];

  // Apple-billed plans are managed in iPhone Settings, never through Stripe.
  const shouldShowReactivate =
    !isApple &&
    (business?.subscription_status === "canceled" ||
      business?.subscription_status === "incomplete_expired");

  const canManageBilling =
    !isApple && Boolean(business?.payment_customer_id) && !shouldShowReactivate;

  const canUpgrade =
    !isPro &&
    canManageBilling &&
    !business?.cancel_at_period_end &&
    Boolean(business?.payment_subscription_id);

  async function handleAddCreditPack() {
    setCreditPackLoading(true);
    setCreditPackError("");
    try {
      const token = await getAccessToken();
      const response = await fetch("/api/billing/credit-packs", {
        method: "POST",
        headers: { authorization: `Bearer ${token}` },
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error ?? "Unable to add credit pack.");
      setBusiness((prev) =>
        prev ? { ...prev, sms_credit_packs: data.sms_credit_packs } : prev
      );
    } catch (err) {
      setCreditPackError(err instanceof Error ? err.message : "Unable to add credit pack.");
    } finally {
      setCreditPackLoading(false);
    }
  }

  async function handleRemoveCreditPack() {
    setCreditPackLoading(true);
    setCreditPackError("");
    try {
      const token = await getAccessToken();
      const response = await fetch("/api/billing/credit-packs", {
        method: "DELETE",
        headers: { authorization: `Bearer ${token}` },
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error ?? "Unable to remove credit pack.");
      setBusiness((prev) =>
        prev ? { ...prev, sms_credit_packs: data.sms_credit_packs } : prev
      );
    } catch (err) {
      setCreditPackError(err instanceof Error ? err.message : "Unable to remove credit pack.");
    } finally {
      setCreditPackLoading(false);
    }
  }

  if (loading) {
    return <AccountLoading />;
  }

  const businessName = settings?.business_name ?? business?.name ?? "Your business";
  const isCanceling = Boolean(business?.cancel_at_period_end);
  const status = business?.subscription_status ?? null;
  const packs = business?.sms_credit_packs ?? 0;

  const planSummary = isCanceling
    ? `Ends ${formatDate(business?.current_period_ends_at ?? null)}`
    : isTrialing
    ? `First charge ${formatDate(business?.trial_ends_at ?? null)}`
    : status === "active"
    ? `${isApple ? "Renews" : `${planPrice}/month · renews`} ${formatDate(business?.current_period_ends_at ?? null)}`
    : status === "past_due" || status === "unpaid"
    ? "Payment failed — update your card"
    : prettyStatus(status);

  const paymentsLabel = paymentStatus?.payments_enabled
    ? "Accepting payments"
    : paymentStatus?.connected
    ? "Stripe setup not finished"
    : "Not set up yet";

  const paymentsColor = paymentStatus?.payments_enabled
    ? "green"
    : paymentStatus?.connected
    ? "amber"
    : "neutral";

  const upgradeButton = canUpgrade ? (
    <button
      type="button"
      className="primary-button"
      onClick={handleUpgrade}
      disabled={billingLoading}
    >
      {billingLoading ? "Opening..." : "Upgrade to Pro"}
    </button>
  ) : null;

  return (
    <main className="site-shell">
      <section className="mx-auto min-h-screen max-w-6xl px-4 py-8 sm:px-6 sm:py-10">

        {/* Page header */}
        <div className="mb-8">
          <p className="eyebrow">Wagzly account</p>
          <h1 className="mt-3 text-3xl font-bold text-[var(--text-primary)] sm:text-4xl">
            {businessName}
          </h1>
          {profile?.full_name || userEmail ? (
            <p className="mt-2 text-sm text-[var(--text-secondary)]">
              Signed in as{" "}
              <span className="font-semibold text-[var(--text-primary)]">
                {profile?.full_name ?? userEmail}
              </span>
              {profile?.full_name && userEmail ? ` · ${userEmail}` : null}
            </p>
          ) : null}
        </div>

        {error ? (
          <div className="mb-6 rounded-2xl border border-red-200 bg-red-50 px-5 py-4 text-sm font-semibold text-red-700">
            {error}
          </div>
        ) : null}

        {/* Trial countdown */}
        {isTrialing && !isCanceling && trialDaysLeft !== null && trialDaysLeft <= 7 ? (
          <Notice tone="amber">
            <p className="text-sm font-bold">
              {trialDaysLeft === 0
                ? "Your free trial ends today"
                : `${trialDaysLeft} day${trialDaysLeft === 1 ? "" : "s"} left in your free trial`}
            </p>
            <p className="mt-0.5 text-sm">
              {isApple
                ? `Your Wagzly ${planName} plan starts ${formatDate(business?.trial_ends_at ?? null)} and Apple will charge you then. To avoid being charged, cancel in ${APPLE_MANAGE_TEXT} before that date.`
                : `Your Wagzly ${planName} plan (${planPrice}/month) starts ${formatDate(business?.trial_ends_at ?? null)} and the card you added at signup will be charged. To avoid being charged, cancel before then.`}{" "}
              {!isApple ? (
                <button
                  type="button"
                  onClick={() => setActiveTab("billing")}
                  className="font-semibold underline underline-offset-2"
                >
                  View billing
                </button>
              ) : null}
            </p>
          </Notice>
        ) : null}

        {/* Cancel warning */}
        {isCanceling ? (
          <Notice tone="red">
            <p className="text-sm font-bold">
              Your plan ends {formatDate(business?.current_period_ends_at ?? null)}
            </p>
            <p className="mt-0.5 text-sm">
              You&apos;ll lose access to Wagzly after that date.{" "}
              {isApple ? (
                `To keep your plan, resubscribe in ${APPLE_MANAGE_TEXT}.`
              ) : (
                <button
                  type="button"
                  onClick={handleOpenBillingPortal}
                  disabled={billingLoading}
                  className="font-semibold underline underline-offset-2"
                >
                  Keep my plan
                </button>
              )}
            </p>
          </Notice>
        ) : null}

        {/* Mobile tabs */}
        <nav className="-mx-4 mb-6 flex gap-2 overflow-x-auto px-4 pb-1 lg:hidden" style={{ scrollbarWidth: "none" }}>
          {tabs.map((tab) => (
            <button
              key={tab.key}
              type="button"
              onClick={() => setActiveTab(tab.key)}
              className={`inline-flex shrink-0 items-center gap-2 rounded-full px-4 py-2.5 text-sm font-semibold transition-colors ${
                activeTab === tab.key
                  ? "bg-[var(--rose-primary)] text-white"
                  : "border border-[var(--divider-soft)] bg-white text-[var(--text-secondary)]"
              }`}
            >
              {tab.icon}
              {tab.label}
            </button>
          ))}
        </nav>

        <div className="grid gap-6 lg:grid-cols-[240px_1fr]">

          {/* Desktop sidebar */}
          <aside className="hidden lg:block">
            <div className="soft-card sticky top-28 p-3">
              <nav className="space-y-1">
                {tabs.map((tab) => (
                  <button
                    key={tab.key}
                    type="button"
                    onClick={() => setActiveTab(tab.key)}
                    className={`flex w-full items-center gap-2.5 rounded-2xl px-4 py-3 text-left text-sm font-semibold transition-colors ${
                      activeTab === tab.key
                        ? "bg-[var(--rose-primary)] text-white"
                        : "text-[var(--text-secondary)] hover:bg-[var(--soft-surface)] hover:text-[var(--text-primary)]"
                    }`}
                  >
                    {tab.icon}
                    {tab.label}
                  </button>
                ))}
              </nav>
            </div>
          </aside>

          {/* Main content */}
          <div className="min-w-0">

            {/* ── OVERVIEW ── */}
            {activeTab === "overview" ? (
              <div className="space-y-6">

                {/* Plan */}
                <section className="soft-card p-6">
                  <p className="eyebrow">Your plan</p>
                  <div className="mt-3 flex flex-wrap items-center gap-3">
                    <h2 className="text-2xl font-bold text-[var(--text-primary)]">
                      Wagzly {planName}
                    </h2>
                    <StatusBadge status={status} large />
                  </div>
                  <p className="mt-1.5 text-sm text-[var(--text-secondary)]">
                    {planSummary}
                    {isApple ? " · Billed through Apple" : ""}
                  </p>
                  <div className="mt-5 flex flex-wrap gap-3">
                    {upgradeButton}
                    <button
                      type="button"
                      className="secondary-button"
                      onClick={() => setActiveTab("billing")}
                    >
                      View billing
                    </button>
                  </div>
                </section>

                {/* Import suggestion for new accounts */}
                {clientCount === 0 ? (
                  <section className="soft-card flex flex-col gap-4 p-6 sm:flex-row sm:items-center sm:justify-between">
                    <div>
                      <p className="font-bold text-[var(--text-primary)]">Bring your clients over</p>
                      <p className="mt-1 text-sm leading-6 text-[var(--text-secondary)]">
                        Import your clients and pets from MoeGo or Groomer.io in a few minutes.
                      </p>
                    </div>
                    <button
                      type="button"
                      className="primary-button shrink-0"
                      onClick={() => setActiveTab("import")}
                    >
                      Import clients
                    </button>
                  </section>
                ) : null}

                {/* Payments + messaging */}
                <div className="grid gap-6 md:grid-cols-2">
                  <section className="soft-card flex flex-col p-6">
                    <p className="eyebrow">Online payments</p>
                    <StatusLine color={paymentsColor} text={paymentsLabel} />
                    <p className="mt-2 flex-1 text-sm leading-6 text-[var(--text-secondary)]">
                      {paymentStatus?.payments_enabled
                        ? "Clients can pay through payment links and card on file, straight to your Stripe account."
                        : "Connect Stripe to send payment links and keep a card on file for clients."}
                    </p>
                    <button
                      type="button"
                      className={`${paymentStatus?.payments_enabled ? "secondary-button" : "primary-button"} mt-5 self-start`}
                      onClick={() => setActiveTab("payments")}
                    >
                      {paymentStatus?.payments_enabled ? "Manage payments" : "Set up payments"}
                    </button>
                  </section>

                  <section className="soft-card flex flex-col p-6">
                    <p className="eyebrow">Text messaging</p>
                    <StatusLine
                      color={smsStatusColor(smsSetup?.status)}
                      text={smsStatusTitle(smsSetup?.status)}
                    />
                    <p className="mt-2 flex-1 text-sm leading-6 text-[var(--text-secondary)]">
                      {smsSetup?.phone_number ? (
                        <>
                          Your Wagzly number is{" "}
                          <span className="font-semibold text-[var(--text-primary)]">
                            {smsSetup.phone_number}
                          </span>
                          .{" "}
                        </>
                      ) : null}
                      Messaging is set up and managed in the Wagzly app under{" "}
                      <strong className="text-[var(--text-primary)]">Settings → Messaging</strong>.
                    </p>
                    {smsSetup?.status === "needs_info" || smsSetup?.status === "failed" ? (
                      <a href="mailto:support@wagzly.com" className="secondary-button mt-5 self-start">
                        Get help
                      </a>
                    ) : null}
                  </section>
                </div>

                {/* Business profile */}
                <BusinessProfileCard
                  settings={settings}
                  fallbackName={business?.name}
                  onSaved={(updated) => setSettings(updated)}
                />

                {/* Team */}
                <section className="soft-card p-6">
                  <p className="eyebrow">Team</p>
                  <div className="mt-4 grid grid-cols-2 gap-4">
                    <StatTile label="Groomer logins" value={staffCount.toString()} />
                    <StatTile label="Pending invites" value={pendingInviteCount.toString()} />
                  </div>
                  <p className="mt-4 text-sm leading-6 text-[var(--text-secondary)]">
                    Add groomers in the Wagzly app under{" "}
                    <strong className="text-[var(--text-primary)]">Settings → Staff</strong>.
                    Each groomer joins with an invite link and creates their own login.
                  </p>
                  {!isPro ? (
                    <div className="mt-4 flex flex-col gap-3 rounded-2xl bg-[var(--soft-surface)] p-4 sm:flex-row sm:items-center sm:justify-between">
                      <p className="text-sm leading-6 text-[var(--text-secondary)]">
                        {isTrialing
                          ? "Groomer logins work during your free trial. After it ends, they're included with Pro only."
                          : "Groomer logins are included with Pro. On Basic, groomers can't sign in to the app."}
                      </p>
                      {canUpgrade ? (
                        <button
                          type="button"
                          className="secondary-button shrink-0"
                          onClick={handleUpgrade}
                          disabled={billingLoading}
                        >
                          Upgrade to Pro
                        </button>
                      ) : null}
                    </div>
                  ) : null}
                </section>

                <DownloadAppCard />
              </div>
            ) : null}

            {/* ── BILLING ── */}
            {activeTab === "billing" ? (
              <div className="space-y-6">
                {billingMessage ? (
                  <div className="flex items-start gap-3 rounded-2xl border border-green-200 bg-green-50 px-5 py-4 text-sm font-semibold text-green-700">
                    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" className="mt-0.5 h-4 w-4 shrink-0 text-green-500">
                      <path strokeLinecap="round" strokeLinejoin="round" d="M5 13l4 4L19 7" />
                    </svg>
                    {billingMessage}
                  </div>
                ) : null}

                {/* Plan */}
                <section className="soft-card p-6">
                  <p className="eyebrow">Current plan</p>
                  <div className="mt-3 flex flex-wrap items-center gap-3">
                    <h2 className="text-2xl font-bold text-[var(--text-primary)]">
                      Wagzly {planName}
                    </h2>
                    <StatusBadge status={status} large />
                  </div>

                  <div className="mt-5 grid gap-4 sm:grid-cols-2">
                    {isCanceling ? (
                      <Info
                        label="Access ends"
                        value={formatDate(business?.current_period_ends_at ?? null)}
                        warn
                      />
                    ) : isTrialing ? (
                      <>
                        <Info label="Free trial ends" value={formatDate(business?.trial_ends_at ?? null)} />
                        {!isApple ? (
                          <Info label="After that" value={`${planPrice}/month`} capitalize={false} />
                        ) : null}
                      </>
                    ) : status === "active" ? (
                      <>
                        {!isApple ? (
                          <Info
                            label="Price"
                            value={
                              packs > 0
                                ? `${planPrice}/month + ${packs} text pack${packs === 1 ? "" : "s"}`
                                : `${planPrice}/month`
                            }
                            capitalize={false}
                          />
                        ) : null}
                        <Info label="Next renewal" value={formatDate(business?.current_period_ends_at ?? null)} />
                      </>
                    ) : (
                      <Info label="Status" value={prettyStatus(status)} warn={status === "past_due" || status === "unpaid"} />
                    )}
                  </div>

                  {isApple ? (
                    <div className="mt-6 rounded-2xl bg-[var(--soft-surface)] p-5">
                      <p className="font-bold text-[var(--text-primary)]">Billed through Apple</p>
                      <p className="mt-1 text-sm leading-6 text-[var(--text-secondary)]">
                        You subscribed in the Wagzly iPhone app, so Apple handles your billing.
                        To change your plan, update your payment method, or cancel, go to{" "}
                        {APPLE_MANAGE_TEXT}.
                        {!isPro ? " You can also upgrade to Pro from inside the Wagzly app." : ""}
                      </p>
                      <a
                        href="https://apps.apple.com/account/subscriptions"
                        target="_blank"
                        rel="noopener noreferrer"
                        className="secondary-button mt-4 inline-flex"
                      >
                        Open Apple subscriptions
                      </a>
                    </div>
                  ) : (
                    <>
                      <div className="mt-6 flex flex-wrap gap-3">
                        {upgradeButton}
                        {canManageBilling ? (
                          <button
                            type="button"
                            className={canUpgrade ? "secondary-button" : "primary-button"}
                            onClick={handleOpenBillingPortal}
                            disabled={billingLoading}
                          >
                            {billingLoading ? "Opening..." : "Manage billing"}
                          </button>
                        ) : null}
                        {shouldShowReactivate ? (
                          <button
                            type="button"
                            className="primary-button"
                            onClick={handleReactivateBilling}
                            disabled={billingLoading}
                          >
                            {billingLoading ? "Opening..." : "Restart my plan"}
                          </button>
                        ) : null}
                      </div>

                      <p className="mt-4 text-sm leading-6 text-[var(--text-secondary)]">
                        {canManageBilling && isCanceling
                          ? "Changed your mind? Manage billing opens Stripe, where you can keep your plan, update your card, or download past invoices."
                          : canManageBilling
                          ? "Manage billing opens Stripe, where you can update your card, download past invoices, or cancel."
                          : shouldShowReactivate
                          ? "Your plan was canceled. Restart it any time — your data is still here."
                          : "Billing isn't connected to this account yet. Email support@wagzly.com and we'll sort it out."}
                      </p>
                    </>
                  )}
                </section>

                {/* Text packs */}
                <section className="soft-card p-6">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div>
                      <p className="eyebrow">Extra text packs</p>
                      <p className="mt-2 text-sm text-[var(--text-secondary)]">
                        Each pack adds 350 texts a month for $9.99/month.
                      </p>
                    </div>
                    {!isPro ? (
                      <span className="rounded-full bg-[var(--soft-surface)] px-3 py-1 text-xs font-bold text-[var(--text-secondary)]">
                        Pro add-on
                      </span>
                    ) : null}
                  </div>

                  {isPro && !isApple ? (
                    <>
                      <div className="mt-5 flex flex-wrap items-center gap-5">
                        <div className="flex items-center gap-3">
                          <button
                            type="button"
                            onClick={handleRemoveCreditPack}
                            disabled={creditPackLoading || packs === 0}
                            className="flex h-9 w-9 items-center justify-center rounded-full border border-[var(--divider-soft)] bg-white text-lg font-bold text-[var(--text-primary)] transition-opacity disabled:opacity-40"
                            aria-label="Remove one text pack"
                          >
                            −
                          </button>
                          <div className="min-w-[52px] text-center">
                            <p className="text-2xl font-bold text-[var(--text-primary)]">{packs}</p>
                            <p className="text-xs text-[var(--text-secondary)]">{packs === 1 ? "pack" : "packs"}</p>
                          </div>
                          <button
                            type="button"
                            onClick={handleAddCreditPack}
                            disabled={creditPackLoading}
                            className="flex h-9 w-9 items-center justify-center rounded-full bg-[var(--rose-primary)] text-lg font-bold text-white transition-opacity disabled:opacity-40"
                            aria-label="Add one text pack"
                          >
                            +
                          </button>
                        </div>
                        <div className="rounded-2xl bg-[var(--soft-surface)] px-4 py-3">
                          <p className="text-sm font-bold text-[var(--text-primary)]">
                            {packs > 0 ? `+${packs * 350} texts a month` : "No packs added"}
                          </p>
                          {packs > 0 ? (
                            <p className="mt-0.5 text-xs text-[var(--text-secondary)]">
                              +${(packs * 9.99).toFixed(2)}/month on your bill
                            </p>
                          ) : null}
                        </div>
                      </div>

                      {creditPackError ? (
                        <p className="mt-3 text-sm font-semibold text-red-600">{creditPackError}</p>
                      ) : null}

                      <p className="mt-4 text-xs leading-5 text-[var(--text-secondary)]">
                        Texts are available right away, and packs are billed with your next renewal.
                        You can remove a pack as long as this month&apos;s usage still fits in what&apos;s left.
                      </p>
                    </>
                  ) : isPro && isApple ? (
                    <p className="mt-4 text-sm text-[var(--text-secondary)]">
                      Text packs aren&apos;t available yet for plans billed through Apple.
                      Email support@wagzly.com if you need more texts.
                    </p>
                  ) : (
                    <p className="mt-4 text-sm text-[var(--text-secondary)]">
                      Basic includes 400 texts a month. Pro includes 1,500, and you can add packs on top.
                    </p>
                  )}
                </section>
              </div>
            ) : null}

            {/* ── PAYMENTS ── */}
            {activeTab === "payments" ? (
              <StripeConnectSection
                accessToken={accessToken}
                isPro={isPro}
                initialStatus={paymentStatus}
                justConnected={justConnected}
              />
            ) : null}

            {/* ── IMPORT ── */}
            {activeTab === "import" ? (
              <MoeGoImporter accessToken={accessToken} />
            ) : null}

            {/* ── ACCOUNT & HELP ── */}
            {activeTab === "account" ? (
              <div className="space-y-6">
                <section className="soft-card p-6">
                  <p className="eyebrow">Your account</p>
                  <div className="mt-4 grid gap-4 sm:grid-cols-3">
                    <Info label="Name" value={profile?.full_name} />
                    <Info label="Email" value={userEmail} capitalize={false} />
                    <Info label="Business" value={businessName} />
                  </div>

                  <div className="mt-6 flex flex-col gap-4 border-t border-[var(--divider-soft)] pt-6 sm:flex-row sm:items-center sm:justify-between">
                    <div>
                      <p className="text-sm font-bold text-[var(--text-primary)]">Password</p>
                      <p className="mt-1 text-sm text-[var(--text-secondary)]">
                        {resetStatus === "sent"
                          ? `Check ${userEmail} for a link to set a new password.`
                          : "We'll email you a link to set a new password."}
                      </p>
                    </div>
                    <button
                      type="button"
                      className="secondary-button shrink-0"
                      onClick={handleSendPasswordReset}
                      disabled={!userEmail || resetStatus !== "idle"}
                    >
                      {resetStatus === "sending"
                        ? "Sending..."
                        : resetStatus === "sent"
                        ? "Email sent"
                        : "Send reset email"}
                    </button>
                  </div>

                  <div className="mt-6 flex flex-col gap-4 border-t border-[var(--divider-soft)] pt-6 sm:flex-row sm:items-center sm:justify-between">
                    <div>
                      <p className="text-sm font-bold text-[var(--text-primary)]">Sign out</p>
                      <p className="mt-1 text-sm text-[var(--text-secondary)]">
                        Signs you out of this website. The Wagzly app stays signed in.
                      </p>
                    </div>
                    <button
                      className="secondary-button shrink-0"
                      type="button"
                      onClick={handleSignOut}
                      disabled={signingOut}
                    >
                      {signingOut ? "Signing out..." : "Sign out"}
                    </button>
                  </div>
                </section>

                <section className="soft-card p-6">
                  <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
                    <div>
                      <p className="eyebrow">Help</p>
                      <p className="mt-3 text-sm leading-6 text-[var(--text-secondary)]">
                        Email{" "}
                        <a href="mailto:support@wagzly.com" className="font-semibold text-[var(--rose-primary)] hover:underline">
                          support@wagzly.com
                        </a>{" "}
                        and we&apos;ll get back to you as soon as we can.
                      </p>
                    </div>
                    <a href="mailto:support@wagzly.com" className="primary-button shrink-0">
                      Email support
                    </a>
                  </div>

                  <div className="mt-6 space-y-3">
                    <SupportRow
                      title="How do I add or manage groomers?"
                      body="Open the Wagzly app and go to Settings → Staff. Each groomer joins with an invite link and creates their own login. Groomer logins are included with Pro, and with every plan during the free trial."
                    />
                    <SupportRow
                      title="How do I update my billing or cancel?"
                      body={`Go to the Billing tab and choose "Manage billing" to update your card, download invoices, or cancel in Stripe. If you subscribed in the iPhone app, Apple handles your billing instead: go to ${APPLE_MANAGE_TEXT}.`}
                    />
                    <SupportRow
                      title="When will my texting number be ready?"
                      body="When you finish messaging setup in the Wagzly app (Settings → Messaging), Wagzly gets you a local texting number and registers it with the phone carriers. Approval usually takes a few business days, and your status shows on the Overview tab."
                    />
                    <SupportRow
                      title="Where do I change my business details?"
                      body="Edit your business name, phone, and website on the Overview tab. Hours, services, and everything else are in the Wagzly app under Settings."
                    />
                    <SupportRow
                      title="I forgot my password. What do I do?"
                      body={'Use "Send reset email" above, or "Forgot password?" on the login page, and we\'ll email you a link to set a new one.'}
                    />
                  </div>
                </section>

                <section className="rounded-[22px] border border-red-200 bg-red-50 p-6">
                  <p className="text-sm font-bold text-red-800">Delete your account</p>
                  <p className="mt-1.5 text-sm leading-6 text-red-700/90">
                    Request permanent deletion of your Wagzly account and all of your business data.
                    This can&apos;t be undone.
                  </p>
                  <a
                    href="/delete-account"
                    className="secondary-button mt-4 inline-flex border-red-300 bg-white text-red-700 hover:bg-red-100"
                  >
                    Request account deletion
                  </a>
                </section>
              </div>
            ) : null}

          </div>
        </div>
      </section>
    </main>
  );
}

// ── Sub-components ──────────────────────────────────────────────

function AccountLoading() {
  return (
    <main className="site-shell">
      <section className="mx-auto min-h-screen max-w-7xl px-4 py-8 sm:px-6 sm:py-10">
        <div className="mb-8 space-y-2">
          <div className="h-4 w-28 animate-pulse rounded-full bg-[var(--soft-surface)]" />
          <div className="h-8 w-48 animate-pulse rounded-2xl bg-[var(--soft-surface)]" />
          <div className="h-4 w-64 animate-pulse rounded-full bg-[var(--soft-surface)]" />
        </div>
        <div className="grid gap-6 lg:grid-cols-[260px_1fr]">
          <div className="soft-card h-72 animate-pulse" />
          <div className="space-y-4">
            <div className="soft-card h-52 animate-pulse" />
            <div className="soft-card h-36 animate-pulse" />
          </div>
        </div>
      </section>
    </main>
  );
}

function Info({
  label,
  value,
  warn = false,
  capitalize = true,
  href,
}: {
  label: string;
  value?: string | null;
  warn?: boolean;
  capitalize?: boolean;
  href?: string;
}) {
  const hasValue = Boolean(value && value.trim());
  const valueClass = `mt-1.5 font-bold ${capitalize ? "capitalize" : ""} ${
    warn ? "text-red-700" : "text-[var(--text-primary)]"
  }`;

  return (
    <div
      className={`rounded-2xl p-4 ${
        warn
          ? "bg-red-50 ring-1 ring-red-200"
          : "bg-[var(--soft-surface)]"
      }`}
    >
      <p className="text-xs font-semibold uppercase tracking-[0.1em] text-[var(--text-secondary)]">
        {label}
      </p>
      {hasValue && href ? (
        <a href={href} className={`${valueClass} block truncate hover:underline`}>
          {value}
        </a>
      ) : (
        <p className={valueClass}>{hasValue ? value : "Not set"}</p>
      )}
    </div>
  );
}

function StatTile({
  label,
  value,
  accent = false,
  statusColor,
  small = false,
}: {
  label: string;
  value: string;
  accent?: boolean;
  statusColor?: string;
  small?: boolean;
}) {
  const dot =
    statusColor === "green"
      ? "bg-green-400"
      : statusColor === "red"
      ? "bg-red-400"
      : statusColor === "amber"
      ? "bg-amber-400"
      : null;

  return (
    <div
      className={`rounded-2xl p-4 ${
        accent
          ? "bg-[var(--rose-primary)] text-white"
          : "bg-[var(--soft-surface)]"
      }`}
    >
      <p
        className={`text-xs font-semibold uppercase tracking-[0.1em] ${
          accent ? "text-white/70" : "text-[var(--text-secondary)]"
        }`}
      >
        {label}
      </p>
      <div className="mt-1.5 flex items-center gap-2">
        {dot ? (
          <span className={`inline-block h-2 w-2 shrink-0 rounded-full ${dot}`} />
        ) : null}
        <p
          className={`font-bold capitalize leading-snug ${
            accent ? "text-white" : "text-[var(--text-primary)]"
          } ${small ? "text-sm" : "text-lg"}`}
        >
          {value && value.trim() ? value : "Not set"}
        </p>
      </div>
    </div>
  );
}

function Notice({
  tone,
  children,
}: {
  tone: "amber" | "red";
  children: React.ReactNode;
}) {
  const style =
    tone === "amber"
      ? "border-amber-200 bg-amber-50 text-amber-800"
      : "border-red-200 bg-red-50 text-red-800";
  return (
    <div className={`mb-6 rounded-2xl border px-5 py-4 ${style}`}>{children}</div>
  );
}

function StatusLine({ color, text }: { color: string; text: string }) {
  const dot =
    color === "green"
      ? "bg-green-500"
      : color === "red"
      ? "bg-red-500"
      : color === "amber"
      ? "bg-amber-400"
      : "bg-[var(--divider-soft)]";
  return (
    <p className="mt-3 flex items-center gap-2 text-lg font-bold text-[var(--text-primary)]">
      <span className={`inline-block h-2.5 w-2.5 shrink-0 rounded-full ${dot}`} />
      {text}
    </p>
  );
}

function StatusBadge({
  status,
  large = false,
}: {
  status?: string | null;
  large?: boolean;
}) {
  const size = large ? "px-3 py-1 text-sm" : "px-2 py-0.5 text-xs";

  const style =
    status === "active"
      ? "bg-green-100 text-green-700"
      : status === "trialing"
      ? "bg-amber-100 text-amber-700"
      : status === "canceled" || status === "incomplete_expired"
      ? "bg-red-100 text-red-700"
      : status === "past_due"
      ? "bg-orange-100 text-orange-700"
      : "bg-[var(--soft-surface)] text-[var(--text-secondary)]";

  return (
    <span
      className={`inline-flex items-center rounded-full font-bold capitalize ${size} ${style}`}
    >
      {prettyStatus(status)}
    </span>
  );
}

function DownloadAppCard() {
  return (
    <section className="soft-card p-6">
      <p className="text-sm font-semibold uppercase tracking-[0.2em] text-[var(--rose-primary)]">
        iOS and Android
      </p>

      <h2 className="mt-2 text-2xl font-bold text-[var(--text-primary)]">
        Download Wagzly on your phone
      </h2>

      <p className="mt-3 max-w-2xl text-sm leading-6 text-[var(--text-secondary)]">
        Your schedule, clients, pets, payments, and messages all live in the
        Wagzly app. Sign in with the same email and password you use here.
      </p>

      <div className="mt-6 flex flex-wrap items-center gap-5">
        <a
          href="https://apps.apple.com/us/app/wagzly/id6775014396"
          target="_blank"
          rel="noopener noreferrer"
          className="flex h-[54px] w-[180px] items-center justify-center"
        >
          <Image
            src="/images/store/appstore.svg"
            alt="Download on the App Store"
            width={180}
            height={54}
            className="h-[54px] w-[180px] object-contain"
          />
        </a>

        <a
          href="https://play.google.com/store/apps/details?id=com.wagzly.app"
          target="_blank"
          rel="noopener noreferrer"
          className="flex h-[54px] w-[180px] items-center justify-center"
        >
          <Image
            src="/images/store/googleplay.png"
            alt="Get it on Google Play"
            width={180}
            height={54}
            className="h-[54px] w-[180px] object-contain"
          />
        </a>
      </div>
    </section>
  );
}

function SupportRow({ title, body }: { title: string; body: string }) {
  const [open, setOpen] = useState(false);

  return (
    <div className="rounded-2xl border border-[var(--divider-soft)] bg-[var(--soft-surface)]">
      <button
        type="button"
        onClick={() => setOpen(!open)}
        className="flex w-full items-center justify-between gap-4 px-5 py-4 text-left"
      >
        <span className="text-sm font-bold text-[var(--text-primary)]">
          {title}
        </span>
        <svg
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          className={`h-4 w-4 shrink-0 text-[var(--text-secondary)] transition-transform ${
            open ? "rotate-180" : ""
          }`}
        >
          <path strokeLinecap="round" strokeLinejoin="round" d="M19 9l-7 7-7-7" />
        </svg>
      </button>
      {open ? (
        <div className="border-t border-[var(--divider-soft)] px-5 pb-4 pt-3">
          <p className="text-sm leading-6 text-[var(--text-secondary)]">{body}</p>
        </div>
      ) : null}
    </div>
  );
}

// ── Helpers ──────────────────────────────────────────────

function smsStatusColor(status?: string | null): string {
  switch (status) {
    case "active":
    case "approved":
      return "green";
    case "pending":
    case "ready_to_submit":
      return "amber";
    case "failed":
      return "red";
    default:
      return "neutral";
  }
}
