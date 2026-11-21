export type LegalSlug = 'privacy' | 'terms' | 'cancellation';

export const LEGAL_PAGES: Record<LegalSlug, { title: string; summary: string; sections: { heading: string; body: string[] }[] }> = {
  privacy: {
    title: 'Privacy',
    summary: 'How Spalon handles salon discovery, bookings, and customer contact details.',
    sections: [
      {
        heading: 'What we collect',
        body: [
          'When you book, Spalon stores your name, mobile number, chosen salon and service, appointment time, booking reference, and payment or refund status.',
          'Salon owners can see customer name and phone for their own bookings so they can honour the visit.',
          'Support requests store the details you submit, including email and any booking reference you provide.',
        ],
      },
      {
        heading: 'How we use it',
        body: [
          'We use this information to create and manage salon appointments, show your booking history, help salon owners run their chair schedule, and resolve support or refund cases.',
          'Spalon does not sell customer contact details.',
        ],
      },
      {
        heading: 'Your choices',
        body: [
          'You can cancel or reschedule a visit before it starts from the booking screen.',
          'Signed-in customers can delete their account in the app. That cancels upcoming visits and removes the profile used for sign-in.',
          'You can also email support to request access, correction, or deletion. Booking records needed for salon operations or refunds may be retained for a limited period.',
        ],
      },
    ],
  },
  terms: {
    title: 'Terms of use',
    summary: 'Spalon helps customers discover salons and book appointments in Gandhinagar.',
    sections: [
      {
        heading: 'Using Spalon',
        body: [
          'Spalon lists salon services and available times. A confirmed booking reserves a chair for the service and time you choose.',
          'Provide an accurate name and Indian mobile number so the salon can reach you about the visit.',
          'Salon owners manage their own listings, prices, hours, and team availability. Listing details can change when an owner updates them.',
        ],
      },
      {
        heading: 'Payment',
        body: [
          'Unless online payments are enabled for a booking, payment is due at the salon when you arrive.',
          'Show your booking reference at the chair. The amount shown is the service price at the time of booking.',
        ],
      },
      {
        heading: 'Fair use',
        body: [
          'Do not create fake bookings, harass salon staff, or misuse customer or owner contact details.',
          'Spalon may suspend accounts that abuse the service or create operational risk for salons.',
        ],
      },
    ],
  },
  cancellation: {
    title: 'Cancellation and refunds',
    summary: 'How cancellations work for customers and salons, and when refunds need manual review.',
    sections: [
      {
        heading: 'Changing a visit',
        body: [
          'Customers can cancel or reschedule any time before the appointment starts from the booking screen.',
          'Salon owners may also cancel before the visit starts if the salon cannot honour the booking.',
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
