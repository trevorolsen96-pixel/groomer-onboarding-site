import type { Metadata } from "next";
import Link from "next/link";
import { Check, PlanCell } from "../../components/Icons";
import { changed } from "../../lib/audit-changes";
import Hl from "../../components/Hl";

export const metadata: Metadata = {
  title: "Pricing | Mobile Grooming Software Plans",
  description:
    "Simple, transparent pricing for grooming teams. Wagzly Basic starts at $39.99/mo for the business owner. Wagzly Pro at $89.99/mo adds groomer logins for unlimited staff. 14-day free trial.",
};

const basicFeatures = [
  "Full appointment scheduling",
  "Client & pet profiles with service history",
  "Route planning & calendar views",
  "Mileage tracking for tax reporting",
  "Automated appointment reminders",
  "400 SMS / month",
  changed("1 business owner login (groomer logins are on Pro)"),
  "1 van",
  changed("Payment links (0.5% Wagzly fee per payment)"),
  changed("Card on file (0.5% Wagzly fee per charge)"),
  changed("Invoices & receipts"),
  changed("Tip tracking & business snapshot"),
];

const proFeatures = [
  "Everything in Basic",
  "1,500 SMS / month",
  changed("Groomer logins for unlimited staff, plus unlimited vans"),
  changed("Payment links with no Wagzly fee"),
  changed("Card on file with no Wagzly fee"),
  changed("Expense tracking"),
  "SMS credit pack add-ons",
];

const comparisonRows: [string, boolean | string, boolean | string][] = [
  ["Full appointment scheduling", true, true],
  ["Calendar views", true, true],
  ["Customer & pet profiles", true, true],
  ["Services, add-ons, notes & flags", true, true],
  ["Appointment reminders", true, true],
  ["Mileage tracking", true, true],
  [changed("Logins"), changed("1 owner"), changed("Owner + unlimited groomers")],
  ["Vehicles / vans", "1", "Unlimited"],
  ["SMS credits", "400/mo", "1,500/mo"],
  ["Payment links", changed("0.5% Wagzly fee"), changed("No Wagzly fee")],
  ["Card on file", changed("0.5% Wagzly fee"), changed("No Wagzly fee")],
  [changed("Invoicing"), true, true],
  ["Expenses / finance tools", false, true],
  ["Message pack add-ons", false, true],
  [changed("Data import (MoeGo & Groomer.io)"), true, true],
];

export default function PricingPage() {
  return (
    <main className="site-shell">

      {/* Hero */}
      <section className="mx-auto max-w-6xl px-6 pb-12 pt-12 text-center">
        <p className="text-sm font-semibold uppercase tracking-[0.2em] text-[var(--rose-primary)]">
          Pricing
        </p>
        <h1 className="mt-4 text-4xl font-bold leading-tight text-[var(--text-primary)] lg:text-5xl">
          Simple, transparent pricing
        </h1>
        <p className="mx-auto mt-6 max-w-2xl text-lg leading-8 text-[var(--text-secondary)]">
          Every Wagzly plan includes the full scheduling system.{" "}
          <mark className="audit-change">
            Basic gives the business owner the essentials, while Pro adds groomer
            logins and the tools you need to scale.
          </mark>
          Both plans include a 14-day free trial, and you won&apos;t be charged until it ends.
        </p>
      </section>

      {/* Plan cards */}
      <section className="mx-auto max-w-6xl px-6 pb-16">
        <div className="grid gap-6 lg:grid-cols-2">

          {/* Basic */}
          <div className="soft-card p-8">
            <h2 className="text-2xl font-bold text-[var(--text-primary)]">Wagzly Basic</h2>
            <p className="mt-1 text-sm text-[var(--text-secondary)]"><mark className="audit-change">For solo groomers</mark></p>
            <p className="mt-5 text-4xl font-bold text-[var(--text-primary)]">$39.99<span className="text-lg font-medium text-[var(--text-secondary)]">/mo</span></p>
            <p className="mt-1 text-sm font-bold text-[var(--rose-primary)]">14-day free trial</p>
            <Link href="/create-account?plan=basic" className="secondary-button mt-6 block text-center">
              Start free trial
            </Link>
            <ul className="mt-7 space-y-3">
              {basicFeatures.map((f) => (
                <li key={f} className="flex items-start gap-2.5 text-sm text-[var(--text-secondary)]">
                  <Check />
                  <span><Hl>{f}</Hl></span>
                </li>
              ))}
            </ul>
          </div>

          {/* Pro */}
          <div className="soft-card border-2 border-[var(--rose-primary)] p-8">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h2 className="text-2xl font-bold text-[var(--text-primary)]">Wagzly Pro</h2>
                <p className="mt-1 text-sm text-[var(--text-secondary)]">For growing grooming businesses</p>
              </div>
              <span className="rounded-full bg-[var(--rose-primary)] px-3 py-1 text-xs font-bold text-white">
                Best for teams
              </span>
            </div>
            <p className="mt-5 text-4xl font-bold text-[var(--text-primary)]">$89.99<span className="text-lg font-medium text-[var(--text-secondary)]">/mo</span></p>
            <p className="mt-1 text-sm font-bold text-[var(--rose-primary)]">14-day free trial</p>
            <Link href="/create-account?plan=pro" className="primary-button mt-6 block text-center">
              Start free trial
            </Link>
            <ul className="mt-7 space-y-3">
              {proFeatures.map((f) => (
                <li key={f} className="flex items-start gap-2.5 text-sm text-[var(--text-secondary)]">
                  <Check />
                  <span><Hl>{f}</Hl></span>
                </li>
              ))}
            </ul>
          </div>
        </div>

        {/* Comparison table */}
        <div className="mt-8 overflow-hidden rounded-3xl bg-white/70 shadow-sm">
          <table className="w-full border-collapse text-sm">
            <thead className="bg-[var(--soft-surface)]">
              <tr>
                <th className="px-4 py-3 text-left font-semibold text-[var(--text-primary)]">Feature</th>
                <th className="px-4 py-3 text-center font-semibold text-[var(--text-primary)]">Basic</th>
                <th className="px-4 py-3 text-center font-semibold text-[var(--text-primary)]">Pro</th>
              </tr>
            </thead>
            <tbody>
              {comparisonRows.map(([feature, basic, pro]) => (
                <tr key={feature} className="border-t border-black/5">
                  <td className="px-4 py-3 font-semibold text-[var(--text-primary)]"><Hl>{feature}</Hl></td>
                  <td className="px-4 py-3 text-center font-semibold text-[var(--text-secondary)]"><PlanCell value={basic} /></td>
                  <td className="px-4 py-3 text-center font-semibold text-[var(--text-secondary)]"><PlanCell value={pro} /></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <div className="mt-8 flex justify-center">
          <Link href="/create-account" className="primary-button">
            Start your 14-day trial
          </Link>
        </div>
      </section>

      {/* FAQ */}
      <div className="bg-[var(--soft-surface)]">
        <section className="mx-auto max-w-3xl px-6 py-16">
          <h2 className="text-center text-2xl font-bold text-[var(--text-primary)]">Common questions</h2>
          <div className="mt-10 space-y-6">
            {[
              {
                q: "Do I need a credit card to start the free trial?",
                a: "Yes — you'll enter your card through Stripe when you sign up, but you won't be charged until your 14-day trial ends. You can cancel anytime before the trial is over and you won't be billed.",
              },
              {
                q: "Can I switch plans later?",
                a: "Yes, you can upgrade or downgrade your plan at any time from your account page.",
              },
              {
                q: "What happens when my trial ends?",
                a: changed("Your plan continues automatically and the card you added at signup is charged. To avoid being charged, cancel from your account page before your trial ends."),
              },
              {
                q: "Can I cancel anytime?",
                a: "Yes. There are no contracts or commitments. Cancel from your account page whenever you want.",
              },
              {
                q: "What are SMS credits used for?",
                a: "SMS credits are used for automated appointment reminders, confirmations, and direct messages to your clients. Basic includes 400/mo and Pro includes 1500/mo. Additional packs are available on Pro.",
              },
              {
                q: "I'm switching from MoeGo — can I bring my client data?",
                a: changed("Yes. Wagzly includes a built-in import tool for MoeGo and Groomer.io client and pet data. Log in, go to your account, and use the Import tab to bring your clients over in minutes."),
              },
            ].map(({ q, a }) => (
              <div key={q} className="soft-card p-6">
                <p className="font-bold text-[var(--text-primary)]">{q}</p>
                <p className="mt-2 text-sm leading-7 text-[var(--text-secondary)]"><Hl>{a}</Hl></p>
              </div>
            ))}
          </div>
        </section>
      </div>

      {/* Bottom CTA */}
      <section className="mx-auto max-w-4xl px-6 py-16 text-center">
        <div className="soft-card p-10">
          <h2 className="text-3xl font-bold text-[var(--text-primary)]">Still have questions?</h2>
          <p className="mx-auto mt-4 max-w-xl text-[var(--text-secondary)]">
            Email us at{" "}
            <a href="mailto:support@wagzly.com" className="font-semibold text-[var(--rose-primary)] hover:underline">
              support@wagzly.com
            </a>{" "}
            and you'll hear back from a real person.
          </p>
          <div className="mt-8 flex flex-wrap items-center justify-center gap-4">
            <Link href="/create-account" className="primary-button">Start 14-day free trial</Link>
            <Link href="/features" className="secondary-button">See all features</Link>
          </div>
        </div>
      </section>

    </main>
  );
}
