import Image from "next/image";
import Link from "next/link";
import HomeCtas from "../components/HomeCtas";
import Reveal from "../components/Reveal";
import FaqAccordion from "../components/FaqAccordion";
import {
  ArrowRightIcon,
  BriefcaseIcon,
  CalendarIcon,
  CardIcon,
  ChatIcon,
  Check,
  HeartIcon,
  ImportIcon,
  PinIcon,
  ScissorsIcon,
  UserIcon,
  VanIcon,
} from "../components/Icons";
import { faqs } from "../lib/faq-data";
import { changed } from "../lib/audit-changes";
import Hl from "../components/Hl";

const demoBookingUrl = "https://calendar.app.google/wwNEKQs1KnJEaxbz6";

const faqJsonLd = {
  "@context": "https://schema.org",
  "@type": "FAQPage",
  mainEntity: faqs.map(({ q, a }) => ({
    "@type": "Question",
    name: q,
    acceptedAnswer: {
      "@type": "Answer",
      text: a,
    },
  })),
};

export default function HomePage() {
  return (
    <main className="site-shell">
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(faqJsonLd) }}
      />

      {/* ── Hero ── */}
      <section className="relative overflow-hidden">
        <div className="relative z-10 mx-auto max-w-6xl px-6 pb-16 pt-10 lg:pb-24 lg:pt-16">
          <div className="grid items-center gap-14 lg:grid-cols-[1.05fr_0.95fr]">
            <div>
              <p className="eyebrow">All-in-one grooming software</p>

              <h1 className="mt-5 text-5xl font-extrabold leading-[1.02] tracking-tight sm:text-6xl lg:text-7xl">
                Groom more.
                <br />
                <span className="headline-accent">
                  Manage less.
                  <svg
                    className="headline-swish"
                    viewBox="0 0 300 24"
                    preserveAspectRatio="none"
                    aria-hidden="true"
                  >
                    <path
                      fill="currentColor"
                      d="M3 19C70 9 170 3 297 6c3 .1 3 3.6 0 3.8C178 12 85 16 9 23.5 2.6 24.2 .4 19.6 3 19z"
                    />
                  </svg>
                </span>
              </h1>

              <p className="mt-14 max-w-lg text-lg leading-8 text-[var(--text-secondary)]">
                Scheduling, client and pet records, payments, and automated
                reminders in one simple app, built for mobile groomers.
              </p>

              <HomeCtas demoBookingUrl={demoBookingUrl} />
            </div>

            {/* Real app screens instead of a marketing graphic */}
            <div className="relative mx-auto flex w-full max-w-md items-end justify-center">
              <div
                className="absolute inset-x-6 bottom-6 top-16 rounded-[3rem] opacity-90"
                style={{
                  background:
                    "var(--soft-surface)",
                }}
              />
              <div className="phone-frame relative z-10 w-[46%] -rotate-6 translate-y-6">
                <Image
                  src="/images/app/screen-schedule.png"
                  alt="Wagzly schedule screen"
                  width={706}
                  height={1494}
                  sizes="(min-width: 1024px) 210px, 42vw"
                  className="block w-full"
                  priority
                />
              </div>
              <div className="phone-frame relative z-20 -ml-8 w-[52%]">
                <Image
                  src="/images/app/screen-dashboard.png"
                  alt="Wagzly dashboard screen"
                  width={706}
                  height={1494}
                  sizes="(min-width: 1024px) 240px, 48vw"
                  className="block w-full"
                  priority
                />
              </div>

              <div className="float-chip -bottom-5 left-0 z-30 text-xs sm:left-2 sm:text-sm">
                <span className="float-dot shrink-0" />
                <span className="font-semibold text-[var(--text-primary)]">
                  Reminder confirmed by client
                </span>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* ── Four pillars (same four as the banner) ── */}
      <section className="border-y border-[var(--divider-soft)] bg-white">
        <div className="mx-auto grid max-w-6xl gap-6 px-6 py-10 sm:grid-cols-2 lg:grid-cols-4">
          {pillars.map(({ title, desc, icon }) => (
            <div key={title} className="flex items-start gap-4">
              <span className="icon-tile shrink-0">{icon}</span>
              <div>
                <p className="font-bold text-[var(--text-primary)]">{title}</p>
                <p className="mt-1 text-sm leading-6 text-[var(--text-secondary)]"><Hl>{desc}</Hl></p>
              </div>
            </div>
          ))}
        </div>
      </section>

      {/* ── Features ── */}
      <section id="features" className="mx-auto max-w-6xl px-6 py-20">
        <Reveal className="text-center">
          <p className="eyebrow justify-center">What&apos;s inside</p>
          <h2 className="mt-3 text-3xl font-bold sm:text-4xl">
            Everything your grooming day needs
          </h2>
          <p className="mx-auto mt-4 max-w-2xl text-[var(--text-secondary)]">
            One app for the business owner and every groomer on the road, from
            the first booking to the final payment.
          </p>
        </Reveal>

        <div className="mt-12 grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
          {bentoFeatures.map(({ title, desc, icon, span }, i) => (
            <Reveal
              key={title}
              delay={i * 80}
              className={`bento-card p-7 ${span ?? ""}`}
            >
              <span className="icon-tile">{icon}</span>
              <h3 className="mt-5 text-lg font-bold text-[var(--text-primary)]">{title}</h3>
              <p className="mt-2 max-w-md text-sm leading-6 text-[var(--text-secondary)]"><Hl>{desc}</Hl></p>
            </Reveal>
          ))}
        </div>

        <div className="mt-10 text-center">
          <Link href="/features" className="secondary-button inline-flex items-center gap-2">
            See all features
            <ArrowRightIcon />
          </Link>
        </div>
      </section>

      {/* ── Built with groomers ── */}
      {/* When you have groomer testimonials, add them as a row of quote cards
          at the bottom of this section. */}
      <section className="plum-band">
        <div className="relative z-10 mx-auto max-w-6xl px-6 py-20">
          <div className="grid items-center gap-12 lg:grid-cols-2">
            <Reveal>
              <p className="text-xs font-bold uppercase tracking-[0.18em] text-[var(--mauve-secondary)]">
                Our promise
              </p>
              <h2 className="mt-4 text-4xl font-extrabold leading-tight sm:text-5xl">
                Built with groomers.
                <br />
                <span className="text-[var(--mauve-secondary)]">Made for groomers.</span>
              </h2>
              <p className="mt-6 max-w-lg text-lg leading-8 text-white/80">
                Wagzly isn&apos;t generic booking software with a dog on the
                logo. Every screen is shaped by working mobile groomers, around
                vans, drive times, and long days on the road.
              </p>
            </Reveal>

            <div className="grid gap-4">
              {promises.map(({ title, desc, icon }, i) => (
                <Reveal
                  key={title}
                  delay={i * 100}
                  className="flex items-start gap-4 rounded-3xl border border-white/10 bg-white/[0.06] p-5 backdrop-blur"
                >
                  <span className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-white/10 text-[var(--mauve-secondary)]">
                    {icon}
                  </span>
                  <div>
                    <h3 className="font-bold">{title}</h3>
                    <p className="mt-1 text-sm leading-6 text-white/75"><Hl>{desc}</Hl></p>
                  </div>
                </Reveal>
              ))}
            </div>
          </div>
        </div>
      </section>

      {/* ── How it works ── */}
      <section className="mx-auto max-w-6xl px-6 py-20">
        <Reveal className="text-center">
          <p className="eyebrow justify-center">Getting started</p>
          <h2 className="mt-3 text-3xl font-bold sm:text-4xl">
            Up and running in minutes
          </h2>
        </Reveal>

        <div className="mt-12 grid gap-6 sm:grid-cols-3">
          {steps.map(({ number, title, desc }, i) => (
            <Reveal key={number} delay={i * 100} className="soft-card p-7">
              <div className="flex h-11 w-11 items-center justify-center rounded-full bg-[var(--rose-primary)] text-base font-extrabold text-white shadow-[0_8px_20px_rgba(197,143,161,0.3)]">
                {number}
              </div>
              <h3 className="mt-5 text-lg font-bold text-[var(--text-primary)]">{title}</h3>
              <p className="mt-2 text-sm leading-6 text-[var(--text-secondary)]">{desc}</p>
            </Reveal>
          ))}
        </div>
      </section>

      {/* ── Built for Teams ── */}
      <div className="bg-[var(--soft-surface)]">
        <section className="mx-auto max-w-6xl px-6 py-20">
          <Reveal className="text-center">
            <p className="eyebrow justify-center">Two roles, one platform</p>
            <h2 className="mt-3 text-3xl font-bold sm:text-4xl">
              Built for how grooming businesses actually work
            </h2>
            <p className="mx-auto mt-4 max-w-2xl text-[var(--text-secondary)]">
              Owners run the business. Groomers see only what they need to get
              through their day.{" "}
              <mark className="audit-change">
                On Pro (and during your free trial), every groomer gets their
                own login with the access you choose.
              </mark>
            </p>
          </Reveal>

          <div className="mt-12 grid gap-6 lg:grid-cols-2">
            <RoleCard
              icon={<BriefcaseIcon className="h-6 w-6" />}
              title="Business Owner"
              intro="Full control of your grooming business from one dashboard."
              items={[
                "Manage all appointments and scheduling",
                "View and edit client & pet records",
                "Track finances, payments, and expenses",
                "Manage vans, mileage, and reports",
                "Configure business settings and SMS",
                "Invite groomers and manage staff access",
              ]}
            />
            <RoleCard
              delay={100}
              icon={<ScissorsIcon className="h-6 w-6" />}
              title="Groomer"
              intro={changed("A focused view of their own day, without the clutter. Groomer logins are included with Pro.")}
              items={[
                "View their own appointments for the day",
                changed("Jump to any upcoming day from the week strip or calendar"),
                "Access route maps and navigation",
                "Clock in and out of appointments",
              ]}
              note={changed("By default, groomers can't see client records, finances, other groomers' schedules, or business settings. You can choose to let each groomer view clients, message clients, or book their own appointments.")}
            />
          </div>
        </section>
      </div>

      {/* ── Pricing summary (full details live on /pricing) ── */}
      <section id="pricing" className="mx-auto max-w-5xl px-6 py-20">
        <Reveal className="text-center">
          <p className="eyebrow justify-center">Pricing</p>
          <h2 className="mt-3 text-3xl font-bold sm:text-4xl">
            Simple, honest pricing
          </h2>
          <p className="mx-auto mt-4 max-w-2xl text-[var(--text-secondary)]">
            Every plan includes the full scheduling system and a 14-day free
            trial. No setup fees, no contracts.
          </p>
        </Reveal>

        <div className="mt-12 grid gap-6 md:grid-cols-2">
          <Reveal className="soft-card flex flex-col p-8">
            <h3 className="text-lg font-bold text-[var(--text-primary)]">Basic</h3>
            <p className="mt-1 text-sm text-[var(--text-secondary)]"><mark className="audit-change">For solo groomers</mark></p>
            <p className="mt-5 text-4xl font-extrabold text-[var(--text-primary)]">
              $39.99<span className="text-base font-semibold text-[var(--text-secondary)]">/mo</span>
            </p>
            <ul className="check-list mt-6 flex-1 space-y-3 text-sm text-[var(--text-secondary)]">
              {basicHighlights.map((f) => (
                <li key={f}><Check /><span><Hl>{f}</Hl></span></li>
              ))}
            </ul>
            <Link href="/create-account" className="secondary-button mt-8 w-full">
              Start free trial
            </Link>
          </Reveal>

          <Reveal
            delay={100}
            className="relative flex flex-col overflow-hidden rounded-[22px] border-2 border-[var(--rose-primary)] bg-white p-8 shadow-[0_24px_56px_rgba(197,143,161,0.28)]"
          >
            <div className="flex items-start justify-between gap-3">
              <div>
                <h3 className="text-lg font-bold text-[var(--text-primary)]">Pro</h3>
                <p className="mt-1 text-sm text-[var(--text-secondary)]">For growing teams and fleets</p>
              </div>
              <span className="rounded-full bg-[var(--rose-primary)] px-3 py-1 text-xs font-bold text-white">
                Best for teams
              </span>
            </div>
            <p className="mt-5 text-4xl font-extrabold text-[var(--text-primary)]">
              $89.99<span className="text-base font-semibold text-[var(--text-secondary)]">/mo</span>
            </p>
            <ul className="check-list mt-6 flex-1 space-y-3 text-sm text-[var(--text-secondary)]">
              {proHighlights.map((f) => (
                <li key={f}><Check /><span><Hl>{f}</Hl></span></li>
              ))}
            </ul>
            <Link href="/create-account" className="primary-button mt-8 w-full">
              Start free trial
            </Link>
          </Reveal>
        </div>

        <div className="mt-8 text-center">
          <Link
            href="/pricing"
            className="inline-flex items-center gap-2 font-bold text-[var(--rose-primary)] hover:text-[var(--rose-primary-dark)]"
          >
            Compare every feature
            <ArrowRightIcon />
          </Link>
        </div>
      </section>

      {/* ── FAQ ── */}
      <div className="bg-[var(--soft-surface)]">
        <section className="mx-auto max-w-6xl px-6 py-20">
          <Reveal className="text-center">
            <p className="eyebrow justify-center">Questions</p>
            <h2 className="mt-3 text-3xl font-bold sm:text-4xl">
              Frequently asked questions
            </h2>
          </Reveal>
          <FaqAccordion />
        </section>
      </div>

      {/* ── Final CTA + download, styled like the bottom of the banner ── */}
      <section id="download" className="pink-band scroll-mt-28">
        <svg
          className="wave-divider absolute inset-x-0 top-0 text-[var(--soft-surface)]"
          viewBox="0 0 1440 56"
          preserveAspectRatio="none"
          aria-hidden="true"
        >
          <path
            fill="currentColor"
            d="M0 0h1440v20c-180 26-360 36-540 22S540 6 360 14 120 44 0 36z"
          />
        </svg>
        <div className="relative z-10 mx-auto max-w-4xl px-6 pb-20 pt-28 text-center">
          <h2 className="text-4xl font-extrabold leading-tight sm:text-5xl">
            Discover Wagzly
          </h2>
          <p className="mx-auto mt-5 max-w-xl text-lg leading-8 text-white/90">
            Try every feature free for 14 days. Cancel anytime from your
            account, and email support@wagzly.com to reach a real person.
          </p>
          <div className="mt-9 flex flex-wrap items-center justify-center gap-4">
            <Link href="/create-account" className="on-brand-button">
              Start your 14-day trial
            </Link>
            <a
              href={demoBookingUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="on-brand-ghost"
            >
              Book a live demo
            </a>
          </div>

          <div className="mx-auto mt-12 h-px max-w-md bg-white/25" />
          <p className="mt-8 text-sm font-semibold text-white/85">
            Available on iPhone and Android
          </p>
          <div className="mt-4 flex flex-wrap items-center justify-center gap-5">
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
        </div>
      </section>

      {/* ── Pet owners: kept small so the page stays focused on groomers ── */}
      <section className="bg-white">
        <div className="mx-auto flex max-w-6xl flex-col items-center justify-between gap-4 px-6 py-8 text-center sm:flex-row sm:text-left">
          <div className="flex items-center gap-4">
            <span className="icon-tile hidden shrink-0 sm:inline-flex">
              <PinIcon />
            </span>
            <div>
              <p className="font-bold text-[var(--text-primary)]">Pet parent looking for a groomer?</p>
              <p className="text-sm text-[var(--text-secondary)]">
                Find a Wagzly mobile groomer near you and request an appointment online.
              </p>
            </div>
          </div>
          <Link href="/book" className="secondary-button inline-flex shrink-0 items-center gap-2">
            Find a groomer
            <ArrowRightIcon />
          </Link>
        </div>
      </section>
    </main>
  );
}

// ── Sub-components ────────────────────────────────────────────────

function RoleCard({
  icon,
  title,
  intro,
  items,
  note,
  delay,
}: {
  icon: React.ReactNode;
  title: string;
  intro: string;
  items: string[];
  note?: string;
  delay?: number;
}) {
  return (
    <Reveal delay={delay} className="soft-card flex flex-col p-8">
      <span className="icon-tile">{icon}</span>
      <h3 className="mt-5 text-xl font-bold text-[var(--text-primary)]">{title}</h3>
      <p className="mt-2 text-sm text-[var(--text-secondary)]"><Hl>{intro}</Hl></p>
      <ul className="check-list mt-6 space-y-3 text-sm text-[var(--text-secondary)]">
        {items.map((item) => (
          <li key={item}><Check /><span><Hl>{item}</Hl></span></li>
        ))}
      </ul>
      {note ? (
        <p className="mt-6 rounded-2xl bg-[var(--soft-surface)] px-4 py-3 text-sm text-[var(--text-secondary)]">
          <Hl>{note}</Hl>
        </p>
      ) : null}
    </Reveal>
  );
}

// ── Data ──────────────────────────────────────────────────────────

const pillars = [
  {
    title: "Effortless Scheduling",
    desc: changed("Day board, month calendar, and route map for your whole team."),
    icon: <CalendarIcon />,
  },
  {
    title: "Client & Pet Management",
    desc: "Profiles, notes, flags, and full service history.",
    icon: <UserIcon />,
  },
  {
    title: "Easy Payments",
    desc: "Payment links, card on file, and tips via Stripe.",
    icon: <CardIcon />,
  },
  {
    title: "Automated Reminders",
    desc: "Texts that go out and get confirmed on their own.",
    icon: <ChatIcon />,
  },
];

const promises = [
  {
    title: "Designed around mobile grooming",
    desc: "Drive-time estimates, van and mileage tracking, and a groomer view made for the road.",
    icon: <VanIcon />,
  },
  {
    title: "Switch without starting over",
    desc: changed("Bring your clients and pets over from MoeGo or Groomer.io on any plan."),
    icon: <ImportIcon />,
  },
  {
    title: "Support from real people",
    desc: "Email support@wagzly.com and you'll hear back from a person, not a bot.",
    icon: <HeartIcon />,
  },
];

const steps = [
  {
    number: "1",
    title: "Create your account",
    desc: "Pick a plan and your 14-day free trial starts right away. No setup fees, no contracts.",
  },
  {
    number: "2",
    title: "Set up your schedule",
    desc: "Add or import your clients, pets, and services, then build your first day of appointments.",
  },
  {
    number: "3",
    title: "Run your grooming day",
    desc: "Appointments, reminders, payments, and client messages, all from one place.",
  },
];

const basicHighlights = [
  "Full appointment scheduling & route planning",
  "Client & pet profiles with service history",
  changed("Invoices, tip tracking & business snapshot"),
  "Automated reminders, 400 SMS / month",
  changed("1 owner login and 1 van (groomer logins are on Pro)"),
  changed("Payments & card on file (0.5% Wagzly fee)"),
];

const proHighlights = [
  "Everything in Basic",
  "Unlimited staff accounts & vans",
  "1,500 SMS / month, plus add-on packs",
  changed("Payments & card on file with no Wagzly fee"),
  changed("Expense tracking"),
];

const bentoFeatures: {
  title: string;
  desc: string;
  icon: React.ReactNode;
  span?: string;
}[] = [
  {
    title: "Effortless Scheduling",
    desc: changed("A drag-and-drop day board and month calendar with conflict checks built in, so you can see your whole team's day at a glance."),
    span: "sm:col-span-2 lg:col-span-2",
    icon: <CalendarIcon />,
  },
  {
    title: "Automated Reminders",
    desc: changed("Text reminders go out on their own, and clients confirm with a reply. Opt-outs are handled for you."),
    icon: <ChatIcon />,
  },
  {
    title: "Client & Pet Management",
    desc: "Breed, notes, behavior flags, and full service history, all before the leash changes hands.",
    icon: <UserIcon />,
  },
  {
    title: "Easy Payments",
    desc: "Stripe-powered payment links, card on file, tips, and outstanding balances tracked automatically.",
    icon: <CardIcon />,
  },
  {
    title: "Route Planning",
    desc: "Live drive-time estimates between stops keep your day realistic, not just idealistic.",
    icon: <PinIcon />,
  },
];
