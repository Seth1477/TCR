// The sales pipeline, and what happens automatically at each stage.
// Wording, timing and on/off for every step can be changed in /admin/ without
// touching this file; what's here is the starting point.
const STAGES = [
  { key: 'new', label: 'New' },
  { key: 'contacted', label: 'Contacted' },
  { key: 'quoted', label: 'Quote sent' },
  { key: 'accepted', label: 'Accepted' },
  { key: 'booked', label: 'Booked' },
  { key: 'completed', label: 'Completed' },
  { key: 'quiet', label: 'Gone quiet' },
  { key: 'lost', label: 'Lost' },
];

// A lead in one of these stages is a sale.
const WON = ['accepted', 'booked', 'completed'];

// type  email: sent to the customer.   task: a call/text reminder for you.
//       quote: the email a quote goes out in. Only ever sent when you press Send.
// from  stage: `days` after the lead entered the stage.   job: relative to the job date.
const STEPS = [
  {
    key: 'new_ack', stage: 'new', type: 'email', from: 'stage', days: 0,
    label: 'We got your request',
    subject: 'We got your request, {first_name}',
    body: `Hi {first_name},

Thanks for getting in touch with TCR about your {service} project. We have your details and will get back to you shortly, usually the same day. We're open 24 hours a day, 7 days a week.

If you have photos of the area, reply to this email with them. They help us give you an accurate price faster.

Need us sooner? Call or text {phone}.

{sign_off}`,
  },
  {
    key: 'new_call', stage: 'new', type: 'task', from: 'stage', days: 0,
    label: 'Call the new lead',
    subject: 'Call {name} about their {service} request',
    body: `Hi {first_name}, it's TCR Removal. Thanks for your {service} request. When's a good time for a quick call? If you have photos of the area, you can text them to this number.`,
  },
  {
    key: 'contacted_1', stage: 'contacted', type: 'email', from: 'stage', days: 2,
    label: 'Still need a hand?',
    subject: 'Still need a hand with your {service} project?',
    body: `Hi {first_name},

Just checking in on your {service} project. If you still want a price, reply with a photo or two and a rough size, and we'll get a free quote over to you.

You can also call or text {phone} if that's easier.

{sign_off}`,
  },
  {
    key: 'contacted_2', stage: 'contacted', type: 'task', from: 'stage', days: 5,
    label: 'Call or text again',
    subject: 'Try {name} again: no quote sent yet',
    body: `Hi {first_name}, TCR Removal here. Still looking for a price on your {service}? Send me a photo and rough size and I'll get you a number.`,
  },
  {
    key: 'contacted_3', stage: 'contacted', type: 'email', from: 'stage', days: 9,
    label: 'Last check before we step back',
    subject: 'Do you still want a quote?',
    body: `Hi {first_name},

We haven't been able to put a quote together for your {service} project yet. If the timing isn't right, no problem at all.

If you'd still like a price, reply here or call {phone} and we'll pick it right back up.

{sign_off}`,
  },
  {
    key: 'quote_email', stage: 'quoted', type: 'quote', from: 'stage', days: 0,
    label: 'Your quote',
    subject: 'Your TCR quote for your {service} project',
    body: `Hi {first_name},

Here's your quote for your {service} project.

{quote_summary}

Total: {quote_total}
Good until: {valid_until}

{quote_pdf}

Accept it online here: {quote_link}

Questions, or want something changed? Reply to this email or call {phone}.

{sign_off}`,
  },
  {
    key: 'quoted_1', stage: 'quoted', type: 'email', from: 'stage', days: 2,
    label: 'Follow-up 1: any questions?',
    subject: 'Any questions about your quote?',
    body: `Hi {first_name},

Just making sure you received our quote for your {service} project. If anything is unclear, or you'd like to change what's included, reply here and we'll sort it out.

See your quote or accept it online: {quote_link}

Ready to go ahead? Reply with a couple of days that work for you, or call {phone}.

{sign_off}`,
  },
  {
    key: 'quoted_2', stage: 'quoted', type: 'task', from: 'stage', days: 5,
    label: 'Follow-up 2: phone call',
    subject: 'Call {name} about their quote',
    body: `Hi {first_name}, it's TCR Removal following up on your {service} quote. Any questions I can answer?
{quote_link}`,
  },
  {
    key: 'quoted_3', stage: 'quoted', type: 'email', from: 'stage', days: 9,
    label: 'Follow-up 3: pick a day',
    subject: 'Want us to save you a spot?',
    body: `Hi {first_name},

We're planning our upcoming schedule and wanted to check whether you'd like to go ahead with your {service} project.

If you do, reply with the days that suit you and we'll save you a spot. If you're comparing quotes, we're happy to walk you through what ours includes.

Your quote: {quote_link}

Call or text any time: {phone}

{sign_off}`,
  },
  {
    key: 'quoted_4', stage: 'quoted', type: 'task', from: 'stage', days: 14,
    label: 'Follow-up 4: send a text',
    subject: 'Text {name} about their quote',
    body: `Hi {first_name}, TCR Removal here. Are you still thinking about the {service} job? Happy to adjust the quote if something's changed.
{quote_link}`,
  },
  {
    key: 'quoted_5', stage: 'quoted', type: 'email', from: 'stage', days: 21,
    label: 'Follow-up 5: closing the file',
    subject: 'Should we close out your quote?',
    body: `Hi {first_name},

We haven't heard back about your {service} quote, so we'll assume now isn't the right time and stop following up on it.

If that's wrong, just reply to this email and we'll get you booked in. And if you went another way, we'd be glad to hear why. It helps us improve.

Thanks for considering TCR,
{sign_off}`,
  },
  {
    key: 'accepted_confirm', stage: 'accepted', type: 'email', from: 'stage', days: 0,
    label: 'Thanks for accepting',
    subject: 'Thanks, we got your go-ahead',
    body: `Hi {first_name},

Thanks for accepting our quote for your {service} project. We'll be in touch shortly to set a date.

Your quote: {quote_link}

If there are days that don't work for you, reply here or call {phone}.

{sign_off}`,
  },
  {
    key: 'accepted_call', stage: 'accepted', type: 'task', from: 'stage', days: 0,
    label: 'Set the job date',
    subject: 'Set a job date with {name}',
    body: `Hi {first_name}, it's TCR Removal. Thanks for accepting the quote! What day works best for your {service} job?`,
  },
  {
    key: 'booked_confirm', stage: 'booked', type: 'email', from: 'stage', days: 0,
    label: 'Booking confirmation',
    subject: `You're booked for {job_date}`,
    body: `Hi {first_name},

You're on our schedule for your {service} project.

Date: {job_date}
Arrival: {job_window}
Address: {address}

Before we get there, please move vehicles and anything you want to keep out of the work area.

If something changes, call or text {phone} as early as you can and we'll find another day.

{sign_off}`,
  },
  {
    key: 'booked_reminder', stage: 'booked', type: 'email', from: 'job', days: -1,
    label: 'Day-before reminder',
    subject: 'Reminder: TCR is coming {job_date}',
    body: `Hi {first_name},

A quick reminder that we'll be there on {job_date} for your {service} project.

Arrival: {job_window}
Address: {address}

Please have vehicles and anything you want to keep out of the work area. Need to reach us? Call or text {phone}.

{sign_off}`,
  },
  {
    key: 'completed_thanks', stage: 'completed', type: 'email', from: 'stage', days: 1,
    label: 'Thank you and review request',
    subject: 'Thanks from TCR',
    body: `Hi {first_name},

Thanks for choosing TCR for your {service} project. If anything isn't right, reply to this email or call {phone} and we'll make it right.

If you have a minute, a Google review helps other people in the area find us: {review_link}

{sign_off}`,
  },
  {
    key: 'quiet_1', stage: 'quiet', type: 'email', from: 'stage', days: 30,
    label: 'Check-in after a month',
    subject: 'Is your {service} project still on the list?',
    body: `Hi {first_name},

A while back you asked us about {service}. If it's still on your list, we'd be happy to give you a fresh quote.

Reply here or call {phone}. If it's already taken care of, you can ignore this.

{sign_off}`,
  },
  {
    key: 'quiet_2', stage: 'quiet', type: 'email', from: 'stage', days: 90,
    label: 'Check-in after three months',
    subject: 'TCR: trees, brush or concrete to clear out?',
    body: `Hi {first_name},

Checking in one more time from TCR. We remove trees, brush, and concrete across Edmonton and area, and we haul everything away.

If there's something on your property you'd like gone, reply here or call {phone} for a free quote.

{sign_off}`,
  },
];

// Leads move to "Gone quiet" this long after the last follow-up in these stages.
const QUIET_AFTER_LAST_STEP = 7;
const AUTO_QUIET_STAGES = ['contacted', 'quoted'];

const SERVICES = ['Brush Removal', 'Land Clearing', 'Tree Removal', 'Concrete Removal', 'Multiple Services', 'Not Sure'];
const SERVICE_WORDS = { 'Brush Removal': 'brush removal', 'Land Clearing': 'land clearing', 'Tree Removal': 'tree removal', 'Concrete Removal': 'concrete removal' };

module.exports = { STAGES, WON, STEPS, SERVICES, SERVICE_WORDS, QUIET_AFTER_LAST_STEP, AUTO_QUIET_STAGES };
