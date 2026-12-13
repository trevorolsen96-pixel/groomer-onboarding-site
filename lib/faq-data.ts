import { changed } from "./audit-changes";

export const faqs = [
  {
    q: "Is there a free trial?",
    a: "Yes. Every plan starts with a 14-day free trial with full access to your plan's features. You'll add a card when you sign up, but you won't be charged until the trial ends. No setup fees, no contracts.",
  },
  {
    q: "Can I cancel anytime?",
    a: "Yes. There are no contracts or commitments, so you can cancel from your account page whenever you want.",
  },
  {
    q: "Can I bring my existing data over?",
    a: changed("Yes. Wagzly can import your clients and pets from MoeGo or Groomer.io on both Basic and Pro, so switching over doesn't mean starting from zero."),
  },
  {
    q: "What's the difference between Basic and Pro?",
    a: changed("Both plans include the full scheduling system, client & pet profiles, route planning, mileage tracking, invoices, and tip tracking. Pro adds groomer logins for unlimited staff, unlimited vans, payments with no Wagzly fee, expense tracking, and a larger monthly SMS allotment."),
  },
  {
    q: "What devices does Wagzly work on?",
    a: "Wagzly is available for supported iPhone and Android devices, so you can manage your day from wherever it takes you.",
  },
  {
    q: "How do I reach support?",
    a: "Email support@wagzly.com and you'll hear back from a real person, not a bot.",
  },
];
