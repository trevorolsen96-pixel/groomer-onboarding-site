import { NextResponse } from "next/server";
import { supabaseAdmin } from "../../../../lib/supabase-admin";
import { sendSms } from "../../../../lib/telnyx";
import { normalizeSmsText, smsSegments } from "../../../../lib/sms-text";
import { verifyCronRequest } from "../../../../lib/cron-auth";
import {
  GROOMER_TOKEN,
  fillGroomerToken,
  lookupGroomerFirstName,
} from "../../../../lib/sms-reminders";
import { attachmentFieldsForText } from "../../../../lib/message-attachments";
import { sendPushToAdminsAsync } from "../../../../lib/push-notification";
import {
  classifySmsError,
  nextRetryDelayMinutes,
  MAX_ATTEMPTS_DEFAULT,
  MAX_ATTEMPTS_DIRECT_MESSAGE,
  DIRECT_MESSAGE_MAX_AGE_MINUTES,
} from "../../../../lib/sms-retry";

// How long to wait before sending another "you're out of SMS credits"
// push for the same business -- this cron runs every 5 minutes, and
// staying over the limit is a persistent state, not a one-off event, so
// without this a business would get a new push every 5 minutes for as
// long as they're over. Once a day is enough to stay actionable without
// being noisy.
const CREDITS_EXHAUSTED_RENOTIFY_HOURS = 24;

async function notifyCreditsExhaustedIfNeeded(businessId: string) {
  const { data: setup } = await supabaseAdmin
    .from("business_sms_setup")
    .select("credits_exhausted_notified_at")
    .eq("business_id", businessId)
    .maybeSingle();

  const lastNotified = setup?.credits_exhausted_notified_at
    ? new Date(setup.credits_exhausted_notified_at).getTime()
    : 0;
  const hoursSinceLastNotified = (Date.now() - lastNotified) / (1000 * 60 * 60);

  if (hoursSinceLastNotified < CREDITS_EXHAUSTED_RENOTIFY_HOURS) return;

  await supabaseAdmin
    .from("business_sms_setup")
    .update({ credits_exhausted_notified_at: new Date().toISOString() })
    .eq("business_id", businessId);

  await sendPushToAdminsAsync({
    businessId,
    title: "Out of SMS Credits",
    body: "Appointment reminders and confirmations are not sending because you're out of SMS credits.",
    data: { type: "sms_credits_exhausted", route: "sms_settings" },
  });
}

async function assertSmsCreditsAvailable({
  businessId,
  body,
}: {
  businessId: string;
  body: string;
}) {
  const neededCredits = smsSegments(body);

  const { data, error } = await supabaseAdmin.rpc("get_sms_credit_summary", {
    p_business_id: businessId,
  });

  if (error) throw new Error(error.message);

  const summary = Array.isArray(data) ? data[0] : data;
  const remainingCredits = Number(summary?.remaining_credits ?? 0);
  const plan = String(summary?.plan ?? "basic").toLowerCase();

  if (remainingCredits < neededCredits) {
    throw new Error(
      `sms_credits_exceeded plan=${plan} needed=${neededCredits} remaining=${remainingCredits}`
    );
  }
}

export async function GET(request: Request) {
  const unauthorized = verifyCronRequest(request);
  if (unauthorized) return unauthorized;

  try {
    const now = new Date().toISOString();

    const { data: queueRows, error } = await supabaseAdmin
      .from("sms_outbound_queue")
      .select("*")
      .eq("status", "pending")
      .lte("scheduled_for_utc", now)
      .order("scheduled_for_utc", { ascending: true })
      .limit(25);

    if (error) throw new Error(error.message);

    let sentCount = 0;

    for (const row of queueRows ?? []) {
      let groomerName: string | null = null;

      try {
        // A reminder queued with a confirm-asking body may no longer need
        // to ask by the time it actually fires -- the client could have
        // already replied YES (or NO) off an earlier reminder for the same
        // appointment. Checking the *live* confirmation_status here, right
        // before sending, is what makes "don't ask again if they already
        // confirmed" work regardless of how many reminders are queued.
        let effectiveBody = String(row.body_rendered ?? "").trim();

        const needsGroomer = effectiveBody.includes(GROOMER_TOKEN);

        if (
          row.message_type === "appointment_reminder" &&
          row.appointment_id &&
          (row.body_rendered_plain || needsGroomer)
        ) {
          const { data: appt } = await supabaseAdmin
            .from("appointments")
            .select("confirmation_status, worker_id")
            .eq("id", row.appointment_id)
            .maybeSingle();

          // Whoever is assigned right now, not whoever was assigned when
          // this reminder was queued -- see GROOMER_TOKEN.
          groomerName = needsGroomer
            ? await lookupGroomerFirstName({
                businessId: row.business_id,
                workerId: appt?.worker_id,
              })
            : null;

          if (row.body_rendered_plain && appt?.confirmation_status === "confirmed") {
            effectiveBody = String(row.body_rendered_plain).trim();
          } else if (row.body_rendered_plain && appt?.confirmation_status === "declined") {
            // They already said no -- don't keep texting about it.
            await supabaseAdmin
              .from("sms_outbound_queue")
              .update({
                status: "skipped",
                attempt_count: (row.attempt_count ?? 0) + 1,
                updated_at: new Date().toISOString(),
              })
              .eq("id", row.id);
            continue;
          }
        }

        // Normalizing here (not just at each queue-writer) guarantees every
        // send is cleaned up regardless of which route queued it — cheap
        // and a no-op if the text is already plain ASCII.
        // Always resolved (to "" when there's no groomer or no
        // appointment), so a raw placeholder can never reach a client.
        const messageBody = normalizeSmsText(
          fillGroomerToken(effectiveBody, groomerName)
        );

        if (!messageBody) {
          await supabaseAdmin
            .from("sms_outbound_queue")
            .update({
              status: "failed",
              attempt_count: (row.attempt_count ?? 0) + 1,
              updated_at: new Date().toISOString(),
            })
            .eq("id", row.id);

          continue;
        }

        const { data: smsSetup } = await supabaseAdmin
          .from("business_sms_setup")
          .select("status, phone_number")
          .eq("business_id", row.business_id)
          .maybeSingle();

        if (
          !smsSetup ||
          !["active", "approved"].includes(smsSetup.status ?? "") ||
          !smsSetup.phone_number
        ) {
          await supabaseAdmin
            .from("sms_outbound_queue")
            .update({
              status: "failed",
              attempt_count: (row.attempt_count ?? 0) + 1,
              updated_at: new Date().toISOString(),
            })
            .eq("id", row.id);

          continue;
        }

        await assertSmsCreditsAvailable({
          businessId: row.business_id,
          body: messageBody,
        });

        const providerMessageId = await sendSms({
          from: smsSetup.phone_number,
          to: row.to_phone,
          text: messageBody,
        });

        const nowIso = new Date().toISOString();

        await supabaseAdmin
          .from("sms_outbound_queue")
          .update({
            status: "sent",
            provider_message_id: providerMessageId,
            attempt_count: (row.attempt_count ?? 0) + 1,
            updated_at: nowIso,
          })
          .eq("id", row.id);

        await supabaseAdmin.from("sms_events").insert({
          business_id: row.business_id,
          appointment_id: row.appointment_id,
          customer_id: row.customer_id,
          direction: "outbound",
          event_type: row.message_type,
          message_body: messageBody,
          from_phone: smsSetup.phone_number,
          to_phone: row.to_phone,
          created_at: nowIso,
        });

        if (row.message_item_id) {
          // A direct/interactive send that failed transiently on its
          // first synchronous attempt (see app/api/messages/send) and
          // got queued for background retry -- the bubble already
          // exists (status 'retrying'), so update it in place instead
          // of inserting a new one, same as a normal reply would.
          await supabaseAdmin
            .from("message_items")
            .update({
              status: "sent",
              provider_message_id: providerMessageId,
            })
            .eq("id", row.message_item_id);

          const { data: existingConversation } = await supabaseAdmin
            .from("message_conversations")
            .select("id")
            .eq("business_id", row.business_id)
            .eq("customer_id", row.customer_id)
            .eq("contact_type", "primary")
            .maybeSingle();

          if (existingConversation?.id) {
            await supabaseAdmin
              .from("message_conversations")
              .update({ last_message_body: messageBody, last_message_at: nowIso, is_closed: false })
              .eq("id", existingConversation.id);
          }

          sentCount++;
          continue;
        }

        const { data: customer } = await supabaseAdmin
          .from("customers")
          .select("id, name, phone, image_url")
          .eq("id", row.customer_id)
          .eq("business_id", row.business_id)
          .maybeSingle();

        if (customer) {
          // A mass message with a picture: show the picture in the thread.
          const attachmentFields =
            row.message_type === "mass_message"
              ? await attachmentFieldsForText(row.business_id, messageBody)
              : null;
          const previewBody = attachmentFields ? "📷 Photo" : messageBody;

          const { data: existingConversation } = await supabaseAdmin
            .from("message_conversations")
            .select("id")
            .eq("business_id", row.business_id)
            .eq("customer_id", row.customer_id)
            .eq("contact_type", "primary")
            .maybeSingle();

          let conversationId = existingConversation?.id as string | undefined;

          if (!conversationId) {
            const { data: insertedConversation } = await supabaseAdmin
              .from("message_conversations")
              .insert({
                business_id: row.business_id,
                customer_id: row.customer_id,
                contact_type: "primary",
                customer_name: customer.name,
                customer_phone: customer.phone,
                customer_image_url: customer.image_url,
                last_message_body: previewBody,
                last_message_at: nowIso,
                unread_count: 0,
                created_at: nowIso,
              })
              .select("id")
              .single();

            conversationId = insertedConversation?.id;
          }

          if (conversationId) {
            await supabaseAdmin.from("message_items").insert({
              business_id: row.business_id,
              conversation_id: conversationId,
              customer_id: row.customer_id,
              direction: "outbound",
              body: messageBody,
              status: "sent",
              provider: "telnyx",
              created_at: nowIso,
              ...(attachmentFields ?? {}),
            });

            await supabaseAdmin
              .from("message_conversations")
              .update({ last_message_body: previewBody, last_message_at: nowIso })
              .eq("id", conversationId);
          }
        }

        sentCount++;
      } catch (err) {
        const attemptCount = (row.attempt_count ?? 0) + 1;
        const message = err instanceof Error ? err.message : String(err);
        const isDirectMessage = row.message_type === "direct_message";
        const nowIsoFail = new Date().toISOString();

        // Decide whether this failure is worth trying again, or whether
        // we've hit a real stopping point -- a permanent error (bad
        // number, opted out), too many attempts already, the direct-
        // message retry window elapsed, or (for reminders specifically)
        // the appointment it's about has already happened.
        let giveUp = classifySmsError(err) === "permanent";

        if (!giveUp) {
          const maxAttempts = isDirectMessage
            ? MAX_ATTEMPTS_DIRECT_MESSAGE
            : MAX_ATTEMPTS_DEFAULT;
          if (attemptCount >= maxAttempts) giveUp = true;
        }

        if (!giveUp && isDirectMessage) {
          const ageMinutes =
            (Date.now() - new Date(row.created_at).getTime()) / 60000;
          if (ageMinutes >= DIRECT_MESSAGE_MAX_AGE_MINUTES) giveUp = true;
        }

        if (!giveUp && !isDirectMessage && row.appointment_id) {
          const { data: appt } = await supabaseAdmin
            .from("appointments")
            .select("scheduled_at")
            .eq("id", row.appointment_id)
            .maybeSingle();

          if (
            appt?.scheduled_at &&
            new Date(appt.scheduled_at).getTime() <= Date.now()
          ) {
            giveUp = true;
          }
        }

        if (giveUp) {
          if (row.message_item_id) {
            await supabaseAdmin
              .from("message_items")
              .update({ status: "failed" })
              .eq("id", row.message_item_id);
          }
        } else {
          const delayMinutes = nextRetryDelayMinutes(
            row.message_type,
            attemptCount + 1
          );

          await supabaseAdmin
            .from("sms_outbound_queue")
            .update({
              status: "pending",
              attempt_count: attemptCount,
              failure_reason: message,
              scheduled_for_utc: new Date(
                Date.now() + delayMinutes * 60000
              ).toISOString(),
              updated_at: nowIsoFail,
            })
            .eq("id", row.id);

          if (message.includes("sms_credits_exceeded")) {
            await notifyCreditsExhaustedIfNeeded(row.business_id);
          }

          continue;
        }

        await supabaseAdmin
          .from("sms_outbound_queue")
          .update({
            status: "failed",
            attempt_count: attemptCount,
            failure_reason: message,
            updated_at: new Date().toISOString(),
          })
          .eq("id", row.id);

        if (message.includes("sms_credits_exceeded")) {
          await notifyCreditsExhaustedIfNeeded(row.business_id);
        }
      }
    }

    return NextResponse.json({ ok: true, sentCount });
  } catch (error) {
    return NextResponse.json(
      {
        error:
          error instanceof Error
            ? error.message
            : "Unable to process SMS queue.",
      },
      { status: 400 }
    );
  }
}
