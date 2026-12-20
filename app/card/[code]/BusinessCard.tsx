"use client";

import Image from "next/image";
import { useCallback, useEffect, useRef, useState } from "react";
import TurnstileWidget, { type TurnstileHandle } from "@/components/TurnstileWidget";

type PublicPerson = {
  key: string;
  name: string;
  hasPhone: boolean;
};

type Person = {
  key: string;
  name: string;
  phone?: { e164: string; display: string };
  email: string;
};

type Props = {
  code: string;
  cardUrl: string;
  qrSvg: string;
  people: PublicPerson[];
  turnstileSiteKey: string;
};

type Status = "checking" | "ready" | "error";

const SITE_LINKS = [
  { href: "https://www.wagzly.com", label: "Visit wagzly.com", hint: "See what Wagzly does" },
  { href: "https://www.wagzly.com/features", label: "Features", hint: "Scheduling, payments and reminders" },
  { href: "https://www.wagzly.com/pricing", label: "Pricing", hint: "Plans for solo groomers and teams" },
  { href: "https://www.wagzly.com/create-account", label: "Start a free trial", hint: "14 days free, no setup fees" },
  { href: "https://calendar.app.google/wwNEKQs1KnJEaxbz6", label: "Book a live demo", hint: "A free 30-minute walkthrough" },
];

export default function BusinessCard({
  code,
  cardUrl,
  qrSvg,
  people: publicPeople,
  turnstileSiteKey,
}: Props) {
  const [status, setStatus] = useState<Status>("checking");
  const [people, setPeople] = useState<Person[] | null>(null);
  const [vcardUrl, setVcardUrl] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const turnstileRef = useRef<TurnstileHandle>(null);
  const requested = useRef(false);

  const reveal = useCallback(
    async (turnstileToken: string) => {
      if (requested.current) return;
      requested.current = true;
      try {
        const response = await fetch("/api/card/reveal", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ code, turnstileToken }),
        });
        if (!response.ok) throw new Error("reveal failed");
        const data = (await response.json()) as {
          people: Person[];
          vcardUrl: string;
        };
        setPeople(data.people);
        setVcardUrl(data.vcardUrl);
        setStatus("ready");
      } catch {
        requested.current = false;
        setStatus("error");
      }
    },
    [code]
  );

  // No human check set up (local development): load straight away.
  useEffect(() => {
    if (turnstileSiteKey) return;
    const timer = window.setTimeout(() => void reveal(""), 0);
    return () => window.clearTimeout(timer);
  }, [turnstileSiteKey, reveal]);

  const onToken = useCallback(
    (token: string) => {
      if (token) void reveal(token);
    },
    [reveal]
  );

  function retry() {
    setStatus("checking");
    if (turnstileSiteKey) {
      turnstileRef.current?.reset();
    } else {
      void reveal("");
    }
  }

  function saveContact() {
    if (vcardUrl) window.location.href = vcardUrl;
  }

  async function copyLink() {
    try {
      await navigator.clipboard.writeText(cardUrl);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      // Clipboard blocked: nothing useful to do.
    }
  }

  async function shareCard() {
    const shareData = {
      title: "Wagzly",
      text: "Here's Wagzly's contact card. Tap to save their info:",
      url: cardUrl,
    };
    if (typeof navigator.share === "function") {
      try {
        await navigator.share(shareData);
      } catch {
        // Closed the share sheet: fine.
      }
      return;
    }
    await copyLink();
  }

  const ready = status === "ready" && people !== null;

  return (
    <main className="min-h-dvh bg-[radial-gradient(120%_80%_at_50%_0%,#f3e3ea_0%,var(--cream-background)_55%)] px-4 pb-12 pt-6 sm:pt-12">
      <div className="mx-auto w-full max-w-[420px]">
        <article className="overflow-hidden rounded-[28px] border border-[var(--divider-soft)] bg-white shadow-[0_24px_60px_-28px_rgba(46,36,48,0.35)]">
          {/* Header */}
          <header className="relative px-6 pb-6 pt-8 text-center">
            <div
              aria-hidden
              className="absolute inset-x-0 top-0 h-28 bg-[linear-gradient(135deg,#f6e4ec_0%,#efe4f4_100%)]"
            />
            <div className="relative mx-auto flex h-28 w-28 items-center justify-center rounded-[28px] border border-[var(--divider-soft)] bg-white shadow-[0_10px_30px_-14px_rgba(169,111,132,0.6)]">
              <Image
                src="/images/logo/WagzlyCompact1.png"
                alt="Wagzly"
                width={96}
                height={96}
                priority
                className="h-24 w-24 object-contain"
              />
            </div>
            <h1 className="relative mt-4 text-[26px] font-extrabold tracking-tight text-[var(--text-primary)]">
              Wagzly
            </h1>
            <p className="relative mt-1 text-[15px] font-medium text-[var(--text-secondary)]">
              Mobile grooming software
            </p>

            <div className="relative mt-6 grid grid-cols-2 gap-3">
              <button
                type="button"
                onClick={saveContact}
                disabled={!ready}
                className="inline-flex h-12 items-center justify-center gap-2 whitespace-nowrap rounded-2xl bg-[var(--rose-primary)] px-3 text-[15px] font-bold text-white transition hover:bg-[var(--rose-primary-dark)] disabled:cursor-wait disabled:opacity-60"
              >
                <PersonPlusIcon />
                Save contact
              </button>
              <button
                type="button"
                onClick={shareCard}
                className="inline-flex h-12 items-center justify-center gap-2 whitespace-nowrap rounded-2xl border border-[var(--divider-soft)] bg-white px-3 text-[15px] font-bold text-[var(--rose-primary-dark)] transition hover:border-[var(--rose-primary)]"
              >
                <ShareIcon />
                Share card
              </button>
            </div>
          </header>

          {/* Contacts */}
          <section className="border-t border-[var(--divider-soft)] px-6 py-6">
            <SectionTitle>Get in touch</SectionTitle>
            <ul className="mt-3 space-y-2">
              {publicPeople.map((person) => {
                const full = people?.find((p) => p.key === person.key);
                return (
                  <li
                    key={person.key}
                    className="rounded-2xl bg-[var(--soft-surface)] p-3.5"
                  >
                    <div className="flex items-center gap-3">
                      <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-white text-[17px] font-extrabold text-[var(--rose-primary-dark)]">
                        {person.name.charAt(0)}
                      </div>
                      <div className="min-w-0 flex-1">
                        <p className="text-[15px] font-bold text-[var(--text-primary)]">
                          {person.name}
                        </p>
                        {full ? (
                          <div className="text-[13px] leading-5 text-[var(--text-secondary)]">
                            {full.phone && (
                              <a href={`tel:${full.phone.e164}`} className="block break-all hover:text-[var(--rose-primary-dark)]">
                                {full.phone.display}
                              </a>
                            )}
                            <a href={`mailto:${full.email}`} className="block break-all hover:text-[var(--rose-primary-dark)]">
                              {full.email}
                            </a>
                          </div>
                        ) : (
                          <div className="mt-1.5 space-y-1.5" aria-hidden>
                            {person.hasPhone && <div className="h-3 w-28 animate-pulse rounded-full bg-[var(--divider-soft)]" />}
                            <div className="h-3 w-40 animate-pulse rounded-full bg-[var(--divider-soft)]" />
                          </div>
                        )}
                      </div>
                    </div>
                    <div className="mt-3 flex gap-2">
                      {person.hasPhone && (
                        <>
                          <ActionLink
                            href={full?.phone ? `tel:${full.phone.e164}` : undefined}
                            label="Call"
                            fullLabel={`Call ${person.name}`}
                          >
                            <PhoneIcon />
                          </ActionLink>
                          <ActionLink
                            href={full?.phone ? `sms:${full.phone.e164}` : undefined}
                            label="Text"
                            fullLabel={`Text ${person.name}`}
                          >
                            <MessageIcon />
                          </ActionLink>
                        </>
                      )}
                      <ActionLink
                        href={full ? `mailto:${full.email}` : undefined}
                        label="Email"
                        fullLabel={`Email ${person.name}`}
                      >
                        <MailIcon />
                      </ActionLink>
                    </div>
                  </li>
                );
              })}
            </ul>

            {status === "error" && (
              <div className="mt-3 flex items-center justify-between gap-3 rounded-2xl border border-[var(--divider-soft)] px-4 py-3 text-[13px] text-[var(--text-secondary)]">
                <span>Couldn&apos;t load the contact details.</span>
                <button
                  type="button"
                  onClick={retry}
                  className="shrink-0 font-bold text-[var(--rose-primary-dark)]"
                >
                  Try again
                </button>
              </div>
            )}

            {turnstileSiteKey && !ready && (
              <div className="mt-3">
                <TurnstileWidget
                  ref={turnstileRef}
                  siteKey={turnstileSiteKey}
                  onToken={onToken}
                  appearance="interaction-only"
                />
              </div>
            )}
          </section>

          {/* Website links */}
          <section className="border-t border-[var(--divider-soft)] px-6 py-6">
            <SectionTitle>Explore Wagzly</SectionTitle>
            <ul className="mt-3 divide-y divide-[var(--divider-soft)] overflow-hidden rounded-2xl border border-[var(--divider-soft)]">
              {SITE_LINKS.map((link) => (
                <li key={link.href}>
                  <a
                    href={link.href}
                    target="_blank"
                    rel="noopener"
                    className="flex items-center gap-3 px-4 py-3.5 transition hover:bg-[var(--soft-surface)]"
                  >
                    <div className="min-w-0 flex-1">
                      <p className="text-[15px] font-bold text-[var(--text-primary)]">{link.label}</p>
                      <p className="truncate text-[13px] text-[var(--text-secondary)]">{link.hint}</p>
                    </div>
                    <ChevronIcon />
                  </a>
                </li>
              ))}
            </ul>

            <div className="mt-4 grid grid-cols-2 gap-3">
              <a
                href="https://apps.apple.com/us/app/wagzly/id6775014396"
                target="_blank"
                rel="noopener"
                className="flex h-12 items-center justify-center"
              >
                <Image
                  src="/images/store/appstore.svg"
                  alt="Download on the App Store"
                  width={150}
                  height={45}
                  className="h-[45px] w-auto object-contain"
                />
              </a>
              <a
                href="https://play.google.com/store/apps/details?id=com.wagzly.app"
                target="_blank"
                rel="noopener"
                className="flex h-12 items-center justify-center"
              >
                <Image
                  src="/images/store/googleplay.png"
                  alt="Get it on Google Play"
                  width={152}
                  height={45}
                  className="h-[45px] w-auto object-contain"
                />
              </a>
            </div>
          </section>

          {/* Pass it on */}
          <section className="border-t border-[var(--divider-soft)] bg-[var(--cream-background)] px-6 py-6">
            <SectionTitle>Pass it on</SectionTitle>
            <div className="mt-3 flex items-center gap-4">
              <div
                className="h-[112px] w-[112px] shrink-0 rounded-2xl border border-[var(--divider-soft)] bg-white p-2.5 [&_svg]:h-full [&_svg]:w-full"
                role="img"
                aria-label="QR code for this card"
                dangerouslySetInnerHTML={{ __html: qrSvg }}
              />
              <div className="min-w-0">
                <p className="text-[14px] leading-5 text-[var(--text-secondary)]">
                  Scan the code with a phone camera, or send the link to someone who could use it.
                </p>
                <button
                  type="button"
                  onClick={copyLink}
                  className="mt-2.5 inline-flex h-9 items-center gap-1.5 rounded-xl border border-[var(--divider-soft)] bg-white px-3 text-[13px] font-bold text-[var(--rose-primary-dark)] transition hover:border-[var(--rose-primary)]"
                >
                  <LinkIcon />
                  {copied ? "Link copied" : "Copy link"}
                </button>
              </div>
            </div>
          </section>
        </article>

        <p className="mt-6 text-center text-[12px] text-[var(--text-secondary)]">
          © {new Date().getFullYear()} Wagzly
        </p>
      </div>
    </main>
  );
}

function SectionTitle({ children }: { children: React.ReactNode }) {
  return (
    <h2 className="text-[12px] font-bold uppercase tracking-[0.08em] text-[var(--text-secondary)]">
      {children}
    </h2>
  );
}

function ActionLink({
  href,
  label,
  fullLabel,
  children,
}: {
  href?: string;
  label: string;
  fullLabel: string;
  children: React.ReactNode;
}) {
  const className =
    "inline-flex h-10 flex-1 items-center justify-center gap-1.5 rounded-xl bg-white text-[14px] font-bold text-[var(--rose-primary-dark)] transition";
  if (!href) {
    return (
      <span aria-label={fullLabel} className={`${className} opacity-50`}>
        {children}
        {label}
      </span>
    );
  }
  return (
    <a
      href={href}
      aria-label={fullLabel}
      className={`${className} hover:bg-[var(--rose-primary)] hover:text-white`}
    >
      {children}
      {label}
    </a>
  );
}

const iconProps = {
  width: 18,
  height: 18,
  viewBox: "0 0 24 24",
  fill: "none",
  stroke: "currentColor",
  strokeWidth: 2,
  strokeLinecap: "round" as const,
  strokeLinejoin: "round" as const,
  "aria-hidden": true,
};

function PhoneIcon() {
  return (
    <svg {...iconProps}>
      <path d="M22 16.92v3a2 2 0 0 1-2.18 2 19.8 19.8 0 0 1-8.63-3.07 19.5 19.5 0 0 1-6-6A19.8 19.8 0 0 1 2.12 4.18 2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72c.13.96.36 1.9.7 2.81a2 2 0 0 1-.45 2.11L8.09 9.91a16 16 0 0 0 6 6l1.27-1.27a2 2 0 0 1 2.11-.45c.91.34 1.85.57 2.81.7A2 2 0 0 1 22 16.92z" />
    </svg>
  );
}

function MessageIcon() {
  return (
    <svg {...iconProps}>
      <path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z" />
    </svg>
  );
}

function MailIcon() {
  return (
    <svg {...iconProps}>
      <rect x="2" y="4" width="20" height="16" rx="2" />
      <path d="m22 7-10 6L2 7" />
    </svg>
  );
}

function ShareIcon() {
  return (
    <svg {...iconProps}>
      <path d="M4 12v8a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-8" />
      <path d="M16 6l-4-4-4 4" />
      <path d="M12 2v13" />
    </svg>
  );
}

function PersonPlusIcon() {
  return (
    <svg {...iconProps}>
      <path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2" />
      <circle cx="9" cy="7" r="4" />
      <path d="M19 8v6M22 11h-6" />
    </svg>
  );
}

function LinkIcon() {
  return (
    <svg {...iconProps} width={15} height={15}>
      <path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71" />
      <path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71" />
    </svg>
  );
}

function ChevronIcon() {
  return (
    <svg {...iconProps} className="shrink-0 text-[var(--text-secondary)]">
      <path d="m9 18 6-6-6-6" />
    </svg>
  );
}
