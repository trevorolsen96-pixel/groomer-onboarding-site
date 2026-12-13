import { NextResponse } from "next/server";
import { stripe } from "../../../../lib/stripe";
import { supabaseAdmin } from "../../../../lib/supabase-admin";

export async function POST(request: Request) {
  try {
    const token = request.headers.get("authorization")?.replace("Bearer ", "");

    if (!token) throw new Error("Missing auth token.");

    // Optional body: { flow: "upgrade" } opens Stripe straight on the
    // plan-change screen instead of the portal's home page.
    let flow: string | null = null;
    try {
      const body = await request.json();
      flow = typeof body?.flow === "string" ? body.flow : null;
    } catch {
      flow = null;
    }

    const { data: userData, error: userError } =
      await supabaseAdmin.auth.getUser(token);

    if (userError || !userData.user) throw new Error("Not signed in.");

    const { data: profile, error: profileError } = await supabaseAdmin
      .from("profiles")
      .select("id, business_id, role")
      .eq("id", userData.user.id)
      .maybeSingle();

    if (profileError || !profile) throw new Error("Profile not found.");

    if (profile.role !== "admin") {
      throw new Error("Only admins can manage billing.");
    }

    const { data: business, error: businessError } = await supabaseAdmin
      .from("businesses")
      .select("id, payment_customer_id, payment_subscription_id, payment_provider")
      .eq("id", profile.business_id)
      .maybeSingle();

    if (businessError || !business) throw new Error("Business not found.");

    if (business.payment_provider === "apple") {
      throw new Error(
        "Your plan is billed through Apple. Manage it in your iPhone's Settings app under your name → Subscriptions."
      );
    }

    if (!business.payment_customer_id) {
      throw new Error("No Stripe customer is connected to this account yet.");
    }

    const siteUrl = process.env.NEXT_PUBLIC_SITE_URL;
    if (!siteUrl) throw new Error("Missing NEXT_PUBLIC_SITE_URL.");

    const returnUrl = `${siteUrl}/account?tab=billing`;

    if (flow === "upgrade") {
      if (!business.payment_subscription_id) {
        throw new Error("No subscription was found to upgrade.");
      }

      try {
        const session = await stripe.billingPortal.sessions.create({
          customer: business.payment_customer_id,
          return_url: returnUrl,
          flow_data: {
            type: "subscription_update",
            subscription_update: {
              subscription: business.payment_subscription_id,
            },
            after_completion: {
              type: "redirect",
              redirect: { return_url: `${returnUrl}&billing=plan_updated` },
            },
          },
        });
        return NextResponse.json({ ok: true, url: session.url });
      } catch (stripeError) {
        // Plan switching has to be turned on in the Stripe customer portal
        // settings. Until it is, give the owner a clear next step.
        console.error("Upgrade portal session failed", stripeError);
        throw new Error(
          "Online plan changes aren't available yet. Email support@wagzly.com and we'll move you to Pro."
        );
      }
    }

    const session = await stripe.billingPortal.sessions.create({
      customer: business.payment_customer_id,
      return_url: returnUrl,
    });

    return NextResponse.json({
      ok: true,
      url: session.url,
    });
  } catch (error) {
    return NextResponse.json(
      {
        error:
          error instanceof Error
            ? error.message
            : "Unable to open billing portal.",
      },
      { status: 400 }
    );
  }
}