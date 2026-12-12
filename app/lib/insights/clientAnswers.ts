/**
 * The questions clients usually ask sales, answered up front in what they
 * receive: the "Good to know" panel on a mall's one-pager and the "What to
 * expect" slide of a proposal (with the full answers in its speaker notes).
 * Taken from "Malls – Frequently Asked Questions" (Dec 2026).
 *
 * Only settled answers are here: everything goes to clients. Questions the
 * FAQ leaves open (loop length and plays, heat maps, "eyeballs", cancellation
 * terms) stay with sales until they're confirmed.
 */

export interface ClientAnswer {
  readonly id: string;
  /** The question it answers, as clients ask it. */
  readonly question: string;
  /** A headline and one line: for the one-pager and the slide. */
  readonly title: string;
  readonly text: string;
  /** The full answer, for speaker notes. */
  readonly full: string;
  /** Shown only when one of these screen formats is in play (matched case-insensitively). Unset: always relevant. */
  readonly formats?: RegExp;
}

export const CLIENT_ANSWERS: readonly ClientAnswer[] = [
  {
    id: 'go-live',
    question: 'How long does it take for a campaign to go live once artwork is in?',
    title: 'Live within 24 hours',
    text: 'Digital screens go live within 24 hours of approved artwork.',
    full: 'Digital goes live within 24 hours of approved artwork. Printed media takes 10 working days to print as standard, then 2 to 5 working days to flight, depending on the size of the campaign. We give you an artwork deadline and a confirmed go-live date for each format, with any landlord approvals and installation windows included.',
  },
  {
    id: 'reporting',
    question: 'What reporting and proof of flighting do we get?',
    title: 'Proof it ran',
    text: 'Dated photos of every site, proof of flighting every two weeks and a monthly report.',
    full: 'We send dated installation photos and confirm which sites went live. Digital campaigns also get a digital report with the plays achieved and proof-of-flighting images. Reports come monthly; proof of flighting every two weeks, or as agreed for your campaign.',
  },
  {
    id: 'shopper-count',
    question: 'How do you count the shoppers, and how accurate is it?',
    title: 'Counted at the doors',
    text: 'Shopper numbers come from the landlord’s counters at every entrance, cleaned before we get them.',
    full: 'We use the landlord’s footfall figures, counted at each entrance to the mall. There is a margin of error (mall staff are counted too, and people who step out and come back are counted twice), so the landlord cleans the data before sharing it. We count shoppers per mall and, in some malls, per entrance; we don’t track movement inside the mall, so we don’t publish visibility-adjusted (VAC) numbers for in-mall screens.',
  },
  {
    id: 'placement',
    question: 'Where in the mall is busiest?',
    title: 'Where shoppers pass',
    text: 'Screens stand at anchor entrances, main walkways and escalator landings, where routes meet.',
    full: 'It varies by mall and time of day. Shoppers start at the anchor entrances, then follow the main walkways and escalator landings; those who came to buy head straight for specific stores. For your campaign we also look at where your shopper is heading: the route into the store that stocks your product can be worth more than the busiest corridor.',
  },
  {
    id: 'attention-pilot',
    question: 'Do shoppers actually look at Digi Icon TVs?',
    title: 'Attention, measured',
    text: 'Need proof of attention? We can pilot the shortlisted screens before a wider rollout.',
    full: 'Digi Icon TVs are our affordable digital format, placed where shopper routes meet; impact screens can’t go into every mall. For each recommended screen we show the exact position and approach sightlines. If your brief depends on proving attention, we propose a measured pilot first: passers-by, the share who look at the screen and, where the method allows, for how long, across the day, matched to the times your advert played.',
    formats: /icon/i,
  },
  {
    id: 'interactions',
    question: 'Can you measure shoppers who interact with the screens?',
    title: 'Every tap counted',
    text: 'Interactive screens log sessions, taps, completions and QR scans for your campaign.',
    full: 'We measure the actions the unit and your campaign are set up to capture: session starts, taps, completions and campaign QR scans, and we can see what shoppers search for. We confirm which events will be reported before you book.',
    formats: /engage|nav|interactive/i,
  },
  {
    id: 'change-artwork',
    question: 'Can we change our artwork during a campaign?',
    title: 'Change your artwork',
    text: 'Free on digital, at any time during the campaign.',
    full: 'On digital screens, changing artwork mid-campaign is easy and free. On printed media a change means reprinting, removal and reinstallation, so a production cost applies and the dates move; we quote both before you decide. We can also resize your existing artwork for each screen from open files (we don’t create new creative: your brand guidelines are best applied by you or your agency).',
  },
  {
    id: 'measurement',
    question: 'How do you measure the media, and the return on it?',
    title: 'Measured three ways',
    text: 'What ran, who had the chance to see it, and what changed. Agreed before launch.',
    full: 'Delivery: what ran, where and when. Audience: how many people had the opportunity to see it, from the best site-level data. Outcome: what changed, such as recall, store visits, redemptions or sales. For a sales campaign we compare advertised stores with similar stores outside the campaign; ROI is the extra gross profit, less the campaign cost, divided by the campaign cost. Without sales data we agree a response measure, such as redemptions or leads, and report the cost per response.',
  },
];

/** The answers that fit these screen formats, in order, at most `max`. */
export function answersFor(formats: readonly string[], max = 6): ClientAnswer[] {
  return CLIENT_ANSWERS.filter((a) => !a.formats || formats.some((f) => a.formats!.test(f))).slice(0, max);
}

/** Every answer as speaker notes: question, then answer. */
export function answerNotes(answers: readonly ClientAnswer[]): string {
  return answers.map((a) => `${a.question}\n${a.full}`).join('\n\n');
}
