"use client";

import Link from "next/link";
import { useSession } from "../lib/use-session";

type HomeCtasProps = {
  demoBookingUrl: string;
  showDemoCard?: boolean;
};

export default function HomeCtas({
  demoBookingUrl,
  showDemoCard = true,
}: HomeCtasProps) {
  const { loading, loggedIn } = useSession();

  if (loading) {
    return (
      <div className="mt-8 h-12 w-64 rounded-[18px] bg-[var(--soft-surface)]" />
    );
  }

  return (
    <div className="mt-8 space-y-5">
      <div className="flex flex-wrap gap-4">
        {loggedIn ? (
          <Link href="/account" className="primary-button">
            Go to my account
          </Link>
        ) : (
          <>
            <Link href="/create-account" className="primary-button">
              Start 14-day trial
            </Link>

            <Link href="/login" className="secondary-button">
              Log in
            </Link>
          </>
        )}
      </div>

      {!loggedIn ? (
        <ul className="trust-row">
          <li>14-day free trial</li>
          <li>No setup fees</li>
          <li>Cancel anytime</li>
        </ul>
      ) : null}

      {showDemoCard ? (
        <p className="text-sm text-[var(--text-secondary)]">
          Prefer a walkthrough first?{" "}
          <a
            href={demoBookingUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="font-bold text-[var(--rose-primary)] underline decoration-[var(--mauve-secondary)] decoration-2 underline-offset-4 hover:text-[var(--rose-primary-dark)]"
          >
            Book a free 30-minute live demo
          </a>
        </p>
      ) : null}
    </div>
  );
}