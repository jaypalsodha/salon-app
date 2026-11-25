export type LegalSlug = 'privacy' | 'terms' | 'cancellation';

export const LEGAL_PAGES: Record<LegalSlug, { title: string; summary: string; sections: { heading: string; body: string[] }[] }> = {
  privacy: {
    title: 'Privacy',
    summary: 'How Spalon handles salon discovery, live queue, bookings, and phone verification.',
    sections: [
      {
        heading: 'What we collect',
        body: [
          'When you book or join a live queue, Spalon stores your name, mobile number, chosen salon and service, visit time or queue place, booking or queue reference, and payment or refund status.',
          'To verify your phone we may send a one-time code (OTP). We store a hashed challenge for a short time — not the code in plain text after verification.',
          'Salon owners can see customer name and phone for their own queue and bookings so they can call you or honour the visit.',
          'Support requests store the details you submit, including email and any booking reference you provide.',
        ],
      },
      {
        heading: 'How we use it',
        body: [
          'We use this information to create and manage salon appointments and live-queue places, show your visit history, help salon owners run their chair schedule, and resolve support or refund cases.',
          'Live wait estimates and “your turn” style alerts are based on the salon queue. Until SMS or push is enabled for your market, those alerts may only appear in the app while it is open.',
          'Spalon does not sell customer contact details.',
        ],
      },
      {
        heading: 'Your choices',
        body: [
          'You can leave a live queue from the tracking screen, or cancel or reschedule a booked visit before it starts.',
          'Signed-in customers can delete their account in the app. That cancels active queue places and upcoming visits, and removes the profile used for sign-in.',
          'You can also email support to request access, correction, or deletion. Booking records needed for salon operations or refunds may be retained for a limited period.',
        ],
      },
    ],
  },
  terms: {
    title: 'Terms of use',
    summary: 'Spalon helps customers discover salons, join a live queue, and book appointments in Gandhinagar.',
    sections: [
      {
        heading: 'Using Spalon',
        body: [
          'Spalon lists salon services, live wait, and available times. Join Queue places you in today’s line; Book for later reserves a chair for a chosen time.',
          'Provide an accurate name and Indian mobile number. We may ask you to verify the number with a one-time code before joining or booking.',
          'Salon owners manage their own listings, prices, hours, team, and Open / Busy / Closed status. Listing details can change when an owner updates them.',
        ],
      },
      {
        heading: 'Payment',
        body: [
          'Unless online payments are enabled for a booking, payment is due at the salon when you arrive.',
          'Show your booking or queue reference at the chair. The amount shown is the service price at the time of booking; the salon may adjust for extras.',
        ],
      },
      {
        heading: 'Fair use',
        body: [
          'Do not create fake bookings or queue places, harass salon staff, or misuse customer or owner contact details.',
          'Spalon may suspend accounts that abuse the service or create operational risk for salons.',
        ],
      },
    ],
  },
  cancellation: {
    title: 'Cancellation and refunds',
    summary: 'How cancellations work for queue places, bookings, and when refunds need manual review.',
    sections: [
      {
        heading: 'Changing a visit',
        body: [
          'Customers can leave a live queue from tracking, or cancel or reschedule a booked visit any time before it starts from the booking screen.',
          'Deleting your account also cancels active queue places and upcoming bookings.',
          'Salon owners may mark Didn’t come, cancel before the visit starts, or close the queue if the salon cannot honour the place.',
        ],
      },
      {
        heading: 'Pay at salon',
        body: [
          'If you chose pay at salon, cancelling before the visit starts does not create an online refund.',
          'If you already paid at the salon outside the app, settle that directly with the salon.',
        ],
      },
      {
        heading: 'Online payments and refunds',
        body: [
          'When online payment is enabled and a paid booking is cancelled, the booking enters a refund review queue.',
          'Refunds are processed manually with the payment provider. Spalon records the provider refund reference after completion; the app does not issue refunds automatically.',
          'Contact support with your booking reference if you need help with a refund follow-up.',
        ],
      },
    ],
  },
};

export const LEGAL_LINKS: { slug: LegalSlug | 'support'; label: string }[] = [
  { slug: 'privacy', label: 'Privacy' },
  { slug: 'terms', label: 'Terms' },
  { slug: 'cancellation', label: 'Cancellation' },
  { slug: 'support', label: 'Support' },
];
